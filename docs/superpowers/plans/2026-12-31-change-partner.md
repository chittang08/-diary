# 짝꿍 바꾸기 Implementation Plan

**Goal:** 짝꿍을 바꾸거나 한쪽이 탈퇴하면 같이 쓰던 다이어리는 덮이고 둘 다 읽기만 하며, 새 짝꿍과는 빈 다이어리로 시작한다.
**Architecture:** `couple_members.closed_at` 이 비어 있는 줄이 '지금 다이어리'. 쓰기 규칙은 `my_couple_id()`(지금 것만), 읽기와 내 사진·내 추억 지우기는 `my_couple_ids()`(내 것 전부)를 봐서 읽기 전용을 서버가 지킨다. 앱은 지난 다이어리를 열 때 `couple`·`partner` 만 바꿔 끼운다.
**Spec:** docs/superpowers/specs/2026-12-28-change-partner-design.md

## Global Constraints
- 문구는 승인된 초안 그대로. 화면은 폰·태블릿·컴퓨터 모두.
- 실제 DB·서버 함수·계정으로 시험하지 않는다. 실행: `node --test "tests/*.test.mjs"` (`@electric-sql/pglite` 가 없으면 DB 시험은 건너뜀).
- 공개(main 병합, DB 변경, 함수 배포, 약관)는 사용자 말을 따로 받는다. 순서는 DB → 함수 → 앱.
- DB 변경은 `supabase/change-partner.sql` 에 두고, 이것을 실행한 결과가 `schema.sql` 과 같아야 한다.

## Review Focus
- 둘이 동시에 바꾸기·탈퇴를 누름 → 한 번만 덮이고 오류 없음.
- 덮이기 직전에 봉한 한 줄 → 지난 다이어리에서도 약속대로 24시간 뒤에만 보임.
- 두 번째 카드(사진 지울까요)를 Esc·바깥 누르기로 닫음 → 떠나지 않음.
- 떠난 뒤 사진 지우기가 실패함 → 떠난 상태는 그대로, 사진은 지난 다이어리에서 지울 수 있음.
- 지난 다이어리를 보는 중에 지금 짝꿍의 메시지가 옴 → 예전 대화에 안 섞임.

## Tasks
- [ ] 1. DB: `couple_members.closed_at·nickname`, `couples.closed_by`, `my_couple_ids()`, `close_couple(cid)`, `leave_couple()`, `my_line_on(c, d)`, 읽기 규칙, `delete_my_account()`. 시험 `tests/change-partner.test.mjs`.
- [ ] 2. 서버 함수: 두 함수 모두 `closed_at is null` 인 사람에게만 보냄.
- [ ] 3. 앱과 위젯: 떠나기 카드 둘, 새로 시작하기 화면, 상대방 안내, 지난 다이어리 책장과 읽기 전용 화면. 위젯은 지금 다이어리만.
- [ ] 4. 화면 시험: 폰·태블릿·컴퓨터, 임시 서버로.
- [ ] 5. 약관·개인정보 안내 초안. 공개하는 날과 예고는 사용자가 정함.
