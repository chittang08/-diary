-- =====================================================================
-- 커플 다이어리 · Supabase 스키마
-- Supabase 대시보드 → SQL Editor → New query 에 전체를 붙여넣고 Run.
-- 여러 번 실행하지 말고 새 프로젝트에서 한 번만 실행하세요.
--
-- 구조
--   profiles              : 사용자 닉네임 (가입하면 자동 생성)
--   couples               : 커플 다이어리 한 권 (초대 코드로 두 사람 연결)
--   couple_members        : 다이어리에 속한 사람 (최대 2명). 지금 다이어리는 한 사람당 한 권, 덮인 것(closed_at)은 지난 다이어리로 남음
--   entries               : 하루 한 줄 기록 + 기분 (한 사람당 하루 하나)
--   photos                : 사진 정보 (파일은 Storage 'photos' 버킷에 저장). 날짜 사진 또는 앨범 사진
--   albums                : 사진첩의 앨범(작은 책) 한 권
--   stickers              : 앨범 사진 위에 붙인 스티커 (붙인 사람만 옮기고 뗌)
--   messages              : 대화 페이지에서 둘이 주고받는 메시지 (고치기·지우기 없음)
--   plans                 : 달력 날짜의 약속 한 줄 (둘 다 적고 지움, 고치기 없음)
--   push_subscriptions    : 알림 받을 기기 (Web Push 구독 정보)
--   push_keys             : 푸시 알림용 열쇠 한 쌍 (알림 보내는 서버 함수 functions/notify-message 만 읽고 씀)
--   couple_join_attempts  : 초대 코드 틀린 기록 (대입 공격 막기용, 아무도 직접 못 봄)
--
-- 보안
--   - 모든 테이블과 사진은 "같은 커플인 두 사람"만 읽고 쓸 수 있음 (RLS)
--   - 로그인 안 한 사람(anon)은 테이블·함수에 아예 접근 권한이 없음
--   - 짝꿍을 바꾸거나 한쪽이 탈퇴하면 다이어리가 덮임: 둘 다 읽기만, 새 짝꿍은 못 봄 (tests/change-partner.test.mjs)
--   - 수정은 바꿔도 되는 칸만 열어 둠 (예: 커플은 사귄 날만)
--   - 초대 코드는 15분 안에 5번 틀리면 잠시 잠김, 둘이 연결되면 바로 무효화(null)
-- =====================================================================


-- ---------- 테이블 ----------

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  nickname    text check (nickname is null or char_length(nickname) between 1 and 20),
  terms_version    int,           -- 동의한 방침·약관 버전 (index.html 의 TERMS_VERSION 보다 작으면 동의 창이 뜸)
  terms_agreed_at  timestamptz,
  hand_font   text check (hand_font in ('gyuli','cheolpil','ttobak','mini','gamja')),   -- 설정에서 고른 손글씨 글꼴 (null 이면 기본 또박또박). 폰·데스크톱 앱이 같이 씀
  created_at  timestamptz not null default now()
);

create table public.couples (
  id           uuid primary key default gen_random_uuid(),
  invite_code  text unique,                            -- 기본값은 아래 generate_invite_code() 에서 지정. 둘이 연결되면 null (무효화)
  started_on   date,                                   -- 사귄 날 (D-day 계산용)
  album_paper  text not null default 'plain' check (album_paper ~ '^[a-z]{1,20}$'),   -- 사진첩 기본 속지 (index.html 의 PAPERS)
  created_at   timestamptz not null default now(),
  closed_by    uuid references auth.users(id) on delete set null   -- 짝꿍 바꾸기로 이 다이어리를 덮은 사람 (탈퇴로 덮였으면 null)
);
create index couples_closed_by_idx on public.couples (closed_by) where closed_by is not null;

create table public.couple_members (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  closed_at  timestamptz,                              -- 비어 있으면 지금 다이어리, 있으면 지난 다이어리 (읽기만)
  nickname   text,                                     -- 덮일 때의 이름 (그 뒤에 바꾼 별명은 서로 모르게)
  primary key (couple_id, user_id)
);
create unique index couple_members_one_open on public.couple_members (user_id) where closed_at is null;   -- 지금 다이어리는 한 사람당 한 권
create index couple_members_user_idx on public.couple_members (user_id);

