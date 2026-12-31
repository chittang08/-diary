// 기념일 알림 시험. 실행: node --test tests/anniversary.test.mjs   (Node 22.18 이상, 설치할 것 없음)
// 진짜 서버·DB·폰은 안 건드림: 서버 함수 파일을 가짜 DB 와 가짜 푸시로 돌림.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { registerHooks } from "node:module";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

// ---------- 정답지: 앱 코드를 안 쓰고 달력을 하루씩 넘기며 직접 셈 ----------
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const mdays = (y, m) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const key = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const split = (k) => k.split("-").map(Number);
function nextDay(k) { let [y, m, d] = split(k); if (++d > mdays(y, m)) { d = 1; if (++m > 12) { m = 1; y++; } } return key(y, m, d); }
function prevDay(k) { let [y, m, d] = split(k); if (--d < 1) { if (--m < 1) { m = 12; y--; } d = mdays(y, m); } return key(y, m, d); }
const back = (k, n) => { while (n--) k = prevDay(k); return k; };
function backMonths(k, n) { let [y, m, d] = split(k); while (n--) if (--m < 1) { m = 12; y--; } return key(y, m, Math.min(d, mdays(y, m))); }
const BEFORE = { "": (k) => k, "일주일": (k) => back(k, 7), "2주": (k) => back(k, 14), "한 달": (k) => backMonths(k, 1), "3개월": (k) => backMonths(k, 3), "6개월": (k) => backMonths(k, 6) };
// 시작한 날부터 years 년 동안의 기념일 { 날짜: 이름 }
function anniversaries(start, years) {
  const out = {}, [sy, sm, sd] = split(start);
  let k = start, n = 1;
  while (split(k)[0] <= sy + years) {
    const [y, m, d] = split(k), names = [];
    if ((n <= 1000 && n % 100 === 0) || n % 1000 === 0) names.push(n + "일");
    if (y > sy && m === sm && d === Math.min(sd, mdays(y, m))) names.push(y - sy + "주년");
    if (names.length) out[k] = names.join("·");
    k = nextDay(k); n++;
  }
  return out;
}
// { 알림 오는 날: [{label,date,before}, …가까운 순] }
function answers(start, years) {
  const out = {};
  for (const [date, label] of Object.entries(anniversaries(start, years + 1)))
    for (const [before, f] of Object.entries(BEFORE)) {
      const day = f(date);
      if (day >= start) (out[day] ??= []).push({ label, date, before });
    }
  return out;
}
const everyDay = (from, n) => { const a = []; for (let k = from; n--; k = nextDay(k)) a.push(k); return a; };

// ---------- 시험할 코드 불러오기 ----------
const server = await import("../supabase/functions/notify-anniversary/reminders.ts");
// index.html 의 기념일 부분만 떼어 냄
function desktop(extra = {}) {
  const html = read("index.html"), a = html.indexOf("// ===== D+N일 · 기념일 ====="), b = html.indexOf("function ddayFmt(");
  assert.ok(a > 0 && b > a, "index.html 의 기념일 부분을 못 찾음");
  const ctx = vm.createContext({ console, ...extra });
  vm.runInContext(html.slice(a, b), ctx);
  return ctx;
}
const app = desktop();
const plain = (x) => JSON.parse(JSON.stringify(x));   // vm 안의 배열과 비교할 수 있게

