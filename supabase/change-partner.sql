-- 짝꿍 바꾸기: 지금 쓰는 DB 를 schema.sql 과 같게 바꿈. 공개하는 날 한 번 실행하고 나면 이 파일은 지움.
-- 실행 순서: 이 파일 → 서버 함수 두 개 배포 → 앱(main 병합). 예전 앱도 이 DB 에서 그대로 돌아감.
begin;

alter table public.couples add column closed_by uuid references auth.users(id) on delete set null;
create index couples_closed_by_idx on public.couples (closed_by) where closed_by is not null;
alter table public.couple_members add column closed_at timestamptz, add column nickname text;
alter table public.couple_members drop constraint couple_members_user_id_key;
create unique index couple_members_one_open on public.couple_members (user_id) where closed_at is null;
create index couple_members_user_idx on public.couple_members (user_id);

create or replace function public.my_couple_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select couple_id from public.couple_members where user_id = auth.uid() and closed_at is null
$$;

create or replace function public.my_couple_ids()
returns uuid[]
language sql stable security definer set search_path = public
as $$
  select array_agg(couple_id) from public.couple_members where user_id = auth.uid()
$$;

create or replace function public.my_line_on(c uuid, d date)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from day_lines where couple_id = c and line_date = d and author_id = auth.uid())
$$;

create or replace function public.create_couple()
returns public.couples
language plpgsql security definer set search_path = public
as $$
declare c public.couples;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요해요';
  end if;
  if public.my_couple_id() is not null then
    raise exception '이미 커플 다이어리에 연결되어 있어요';
  end if;

  insert into public.couples default values returning * into c;
  insert into public.couple_members (couple_id, user_id) values (c.id, auth.uid());
  return c;
end
$$;

create or replace function public.join_couple(code text)
returns public.couples
language plpgsql security definer set search_path = public
as $$
declare c public.couples; tries int;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요해요';
  end if;
  if public.my_couple_id() is not null then
    raise exception '이미 커플 다이어리에 연결되어 있어요';
  end if;

  select count(*) into tries from public.couple_join_attempts
  where user_id = auth.uid() and attempted_at > now() - interval '15 minutes';
  if tries >= 5 then
    raise exception '초대 코드를 너무 많이 틀렸어요. 15분 뒤에 다시 시도해 주세요.';
  end if;

  select * into c from public.couples
  where invite_code = upper(trim(left(coalesce(code, ''), 12))) for update;
  if not found then
    -- 에러를 내면 기록까지 취소되므로, 틀린 횟수를 남기고 빈 값으로 돌려줌
    insert into public.couple_join_attempts (user_id) values (auth.uid());
    return null;
  end if;
  if (select count(*) from public.couple_members where couple_id = c.id) >= 2 then
    raise exception '이미 두 사람이 연결된 다이어리예요';
  end if;

  insert into public.couple_members (couple_id, user_id) values (c.id, auth.uid());
  -- 둘이 연결됐으니 초대 코드는 무효화
  update public.couples set invite_code = null where id = c.id returning * into c;
  delete from public.couple_join_attempts where user_id = auth.uid();
  return c;
end
$$;

-- ---------- 짝꿍 바꾸기 ----------

-- 다이어리를 덮음: 둘 다 읽기만 하게 됨 (초대 코드는 연결될 때 이미 없어졌음). 이름은 덮일 때 것으로 남김 (그 뒤에 바꾼 별명은 서로 모르게)
create or replace function public.close_couple(cid uuid)
returns void
language sql security definer set search_path = public
as $$
  update public.couple_members m set closed_at = now(), nickname = p.nickname
  from public.profiles p where p.id = m.user_id and m.couple_id = cid and m.closed_at is null;
  update public.couples set closed_by = auth.uid() where id = cid;
$$;

-- 짝꿍 바꾸기: 지금 다이어리를 덮고 나옴. 짝꿍이 먼저 덮었으면 할 일이 없으니 조용히 끝남
create or replace function public.leave_couple()
returns void
language plpgsql security definer set search_path = public
as $$
declare cid uuid := public.my_couple_id();
begin
  if auth.uid() is null then
    raise exception '로그인이 필요해요';
  end if;
  perform 1 from public.couples where id = cid for update;   -- 둘이 동시에 눌러도 한 명씩
  if public.my_couple_id() is null then return; end if;
  if not exists (select 1 from public.couple_members where couple_id = cid and user_id <> auth.uid()) then
    raise exception '연결된 짝꿍이 없어요';
  end if;
  perform public.close_couple(cid);