create table public.entries (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date  date not null default current_date,
  content     text not null default '' check (char_length(content) <= 2000),
  mood        text check (mood is null or char_length(mood) <= 20),   -- 날짜 창의 '그날의 기분': '모양:색' (예: heart:red). 화면은 정해진 값만 읽음
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index entries_couple_date_idx on public.entries (couple_id, entry_date desc);
create unique index entries_one_per_day on public.entries (couple_id, author_id, entry_date);

create table public.albums (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  title       text not null check (char_length(trim(title)) between 1 and 30),
  cover       text not null default 'rose' check (cover in ('rose','cherry','coral','butter','sage','mint','sky','navy','lilac','pink','cocoa','plum')),
  sort        int  not null default 0,
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  paper       text check (paper ~ '^[a-z]{1,20}$')      -- 이 앨범만 따로 고른 속지 (null 이면 couples.album_paper)
);
create index albums_couple_idx on public.albums (couple_id, sort, created_at);

create table public.photos (
  id            uuid primary key default gen_random_uuid(),
  couple_id     uuid not null references public.couples(id) on delete cascade,
  entry_id      uuid references public.entries(id) on delete set null,
  uploader_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  storage_path  text not null unique check (char_length(storage_path) <= 300),   -- '{couple_id}/{파일이름}'
  caption       text check (caption is null or char_length(caption) <= 200),
  taken_on      date not null default current_date,
  -- 앨범에 붙인 사진이면: 어느 앨범에, 어디에(페이지 너비 기준 비율), 몇 도 기울여서, 기본 크기의 몇 배로
  album_id      uuid references public.albums(id),   -- 사진이 든 앨범은 못 지움 (커플을 통째로 지울 때는 사진도 같이 지워져서 괜찮음)
  pos_x         real check (pos_x is null or (pos_x >= 0 and pos_x <= 1)),
  pos_y         real check (pos_y is null or (pos_y >= 0 and pos_y <= 20)),
  rot           real not null default 0 check (rot between -45 and 45),
  size          real not null default 1 check (size between 0.6 and 3),
  created_at    timestamptz not null default now()
);
create index photos_couple_date_idx on public.photos (couple_id, taken_on desc);
create index photos_album_idx on public.photos (album_id) where album_id is not null;

create table public.stickers (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  album_id    uuid not null references public.albums(id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind        text not null check (kind ~ '^[a-z]{1,20}$'),   -- 그림 종류 (index.html 의 STICKERS)
  pos_x       real not null check (pos_x >= 0 and pos_x <= 1),
  pos_y       real not null check (pos_y >= 0 and pos_y <= 20),
  rot         real not null default 0 check (rot between -180 and 180),
  size        real not null default 1 check (size between 0.6 and 3),
  created_at  timestamptz not null default now()
);
create index stickers_album_idx on public.stickers (album_id, created_at);
create index stickers_couple_idx on public.stickers (couple_id);
create index stickers_author_idx on public.stickers (author_id);

create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  sender_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body        text not null check (char_length(body) <= 1000 and length(trim(body)) > 0),
  created_at  timestamptz not null default now()
);

-- 추억 노트: 표지(이름·색)가 있는 노트. 둘이 같이 만들고 봄
create table public.notebooks (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  title       text not null check (char_length(trim(title)) between 1 and 30),
  cover       text not null default 'white' check (cover in ('white','black','rose','cherry','coral','butter','sage','mint','sky','navy','lilac','pink','cocoa','plum')),   -- 지금은 흰색·검은색만 고름. 나머지는 예전에 만든 노트용
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,   -- 만든 사람이 탈퇴해도 노트는 남김
  created_at  timestamptz not null default now()
);
-- 추억 하나 = 사진 여러 장(첫 장이 대표) + 글 + 펜 손글씨
create table public.memories (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references public.couples(id) on delete cascade,
  notebook_id  uuid not null references public.notebooks(id) on delete cascade,
  author_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  photos       text[] not null check (cardinality(photos) between 1 and 10),   -- photos 버킷 경로
  body         text not null default '' check (char_length(body) <= 2000),
  ink          jsonb check (ink is null or (jsonb_typeof(ink->'s') = 'array' and jsonb_typeof(ink->'w') = 'number' and octet_length(ink::text) <= 400000)),   -- 펜 손글씨: {w: 쓸 때 종이 너비(px), s: [[x,y,필압, ...], ...]}
  created_at   timestamptz not null default now()
);
-- 약속: 달력 날짜에 둘이 같이 적는 한 줄 (시간도 그 줄에 같이 적음, 예: '저녁 7시 영화')
create table public.plans (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_date   date not null,
  title       text not null check (char_length(btrim(title)) between 1 and 50),
  created_at  timestamptz not null default now()
);
create index plans_couple_date_idx on public.plans (couple_id, plan_date);

-- 하루 한 줄: 둘 다 쓰거나, 넣은 지 24시간이 지나면 서로의 글이 보임. 고치기는 열리기 전까지만, 지우기는 없음 (탈퇴하면 같이 지워짐)
create table public.day_lines (
  couple_id   uuid not null references public.couples(id) on delete cascade,
  author_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  line_date   date not null,
  body        text not null check (char_length(body) <= 40 and btrim(body) <> ''),
  created_at  timestamptz not null default now(),
  primary key (couple_id, line_date, author_id)
);
create index day_lines_author_idx on public.day_lines (author_id);

create index notebooks_couple_idx on public.notebooks (couple_id);
create index memories_notebook_idx on public.memories (notebook_id, created_at);
create index messages_couple_time_idx on public.messages (couple_id, created_at desc);

create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint    text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  check (char_length(p256dh) <= 200 and char_length(auth) <= 100)
);