// ---------- 날짜 규칙 ----------
test("2026.12.30 에 시작한 커플의 1주년: 여섯 번의 날짜와 글", () => {
  const want = {
    "2027-06-30": ["우리 1주년까지 6개월 ♥", "12월 30일 목요일이에요. 그날 뭐 할지 천천히 얘기해 봐요."],
    "2027-09-30": ["우리 1주년까지 3개월 ♥", "12월 30일 목요일이에요. 가고 싶은 곳을 같이 골라 봐요."],
    "2027-11-30": ["우리 1주년까지 한 달 ♥", "12월 30일 목요일이에요. 달력에 약속을 미리 적어 둬요."],
    "2027-12-16": ["우리 1주년까지 2주 ♥", "12월 30일 목요일이에요. 선물이나 편지를 준비하기 좋은 때예요."],
    "2027-12-23": ["일주일 뒤면 우리 1주년 ♥", "다음 주 목요일, 12월 30일이에요. 그날 약속은 정했나요?"],
    "2027-12-30": ["오늘은 우리 1주년 ♥", "2026.12.30부터 함께한 지 1주년이 됐어요. 오늘을 다이어리에 남겨 봐요."],
  };
  for (const [day, [title, body]] of Object.entries(want))
    assert.deepEqual(server.annivMessage("2026-12-30", server.annivReminders("2026-12-30", day)), { title, body, tag: "anniv-2027-12-30" });
});

test("월말: 5월 31일 기념일의 3개월 전은 2월 마지막 날, 하루에 한 번만", () => {
  const days = (start, date) => everyDay(start, 900).filter((k) => server.annivReminders(start, k).some((r) => r.date === date));
  assert.deepEqual(days("2026-05-31", "2027-05-31"), ["2026-11-30", "2027-02-28", "2027-04-30", "2027-05-17", "2027-05-24", "2027-05-31"]);
  assert.deepEqual(days("2027-05-31", "2028-05-31"), ["2027-11-30", "2028-02-29", "2028-04-30", "2028-05-17", "2028-05-24", "2028-05-31"]);
  // 2월 29일에 시작: 평년 1주년은 2월 28일, 4주년은 29일
  assert.deepEqual(days("2024-02-29", "2025-02-28"), ["2024-08-28", "2024-11-28", "2025-01-28", "2025-02-14", "2025-02-21", "2025-02-28"]);
  assert.deepEqual(server.annivReminders("2024-02-29", "2027-08-29"), [{ label: "4주년", date: "2028-02-29", before: "6개월" }]);
});

test("시작 전인 날에는 아무것도 안 보냄 (시작한 날이 미래)", () => {
  for (const k of everyDay("2026-10-01", 91)) assert.deepEqual(server.annivReminders("2026-12-31", k), []);
});

test("겹친 날: 이름·날짜·남은 기간이 자기 짝끼리", () => {
  assert.deepEqual(server.annivMessage("2026-12-30", server.annivReminders("2026-12-30", "2028-12-16")), {
    title: "우리 2주년까지 2주 ♥",
    body: "12월 30일 토요일이에요. 선물이나 편지를 준비하기 좋은 때예요. 900일(6월 16일)도 6개월 남았어요.",
    tag: "anniv-2028-12-30",
  });
  assert.deepEqual(server.annivMessage("2024-02-29", server.annivReminders("2024-02-29", "2026-01-28")), {
    title: "오늘은 우리 700일 ♥",
    body: "2024.02.29부터 함께한 지 700일이 됐어요. 오늘을 다이어리에 남겨 봐요. 2주년(2월 28일)도 한 달 남았어요.",
    tag: "anniv-2026-01-28",
  });
});

const same = (got, want, where) => assert.equal(JSON.stringify(got), JSON.stringify(want || []), where);
test("4년 치 시작일 전부 × 첫 3년 매일: 서버가 정답지와 같음", () => {
  for (const start of everyDay("2023-01-01", 1461)) {
    const want = answers(start, 3);
    for (const day of everyDay(start, 1096)) same(server.annivReminders(start, day), want[day], `${start} → ${day}`);
  }
});
test("윤년 한 해의 시작일 전부 × 알림 오는 날과 월말: 컴퓨터용이 정답지와 같음", () => {
  for (const start of everyDay("2024-01-01", 366)) {
    const want = answers(start, 2);
    for (const day of everyDay(start, 731)) if (want[day] || (split(start)[2] > 27 && split(day)[2] > 27)) same(app.annivReminders(start, day), want[day], `${start} → ${day}`);
  }
});

