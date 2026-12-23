# 사진 손으로 조절 Implementation Plan

**Goal:** 사진첩 사진을 막대 없이 손(마우스·손가락·방향키)으로 옮기고 키우고 기울인다.
**Architecture:** `el.pos={x,y,rot,size}` 한 곳에 상태를 두고 `drawPola(el)` 이 그림. 손동작은 `#album-canvas` 의 포인터 이벤트 하나로 받아 `movePola()` 로 반영.
**Tech Stack:** index.html (바닐라 JS), Supabase Postgres
**Spec:** docs/superpowers/specs/2026-12-23-photo-hands-design.md

## Global Constraints
- 크기 0.6~3, 종이 폭의 90%까지. 기울기 ±45, |2도| 안쪽은 0.
- 서버를 먼저 바꾸고 화면을 올림 (옛 화면도 기본값 1로 계속 동작).
- index.html 은 CRLF 유지. 앱 문구는 해요체.

## Review Focus
1. 두 손가락 중 하나를 먼저 떼면 사진이 튀지 않고 이어서 옮겨진다.
2. 만지는 도중 새로고침으로 목록을 다시 그려도 잡은 사진이 사라지지 않는다.
3. 오른쪽 버튼을 사진 밖에서 떼도 브라우저 메뉴가 안 뜬다.
4. 컴퓨터에서 크게 키운 사진이 폰에서 종이 밖으로 나가지 않는다 (저장값은 그대로).
5. 저장 실패 시 알림이 뜨고 원래 자리로 돌아간다.

## Tasks
- [x] 1. 서버: `photos.size real not null default 1 check (size between 0.6 and 3)`, `grant update (size)`. schema.sql 도 같이. 확인: 내 사진 바꾸기 됨 / 0.5·3.1·NaN·짝꿍 사진은 막힘.
- [x] 2. 화면: `drawPola`, `movePola`, `posOf`, `saveMine`, 손동작, 방향키, 안내 문구. `attachDrag`·`savePos`·기울기 막대 삭제.
- [x] 3. 진짜 크롬에 CDP 로 마우스 왼쪽/오른쪽·손가락 두 개를 넣어 확인 (컴퓨터·태블릿·폰), Review Focus 5가지.
- [ ] 4. 커밋·푸시, 배포본 md5 비교, 기억 갱신.