create table public.push_keys (
  id           boolean primary key default true check (id),   -- 항상 한 줄만
  public_key   text not null,
  private_key  text not null
);

-- 기념일 푸시를 보낸 날 기록: 같은 날 두 번 안 보내려고 (서버 함수 functions/notify-anniversary 만 읽고 씀)
create table public.anniversary_pushes (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  day        date not null,
  sent_at    timestamptz not null default now(),
  primary key (couple_id, day)
);

create table public.couple_join_attempts (
  user_id       uuid not null references auth.users(id) on delete cascade,
  attempted_at  timestamptz not null default now()
);
create index couple_join_attempts_idx on public.couple_join_attempts (user_id, attempted_at desc);


-- ---------- 도우미 함수 ----------

-- 지금 로그인한 사람의 지금 다이어리 (없으면 null). 쓰기 규칙은 모두 이것만 봐서, 지난 다이어리는 저절로 읽기 전용이 됨
create or replace function public.my_couple_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select couple_id from public.couple_members where user_id = auth.uid() and closed_at is null
$$;
-- 지난 다이어리까지 내 다이어리 전부. 읽기 규칙과 내 사진·내 추억 지우기에 씀.
-- 규칙 안에서 (select ...) 로 감싸지 말 것: 자기 표를 다시 보는 규칙(photos 올리기)과 만나면 무한 반복 오류가 남
create or replace function public.my_couple_ids()
returns uuid[]
language sql stable security definer set search_path = public
as $$
  select array_agg(couple_id) from public.couple_members where user_id = auth.uid()
$$;

-- '오늘'은 한국 시간 기준 (서버 시계는 UTC). 지난 날 잠금 규칙은 kst_today() - 1 (한국 시간 어제까지 허용, 해외 시차 포함)
create or replace function public.kst_today()
returns date
language sql stable set search_path = public
as $$ select (now() at time zone 'Asia/Seoul')::date $$;

-- 하루 한 줄: 그날 내가 썼나 / 짝꿍이 썼나 (글 내용은 안 알려 줌). 규칙 안에서 같은 표를 다시 보면 무한 반복이라 함수로 뺌
create or replace function public.my_line_on(c uuid, d date)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from day_lines where couple_id = c and line_date = d and author_id = auth.uid())
$$;
create or replace function public.partner_line_on(d date)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from day_lines where couple_id = my_couple_id() and line_date = d and author_id <> auth.uid())
$$;
-- 짝꿍은 썼는데 나는 아직이고 저절로 열리지도 않은 날짜들 (달력의 편지 그림)
create or replace function public.sealed_line_dates(p_from date, p_to date)
returns setof date
language sql stable security definer set search_path = public
as $$
  select l.line_date from day_lines l
  where l.couple_id = my_couple_id() and l.author_id <> auth.uid() and l.line_date between p_from and p_to
    and l.created_at > now() - interval '24 hours'
    and not exists (select 1 from day_lines m
                    where m.couple_id = l.couple_id and m.line_date = l.line_date and m.author_id = auth.uid())
