// 컴퓨터용 다이어리 앱 껍데기 (Electron): 창 테두리·배경 없이 책만 화면에 띄우고, 바탕화면에 작은 달력 위젯을 붙여 둠.
// 내용은 실제 사이트를 그대로 불러오므로, 사이트를 고치면 이 앱에도 바로 반영됨.
// 책만 보이게 하는 모양(투명 배경, 끌기 손잡이, 창 버튼, 양옆 넘기기)은 index.html 의 .shell 규칙이, 위젯 모양은 widget.html 이 맡음.
// 설치: 이 폴더(main.js, preload.js, package.json)와 favicon.ico(icon.ico 로)를 %LOCALAPPDATA%\DiaryApp 에 복사하고 거기서 `npm install electron`.
//       (OneDrive 안에 node_modules 를 두지 않으려고 따로 둠)
// 켜기: 그냥 켜면 책 + 위젯, --widget 으로 켜면 위젯만 (컴퓨터 켤 때 자동 실행이 이걸 씀).
const { app, BrowserWindow, screen, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const SITE = process.env.DIARY_URL || 'https://chittang08.github.io/-diary/';   // DIARY_URL: 미리보기 서버로 시험할 때만
const ICON = path.join(__dirname, 'icon.ico');
const PRELOAD = path.join(__dirname, 'preload.js');

// 시험 계정으로 항상 로그인 (선택): 실행할 때 --as=a 나 --as=b 를 주고 같은 폴더에 accounts.json 이 있으면 그 계정으로 로그인해 둠.
// accounts.json({ a:{email,password}, b:{…} })은 이 컴퓨터에만 두고 git 에는 올리지 않음.
// 계정마다 저장 공간을 따로 써서 두 계정을 동시에 띄울 수 있음.
const AS = app.commandLine.getSwitchValue('as');
let account = null;
if (AS) {
  try { account = JSON.parse(fs.readFileSync(path.join(__dirname, 'accounts.json'), 'utf8'))[AS] || null; }
  catch (e) { console.error('accounts.json 을 못 읽음:', e.message); }
  app.setPath('userData', app.getPath('userData') + '-' + AS);
}

const AUMID = 'diary.desktop' + (AS ? '.' + AS : '');
app.setAppUserModelId(AUMID);
// 윈도우 알림(기념일 등)에 'Electron' 대신 '다이어리'와 앱 아이콘이 보이게 이 사용자 레지스트리에 앱 이름을 적어 둠 (설치 프로그램이 없어서 직접)
if (process.platform === 'win32') {
  const key = 'HKCU\\Software\\Classes\\AppUserModelId\\' + AUMID;
  const reg = (name, val) => execFile('reg', ['add', key, '/v', name, '/t', 'REG_SZ', '/d', val, '/f'], () => {});
  reg('DisplayName', '다이어리');
  reg('IconUri', ICON);
  // Electron 은 실행 후 첫 알림 때 exe 이름으로 'Electron.lnk' 를 시작 메뉴에 만듦 (이름은 못 바꿈, CLSID 는 안 정하면 실행마다 무작위라 레지스트리에 쌓임).
  // 같은 앱 ID 바로가기가 둘이면 작업표시줄이 그걸 골라 원자 아이콘 + 'Electron' 이 뜸 → CLSID 는 고정해서 우리 바로가기에 박고, Electron.lnk 는 생기면 지움
  const TOAST_CLSID = AS === 'b' ? '{3207FB13-E791-466E-A05A-9F5D0D916D7C}' : '{A23EFF01-5D85-4ED1-859F-EE2B7A38D061}';
  app.setToastActivatorCLSID(TOAST_CLSID);
  const PROGRAMS = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  // 작업표시줄은 같은 앱 ID 를 가진 시작 메뉴 바로가기에서 아이콘을 가져옴. 없으면 electron.exe 아이콘(원자)이 떠서 직접 만들어 둠 (시작 메뉴 검색에도 나옴)
  app.whenReady().then(() => {
    shell.writeShortcutLink(path.join(PROGRAMS, AS === 'b' ? '다이어리 (두리).lnk' : '다이어리.lnk'), 'create',
      { target: process.execPath, args: `"${app.getAppPath()}"` + (AS ? ' --as=' + AS : ''), icon: ICON, iconIndex: 0, appUserModelId: AUMID, toastActivatorClsid: TOAST_CLSID, description: '우리 다이어리' });
    // 우리 앱 ID 의 'Electron.lnk' 만 지움 (다른 Electron 앱 것은 둠). 쓰는 도중이면 읽기가 실패하고 다음 변경 알림에 다시 봄
    const stray = path.join(PROGRAMS, 'Electron.lnk');
    const dropStray = () => { try { if (shell.readShortcutLink(stray).appUserModelId === AUMID) fs.unlinkSync(stray); } catch {} };
    dropStray();
    try { fs.watch(PROGRAMS, (ev, name) => { if (name === 'Electron.lnk') dropStray(); }); } catch {}
  });
}

// 다이어리 밖으로 나가는 링크는 이 창이 아니라 평소 쓰는 브라우저에서 열림
const openOutside = (url) => { if (/^https?:/.test(url)) shell.openExternal(url); };

// ===== 책 창 =====
let book = null, normal = null;
function createBook() {
  // 창을 책 크기에 딱 맞춤: 높이는 화면에 맞추고, 너비는 책 비율(0.74) + 스프링·책갈피 여백 (index.html 의 .shell 과 같은 숫자)
  const h = Math.min(screen.getPrimaryDisplay().workAreaSize.height - 40, 960);
  const w = Math.round((h - 54) * 0.74) + 74;
  book = new BrowserWindow({
    width: w, height: h, useContentSize: true, title: '다이어리',
    frame: false, transparent: true, hasShadow: false,
    resizable: false, maximizable: false, fullscreenable: false,
    icon: ICON, webPreferences: { preload: PRELOAD },
  });
  normal = null;
  book.on('closed', () => { book = null; });
  if (AS === 'b') { const [x, y] = book.getPosition(); book.setPosition(x + 140, y); }   // 둘을 같이 띄웠을 때 완전히 겹치지 않게
  book.loadURL(SITE);
  if (account) book.webContents.on('did-finish-load', () => {
    // 다른 계정이거나 로그아웃 상태면 정해진 계정으로 다시 로그인
    book.webContents.executeJavaScript(`(async () => {
      if (!window.sb) return;
      const want = ${JSON.stringify({ email: account.email, password: account.password })};
      const cur = (await sb.auth.getSession()).data.session;
      if (cur && cur.user.email === want.email) return;
      if (cur) await sb.auth.signOut({ scope: 'local' });
      const r = await sb.auth.signInWithPassword(want);
      if (r.error) console.warn('자동 로그인 실패:', r.error.message);
    })()`).catch(() => {});
  });
  // 새 창으로 여는 링크(방침·약관 등)는 같은 사이트여도 기본 브라우저로
  book.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  book.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(SITE)) { e.preventDefault(); openOutside(url); } });
}
function openBook() {
  if (!book) return createBook();
  if (book.isMinimized()) book.restore();
  book.show(); book.focus();
}