test("오래된 커플: 20년까지 서버와 컴퓨터용이 정답지와 같음", () => {
  for (const start of ["2010-01-01", "2012-02-29", "2015-08-31", "2018-12-31"]) {
    const want = answers(start, 20);
    for (const day of everyDay(start, 7300)) {
      same(server.annivReminders(start, day), want[day], `서버 ${start} → ${day}`);
      if (want[day] || split(day)[2] > 27) same(app.annivReminders(start, day), want[day], `컴퓨터용 ${start} → ${day}`);
    }
  }
});

// 알림 글만 보고 거꾸로 풀어서 맞는지 봄: 받는 사람이 읽는 그대로
test("모든 알림 글: 적힌 이름이 정말 적힌 날짜의 기념일이고, 남은 기간도 맞음", () => {
  const dow = (k) => "일월화수목금토"[new Date(k + "T00:00:00Z").getUTCDay()];
  let read = 0;
  for (const start of everyDay("2023-01-01", 1461).filter((_, i) => i % 10 === 0)) {
    const byDate = anniversaries(start, 5), want = answers(start, 4);
    for (const day of Object.keys(want).filter((k) => k <= backMonths(key(split(start)[0] + 4, 12, 31), 0))) {
      const m = server.annivMessage(start, server.annivReminders(start, day));
      assert.deepEqual(plain(app.annivMessage(start, app.annivReminders(start, day))), m, `글이 다름 ${start} → ${day}`);
      const full = (md) => { const [, mo, d] = md.match(/(\d+)월 (\d+)일/).map(Number); const [y] = split(day); const k = key(y, mo, d); return k >= day ? k : key(y + 1, mo, d); };
      const check = (label, date, before) => { assert.equal(byDate[date], label, `${start} → ${day}: ${m.title} / ${m.body}`); assert.equal(BEFORE[before](date), day, `${start} → ${day}: ${m.title} / ${m.body}`); read++; };
      let t;
      if ((t = m.title.match(/^오늘은 우리 (.+) ♥$/))) { check(t[1], day, ""); assert.equal(m.tag, "anniv-" + day); assert.ok(m.body.startsWith(`${start.replace(/-/g, ".")}부터 함께한 지 ${t[1]}이 됐어요. 오늘을 다이어리에 남겨 봐요.`)); }
      else {
        const week = m.title.match(/^일주일 뒤면 우리 (.+) ♥$/); t = week || m.title.match(/^우리 (.+)까지 (.+) ♥$/); assert.ok(t, m.title);
        const w = m.body.match(week ? /^다음 주 (.)요일, (\d+월 \d+일)이에요\./ : /^(\d+월 \d+일) (.)요일이에요\./); assert.ok(w, m.body);
        const date = full(week ? w[2] : w[1]);
        check(t[1], date, week ? "일주일" : t[2]); assert.equal(week ? w[1] : w[2], dow(date)); assert.equal(m.tag, "anniv-" + date);
      }
      const rest = [...m.body.matchAll(/ (\S+)\((\d+월 \d+일)\)도 (일주일|2주|한 달|3개월|6개월) 남았어요\./g)];
      assert.equal(rest.length, want[day].length - 1);
      for (const r of rest) check(r[1], full(r[2]), r[3]);
    }
  }
  assert.ok(read > 10000, "읽은 알림이 너무 적음: " + read);
});

test("바탕화면 위젯의 ♥ 표시와 당일 알림이 같은 날 같은 이름", () => {
  const w = read("widget.html"), a = w.indexOf("function dayMs("), b = w.indexOf("// ----- 불러오기");
  assert.ok(a > 0 && b > a);
  const ctx = vm.createContext({}); vm.runInContext(w.slice(a, b), ctx);
  for (const start of ["2023-01-01", "2024-02-29", "2025-05-31", "2026-12-30"])
    for (const day of everyDay(start, 2200)) {
      const today = server.annivReminders(start, day).filter((r) => !r.before).map((r) => r.label)[0] ?? null;
      assert.equal(ctx.milestone(start, day), today, `${start} → ${day}`);
    }
});