$$;

-- 가입하면 profiles 자동 생성 (닉네임은 20자까지, 없으면 이메일 앞부분)
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, nickname)
  values (new.id, coalesce(left(nullif(trim(new.raw_user_meta_data->>'nickname'), ''), 20),
                           left(split_part(new.email, '@', 1), 20)));
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- entries 수정 시간 자동 갱신
create or replace function public.touch_updated_at()
returns trigger
language plpgsql set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

create trigger entries_touch_updated_at
  before update on public.entries
  for each row execute function public.touch_updated_at();

-- 지난 날의 기분은 붙이거나 바꿀 수 없음 (유료 플랜용, 한국 시간 어제까지는 허용). 한 줄 기록(content)은 상관없음
create or replace function public.entries_mood_today_only()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.mood is distinct from (case when tg_op = 'UPDATE' then old.mood end)
     and new.entry_date < public.kst_today() - 1 then
    raise exception '지난 날의 기분은 바꿀 수 없어요' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger entries_mood_today_only
  before insert or update on public.entries
  for each row execute function public.entries_mood_today_only();

-- 초대 코드: 알파벳 2개(중복 허용) + 서로 다른 숫자 2개 + 서로 다른 알파벳 2개 (예: KK37BX)
-- 예측할 수 없도록 암호학적 난수(gen_random_bytes) 사용
create or replace function public.generate_invite_code()
returns text
language plpgsql volatile set search_path = public
as $$
declare
  letters constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  b bytea; d1 int; d2 int; l1 int; l2 int; code text;
begin
  loop
    b  := extensions.gen_random_bytes(18);
    d1 := ((get_byte(b,0)<<16) | (get_byte(b,1)<<8) | get_byte(b,2)) % 10;
    d2 := ((get_byte(b,3)<<16) | (get_byte(b,4)<<8) | get_byte(b,5)) % 9;  if d2 >= d1 then d2 := d2 + 1; end if;
    l1 := ((get_byte(b,6)<<16) | (get_byte(b,7)<<8) | get_byte(b,8)) % 26;
    l2 := ((get_byte(b,9)<<16) | (get_byte(b,10)<<8) | get_byte(b,11)) % 25; if l2 >= l1 then l2 := l2 + 1; end if;
    code := substr(letters, ((get_byte(b,12)<<16) | (get_byte(b,13)<<8) | get_byte(b,14)) % 26 + 1, 1)
         || substr(letters, ((get_byte(b,15)<<16) | (get_byte(b,16)<<8) | get_byte(b,17)) % 26 + 1, 1)
         || d1::text || d2::text
         || substr(letters, l1 + 1, 1)
         || substr(letters, l2 + 1, 1);
    exit when not exists (select 1 from public.couples where invite_code = code);
  end loop;
  return code;
end
$$;

alter table public.couples alter column invite_code set default public.generate_invite_code();

-- ---------- 커플 만들기 / 초대 코드로 연결 ----------

-- 새 커플 다이어리 만들기 → 초대 코드가 담긴 couples 행을 돌려줌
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

-- 상대가 준 초대 코드로 연결. 코드를 못 찾으면 null (틀린 횟수 기록), 15분에 5번 틀리면 잠금.
-- 연결되는 순간 초대 코드는 지워져서(null) 다시 쓸 수 없음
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


-- 첫 로그인 동의 창에서 부름. 버전과 시각은 서버가 기록 (profiles 는 nickname·hand_font 만 직접 고칠 수 있음)
create or replace function public.agree_terms(v int)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if v is null or v < 1 or v > 100 then raise exception '잘못된 약관 버전이에요'; end if;
  update public.profiles set terms_version = v, terms_agreed_at = now() where id = auth.uid();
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

-- 탈퇴: 내 계정과 내 기록·사진 정보가 지워짐 (연결된 표는 cascade).
-- 짝꿍이 남으면 다이어리는 덮이고 짝꿍은 읽기만 함. 아무도 안 남은 다이어리는 지움.
-- (사진 파일 자체는 앱이 my_photo_files() 목록을 받아 Storage API 로 먼저 지움. DB 에서는 직접 못 지움)
create or replace function public.my_photo_files()
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(name), '{}') from storage.objects
  where bucket_id = 'photos' and owner_id = auth.uid()::text;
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


