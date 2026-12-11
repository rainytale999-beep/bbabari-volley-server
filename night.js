'use strict';
/* 학살공주 빱찌 — 2인 비대칭(빱찌 대 만두 지휘) 연결 중계. 주소: wss://<게임 서버>/night
   하는 일: 방 만들기(공개 방)·방 찾기(list)로 만난 두 사람(또는 같은 방 코드로 들어온 두 사람)을 이어 주고 서로의 메시지를 그대로 전해 준다.
   게임 계산은 빱찌 쪽 브라우저가 하고, 만두 쪽은 명령만 보내고 상태를 받아 그린다. 방은 2명까지. */
const { WebSocketServer } = require('ws');
const rooms = new Map();
const clean = v => String(v == null ? '' : v).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase();
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
function other(ws) { const r = ws.room && rooms.get(ws.room); return r ? r.peers.find(p => p !== ws) : null; }
function leave(ws) { const r = ws.room && rooms.get(ws.room); if (!r) return; r.peers = r.peers.filter(p => p !== ws); for (const p of r.peers) send(p, { t: 'peer', on: false }); if (!r.peers.length) rooms.delete(ws.room); ws.room = null; }
function onMsg(ws, m, raw) {
  if (m.t === 'ping') return send(ws, { t: 'pong', c: m.c });
  if (m.t === 'list') { const list = []; for (const [code, r] of rooms) if (r.pub && r.peers.length === 1 && list.length < 30) list.push({ id: code, host: r.peers[0].name || '', role: r.peers[0].role }); return send(ws, { t: 'rooms', list }); }   // 방 찾기: 공개 방 가운데 한 사람이 기다리는 방만
  if (m.t === 'join') { if (ws.room) return; const code = clean(m.room); if (code.length < 4) return send(ws, { t: 'err', s: '방 코드는 4글자 이상' });
    let r = rooms.get(code); if (!r) { if (m.only) return send(ws, { t: 'err', s: '그 방은 이미 닫혔다' }); if (rooms.size > 200) return send(ws, { t: 'err', s: '서버가 붐빈다' }); r = { peers: [], pub: !!m.pub }; rooms.set(code, r); }
    if (r.peers.length >= 2) return send(ws, { t: 'err', s: '방이 가득 찼다' });
    const want = m.role === 'mandu' ? 'mandu' : 'bbabjji', o = r.peers[0]; ws.role = o ? (o.role === 'bbabjji' ? 'mandu' : 'bbabjji') : want; ws.name = String(m.name || '').slice(0, 10);
    r.peers.push(ws); ws.room = code; send(ws, { t: 'joined', room: code, role: ws.role, n: r.peers.length });
    if (o) { send(o, { t: 'peer', on: true, name: ws.name, role: ws.role }); send(ws, { t: 'peer', on: true, name: o.name, role: o.role }); } return; }
  const o = other(ws); if (!o) return;
  if ((m.t === 'st' || m.t === 'start') && ws.role !== 'bbabjji') return;   // 상태·시작은 방장(빱찌)만, 명령은 만두만 보낼 수 있다
  if (m.t === 'cmd' && ws.role !== 'mandu') return;
  if (m.t === 'st' || m.t === 'cmd' || m.t === 'start' || m.t === 'end' || m.t === 'ev') send(o, raw);   // 그대로 전달
}
function attach() { const w = new WebSocketServer({ noServer: true, maxPayload: 16384 });
  w.on('connection', ws => { ws.room = null; ws.last = Date.now(); ws.cnt = 0;
    ws.on('message', (raw, isBin) => { ws.last = Date.now(); if (isBin || ++ws.cnt > 120) return ws.terminate(); const s = raw.toString(); let m; try { m = JSON.parse(s); } catch (e) { return; } try { onMsg(ws, m, s); } catch (e) { console.error('night msg', e); } });
    ws.on('close', () => leave(ws)); ws.on('error', () => { }); });
  setInterval(() => { const t = Date.now(); for (const ws of w.clients) { ws.cnt = 0; if (t - ws.last > 25000) ws.terminate(); } }, 1000);
  return w; }
module.exports = { attach, rooms };
