// 오늘 보낼 기념일 알림을 세고 글을 만드는 곳. 서버나 DB 를 안 건드려서 따로 시험할 수 있음 (tests/anniversary.test.mjs).
// index.html 의 annivReminders·annivMessage 와 같은 규칙과 글: 한쪽을 고치면 다른 쪽도 고치고 시험을 돌리기.

// 알림 하나 = 어느 기념일(label)이 며칠(date)이고 얼마나 남았는지(before, 당일은 ''). 셋은 늘 같이 다녀서 다른 기념일 것과 안 섞임
export type Reminder = { label: string; date: string; before: string };

const dayMs = (k: string) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// 그날이 기념일이면 '100일', '1주년', 겹치면 '1000일·3주년'. 아니면 null
export function milestone(start: string, day: string): string | null {
  const out: string[] = [];
  const n = Math.round((dayMs(day) - dayMs(start)) / 864e5) + 1;
  if (n > 0 && ((n <= 1000 && n % 100 === 0) || n % 1000 === 0)) out.push(n + "일");
  const y = +day.slice(0, 4) - +start.slice(0, 4), m = +start.slice(5, 7) - 1;
  if (y >= 1) {
    const last = new Date(Date.UTC(+day.slice(0, 4), m + 1, 0)).getUTCDate();
    if (dayKey(Date.UTC(+day.slice(0, 4), m, Math.min(+start.slice(8, 10), last))) === day) out.push(y + "주년");
  }
  return out.length ? out.join("·") : null;
}

// "n개월 전"이 오늘인 날들. 보통 하루지만, 오늘이 월말이면 여럿일 수 있음 (2월 28일 = 3월 28·29·30·31일의 한 달 전)
function monthsLater(today: string, n: number): string[] {
  const y = +today.slice(0, 4), m = +today.slice(5, 7) - 1 + n, d = +today.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const isLast = d === new Date(Date.UTC(y, m - n + 1, 0)).getUTCDate();
  const out: string[] = [];
  for (let t = d; t <= (isLast ? last : Math.min(d, last)); t++) out.push(dayKey(Date.UTC(y, m, t)));
  return out;
}

// 오늘 알릴 기념일을 가까운 순으로: 당일, 1주·2주·1개월·3개월·6개월 전
export function annivReminders(start: string, today: string): Reminder[] {
  if (today < start) return [];
  const days: [string, string][] = [[today, ""], [dayKey(dayMs(today) + 7 * 864e5), "일주일"], [dayKey(dayMs(today) + 14 * 864e5), "2주"]];
  for (const [n, before] of [[1, "한 달"], [3, "3개월"], [6, "6개월"]] as [number, string][])
    for (const k of monthsLater(today, n)) days.push([k, before]);
  return days.map(([date, before]) => ({ label: milestone(start, date), date, before })).filter((r): r is Reminder => !!r.label);
}

const TIPS: Record<string, string> = {
  "6개월": "그날 뭐 할지 천천히 얘기해 봐요.",
  "3개월": "가고 싶은 곳을 같이 골라 봐요.",
  "한 달": "달력에 약속을 미리 적어 둬요.",
  "2주": "선물이나 편지를 준비하기 좋은 때예요.",
};
// 하루에 하나만 보냄: 제일 가까운 기념일이 제목, 같은 날 겹친 나머지는 본문 끝에 자기 날짜와 함께.
// tag 는 그 기념일의 날짜: 안 읽은 알림은 같은 기념일의 새 알림만 대신하고 다른 기념일 것은 남음
export function annivMessage(start: string, list: Reminder[]): { title: string; body: string; tag: string } {
  const [a, ...rest] = list;
  const md = (k: string) => `${+k.slice(5, 7)}월 ${+k.slice(8, 10)}일`, dow = "일월화수목금토"[new Date(dayMs(a.date)).getUTCDay()] + "요일";
  const [title, body] = !a.before
    ? [`오늘은 우리 ${a.label} ♥`, `${start.replace(/-/g, ".")}부터 함께한 지 ${a.label}이 됐어요. 오늘을 다이어리에 남겨 봐요.`]
    : a.before === "일주일"
    ? [`일주일 뒤면 우리 ${a.label} ♥`, `다음 주 ${dow}, ${md(a.date)}이에요. 그날 약속은 정했나요?`]
    : [`우리 ${a.label}까지 ${a.before} ♥`, `${md(a.date)} ${dow}이에요. ${TIPS[a.before]}`];
  return { title, body: body + rest.map((r) => ` ${r.label}(${md(r.date)})도 ${r.before} 남았어요.`).join(""), tag: "anniv-" + a.date };
}