-- 이 기기를 내 알림 기기로 등록. 같은 기기에 다른 사람이 로그인하면 그 사람 것으로 바뀜
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception '로그인이 필요해요';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end
$$;


-- ---------- 권한 (누가 무엇을 할 수 있나) ----------

-- 로그인 안 한 사람(anon)은 테이블에 아예 손 못 댐. 로그인한 사람도 TRUNCATE 등 위험 권한 제거
revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;

-- 커플·멤버·프로필의 생성·삭제는 정해진 길(위 함수, 가입 트리거)로만
revoke insert, delete on public.couples, public.couple_members, public.profiles from authenticated;
revoke update on public.couple_members from authenticated;
revoke all on public.couple_join_attempts from anon, authenticated;
revoke all on public.push_keys from anon, authenticated;
revoke all on public.anniversary_pushes from anon, authenticated;

-- 수정은 바꿔도 되는 칸만
revoke update on public.couples, public.profiles, public.entries, public.photos, public.push_subscriptions, public.albums from authenticated;
grant update (started_on, album_paper)     on public.couples            to authenticated;
grant update (nickname, hand_font)         on public.profiles           to authenticated;
grant update (content, mood)               on public.entries            to authenticated;
grant update (caption, entry_id, pos_x, pos_y, rot, size) on public.photos to authenticated;   -- taken_on 은 못 바꿈 (오늘로 올린 뒤 지난 빈 날로 옮겨 잠금을 피하지 못하게)
grant update (title, cover, sort, paper)   on public.albums             to authenticated;
revoke all on public.notebooks, public.memories from anon;
revoke truncate, trigger, references, update on public.notebooks, public.memories from authenticated;   -- 추억 노트·추억은 아직 고치기 없음
revoke delete on public.notebooks from authenticated;
revoke all on public.plans from anon;
revoke truncate, trigger, references, update on public.plans from authenticated;   -- 약속은 고치기 없음 (지우고 다시 적기)
grant update (p256dh, auth)                on public.push_subscriptions to authenticated;
revoke all on public.day_lines from anon, authenticated;
grant select on public.day_lines to authenticated;
revoke all on public.stickers from anon, authenticated;
grant select, delete on public.stickers to authenticated;
grant insert (id, couple_id, album_id, kind, pos_x, pos_y, rot, size), update (pos_x, pos_y, rot, size) on public.stickers to authenticated;   -- 붙인 사람·시간은 서버가 채움
grant insert (couple_id, line_date, body), update (body) on public.day_lines to authenticated;   -- 쓴 사람·시간은 서버가 채움, 날짜는 못 바꿈

-- 메시지는 읽기와 보내기만. 보낼 때는 커플·내용만 정할 수 있어서 보낸 사람·시간은 서버가 채움 (위조 불가)
revoke insert, update, delete on public.messages from authenticated;
grant insert (couple_id, body) on public.messages to authenticated;

-- 함수는 기본으로 누구나 부를 수 있으므로 필요한 것만 로그인한 사람에게 열어 줌
revoke execute on function public.create_couple()          from public, anon;
revoke execute on function public.join_couple(text)        from public, anon;
revoke execute on function public.my_couple_id()           from public, anon;
revoke execute on function public.delete_my_account()      from public, anon;
grant  execute on function public.delete_my_account()      to authenticated;
revoke execute on function public.my_photo_files()         from public, anon;
grant  execute on function public.my_photo_files()         to authenticated;
revoke execute on function public.agree_terms(int)         from public, anon;
grant  execute on function public.agree_terms(int)         to authenticated;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant  execute on function public.save_push_subscription(text, text, text) to authenticated;
grant  execute on function public.create_couple()          to authenticated;
grant  execute on function public.join_couple(text)        to authenticated;
grant  execute on function public.my_couple_id()           to authenticated;   -- RLS 규칙 안에서 쓰임
revoke execute on function public.my_couple_ids()          from public, anon;
grant  execute on function public.my_couple_ids()          to authenticated;   -- 마찬가지
revoke execute on function public.leave_couple()           from public, anon;
grant  execute on function public.leave_couple()           to authenticated;
revoke execute on function public.close_couple(uuid)       from public, anon, authenticated;   -- 위 두 함수 안에서만
revoke execute on function public.kst_today()              from public, anon;
grant  execute on function public.kst_today()              to authenticated;   -- RLS 규칙 안에서 쓰임
revoke execute on function public.my_line_on(uuid, date), public.partner_line_on(date), public.sealed_line_dates(date, date) from public, anon;
grant  execute on function public.my_line_on(uuid, date), public.partner_line_on(date), public.sealed_line_dates(date, date) to authenticated;
-- 트리거·기본값 전용 함수는 직접 못 부르게
revoke execute on function public.handle_new_user()        from public, anon, authenticated;
revoke execute on function public.touch_updated_at()       from public, anon, authenticated;
revoke execute on function public.entries_mood_today_only() from public, anon, authenticated;
revoke execute on function public.generate_invite_code()   from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;