end
$$;

create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid(); cids uuid[]; cid uuid := public.my_couple_id();
begin
  if uid is null then
    raise exception '로그인이 필요해요';
  end if;
  if not exists (select 1 from auth.users where id = uid) then
    raise exception '이미 탈퇴한 계정이에요';
  end if;
  -- 사진 파일은 저장소 API 로만 지울 수 있어서 앱이 먼저 지움. 하나라도 남았으면 막아서, 주인 없는 파일이 영영 남지 않게
  if exists (select 1 from storage.objects where bucket_id = 'photos' and owner_id = uid::text) then
    raise exception '아직 지워지지 않은 사진 파일이 있어요';
  end if;
  select array_agg(couple_id) into cids from public.couple_members where user_id = uid;
  perform 1 from public.couples where id = any(cids) order by id for update;   -- 둘이 동시에 탈퇴해도 빈 다이어리가 안 남게
  if exists (select 1 from public.couple_members where couple_id = cid and user_id <> uid and closed_at is null) then
    perform public.close_couple(cid);
  end if;

  delete from auth.users where id = uid;

  delete from public.couples c where c.id = any(cids)
    and not exists (select 1 from public.couple_members m where m.couple_id = c.id);
end
$$;

revoke execute on function public.my_couple_ids()          from public, anon;
grant  execute on function public.my_couple_ids()          to authenticated;   -- RLS 규칙 안에서 쓰임
revoke execute on function public.leave_couple()           from public, anon;
grant  execute on function public.leave_couple()           to authenticated;
revoke execute on function public.close_couple(uuid)       from public, anon, authenticated;
revoke execute on function public.my_line_on(uuid, date)   from public, anon;
grant  execute on function public.my_line_on(uuid, date)   to authenticated;

-- 읽기는 내 다이어리 전부 (지난 것 포함)
alter policy "couples: 내 커플 보기" on public.couples using (id = any(public.my_couple_ids()));
alter policy "members: 내 커플 보기" on public.couple_members using (couple_id = any(public.my_couple_ids()));
alter policy "entries: 커플이 보기" on public.entries using (couple_id = any(public.my_couple_ids()));
alter policy "plans: 커플이 보기" on public.plans using (couple_id = any(public.my_couple_ids()));
alter policy "day_lines: 내 글, 열린 짝꿍 글" on public.day_lines
  using (couple_id = any(public.my_couple_ids())
         and (author_id = auth.uid() or public.my_line_on(couple_id, line_date) or created_at <= now() - interval '24 hours'));
drop function public.my_line_on(date);
alter policy "albums: 커플이 보기" on public.albums using (couple_id = any(public.my_couple_ids()));
alter policy "notebooks: 커플이 보기" on public.notebooks using (couple_id = any(public.my_couple_ids()));
alter policy "memories: 커플이 보기" on public.memories using (couple_id = any(public.my_couple_ids()));
alter policy "messages: 커플이 보기" on public.messages using (couple_id = any(public.my_couple_ids()));
alter policy "photos: 커플이 보기" on public.photos using (couple_id = any(public.my_couple_ids()));
alter policy "stickers: 커플이 보기" on public.stickers using (couple_id = any(public.my_couple_ids()));
alter policy "storage: 커플 사진 보기" on storage.objects
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = any(public.my_couple_ids()::text[]));
-- 지난 다이어리에서도 내 사진·내 추억은 지울 수 있음
alter policy "memories: 내 추억 지우기" on public.memories
  using (author_id = auth.uid() and couple_id = any(public.my_couple_ids()));
alter policy "photos: 내 사진 삭제" on public.photos
  using (uploader_id = auth.uid() and couple_id = any(public.my_couple_ids()));
alter policy "storage: 내 사진 파일 삭제" on storage.objects
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = any(public.my_couple_ids()::text[]) and owner = auth.uid());

commit;
