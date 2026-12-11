'use strict';
/* 빱찌3D 카타나 — 같이 접속한 사람끼리 채팅(한 채널). 주소: wss://<게임 서버>/katana
   하는 일: 이름 받기, 채팅을 모두에게 전달, 새로 들어온 사람에게 최근 20줄 보여 주기, 접속 인원 알리기. 기록은 저장하지 않음(메모리만). */
const { WebSocketServer } = require('ws');
const recent = [];   // 최근 대화 20줄
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function attach() {
  const w = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const all = m => { for (const c of w.clients) send(c, m); };
  const count = () => all({ t: 'n', n: [...w.clients].filter(c => c.name).length });
  w.on('connection', ws => { ws.name = ''; ws.last = Date.now(); ws.cnt = 0; ws.chatAt = 0;
    ws.on('message', (raw, isBin) => { ws.last = Date.now(); if (isBin || ++ws.cnt > 40) return ws.terminate(); let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      if (m.t === 'ping') return send(ws, { t: 'pong' });
      if (m.t === 'hi') { const first = !ws.name; ws.name = clip(m.name, 10) || '빱알이'; if (first) { send(ws, { t: 'log', list: recent }); count(); } return; }
      if (m.t === 'say' && ws.name) { const now = Date.now(); if (now - ws.chatAt < 700) return; ws.chatAt = now; const s = clip(m.s, 80); if (!s) return;
        const line = { t: 'say', n: ws.name, s, at: now }; recent.push(line); if (recent.length > 20) recent.shift(); all(line); } });
    ws.on('close', count); ws.on('error', () => { }); });
  setInterval(() => { const t = Date.now(); for (const ws of w.clients) { ws.cnt = 0; if (t - ws.last > 60000) ws.terminate(); } }, 1000);
  return w; }
module.exports = { attach };