-- ---------- 접근 규칙 (RLS) ----------

alter table public.profiles             enable row level security;
alter table public.couples              enable row level security;
alter table public.couple_members       enable row level security;
alter table public.entries              enable row level security;
alter table public.photos               enable row level security;
alter table public.push_subscriptions   enable row level security;
alter table public.albums               enable row level security;
alter table public.notebooks            enable row level security;
alter table public.memories             enable row level security;
alter table public.messages             enable row level security;
alter table public.plans                enable row level security;
alter table public.stickers             enable row level security;
alter table public.day_lines            enable row level security;
alter table public.couple_join_attempts enable row level security;   -- 규칙 없음 = 함수 말고는 아무도 못 봄
alter table public.push_keys            enable row level security;   -- 규칙 없음 = 서버 함수 말고는 아무도 못 봄
alter table public.anniversary_pushes   enable row level security;   -- 마찬가지

-- profiles: 나와 내 짝꿍 것만 보기, 내 것만 수정
create policy "profiles: 나와 짝꿍 보기" on public.profiles
  for select to authenticated
  using (id = auth.uid()
         or id in (select user_id from public.couple_members where couple_id = public.my_couple_id()));
create policy "profiles: 내 것 수정" on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- couples: 내 커플만 보기/수정 (사귄 날). 생성·연결은 위 함수로만.
create policy "couples: 내 커플 보기" on public.couples
  for select to authenticated using (id = any(public.my_couple_ids()));
create policy "couples: 내 커플 수정" on public.couples
  for update to authenticated
  using (id = public.my_couple_id()) with check (id = public.my_couple_id());

-- couple_members: 내 커플 구성원만 보기
create policy "members: 내 커플 보기" on public.couple_members
  for select to authenticated using (couple_id = any(public.my_couple_ids()));

-- entries: 둘 다 보기, 쓴 사람만 수정·삭제
create policy "entries: 커플이 보기" on public.entries
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "entries: 내가 쓰기" on public.entries
  for insert to authenticated
  with check (couple_id = public.my_couple_id() and author_id = auth.uid());
create policy "entries: 내 글 수정" on public.entries
  for update to authenticated
  using (author_id = auth.uid() and couple_id = public.my_couple_id())
  with check (author_id = auth.uid() and couple_id = public.my_couple_id());
create policy "entries: 내 글 삭제" on public.entries
  for delete to authenticated
  using (author_id = auth.uid() and couple_id = public.my_couple_id());

-- plans(약속): 둘이 같이 하는 약속이라 둘 다 보고 지움. 적을 때는 내 이름으로만
create policy "plans: 커플이 보기" on public.plans
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "plans: 내가 적기" on public.plans
  for insert to authenticated
  with check (couple_id = public.my_couple_id() and author_id = auth.uid());
create policy "plans: 커플이 지우기" on public.plans
  for delete to authenticated using (couple_id = public.my_couple_id());

-- day_lines(하루 한 줄): 짝꿍 글은 나도 쓴 날이나, 짝꿍이 넣은 지 24시간이 지난 뒤에만 보임
create policy "day_lines: 내 글, 열린 짝꿍 글" on public.day_lines
  for select to authenticated
  using (couple_id = any(public.my_couple_ids())
         and (author_id = auth.uid() or public.my_line_on(couple_id, line_date) or created_at <= now() - interval '24 hours'));