// ---------- 서버 함수 (진짜 index.ts + 가짜 DB·푸시) ----------
const fake = (globalThis.__fake = { db: null, pushes: [], fail: {}, dbError: {} });
class Query {
  constructor(table) { this.t = table; this.f = []; this.op = "select"; }
  select() { return this; }
  not(c) { this.f.push((r) => r[c] !== null); return this; }
  eq(c, v) { this.f.push((r) => r[c] === v); return this; }
  neq(c, v) { this.f.push((r) => r[c] !== v); return this; }
  is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this; }
  in(c, v) { this.f.push((r) => v.includes(r[c])); return this; }
  maybeSingle() { this.one = true; return this; }
  upsert(row) { this.op = "upsert"; this.row = row; return this; }
  delete() { this.op = "delete"; return this; }
  then(ok, no) {
    return Promise.resolve().then(() => {
      if (fake.dbError[this.t]) return { data: null, error: new Error("DB 오류") };
      const rows = fake.db[this.t];
      if (this.op === "upsert") {
        if (rows.some((r) => r.couple_id === this.row.couple_id && r.day === this.row.day)) return { data: [], error: null };
        rows.push(this.row); return { data: [this.row], error: null };
      }
      const hit = rows.filter((r) => this.f.every((g) => g(r)));
      if (this.op === "delete") { fake.db[this.t] = rows.filter((r) => !hit.includes(r)); return { data: null, error: null }; }
      return { data: this.one ? hit[0] || null : hit, error: null };
    }).then(ok, no);
  }
}
fake.client = { from: (t) => new Query(t), auth: { getUser: async (id) => ({ data: { user: { id } } }) } };   // 시험에서는 토큰 = 사용자 id
fake.send = async (sub, payload, opts) => {
  if (fake.fail[sub.endpoint]) throw Object.assign(new Error("push"), { statusCode: fake.fail[sub.endpoint] });
  fake.pushes.push({ to: sub.endpoint, ...JSON.parse(payload), ttl: opts.TTL });
};
registerHooks({
  resolve(s, c, next) { return s.startsWith("npm:") ? { url: "fake:" + s, shortCircuit: true } : next(s, c); },
  load(u, c, next) {
    if (!u.startsWith("fake:")) return next(u, c);
    const source = u.includes("supabase") ? "export const createClient=()=>globalThis.__fake.client;"
      : "export default {sendNotification:(...a)=>globalThis.__fake.send(...a)};";
    return { format: "module", source, shortCircuit: true };
  },
});
globalThis.Deno = { env: { get: () => "시험" }, serve: (h) => { fake.handler = h; } };
await import("../supabase/functions/notify-message/index.ts"); const notifyMessage = fake.handler;
await import("../supabase/functions/notify-anniversary/index.ts");

const GCM = "https://fcm.googleapis.com/";
function couple(id, started_on, users) {
  fake.db.couples.push({ id, started_on });
  for (const u of users) { fake.db.couple_members.push({ couple_id: id, user_id: u }); fake.db.push_subscriptions.push({ id: "s-" + u, user_id: u, endpoint: GCM + u, p256dh: "p", auth: "a" }); }
}
function reset() {
  fake.db = { couples: [], couple_members: [], push_subscriptions: [], anniversary_pushes: [], push_keys: [{ public_key: "p", private_key: "q" }] };
  fake.pushes = []; fake.fail = {}; fake.dbError = {};
}
async function runAt(iso) {
  mock.timers.enable({ apis: ["Date"], now: new Date(iso) });
  try { const r = await fake.handler(); return { status: r.status, ...(await r.json()) }; } finally { mock.timers.reset(); }
}

