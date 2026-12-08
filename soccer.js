'use strict';
/* 빱알이 축구 — 같이 하기 중계. 주소: wss://<게임 서버>/soccer
   방장 브라우저가 경기를 계산하고, 서버는 방 목록과 메시지 전달만 한다(학살공주 /night 와 같은 방식, 인원만 늘림).
   방: 선수 최대 6명 + 구경 6명. 방장이 나가면 방이 닫힌다. */
const { WebSocketServer } = require('ws');
const rooms = new Map(); let seq = 1;
const txt = (v, n) => String(v == null ? '' : v).replace(/[<>&"'`\\]/g, '').slice(0, n);
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
const mem = r => r.peers.map(p => ({ c: p.cid, n: p.name, h: p === r.host ? 1 : 0 }));
const list = () => [...rooms.values()].map(r => ({ id: r.id, t: r.title, n: r.peers.length, lock: r.pw ? 1 : 0, play: r.play ? 1 : 0 }));
function leave(ws) { const r = ws.room; if (!r) return; ws.room = null; r.peers = r.peers.filter(p => p !== ws);
  if (ws === r.host || !r.peers.length) { for (const p of r.peers) { send(p, { t: 'closed' }); p.room = null; } rooms.delete(r.id); return; }
  for (const p of r.peers) send(p, { t: 'mem', m: mem(r), left: ws.cid }); }
function onMsg(ws, m, raw) {
  if (m.t === 'ping') return send(ws, { t: 'pong', c: m.c });
  if (m.t === 'list') return send(ws, { t: 'rooms', r: list() });
  if (m.t === 'create') { if (ws.room) return; if (rooms.size >= 60) return send(ws, { t: 'err', s: '방이 너무 많다. 잠시 뒤에 다시' }); const r = { id: 'S' + (seq++), title: txt(m.title, 16) || '빱알이 축구 한 판', pw: txt(m.pw, 12), host: ws, peers: [ws], play: false }; rooms.set(r.id, r); ws.room = r; ws.cid = 0; ws.name = txt(m.name, 8) || '방장'; r.nc = 1; return send(ws, { t: 'joined', id: r.id, you: 0, host: 1, title: r.title, m: mem(r) }); }
  if (m.t === 'join') { if (ws.room) return; const r = rooms.get(String(m.id)); if (!r) return send(ws, { t: 'err', s: '없는 방이다' }); if (r.pw && r.pw !== txt(m.pw, 12)) return send(ws, { t: 'err', s: '비밀번호가 다르다' }); if (r.peers.length >= 12) return send(ws, { t: 'err', s: '방이 가득 찼다' });
    ws.room = r; ws.cid = r.nc++; ws.name = txt(m.name, 8) || '손님' + ws.cid; r.peers.push(ws); send(ws, { t: 'joined', id: r.id, you: ws.cid, host: 0, title: r.title, m: mem(r) }); for (const p of r.peers) if (p !== ws) send(p, { t: 'mem', m: mem(r), came: ws.cid }); return; }
  if (m.t === 'leave') return leave(ws);
  const r = ws.room; if (!r) return;
  if (ws === r.host) { if (m.t === 'play') { r.play = !!m.on; return; } if (m.to != null) { const p = r.peers.find(q => q.cid === m.to); return send(p, raw); } for (const p of r.peers) if (p !== ws) send(p, raw); }   // 방장 → 모두(또는 한 명)
  else if (m.t === 'i' || m.t === 'g') { m.f = ws.cid; send(r.host, m); }   // 손님 → 방장(입력·대기실 선택)
}
function attach() { const w = new WebSocketServer({ noServer: true, maxPayload: 32768 });
  w.on('connection', ws => { ws.room = null; ws.last = Date.now(); ws.cnt = 0;
    ws.on('message', (raw, isBin) => { ws.last = Date.now(); if (isBin || ++ws.cnt > 90) return ws.terminate(); const s = raw.toString(); let m; try { m = JSON.parse(s); } catch (e) { return; } try { onMsg(ws, m, s); } catch (e) { console.error('soccer msg', e); } });
    ws.on('close', () => leave(ws)); ws.on('error', () => { }); });
  setInterval(() => { const t = Date.now(); for (const ws of w.clients) { ws.cnt = 0; if (t - ws.last > 30000) ws.terminate(); } }, 1000);
  return w; }
module.exports = { attach, rooms };