-- 새로 쓰는 건 한국 시간 어제부터 (해외 시차로 하루 앞까지). 짝꿍이 먼저 쓴 날에는 언제든 답할 수 있음
create policy "day_lines: 내가 쓰기" on public.day_lines
  for insert to authenticated
  with check (couple_id = public.my_couple_id() and author_id = auth.uid()
              and line_date <= public.kst_today() + 1
              and (line_date >= public.kst_today() - 1 or public.partner_line_on(line_date)));
-- 짝꿍이 없으면 읽을 사람이 없으니 24시간이 지나도 고칠 수 있음 (혼자 쓰는 사람의 어제 글)
create policy "day_lines: 열리기 전 내 글 고치기" on public.day_lines
  for update to authenticated
  using (author_id = auth.uid() and couple_id = public.my_couple_id() and not public.partner_line_on(line_date)
         and (created_at > now() - interval '24 hours'
              or not exists (select 1 from public.couple_members m where m.couple_id = day_lines.couple_id and m.user_id <> auth.uid())))
  with check (author_id = auth.uid() and couple_id = public.my_couple_id());

-- albums: 둘이 같이 쓰는 사진첩이라 둘 다 만들고 고치고 지움
create policy "albums: 커플이 보기" on public.albums
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "albums: 커플이 만들기" on public.albums
  for insert to authenticated
  with check (couple_id = public.my_couple_id() and created_by = auth.uid());
create policy "albums: 커플이 수정" on public.albums
  for update to authenticated
  using (couple_id = public.my_couple_id()) with check (couple_id = public.my_couple_id());
create policy "albums: 커플이 삭제" on public.albums
  for delete to authenticated using (couple_id = public.my_couple_id());

-- notebooks / memories: 노트는 둘이 만들고 봄. 추억은 쓴 사람만 지움
create policy "notebooks: 커플이 보기" on public.notebooks
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "notebooks: 커플이 만들기" on public.notebooks
  for insert to authenticated
  with check (couple_id = public.my_couple_id() and created_by = auth.uid());
create policy "memories: 커플이 보기" on public.memories
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "memories: 내가 쓰기" on public.memories
  for insert to authenticated
  with check (
    couple_id = public.my_couple_id() and author_id = auth.uid()
    and exists (select 1 from public.notebooks n where n.id = notebook_id and n.couple_id = public.my_couple_id())
    -- 사진은 우리 커플 폴더에 내가 올린 파일만 (탈퇴할 때 내 파일과 함께 지워지게)
    and not exists (
      select 1 from unnest(photos) as p(path)
      where not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'photos' and o.name = p.path and o.owner = auth.uid()
          and (storage.foldername(o.name))[1] = public.my_couple_id()::text))
  );
create policy "memories: 내 추억 지우기" on public.memories
  for delete to authenticated using (author_id = auth.uid() and couple_id = any(public.my_couple_ids()));

-- messages: 둘 다 보기, 보내기는 자기 이름으로만
create policy "messages: 커플이 보기" on public.messages
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "messages: 내가 보내기" on public.messages
  for insert to authenticated
  with check (couple_id = public.my_couple_id() and sender_id = auth.uid());

-- photos: 둘 다 보기, 올린 사람만 수정·삭제. 경로는 우리 커플 폴더만, 연결 기록·앨범도 우리 커플 것만
create policy "photos: 커플이 보기" on public.photos
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "photos: 내가 올리기" on public.photos
  for insert to authenticated
  with check (
    couple_id = public.my_couple_id() and uploader_id = auth.uid()
    and storage_path like public.my_couple_id()::text || '/%'
    and (entry_id is null or exists (select 1 from public.entries e where e.id = entry_id and e.couple_id = public.my_couple_id()))
    and (album_id is null or exists (select 1 from public.albums a where a.id = album_id and a.couple_id = public.my_couple_id()))
    -- 지난 날짜 중 빈 날에 캘린더 사진 붙이기는 막음 (유료 플랜용, 한국 시간 어제까지는 허용). 앨범 사진·이미 사진이 있는 날은 그대로
    and (album_id is not null or taken_on >= public.kst_today() - 1
         or exists (select 1 from public.photos p where p.couple_id = photos.couple_id and p.taken_on = photos.taken_on and p.album_id is null))
  );