test("서버: 커플마다 자기 기념일만 두 사람에게 감", async () => {
  reset();
  couple("A", "2026-12-30", ["a1", "a2"]);   // 2027-06-30 = 1주년 6개월 전
  couple("B", "2024-07-07", ["b1", "b2"]);   // 2027-06-30 = 3주년 일주일 전
  couple("C", "2027-06-10", ["c1", "c2"]);   // 아무것도 없는 날
  couple("D", null, ["d1", "d2"]);           // 시작한 날을 안 정함
  await runAt("2027-06-29T23:00:00.2Z");     // 한국 시간 6월 30일 아침 8시
  assert.deepEqual(fake.pushes.map((p) => [p.to.slice(GCM.length), p.title]).sort(), [
    ["a1", "우리 1주년까지 6개월 ♥"], ["a2", "우리 1주년까지 6개월 ♥"], ["b1", "일주일 뒤면 우리 3주년 ♥"], ["b2", "일주일 뒤면 우리 3주년 ♥"]]);
  assert.deepEqual(fake.db.anniversary_pushes.map((r) => r.couple_id + r.day), ["A2027-06-30", "B2027-06-30"]);
});

test("서버: 같은 날 두 번 불려도 한 번만, 8시 전에는 안 보냄, 자정 전후는 한국 날짜로", async () => {
  reset(); couple("A", "2026-12-30", ["a1", "a2"]);
  await runAt("2027-06-29T22:59:59Z"); assert.equal(fake.pushes.length, 0);   // 한국 6/30 07:59
  await runAt("2027-06-29T14:59:59Z"); assert.equal(fake.pushes.length, 0);   // 한국 6/29 23:59 → 6월 29일은 없는 날
  await runAt("2027-06-29T23:00:00Z"); assert.equal(fake.pushes.length, 2);
  await runAt("2027-06-29T23:00:01Z"); await runAt("2027-06-30T14:59:59Z"); assert.equal(fake.pushes.length, 2);
  await runAt("2027-06-30T23:00:00Z"); assert.equal(fake.pushes.length, 2);   // 다음 날
});

test("서버: 혼자 남은 다이어리에는 당일만", async () => {
  reset(); couple("A", "2026-12-30", ["a1"]);
  await runAt("2027-12-22T23:00:00Z"); assert.equal(fake.pushes.length, 0); assert.equal(fake.db.anniversary_pushes.length, 0);
  await runAt("2027-12-29T23:00:00Z"); assert.deepEqual(fake.pushes.map((p) => p.title), ["오늘은 우리 1주년 ♥"]);
  reset(); couple("B", "2024-02-29", ["b1"]);   // 당일 + 다른 기념일 한 달 전이 겹친 날: 당일 글만
  await runAt("2026-01-27T23:00:00Z"); assert.equal(fake.pushes[0].body, "2024.02.29부터 함께한 지 700일이 됐어요. 오늘을 다이어리에 남겨 봐요.");
});

test("서버: 시작한 날을 바꾸면 다음 아침부터 새 날짜로만", async () => {
  reset(); couple("A", "2026-12-30", ["a1", "a2"]);
  await runAt("2027-12-15T23:00:00Z"); assert.equal(fake.pushes[0].title, "우리 1주년까지 2주 ♥");
  fake.db.couples[0].started_on = "2026-12-25"; fake.pushes = [];
  for (const d of everyDay("2027-12-16", 20)) await runAt(d + "T23:00:00Z");
  assert.deepEqual([...new Set(fake.pushes.map((p) => p.title + p.tag))], ["일주일 뒤면 우리 1주년 ♥anniv-2027-12-25", "오늘은 우리 1주년 ♥anniv-2027-12-25", "우리 400일까지 한 달 ♥anniv-2028-01-28"]);   // 400일도 새 날짜(12월 25일)에서 셈
});

