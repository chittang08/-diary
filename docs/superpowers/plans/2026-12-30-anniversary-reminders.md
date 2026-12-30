# 기념일 미리 알림 Implementation Plan

**Goal:** 모든 기념일(100일 단위, 주년)의 6개월·3개월·1개월·2주·1주 전과 당일 아침 8시에, 어느 기념일인지 헷갈리지 않는 알림을 보낸다.
**Architecture:** 지금 매일 도는 `notify-anniversary` 가 오늘 보낼 것을 `annivReminders()` 로 세고 `annivMessage()` 로 글을 만든다. 컴퓨터용 프로그램은 `index.html` 에 같은 두 함수를 둔다. DB 와 예약은 그대로.
**Spec:** docs/superpowers/specs/2026-12-30-anniversary-reminders-design.md

## Global Constraints
- 이름·날짜·남은 기간은 `{label, date, before}` 한 묶음으로만 다닌다. `before` 는 `'' | '일주일' | '2주' | '한 달' | '3개월' | '6개월'`.
- 당일 제목과 본문은 지금과 한 글자도 안 다르다.
- 시험이 실제 서버 함수나 DB 를 부르지 않는다. 실행: `node --test tests/anniversary.test.mjs` (Node 22.18 이상, 설치할 것 없음).
- 배포와 main 병합은 사용자 말을 따로 받는다.

## Review Focus
- 겹친 날 제목은 A 기념일인데 날짜는 B 것 → 모든 알림을 거꾸로 풀어 이름·날짜·남은 기간이 맞는지 봄.
- 5월 31일, 2월 29일 같은 날의 몇 개월 전 → 그달 마지막 날에 한 번만.
- 한국 시간으로는 이미 다음 날인데 UTC 로는 전날인 시각 → 한국 날짜로 셈.
- 시작한 날을 중간에 바꿈, 미래 날짜, 비어 있음 → 옛 날짜로 안 보냄.
- 서버와 컴퓨터용 프로그램이 다른 말을 함 → 모든 날에 두 결과를 비교.

## Tasks
- [x] 1. `supabase/functions/notify-anniversary/reminders.ts`: `milestone(start, day)` 옮기기, `annivReminders(start, today): {label,date,before}[]` (가까운 순), `annivMessage(start, list): {title,body,tag}`.
- [x] 2. `index.ts`: 위 둘을 써서 보냄. 짝꿍이 연결된 다이어리만 미리 알림. 보낼 게 있을 때만 오늘 기록을 남김.
- [x] 3. `index.html` `annivCheck()`: 같은 규칙과 문구, 짝꿍이 없으면 당일만. 8시에 깨어나면 시작한 날을 서버에서 다시 봄.
- [x] 4. `sw.js`·`schema.sql`·`widget.html` 주석. 안 읽은 다른 기념일 알림이 안 덮이는지 시험.
- [x] 5. 다른 언어(파이썬)로 따로 센 날짜와 맞춰 보기, 전체 시험.
- [ ] 6. 올리기 (사용자 확인 뒤): 함수 배포, main 병합.
