// 페이지가 이 창을 움직일 수 있게 main.js 로 이어 줌. 닫기는 window.close() 로 충분.
// send: 책의 창 버튼('min' 최소화, 'zoom' 크게 보기), 책의 꺼내기('widget'), 위젯의 책 열기('book').
// note: 위젯 날짜 쪽지를 열고 닫을 때 창을 넓히거나 줄임 → 쪽지가 열린 쪽('left'|'right')
// scale/resize: 위젯 크기 배율 읽기, 모서리 손잡이로 끌기 시작('start')·놓기('end', 배율). corner: 끄는 모서리('tl'|'bl'|'br')
// corners: 이 앱이 모서리를 알아듣는다는 표시 (모르는 예전 앱이면 위젯이 오른쪽 아래 손잡이만 보여 줌)
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('diaryWin', {
  send: (cmd) => ipcRenderer.send('win', cmd),
  note: (open) => ipcRenderer.invoke('widget-note', open),
  scale: () => ipcRenderer.sendSync('widget-scale'),
  resize: (phase, s, corner) => ipcRenderer.send('widget-resize', phase, s, corner),
  corners: true,
});