test("서버: 짝꿍을 못 불러오면 혼자인 걸로 알지 않고 건너뜀, 끊긴 기기는 지움", async () => {
  mock.method(console, "error", () => {});
  reset(); couple("A", "2026-12-30", ["a1", "a2"]); fake.dbError.couple_members = true;
  await runAt("2027-12-29T23:00:00Z"); assert.equal(fake.pushes.length, 0); assert.equal(fake.db.anniversary_pushes.length, 0);
  fake.dbError = {}; fake.fail[GCM + "a1"] = 410;
  await runAt("2027-12-29T23:05:00Z"); assert.deepEqual(fake.pushes.map((p) => p.to), [GCM + "a2"]);
  assert.deepEqual(fake.db.push_subscriptions.map((s) => s.user_id), ["a2"]);
  mock.restoreAll();
});

test("서버: 당일 알림 글은 예전 함수와 한 글자도 안 다름", async () => {
  for (const [start, day, label] of [["2026-12-30", "2027-04-08", "100일"], ["2026-12-30", "2027-12-30", "1주년"], ["2024-02-29", "2025-02-28", "1주년"], ["2020-01-01", "2022-09-26", "1000일"]]) {
    reset(); couple("A", start, ["a1", "a2"]); await runAt(prevDay(day) + "T23:00:00Z");
    assert.deepEqual(fake.pushes[0], { to: GCM + "a1", title: `오늘은 우리 ${label} ♥`, body: `${start.replace(/-/g, ".")}부터 함께한 지 ${label}이 됐어요. 오늘을 다이어리에 남겨 봐요.`, tag: "anniv-" + day, ttl: 43200 });
  }
});

// ---------- 컴퓨터용 프로그램 ----------
function pc(start, { partner = {}, solo = false } = {}) {
  const shown = [], store = {}, clock = { now: 0, timer: null }, onServer = { started_on: start };   // onServer: 서버에 있는 시작한 날
  const q = { select: () => q, eq: () => q, maybeSingle: async () => (onServer.down ? { data: null, error: new Error("끊김") } : { data: { started_on: onServer.started_on }, error: null }) };
  class FakeDate extends Date { constructor(...a) { a.length ? super(...a) : super(clock.now); } static now() { return clock.now; } }
  class Notification { constructor(title, o) { shown.push({ title, body: o.body, tag: o.tag }); } }
  const ctx = desktop({ Date: FakeDate, Notification, IS_FLOAT: true, me: { id: "나" }, home: { couple: { id: "A", started_on: start }, partner }, sb: { from: () => q }, isSolo: () => solo,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, clearTimeout: () => {}, setTimeout: (f, ms) => { clock.timer = ms; clock.fire = f; } });
  ctx.window = { focus() {}, Notification };
  return { shown, clock, onServer, async wake(iso) { clock.now = Date.parse(iso); await clock.fire(); }, at(iso) { clock.now = Date.parse(iso); ctx.annivCheck(); } };
}
test("컴퓨터용: 8시에 폰과 같은 글을 하루 한 번", () => {
  const p = pc("2026-12-30");
  p.at("2027-06-29T22:30:00Z"); assert.equal(p.shown.length, 0); assert.equal(p.clock.timer, 30 * 60e3 + 1000);   // 7시 반 → 8시까지 기다림
  p.at("2027-06-29T23:00:01Z"); p.at("2027-06-30T09:00:00Z");
  assert.deepEqual(p.shown, [{ title: "우리 1주년까지 6개월 ♥", body: "12월 30일 목요일이에요. 그날 뭐 할지 천천히 얘기해 봐요.", tag: "anniv-2027-12-30" }]);
  p.at("2027-07-01T00:00:00Z"); assert.equal(p.shown.length, 1);
});
test("컴퓨터용: 짝꿍이 없으면 당일만, 혼자 쓰는 다이어리는 없음", () => {
  const p = pc("2026-12-30", { partner: null });
  p.at("2027-12-23T00:00:00Z"); assert.equal(p.shown.length, 0);
  p.at("2027-12-30T00:00:00Z"); assert.deepEqual(p.shown.map((s) => s.title), ["오늘은 우리 1주년 ♥"]);
  const s = pc("2026-12-30", { solo: true }); s.at("2027-12-30T00:00:00Z"); assert.equal(s.shown.length, 0);
});

