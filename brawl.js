'use strict';
/* 빱알이 대난투 — 같이 하기(온라인). 주소: wss://<게임 서버>/brawl   (v1.75에서 추가)
   서버가 경기를 계산한다: brawl_logic.js(게임 파일에서 뽑은 계산 코드)를 방마다 따로 띄워 1초에 60번 계산하고,
   1초에 20번 상태를 보낸다. 화면 쪽은 누른 키만 보내고, 받은 상태에서 이어서 그린다.
   방: 최대 8명, 방 목록에서 골라 들어감. 빈 자리는 CPU. 경기 중에 나간 사람은 CPU가 이어받음. */
const vm = require('vm'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
let SCRIPT = null, VER = '?', NCH = 15, NMAP = 8, MUTS = ['none'];
function mkCtx() { const sb = { console, performance: require('perf_hooks').performance, setTimeout, clearTimeout, setInterval, clearInterval }; vm.createContext(sb); SCRIPT.runInContext(sb); return sb; }
try { SCRIPT = new vm.Script(fs.readFileSync(path.join(__dirname, 'brawl_logic.js'), 'utf8'), { filename: 'brawl_logic.js' }); const c = mkCtx(); VER = c.NAPI.VERSION; NCH = c.NAPI.NCH; NMAP = c.NAPI.NMAP; MUTS = c.NAPI.MUTS || MUTS; }
catch (e) { SCRIPT = null; console.error('brawl: 계산 코드를 읽지 못함', e && e.message); }
const rooms = new Map(); let ridN = 0, pidN = 0, midN = 0, W = null;
const DEF_SET = { goal: 0, n: 4, team: 0, lv: 2, map: -1, lives: 3, time: 180, items: 1, weather: 1, boss: 1, gim: 1, mut: 'none' };   /* v0.24 무대 장치·특별 규칙 */
const KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyZ', 'KeyX', 'KeyC', 'KeyD', 'KeyF', 'KeyA', 'KeyS', 'Space', 'Digit1', 'Digit2', 'Digit3', 'Digit4']);   /* 숫자 = 말풍선(v0.24) */
const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
const int = (v, a, b, d) => { v = Math.floor(+v); return Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };
const cleanName = v => String(v == null ? '' : v).replace(/[\u0000-\u001f<>&"']/g, '').trim().slice(0, 10) || '손님';
function cleanSet(s, r) { const o = r.set; s = s || {}; return { n: int(s.n, Math.max(2, r.players.length), 8, o.n), team: s.team ? 1 : 0, lv: int(s.lv, 1, 4, o.lv), map: int(s.map, -1, NMAP - 1, o.map), lives: int(s.lives, 1, 5, o.lives), time: [120, 180, 300].includes(+s.time) ? +s.time : o.time, items: s.items ? 1 : 0, weather: s.weather ? 1 : 0, boss: s.boss ? 1 : 0, goal: int(s.goal, 0, 2, o.goal || 0), gim: s.gim === 0 ? 0 : 1, mut: MUTS.includes(s.mut) ? s.mut : 'none' }; }   /* v0.21 목표 대결 */
function roomList() { return [...rooms.values()].map(r => ({ id: r.id, host: (r.players.find(p => p.pid === r.host) || {}).name || '?', n: r.players.length, playing: !!r.match })); }
function lobby(r) { const players = r.players.map(q => ({ pid: q.pid, name: q.name, ci: q.ci, sk: q.sk })); for (const p of r.players) send(p.ws, { t: 'lobby', id: r.id, host: r.host, me: p.pid, playing: !!r.match, players, set: r.set }); }
function listAll() { if (!W) return; const m = JSON.stringify({ t: 'rooms', list: roomList() }); for (const ws of W.clients) if (ws.hi && !ws.room) send(ws, m); }
function leave(ws) {
  const r = ws.room; if (!r) return; ws.room = null; const p = r.players.find(q => q.ws === ws); r.players = r.players.filter(q => q.ws !== ws);
  if (r.match && p && p.slot >= 0) { try { r.ctx.NAPI.toCpu(p.slot); } catch (e) { } }
  if (!r.players.length) { r.match = null; r.ctx = null; rooms.delete(r.id); } else { if (r.host === (p && p.pid)) r.host = r.players[0].pid; r.set.n = Math.max(r.set.n, r.players.length); lobby(r); }
  send(ws, { t: 'left' }); listAll();
}
function enter(ws, r, m) { const p = { ws, pid: ++pidN, name: ws.name, ci: int(m.ci, 0, NCH - 1, 0), sk: int(m.sk, 0, 9, 0), slot: -1, ack: 0, rdy: false }; r.players.push(p); ws.room = r; r.set.n = Math.max(r.set.n, r.players.length); lobby(r); listAll(); }
function start(r) {
  const hn = r.players.length; r.set.n = Math.max(2, r.set.n, hn); const mi = r.set.map >= 0 ? r.set.map : Math.floor(Math.random() * NMAP);
  const picked = r.players.map(p => p.ci), pool = Array.from({ length: NCH }, (_, i) => i).filter(i => !picked.includes(i)).sort(() => Math.random() - .5), cis = [], humans = [];
  for (let i = 0; i < r.set.n; i++) { if (i < hn) { const p = r.players[i]; p.slot = i; p.ack = 0; p.rdy = false; cis.push(p.ci); humans.push({ slot: i, name: p.name, sk: p.sk }); } else cis.push(pool.length ? pool[(i - hn) % pool.length] : Math.floor(Math.random() * NCH)); }
  r.ctx = mkCtx(); r.mid = ++midN; r.ctx.NAPI.start(Object.assign({ dim: 0 }, r.set), mi, cis, humans, r.mid);
  r.match = { acc: 0, last: Date.now(), sent: 0, t0: Date.now(), go: false };
  for (const p of r.players) send(p.ws, { t: 'start', mid: r.mid, set: r.set, map: mi, cis, humans, you: p.slot });
  lobby(r); listAll();
}
function finish(r, st) {
  let body = 'null', ev = '[]'; try { body = JSON.stringify(r.ctx.NAPI.snap()); ev = JSON.stringify(r.ctx.NAPI.ev()); } catch (e) { }
  for (const p of r.players) { if (p.slot >= 0) { if (st === 'end') send(p.ws, '{"t":"end","i":' + r.mid + ',"ev":' + ev + ',"s":' + body + '}'); else send(p.ws, { t: 'err', s: '경기에 문제가 생겨 대기실로 돌아가요' }); } p.slot = -1; }
  r.match = null; r.ctx = null; lobby(r); listAll();
}
function tickAll() {
  const t = Date.now();
  for (const r of rooms.values()) {
    const M = r.match; if (!M) continue;
    if (!M.go) { if (r.players.every(p => p.slot < 0 || p.rdy) || t - M.t0 > 8000) { M.go = true; M.last = t; } else continue; }   // 모두 그림을 다 불러올 때까지(최대 8초) 기다렸다가 시작
    M.acc = Math.min(.25, M.acc + (t - M.last) / 1000); M.last = t; let st = 'play';
    try { while (M.acc >= 1 / 60) { M.acc -= 1 / 60; st = r.ctx.NAPI.tick(1 / 60); if (st !== 'play') break; } if (st === 'play' && r.ctx.NAPI.humans() === 0) st = 'empty'; } catch (e) { console.error('brawl tick', e); st = 'err'; }
    if (st !== 'play') { finish(r, st); continue; }
    if (t - M.sent >= 48) { M.sent = t; let body, ev; try { body = JSON.stringify(r.ctx.NAPI.snap()); ev = JSON.stringify(r.ctx.NAPI.ev()); } catch (e) { console.error('brawl snap', e); finish(r, 'err'); continue; }
      for (const p of r.players) if (p.slot >= 0) send(p.ws, '{"t":"s","i":' + r.mid + ',"a":' + p.ack + ',"ev":' + ev + ',"s":' + body + '}'); }
  }
}
function onMsg(ws, m) {
  if (m.t === 'ping') return send(ws, { t: 'pong', c: m.c });
  if (m.t === 'hello') { ws.name = cleanName(m.name); if (!SCRIPT) return send(ws, { t: 'err', s: '서버에 대난투가 아직 준비되지 않았어요' }); if (String(m.v) !== VER) return send(ws, { t: 'err', s: '게임과 서버의 버전이 달라요 (게임 v' + String(m.v).slice(0, 8) + ' · 서버 v' + VER + '). 새로 고침 해 주세요' }); ws.hi = true; return send(ws, { t: 'rooms', list: roomList() }); }
  if (!ws.hi) return;
  const r = ws.room, p = r && r.players.find(q => q.ws === ws);
  if (m.t === 'k') { if (!r || !r.match || !p || p.slot < 0 || !KEYS.has(m.k)) return; p.ack = int(m.s, 0, 1e9, p.ack); try { r.ctx.NAPI.key(p.slot, m.k, m.d ? 1 : 0); } catch (e) { console.error('brawl key', e); } return; }
  if (m.t === 'list') return send(ws, { t: 'rooms', list: roomList() });
  if (m.t === 'create') { if (r) return; if (rooms.size >= 30) return send(ws, { t: 'err', s: '방이 너무 많아요. 잠시 뒤에 다시 해 주세요' }); const nr = { id: 'r' + (++ridN), host: 0, players: [], set: Object.assign({}, DEF_SET), match: null, ctx: null, mid: 0 }; rooms.set(nr.id, nr); enter(ws, nr, m); nr.host = nr.players[0].pid; lobby(nr); listAll(); return; }
  if (m.t === 'join') { if (r) return; const jr = rooms.get(String(m.id)); if (!jr) return send(ws, { t: 'err', s: '방이 없어졌어요' }); if (jr.match) return send(ws, { t: 'err', s: '경기 중인 방이에요. 끝나면 들어갈 수 있어요' }); if (jr.players.length >= 8) return send(ws, { t: 'err', s: '방이 가득 찼어요' }); return enter(ws, jr, m); }
  if (!r || !p) return;
  if (m.t === 'leave') return leave(ws);
  if (m.t === 'rdy') { if (r.match && +m.i === r.mid) p.rdy = true; return; }
  if (r.match) return;
  if (m.t === 'pick') { p.ci = int(m.ci, 0, NCH - 1, p.ci); p.sk = int(m.sk, 0, 9, 0); return lobby(r); }
  if (m.t === 'set') { if (p.pid !== r.host) return; r.set = cleanSet(m.set, r); return lobby(r); }
  if (m.t === 'start') { if (p.pid !== r.host) return; return start(r); }
}
function attach() {
  W = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: { threshold: 600 } });
  W.on('connection', ws => { ws.room = null; ws.hi = false; ws.name = '손님'; ws.last = Date.now(); ws.cnt = 0;
    ws.on('message', (raw, isBin) => { ws.last = Date.now(); if (isBin || ++ws.cnt > 200) return ws.terminate(); let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; } if (!m || typeof m !== 'object') return; try { onMsg(ws, m); } catch (e) { console.error('brawl msg', e); } });
    ws.on('close', () => leave(ws)); ws.on('error', () => { }); });
  setInterval(() => { const t = Date.now(); for (const ws of W.clients) { ws.cnt = 0; if (t - ws.last > 25000) ws.terminate(); } }, 1000);
  setInterval(tickAll, 1000 / 60);
  return W;
}
module.exports = { attach, rooms };
