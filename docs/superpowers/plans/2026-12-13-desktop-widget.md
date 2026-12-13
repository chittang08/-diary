# 바탕화면 달력 위젯 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A 3×3-icon-cell (about 225×300) diary calendar pinned to the Windows desktop. It shows dates, 약속, and anniversaries, and lets you add a 약속.

**Architecture:**
- `widget.html`, a standalone page on Pages that shares the diary's login through the same-origin localStorage, renders the month and talks to Supabase.
- The Electron shell gets a second window that loads it, is owned by Progman so it survives Win+D, and grows sideways when the day note opens.

**Tech Stack:** vanilla JS + supabase-js 2.118.0 (same CDN and integrity as `index.html`), Electron 45.3.3, PowerShell P/Invoke for `SetWindowLongPtr`.

**Spec:** `docs/superpowers/specs/2026-12-13-desktop-widget-design.md`

## Global Constraints
- **No new npm dependencies.** The installed app lives in `%LOCALAPPDATA%\DiaryApp`. Re-copy `main.js` and `preload.js` there after editing.
- **Widget size:** base 228×300 DIP. The note adds 230 DIP to the side.
- **Widget scope:** date, 약속 view/add, anniversary ♥ only. No delete, no edit.
- **Styling:**
  - App copy is 해요체 and code comments are Korean.
  - User text is set only via `textContent`.
- **Anniversary rule:** identical to `notify-anniversary`'s `milestone()`, which was checked equal to `ddayMilestones`.
- **Shipping:** commit and push after each task with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **Not logged in or no couple:** the widget shows "다이어리에서 로그인해 주세요" and a button that opens the book. It must not leave a blank or broken grid. Tested in Task 1.
2. **Widget near the right screen edge:** the note opens to the LEFT, and the calendar stays where it was. Tested in Task 2.
3. **Saved position now off-screen** (monitor unplugged): the window is clamped back into the work area. Tested in Task 2.
4. **Win+D, or other windows opened on top:** the widget stays on the desktop and never covers other windows. Tested in Task 2 with `Shell.Application.ToggleDesktop()`.
5. **The partner adds a 약속 while the widget is open:** it appears after focus, a 10-minute poll, or midnight. Tested in Task 1 by inserting a row as 두리 and then firing focus.

---

### Task 1: `widget.html`

**Files:** Create `widget.html` at the repo root.

**Interfaces:**
- Uses `window.diaryWin` when present:
  - `send('book')`, `send('close')`
  - `note(open: boolean) → Promise<'left'|'right'>`
- Without it, the page works in a normal browser for preview: the note just lays out inside the page.

- [ ] **Step 1: Write the page.**
  - **Header:** book button, `‹ M월 ›`, `D+N`, and a ✕ that shows on hover.
  - **Grid:** the dow row, then a 6-row grid. Today gets the rose circle, `has-plan` days get the red pen O (same SVG as `index.html`), and anniversary days get a small ♥.
  - **Note:** title, anniversary label, plan list with nicknames, and a form (`maxlength=50`, trimmed, saving disabled while in flight).
  - **Login:** session via `sb.auth.getSession()`; couple loaded the way `loadCouple` does.
  - **Font:** hand font from localStorage `hand-font`, using the same five keys as `HAND_FONTS`.
  - **Refresh:** on `focus`, every 10 minutes, and at local midnight.
  - **Keys:** Esc closes the note.
- [ ] **Step 2: Preview check at 228×300 and 458×300.** Logged in as 하나 through the shared isolated context:
  - The grid matches the diary month, with ♥ on 12-18 (100일 from 09-10).
  - Adding "테스트" shows an O at once.
  - A blank entry isn't saved.
  - A row inserted as 두리 appears after `dispatchEvent(new Event('focus'))`.
  - The logged-out view shows the message.
  - Delete the test rows afterwards.
- [ ] **Step 3: Commit and push.**

### Task 2: Electron widget window

**Files:** Modify `desktop/main.js` and `desktop/preload.js`.

**Interfaces:**
- Consumes `widget.html` from Task 1.
- `preload` exposes:
  - `diaryWin.send(cmd)` (existing)
  - `diaryWin.note(open)` → `ipcRenderer.invoke('widget-note', open)`
- `main` handles:
  - `'win'` with `'book'` / `'close'` from the widget, and `'min'` / `'zoom'` from the book
  - `'widget-note'`, which resizes the widget and returns the side
- `--widget` switch: start with the widget only.

- [ ] **Step 1: Refactor into `createBook()` / `openBook()` / `createWidget()`.**
  - On start the widget always opens, and the book opens too unless the switch is `--widget`.
  - A second instance runs `openBook()`, or shows the widget if it was started with `--widget`.
  - Save the position to `userData/widget.json` on `moved`, normalized to the note-closed x. Clamp to the work area on load.
- [ ] **Step 2: Pin to the desktop.** After `ready-to-show`, run `showInactive()`, then PowerShell `SetWindowLongPtr(hwnd, -8, FindWindow('Progman'))` with the HWND from `getNativeWindowHandle()`.
- [ ] **Step 3: Auto-start.** `app.setLoginItemSettings({openAtLogin: true, path: process.execPath, args: [app.getAppPath(), '--widget', ...(AS ? ['--as=' + AS] : [])]})`.
- [ ] **Step 4: Verify on the user's PC.** Copy the files to DiaryApp and launch 하나 with `DIARY_URL` set to the preview. Then:
  - Take a screenshot.
  - Click a day: the window widens and the note opens.
  - `ToggleDesktop()`: the widget is still visible. Toggle back.
  - Open another window over it: the widget stays under.
  - Check the Run registry entry exists.
  - Restore normal launch once Pages is live.
- [ ] **Step 5: Commit, push, and copy to the install.**
