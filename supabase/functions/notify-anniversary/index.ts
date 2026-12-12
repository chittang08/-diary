// 매일 아침 8시(한국 시간)에 pg_cron 이 부르는 함수: 오늘이 기념일(100일·1000일·n주년)인 커플 두 사람의 기기로 푸시를 보냄.
// 누가 불러도 오늘 몫을 한 번만 보냄: 8시 전이면 아무것도 안 하고, 보낸 날은 anniversary_pushes 에 남겨 다시 안 보냄.
// 기념일 규칙은 index.html 의 ddayMilestones 와 같음: 시작한 날이 1일, 1000일까지는 100일마다 그 뒤엔 1000일마다,
// 해마다 주년(2월 29일에 시작했으면 평년엔 28일).
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SUBJECT = "https://chittang08.github.io/-diary/";
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.apple\.com|mozilla\.com|windows\.com)$/;   // notify-message 와 같음
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const dayMs = (k: string) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
// 오늘이 기념일이면 '100일', '1주년', 겹치면 '1000일·3주년'. 아니면 null
export function milestone(start: string, today: string): string | null {
  const out: string[] = [];
  const n = Math.round((dayMs(today) - dayMs(start)) / 864e5) + 1;
  if (n > 0 && ((n <= 1000 && n % 100 === 0) || n % 1000 === 0)) out.push(n + "일");
  const y = +today.slice(0, 4) - +start.slice(0, 4), m = +start.slice(5, 7) - 1;
  if (y >= 1) {
    const last = new Date(Date.UTC(+today.slice(0, 4), m + 1, 0)).getUTCDate();
    const ann = new Date(Date.UTC(+today.slice(0, 4), m, Math.min(+start.slice(8, 10), last))).toISOString().slice(0, 10);
    if (ann === today) out.push(y + "주년");
  }
  return out.length ? out.join("·") : null;
}

Deno.serve(async () => {
  try {
    const kst = new Date(Date.now() + 9 * 3600e3);
    if (kst.getUTCHours() < 8) return json({ skipped: "8시 전" });
    const today = kst.toISOString().slice(0, 10);

    // shortcut: 시작한 날이 있는 커플을 한 번에 다 읽어 여기서 거름, 커플이 수만 쌍이 되면 날짜 조건을 SQL 로 옮기기
    const { data: couples, error } = await admin.from("couples").select("id,started_on").not("started_on", "is", null);
    if (error) throw error;
    const due = (couples || []).map((c) => ({ ...c, label: milestone(c.started_on, today) })).filter((c) => c.label);
    if (!due.length) return json({ today, due: 0, sent: 0 });

    const { data: k } = await admin.from("push_keys").select("public_key,private_key").maybeSingle();   // notify-message 가 처음 만든 열쇠
    let sent = 0, couplesSent = 0;
    for (const c of due) {
      // 오늘 기록을 새로 넣은 쪽만 보냄 (cron 이 두 번 불리거나 누가 따로 불러도 한 번만)
      const { data: claimed } = await admin.from("anniversary_pushes")
        .upsert({ couple_id: c.id, day: today }, { onConflict: "couple_id,day", ignoreDuplicates: true }).select("couple_id");
      if (!claimed?.length) continue;
      couplesSent++;
      if (!k) continue;   // 아직 아무 기기도 알림을 켠 적 없음
      const { data: members } = await admin.from("couple_members").select("user_id").eq("couple_id", c.id);
      const { data: subs } = await admin.from("push_subscriptions").select("id,endpoint,p256dh,auth")
        .in("user_id", (members || []).map((m) => m.user_id));
      const start = c.started_on.replace(/-/g, ".");
      const payload = JSON.stringify({
        title: `오늘은 우리 ${c.label} ♥`,
        body: `${start}부터 함께한 지 ${c.label}이 됐어요. 오늘을 다이어리에 남겨 봐요.`,
        tag: "anniv",
      });
      await Promise.all((subs || []).map(async (s) => {
        try {
          if (!PUSH_HOSTS.test(new URL(s.endpoint).hostname)) return;
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            { vapidDetails: { subject: SUBJECT, publicKey: k.public_key, privateKey: k.private_key }, TTL: 43200, urgency: "normal" },
          );
          sent++;
        } catch (e) {
          // 404·410 = 그 기기가 알림을 끊었음 → 목록에서 지움
          if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
          else console.error("push failed:", e?.statusCode, e?.body || e?.message);
        }
      }));
    }
    return json({ today, due: couplesSent, sent });
  } catch (e) {
    console.error("notify-anniversary:", e);
    return json({ error: "기념일 알림을 보내지 못했어요" }, 500);
  }
});
