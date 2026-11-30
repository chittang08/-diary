// 사이트의 창 버튼(최소화·크게 보기)이 이 창을 움직일 수 있게 main.js 로 이어 줌. 닫기는 window.close() 로 충분.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('diaryWin', { send: (cmd) => ipcRenderer.send('win', cmd) });