create policy "photos: 내 사진 수정" on public.photos
  for update to authenticated
  using (uploader_id = auth.uid() and couple_id = public.my_couple_id())
  with check (
    uploader_id = auth.uid() and couple_id = public.my_couple_id()
    and (entry_id is null or exists (select 1 from public.entries e where e.id = entry_id and e.couple_id = public.my_couple_id()))
  );
create policy "photos: 내 사진 삭제" on public.photos
  for delete to authenticated
  using (uploader_id = auth.uid() and couple_id = any(public.my_couple_ids()));

-- stickers: 둘 다 보기, 붙인 사람만 옮기고 떼기. 우리 앨범에만
create policy "stickers: 커플이 보기" on public.stickers
  for select to authenticated using (couple_id = any(public.my_couple_ids()));
create policy "stickers: 내가 붙이기" on public.stickers
  for insert to authenticated
  with check (
    couple_id = public.my_couple_id() and author_id = auth.uid()
    and exists (select 1 from public.albums a where a.id = album_id and a.couple_id = public.my_couple_id())
  );
create policy "stickers: 내 것 옮기기" on public.stickers
  for update to authenticated
  using (author_id = auth.uid() and couple_id = public.my_couple_id())
  with check (author_id = auth.uid() and couple_id = public.my_couple_id());
create policy "stickers: 내 것 떼기" on public.stickers
  for delete to authenticated
  using (author_id = auth.uid() and couple_id = public.my_couple_id());

-- push_subscriptions: 내 기기만
create policy "push: 내 기기 보기" on public.push_subscriptions
  for select to authenticated using (user_id = auth.uid());
create policy "push: 내 기기 등록" on public.push_subscriptions
  for insert to authenticated with check (user_id = auth.uid());
create policy "push: 내 기기 수정" on public.push_subscriptions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "push: 내 기기 삭제" on public.push_subscriptions
  for delete to authenticated using (user_id = auth.uid());


-- ---------- 사진 저장소 (Storage) ----------
-- 비공개 버킷, 10MB 이하 이미지 파일만. 파일 경로 첫 폴더가 커플 id 인 것만 그 커플이 접근 가능.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "storage: 커플 사진 보기" on storage.objects
  for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = any(public.my_couple_ids()::text[]));
create policy "storage: 커플 사진 올리기" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_couple_id()::text);
create policy "storage: 내 사진 파일 삭제" on storage.objects   -- 파일 삭제는 올린 사람 본인만
  for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = any(public.my_couple_ids()::text[]) and owner = auth.uid());


-- ---------- 실시간 반영 (Realtime) ----------
-- 앱이 실시간으로 받는 건 대화(messages)뿐이라 그것만 켬. 새 행·수정은 위 RLS 규칙대로 같은 커플 것만 전달되지만,
-- 지운 행은 RLS가 안 걸려 id가 다른 사용자 구독에도 가고, 비로그인 구독엔 빈 알림이 감. 그래서 안 쓰는 표는 발행에서 뺌.
-- 이미 맞춰진 상태면 건너뛰므로 여러 번 실행해도 안전.

do $$
declare t text;
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
  foreach t in array array['couple_members', 'entries', 'photos'] loop   -- 예전에 등록했던 표
    if exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end
$$;

-- ---------- 기념일 알림 (매일 아침 8시) ----------
-- 매일 23:00 UTC = 한국 시간 아침 8시에 functions/notify-anniversary 를 부름. 기념일 당일과 6개월·3개월·1개월·2주·1주 전에 커플 두 사람 기기로 푸시를 보냄.
-- 키는 앱에도 들어 있는 공개 anon 키 (함수가 8시 전이면 건너뛰고, 같은 날은 한 번만 보냄). 같은 이름 잡은 덮어씀.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;   -- public 에 두면 보안 경고. 함수는 어디에 깔든 net 스키마에 생김
select cron.schedule(
  'anniversary-push-8am-kst',
  '0 23 * * *',
  $$select net.http_post(
      url := 'https://tzkygyodhfspoxoqoscn.supabase.co/functions/v1/notify-anniversary',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR6a3lneW9kaGZzcG94b3Fvc2NuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwNzU2NjUsImV4cCI6MjA5NjY1MTY2NX0.vPEoTqA8TgSvapUm48z2UNpMRDiv2Ww_dS97PiZOqfo'),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000)$$
);