// ===== 바탕화면 달력 위젯 =====
// 크기는 widget.html 과 맞춤: 달력 228×300, 날짜 쪽지가 열리면 옆으로 230 넓어짐 (오른쪽에 자리가 없으면 왼쪽으로)
// 모서리 손잡이로 키우고 줄일 수 있어서 모든 크기에 배율(wScale)을 곱함 (범위는 widget.html 의 SCALE_MIN/MAX 와 같게)
const W_BASE = 228, W_H = 300, W_NOTE = 230, S_MIN = 0.8, S_MAX = 1.8;
let widget = null, noteLeft = false, wScale = 1;
const sz = (n, s = wScale) => Math.round(n * s);
const clampScale = (s) => Math.min(S_MAX, Math.max(S_MIN, Number(s) || 1));
const posFile = () => path.join(app.getPath('userData'), 'widget.json');
function savePos() {
  if (!widget) return;
  const [wx, wy] = widget.getPosition();
  fs.writeFile(posFile(), JSON.stringify({ x: wx + (noteLeft ? sz(W_NOTE) : 0), y: wy, scale: wScale }), () => {});   // 쪽지를 닫았을 때의 자리로 기억
}
// raise: 사람이 직접 켰거나 꺼내기를 눌렀을 때만 한 번 위로 보여 줌 (컴퓨터 켤 때 자동 실행은 바탕화면에 조용히)
function showWidget(raise) {
  if (!widget) return createWidget(raise);
  if (raise) raiseWidget(widget);
}
// 다른 프로그램 창 위로 한 번 올림. moveTop 은 다른 프로그램이 앞에 있으면 안 올라가서, '항상 위'를 켰다 바로 끔 (누르면 다시 그 창 밑으로 감)
function raiseWidget(w) { w.setAlwaysOnTop(true); w.setAlwaysOnTop(false); }
function createWidget(raise) {
  let pos = null;
  try { pos = JSON.parse(fs.readFileSync(posFile(), 'utf8')); } catch (e) { /* 처음이면 없음 */ }
  // 기억한 자리가 화면 밖이면(모니터를 뺐을 때 등) 가장 가까운 화면 안으로 당김. 처음엔 오른쪽 위 (아이콘은 보통 왼쪽 위부터 참)
  wScale = clampScale(pos && pos.scale);
  const ww = sz(W_BASE), wh = sz(W_H);
  const wa = (pos ? screen.getDisplayMatching({ x: pos.x, y: pos.y, width: ww, height: wh }) : screen.getPrimaryDisplay()).workArea;
  const x = Math.min(Math.max(pos ? pos.x : wa.x + wa.width - ww - 24, wa.x), wa.x + wa.width - ww);
  const y = Math.min(Math.max(pos ? pos.y : wa.y + 24, wa.y), wa.y + wa.height - wh);
  noteLeft = false;
  widget = new BrowserWindow({
    x, y, width: ww, height: wh, useContentSize: true, title: '다이어리 달력',
    frame: false, transparent: true, hasShadow: false, show: false, skipTaskbar: true,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    icon: ICON, webPreferences: { preload: PRELOAD },
  });
  widget.once('ready-to-show', () => { widget.showInactive(); pinToDesktop(widget, raise); });   // 다른 걸 하던 중이면 포커스를 뺏지 않음
  widget.on('moved', savePos);
  widget.on('closed', () => { widget = null; });
  widget.loadURL(SITE + 'widget.html');
  widget.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  widget.webContents.on('will-navigate', (e) => e.preventDefault());   // 위젯은 다른 페이지로 넘어가지 않음
}
// 위젯 창의 주인을 바탕화면(Progman)으로 바꿔서, 바탕화면 보기(Win+D)에도 남고 다른 창 밑에 깔리게 함.
// ($null 을 넘기면 PowerShell 이 빈 글자("")로 바꿔서 못 찾음 → [NullString]::Value)
// shortcut: 탐색기가 다시 켜지면 Progman 이 새로 생겨 묶임이 풀림. 앱을 다시 켜면 됨, 자주 겪으면 감시를 추가.
function pinToDesktop(w, raise) {
  if (process.platform !== 'win32') return;
  const buf = w.getNativeWindowHandle();
  const hwnd = buf.length === 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
  const ps = "Add-Type -Namespace W -Name U -MemberDefinition '" +
    '[DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string n);' +
    '[DllImport("user32.dll")] public static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);' +
    '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);' +
    "'; $p = [W.U]::FindWindow('Progman', [NullString]::Value); if ($p -eq [IntPtr]::Zero) { exit 2 }; $h = [IntPtr]" + hwnd +
    '; [void][W.U]::SetWindowLongPtr($h, -8, $p); [void][W.U]::SetWindowPos($h, [IntPtr]1, 0, 0, 0, 0, 0x13)';   // 맨 아래(바탕화면 바로 위)로, 크기·자리·포커스는 그대로
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (err) => {
    if (err) console.error('위젯을 바탕화면에 묶지 못함:', err.message);
    if (raise && !w.isDestroyed()) raiseWidget(w);   // 맨 아래로 보낸 뒤라, 보여 줘야 할 때는 다시 위로
  });
}