test("컴퓨터용: 며칠 켜 둔 사이 짝꿍이 시작한 날을 바꿨으면 8시에 새 날짜로", async () => {
  const p = pc("2026-12-30");
  p.at("2027-12-20T01:00:00Z");
  p.onServer.started_on = "2026-12-25";                                   // 짝꿍이 폰에서 바꿈. 이 컴퓨터는 아직 모름
  await p.wake("2027-12-22T23:00:01Z"); assert.equal(p.shown.length, 0);   // 옛 날짜로는 1주년 일주일 전
  await p.wake("2027-12-24T23:00:01Z"); assert.deepEqual(p.shown.map((s) => s.title), ["오늘은 우리 1주년 ♥"]);
  const off = pc("2026-12-30"); off.at("2027-12-20T01:00:00Z"); off.onServer.down = true;   // 인터넷이 끊겼으면 알던 날짜로
  await off.wake("2027-12-22T23:00:01Z"); assert.deepEqual(off.shown.map((s) => s.title), ["일주일 뒤면 우리 1주년 ♥"]);
});

// ---------- 폰이 알림을 띄우는 부분 (sw.js) ----------
test("폰: 안 읽은 다른 기념일 알림은 그대로 남고, 같은 기념일 것만 새 걸로 바뀜", async () => {
  const on = {}, tray = new Map();
  const self = { addEventListener: (n, f) => { on[n] = f; }, skipWaiting() {}, clients: { matchAll: async () => [] },
    registration: { showNotification: async (t, o) => { tray.set(o.tag, t); } } };
  vm.runInNewContext(read("sw.js"), { self, navigator: { userAgent: "Chrome Android" } });
  reset(); couple("A", "2026-12-30", ["a1", "a2"]);
  // 300일 한 달 전(9/25) → 1주년 3개월 전(9/30) → 300일 2주 전(10/11)
  for (const day of ["2027-09-25", "2027-09-30", "2027-10-11"]) await runAt(prevDay(day) + "T23:00:00Z");
  for (const p of fake.pushes.filter((p) => p.to.endsWith("a1"))) { let w; on.push({ data: { json: () => p }, waitUntil: (x) => { w = x; } }); await w; }
  assert.deepEqual([...tray.values()], ["우리 300일까지 2주 ♥", "우리 1주년까지 3개월 ♥"]);
});

test("서버: 덮인 다이어리에는 기념일도 메시지도 연결 소식도 안 감", async () => {
  const call = async (user, body) => (await notifyMessage(new Request("https://x", { method: "POST", headers: { Authorization: "Bearer " + user }, body: JSON.stringify(body) }))).json();
  const at = new Date().toISOString(), close = (id) => fake.db.couple_members.filter((m) => m.couple_id === id).forEach((m) => { m.closed_at = at; });
  reset(); couple("A", "2026-12-30", ["a1", "a2"]); couple("B", "2026-12-30", ["a1", "b2"]);
  Object.assign(fake.db, { profiles: [{ id: "a1", nickname: "하나" }], messages: [{ id: "old", couple_id: "A", sender_id: "a1", body: "예전" }, { id: "new", couple_id: "B", sender_id: "a1", body: "지금" }] });
  fake.db.couple_members.forEach((m) => { m.joined_at = m.user_id === "a1" ? at : "2026-01-01"; });
  close("A");
  assert.deepEqual(await call("a1", { message_id: "old" }), { sent: 0 });
  assert.deepEqual(await call("a1", { message_id: "new" }), { sent: 1 });
  assert.deepEqual(await call("a1", { joined: true }), { sent: 1 });
  assert.deepEqual([...new Set(fake.pushes.map((p) => p.to))], [GCM + "b2"]);
  close("B"); fake.pushes = [];
  await runAt("2027-12-29T23:00:00Z"); await runAt("2027-12-22T23:00:00Z");
  assert.equal(fake.pushes.length, 0); assert.equal(fake.db.anniversary_pushes.length, 0);
});
