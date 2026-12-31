// 짝꿍 바꾸기: 덮인 다이어리를 서버가 지키는지 schema.sql 을 임시 DB(PGlite)에 올려 확인. 실제 DB 는 안 부름.
// 처음 한 번: npm i --no-save @electric-sql/pglite    실행: node --test tests/change-partner.test.mjs
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const need = createRequire(import.meta.url);
let PGlite, pgcrypto;
try { ({ PGlite } = need("@electric-sql/pglite")); ({ pgcrypto } = need("@electric-sql/pglite/contrib/pgcrypto")); } catch { /* 없으면 건너뜀 */ }
const opt = { skip: !PGlite && "@electric-sql/pglite 가 없음" };

// Supabase 가 미리 만들어 두는 것 중 schema.sql 이 쓰는 것만
const BASE = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema storage; create schema extensions; create schema cron;
create extension pgcrypto schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema public, auth, storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
create publication supabase_realtime;`;

export async function newDb(schema) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(BASE);
  await db.exec(schema.replace(/^create extension .*$/gm, ""));
  return db;
}
const schema = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");

let db;
const as = (uid, sql, params = []) => db.transaction(async (t) => {
  await t.exec("set local role authenticated");
  await t.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
  return (await t.query(sql, params)).rows;
});
const root = async (sql, params = []) => (await db.query(sql, params)).rows;
const user = async (name) => (await root("insert into auth.users (email, raw_user_meta_data) values ($1, jsonb_build_object('nickname', $2::text)) returning id", [name + "@t", name]))[0].id;
const denied = (p, re = /row-level security|permission denied/) => assert.rejects(p, re);
const count = async (uid, table, cid) => (await as(uid, `select count(*)::int n from ${table} where ${table === "couples" ? "id" : "couple_id"} = $1`, [cid]))[0].n;

const TABLES = ["entries", "plans", "day_lines", "albums", "notebooks", "memories", "messages", "photos", "stickers"];
const today = "(now() at time zone 'Asia/Seoul')::date";

async function connect(a, b) {
  const c = (await as(a, "select * from create_couple()"))[0];
  await as(b, "select * from join_couple($1)", [c.invite_code]);
  return c.id;
}
// 한 사람이 모든 종류를 하나씩 남김
async function fill(uid, cid) {
  const file = async (n) => { const p = `${cid}/${uid}-${n}.jpg`; await as(uid, "insert into storage.objects (bucket_id, name, owner, owner_id) values ('photos', $1, $2, $3)", [p, uid, uid]); return p; };
  await as(uid, `insert into entries (couple_id, entry_date, mood) values ($1, ${today}, 'heart:red')`, [cid]);
  await as(uid, `insert into plans (couple_id, plan_date, title) values ($1, ${today}, '영화')`, [cid]);
  await as(uid, `insert into day_lines (couple_id, line_date, body) values ($1, ${today}, '오늘도')`, [cid]);
  await as(uid, "insert into messages (couple_id, body) values ($1, '안녕')", [cid]);
  const album = (await as(uid, "insert into albums (couple_id, title) values ($1, '봄') returning id", [cid]))[0].id;
  const note = (await as(uid, "insert into notebooks (couple_id, title) values ($1, '여행') returning id", [cid]))[0].id;
  await as(uid, "insert into photos (couple_id, storage_path, album_id) values ($1, $2, $3)", [cid, await file("p"), album]);
  await as(uid, "insert into memories (couple_id, notebook_id, photos) values ($1, $2, array[$3])", [cid, note, await file("m")]);
  await as(uid, "insert into stickers (couple_id, album_id, kind, pos_x, pos_y) values ($1, $2, 'heart', .5, .5)", [cid, album]);
  return { album, note };
}
// 덮인 다이어리에 할 수 있는 모든 쓰기 → 하나도 안 돼야 함
async function readOnly(uid, cid, { album, note }) {
  await denied(as(uid, `insert into entries (couple_id, entry_date) values ($1, ${today} - 1)`, [cid]));
  await denied(as(uid, `insert into plans (couple_id, plan_date, title) values ($1, ${today}, 'x')`, [cid]));
  await denied(as(uid, `insert into day_lines (couple_id, line_date, body) values ($1, ${today} - 1, 'x')`, [cid]));
  await denied(as(uid, "insert into messages (couple_id, body) values ($1, 'x')", [cid]));
  await denied(as(uid, "insert into albums (couple_id, title) values ($1, 'x')", [cid]));
  await denied(as(uid, "insert into notebooks (couple_id, title) values ($1, 'x')", [cid]));
  await denied(as(uid, "insert into photos (couple_id, storage_path, album_id) values ($1, $2, $3)", [cid, `${cid}/new.jpg`, album]));
  await denied(as(uid, "insert into memories (couple_id, notebook_id, photos) values ($1, $2, array[$3])", [cid, note, `${cid}/${uid}-m.jpg`]));
  await denied(as(uid, "insert into stickers (couple_id, album_id, kind, pos_x, pos_y) values ($1, $2, 'star', .5, .5)", [cid, album]));
  await denied(as(uid, "insert into storage.objects (bucket_id, name, owner, owner_id) values ('photos', $1, $2, $3)", [`${cid}/new.jpg`, uid, uid]));
  for (const sql of [
    "update couples set started_on = '2020-01-01' where id = $1", "update couples set album_paper = 'grid' where id = $1",
    "update entries set mood = 'star:blue' where couple_id = $1", "update day_lines set body = 'x' where couple_id = $1",
    "update albums set title = 'x' where couple_id = $1", "update photos set size = 2 where couple_id = $1", "update stickers set size = 2 where couple_id = $1",
    "delete from entries where couple_id = $1", "delete from plans where couple_id = $1", "delete from albums where couple_id = $1", "delete from stickers where couple_id = $1",
  ]) assert.deepEqual(await as(uid, sql + " returning 1", [cid]), [], sql);
  await denied(as(uid, "update couple_members set closed_at = null where couple_id = $1", [cid]));
  await denied(as(uid, "update couples set closed_by = null where id = $1", [cid]));
}

before(async () => { if (PGlite) db = await newDb(schema); });

test("짝꿍을 바꾸면 둘 다 읽기만, 새 짝꿍은 예전 것을 못 봄", opt, async () => {
  const [a, b, c, x] = [await user("하나"), await user("두리"), await user("세나"), await user("남")];
  const old = await connect(a, b), ids = await fill(a, old), idsB = await fill(b, old);
  await as(x, "select create_couple()");
  assert.deepEqual(await count(x, "entries", old), 0);

  await as(a, "select leave_couple()");
  await as(a, "select leave_couple()");   // 두 번 눌러도, 상대가 뒤늦게 눌러도 조용히 끝남
  await as(b, "select leave_couple()");
  assert.equal((await root("select closed_by from couples where id = $1", [old]))[0].closed_by, a);
  for (const u of [a, b]) {
    assert.equal((await as(u, "select my_couple_id() id"))[0].id, null);
    for (const t of [...TABLES, "couples", "couple_members"]) assert.ok(await count(u, t, old) > 0, t + " 가 보여야 함");
    assert.equal((await as(u, "select count(*)::int n from storage.objects where name like $1", [old + "/%"]))[0].n, 4);
  }
  await readOnly(a, old, ids); await readOnly(b, old, idsB);

  const now = await connect(a, c);
  await fill(a, now); await fill(c, now);
  assert.equal((await as(a, "select my_couple_id() id"))[0].id, now);
  for (const t of [...TABLES, "couples", "couple_members"]) {
    assert.equal(await count(c, t, old), 0, "새 짝꿍에게 보이면 안 됨: " + t);
    assert.equal(await count(b, t, now), 0, "예전 짝꿍에게 보이면 안 됨: " + t);
    assert.equal(await count(x, t, old), 0, "남에게 보이면 안 됨: " + t);
  }
  assert.deepEqual(await as(c, "select 1 from storage.objects where name like $1", [old + "/%"]), []);
  assert.deepEqual(await as(b, "select 1 from storage.objects where name like $1", [now + "/%"]), []);
  await readOnly(a, old, ids);   // 새 다이어리가 생겨도 예전 것은 그대로 잠김

  // 이름은 덮일 때 것으로 남고, 그 뒤에 바꾼 별명은 서로 모름
  await as(a, "update profiles set nickname = '새이름' where id = $1", [a]);
  assert.deepEqual(await as(b, "select nickname from couple_members where couple_id = $1 order by nickname", [old]), [{ nickname: "두리" }, { nickname: "하나" }]);
  assert.deepEqual(await as(b, "select 1 from profiles where id = $1", [a]), []);
  assert.equal((await as(c, "select nickname from profiles where id = $1", [a]))[0].nickname, "새이름");

  // 예전 다이어리의 내 사진·내 추억·내 파일만 지울 수 있음
  assert.equal((await as(a, "delete from photos where couple_id = $1 returning uploader_id", [old])).every((r) => r.uploader_id === a), true);
  assert.equal((await as(a, "delete from memories where couple_id = $1 returning 1", [old])).length, 1);
  assert.equal((await as(a, "delete from storage.objects where name like $1 returning 1", [old + "/%"])).length, 2);
  assert.equal(await count(b, "photos", old), 1); assert.equal(await count(b, "memories", old), 1);
  assert.equal(await count(a, "photos", now), 2);
});

test("봉한 한 줄은 덮인 뒤에도 약속대로만 열림", opt, async () => {
  const [a, b] = [await user("가"), await user("나")], cid = await connect(a, b);
  await as(b, `insert into day_lines (couple_id, line_date, body) values ($1, ${today}, '비밀')`, [cid]);
  await as(b, `insert into day_lines (couple_id, line_date, body) values ($1, ${today} - 1, '어제')`, [cid]);
  await as(a, `insert into day_lines (couple_id, line_date, body) values ($1, ${today} - 1, '나도')`, [cid]);
  await as(a, "select leave_couple()");
  const seen = async () => (await as(a, "select body from day_lines where couple_id = $1 order by body", [cid])).map((r) => r.body);
  assert.deepEqual(await seen(), ["나도", "어제"]);
  await root("update day_lines set created_at = now() - interval '25 hours' where couple_id = $1", [cid]);
  assert.deepEqual(await seen(), ["나도", "비밀", "어제"]);
});

test("짝꿍이 탈퇴하면 남은 사람 것은 읽기만, 새 초대 코드는 없음", opt, async () => {
  const [a, b] = [await user("다"), await user("라")], cid = await connect(a, b), ids = await fill(a, cid); await fill(b, cid);
  await denied(as(b, "select delete_my_account()"), /사진 파일/);
  assert.equal((await as(a, "select my_couple_id() id"))[0].id, cid, "실패한 탈퇴는 아무것도 안 바꿈");
  await as(b, "delete from storage.objects where owner = $1", [b]);
  await as(b, "select delete_my_account()");
  const c = (await root("select invite_code, closed_by from couples where id = $1", [cid]))[0];
  assert.deepEqual(c, { invite_code: null, closed_by: null });
  assert.equal((await as(a, "select my_couple_id() id"))[0].id, null);
  for (const t of ["entries", "plans", "day_lines", "memories", "messages", "photos", "stickers"]) assert.equal(await count(a, t, cid), 1, t);
  await readOnly(a, cid, ids);
  await as(a, "select create_couple()");
});

test("다이어리를 바꾼 뒤 탈퇴: 두 다이어리에서 내 것만 지워지고, 빈 다이어리는 사라짐", opt, async () => {
  const [a, b, c] = [await user("마"), await user("바"), await user("사")];
  const old = await connect(a, b); await fill(a, old); await fill(b, old); await as(b, "select leave_couple()");
  const now = await connect(a, c); await fill(a, now); await fill(c, now);
  assert.equal((await as(a, "select my_photo_files() f"))[0].f.length, 4, "두 다이어리의 내 파일이 다 나와야 함");
  await as(a, "delete from storage.objects where owner = $1", [a]);
  await as(a, "select delete_my_account()");
  assert.equal(await count(b, "photos", old), 1); assert.equal(await count(c, "photos", now), 1);
  assert.equal((await as(c, "select my_couple_id() id"))[0].id, null, "지금 다이어리도 덮임");
  for (const u of [b, c]) { await as(u, "delete from storage.objects where owner = $1", [u]); await as(u, "select delete_my_account()"); }
  assert.deepEqual(await root("select 1 from couples where id in ($1, $2)", [old, now]), []);
});

test("짝꿍이 없으면 바꿀 수 없고, 지금 다이어리는 한 권뿐", opt, async () => {
  const [a, b] = [await user("아"), await user("자")];
  await as(a, "select leave_couple()");
  const c = (await as(a, "select * from create_couple()"))[0];
  await denied(as(a, "select leave_couple()"), /연결된 짝꿍이 없어요/);
  await denied(as(a, "select create_couple()"), /이미 커플/);
  await as(b, "select join_couple($1)", [c.invite_code]);
  await denied(as(b, "select create_couple()"), /이미 커플/);
  await denied(root("insert into couple_members (couple_id, user_id) select id, $1 from couples where id <> $2 limit 1", [a, c.id]), /unique/);
  await denied(as(a, "select close_couple($1)", [c.id]));
  await denied(db.transaction(async (t) => { await t.exec("set local role anon"); await t.query("select leave_couple()"); }));
});