// ===== 페이지에서 오는 부탁 (preload.js 를 거쳐 옴) =====
ipcMain.on('win', (e, cmd) => {
  if (widget && e.sender === widget.webContents) { if (cmd === 'book') openBook(); return; }
  if (!book || e.sender !== book.webContents) return;
  if (cmd === 'widget') return showWidget(true);   // 달력 머리의 '꺼내기'
  // 책의 창 버튼. 크게 보기는 맥의 초록 버튼처럼 높이를 화면 끝까지 늘리고, 다시 누르면 원래대로
  if (cmd === 'min') book.minimize();
  else if (cmd === 'zoom') {
    if (normal) { book.setBounds(normal); normal = null; return; }
    normal = book.getBounds();
    const wa = screen.getDisplayMatching(normal).workArea;
    const zw = Math.min(880, Math.round((wa.height - 54) * 0.74)) + 74;   // 책 너비는 880 이 최대 (index.html 의 --book-w)
    book.setBounds({ x: wa.x + Math.round((wa.width - zw) / 2), y: wa.y, width: zw, height: wa.height });
  }
});
// 위젯의 날짜 쪽지를 열고 닫을 때 창 너비를 바꾸고, 쪽지가 어느 쪽에 열렸는지 알려 줌
ipcMain.handle('widget-note', (e, open) => {
  if (!widget || e.sender !== widget.webContents) return 'right';
  const b = widget.getBounds();
  const isOpen = b.width > sz(W_BASE);
  if (open && !isOpen) {
    const wa = screen.getDisplayMatching(b).workArea;
    noteLeft = b.x + sz(W_BASE) + sz(W_NOTE) > wa.x + wa.width;   // moved 가 바로 불려도 맞게 setBounds 전에 정함
    widget.setBounds({ x: noteLeft ? b.x - sz(W_NOTE) : b.x, y: b.y, width: sz(W_BASE) + sz(W_NOTE), height: sz(W_H) });
  } else if (!open && isOpen) {
    const x = noteLeft ? b.x + sz(W_NOTE) : b.x;
    noteLeft = false;
    widget.setBounds({ x, y: b.y, width: sz(W_BASE), height: sz(W_H) });
  }
  return noteLeft ? 'left' : 'right';
});
// 위젯 크기 조절 (widget.html 왼쪽 위·왼쪽 아래·오른쪽 아래 손잡이). 끄는 동안 창 크기를 계속 바꾸면 투명 창이 틱틱 끊겨서,
// 'start' 때 창을 끄는 쪽으로 가장 큰 크기까지 한 번만 넓혀 두고(넓어진 곳은 투명) 페이지가 그림만 부드럽게 늘림 → 'end' 때 그 배율로 창을 맞추고 기억.
// 끄는 모서리의 반대쪽 모서리는 화면에서 제자리 (페이지도 달력을 그 창 모서리에 붙여 둠)
ipcMain.on('widget-scale', (e) => { e.returnValue = wScale; });
ipcMain.on('widget-resize', (e, phase, s, corner) => {
  if (!widget || e.sender !== widget.webContents) return;
  const b = widget.getBounds(), c = /^(tl|bl|br)$/.test(corner) ? corner : 'br';
  const L = c[1] === 'l', T = c[0] === 't';
  const fit = (w, h) => ({ x: L ? b.x + b.width - w : b.x, y: T ? b.y + b.height - h : b.y, width: w, height: h });
  if (phase === 'start') return widget.setBounds(fit(sz(W_BASE, S_MAX), sz(W_H, S_MAX)));
  wScale = clampScale(s);
  // 화면 끝에서 키워서 밖으로 삐져나갔으면 안으로 당김 (다시 켤 때 createWidget 이 하는 것과 같게)
  const r = fit(sz(W_BASE), sz(W_H)), wa = screen.getDisplayMatching(r).workArea;
  widget.setBounds({ x: Math.min(Math.max(r.x, wa.x), wa.x + wa.width - r.width), y: Math.min(Math.max(r.y, wa.y), wa.y + wa.height - r.height), width: r.width, height: r.height });
  savePos();
});

if (!app.requestSingleInstanceLock()) app.quit();   // 이미 떠 있으면 새로 띄우지 않음
else {
  // 이미 켜져 있을 때 또 켜면: 위젯이 닫혀 있으면 다시 띄우고, 그냥 켠 거면 책을 열거나 앞으로
  app.on('second-instance', (e, argv) => {
    const manual = !argv.includes('--widget');
    showWidget(manual);
    if (manual) openBook();
  });
  app.whenReady().then(() => {
    const manual = !app.commandLine.hasSwitch('widget');
    createWidget(manual);
    if (manual) createBook();
    // 컴퓨터를 켜면 위젯만 뜨게 등록 (계정마다 따로). 두리(--as=b)는 시험용 두 번째 계정이라 등록 안 함
    if (process.platform === 'win32' && AS !== 'b') {
      app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: [app.getAppPath(), '--widget', ...(AS ? ['--as=' + AS] : [])] });
    }
  });
  app.on('window-all-closed', () => app.quit());   // 책과 위젯을 둘 다 닫으면 꺼짐
}
