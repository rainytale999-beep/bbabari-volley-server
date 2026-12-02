'use strict';
/* 빱트리스!! — 방 목록·대기실 + 입력 전달. 주소: wss://<게임 서버>/bbt (king.js 바탕)
   게임 계산은 각자 화면에서 한다(같은 씨앗 + 같은 입력 = 같은 결과). 서버는 1초에 20번, 모든 사람의 입력을 한 묶음으로 나눠 줄 뿐이다(전송량 아주 적음).
   - 자리 3개. 방장이 스테이지를 정하고 시작. 한 방에서 같은 캐릭터는 한 명만(빱찌·밤이도·미돼)
   - 2초마다 각자 상태 지문을 보낸다. 기준(방장)과 다른 사람이 있으면 기준의 상태를 받아 그 사람에게 넘겨 다시 맞춘다
   - 도중에 들어오거나 끊겼다 돌아온 사람도 같은 방법(기준의 상태 받기)으로 이어서 한다 */
const { WebSocketServer } = require('ws');
const rooms = new Map();
const MAX_ROOMS = 100, MAX_SEAT = 8, NCH = 15, NMAP = 13, NDIFF = 4, MODES = ['ffa', 'team', 'boss'], FRAME_MS = 1000 / 30 /* v1.64 1초에 30번 나눠 준다(예전 20번): 조작이 화면에 닿기까지의 시간을 줄인다 */, TPF = 2 /* 묶음 하나 = 2틱 */, DIFFS = ['easy', 'normal', 'hard'], SNAP_MAX = 900000;
const str = (v, n) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const int = (v, a, b, d) => { v = Math.round(+v); return Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
function newId() { let id; do { id = String(1000 + Math.floor(Math.random() * 9000)); } while (rooms.has(id)); return id; }
function seatOf(r, ws) { return r.seats.indexOf(ws); }
function freeCh(r, ch, me) { const used = new Set(r.seats.filter(s => s && s !== me).map(s => s.ch)); if (!used.has(ch)) return ch; for (let i = 0; i < NCH; i++) if (!used.has(i)) return i; return ch; }
function info(r, ws) { return { t: 'room', id: r.id, title: r.title, lock: !!r.pw, cfg: r.cfg, host: seatOf(r, r.host), me: seatOf(r, ws), run: !!r.run, carry: 1,
  seats: r.seats.map((s, i) => s ? { name: s.name, ch: s.ch, team: s.team | 0, ready: !!r.ready[i] } : null) }; }
function pushInfo(r) { for (const ws of r.seats) if (ws) send(ws, info(r, ws)); }
function listOf() { return [...rooms.values()].map(r => ({ id: r.id, title: r.title, lock: !!r.pw, n: r.seats.filter(Boolean).length, max: MAX_SEAT, run: !!r.run, mode: r.cfg.mode, map: r.cfg.map, t: r.run ? Math.floor(r.run.f * FRAME_MS / 1000) : 0 })); }

/* ---------- 한 판 ---------- */
const emptyIn = () => [0, 0, 0, 0]; // [dx(-1~1), dy(-1~1), 꾹 누름(0/1), 한 번짜리(1 탄 바꾸기 · 2 아이템 · 감정 번호 × 4)]
function refOf(run) { return run.pl.findIndex(p => p.ws && !p.gone && !p.sync); } // 기준 = 접속해 있고 맞춰져 있는 첫 사람(보통 방장)
/* v1.65 프레임 타이머는 진행 중인 판이 있을 때만 돈다(전에는 방이 없어도 1초에 200번 깨어나 쉬는 서버 CPU 의 대부분을 썼음). 판이 시작될 때 켜고, 진행 중인 판이 없어지면 스스로 꺼진다 */
let zTimer = null, zTick = null;
function zWake() { if (!zTimer && zTick) zTimer = setInterval(zTick, 5); }
function startRun(r) {
  const pl = []; r.seats.forEach(ws => { if (ws) pl.push({ ws, name: ws.name, ch: ws.ch, team: ws.team | 0, cid: ws.cid, rk: ws.rk || '', gone: false, sync: false, inp: emptyIn(), syncAt: 0 }); });
  r.run = { f: 0, seed: (Math.random() * 2147483647) | 0, cfg: Object.assign({}, r.cfg), pl, evq: [], hs: new Map(), t0: Date.now() };
  pl.forEach((p, i) => send(p.ws, startMsg(r, i, 0)));
  zWake();
}
function startMsg(r, me, resume) { const run = r.run; return { t: 'start', seed: run.seed, cfg: run.cfg, players: run.pl.map(p => ({ name: p.name, ch: p.ch, team: p.team })), me, resume: resume ? 1 : 0, f: run.f, tpf: TPF, fms: FRAME_MS }; }
function askSnap(r, to) { // 기준의 상태를 받아 to 번 사람에게 넘긴다(다음 묶음이 끝난 시점의 상태)
  const run = r.run, ref = refOf(run), now = Date.now(), p = run.pl[to]; if (ref < 0 || ref === to || !p || !p.ws) return false; if (now - p.syncAt < 4000) return true;
  p.syncAt = now; p.sync = true; send(run.pl[ref].ws, { t: 'snapReq', to, f: run.f + 1 }); return true;
}
function joinRun(r, ws) { // 진행 중인 방: 끊겼던 사람만 제자리로 돌아온다(새 사람은 판이 끝날 때까지 대기실에서 기다림)
  const run = r.run; const i = run.pl.findIndex(p => p.gone && p.cid && p.cid === ws.cid); if (i < 0) return false;
  const p = run.pl[i]; p.ws = ws; p.gone = false; p.inp = emptyIn(); p.name = ws.name; if (ws.rk) p.rk = ws.rk; run.evq.push({ k: 'back', p: i });
  p.sync = true; p.syncAt = 0; send(ws, startMsg(r, i, 1)); if (!askSnap(r, i)) p.sync = false; return true;
}
function leaveRun(r, ws) { const run = r.run; if (!run) return; const i = run.pl.findIndex(p => p.ws === ws); if (i < 0) return; const p = run.pl[i]; p.ws = null; p.gone = true; p.sync = false; p.inp = emptyIn(); run.evq.push({ k: 'gone', p: i });
  if (!run.pl.some(q => q.ws)) endRun(r); }
/* v1.71 빱트리스 랭킹(멀티 승리 수): 판이 끝나면 각자 화면이 이긴 사람 번호를 보낸다(t:'end', w). 서버는 계산을 안 하므로
   두 사람 이상이 같은 결과를 보내면 그때 바로, 아니면 판을 닫을 때 남아 있는 사람이 모두 같은 결과를 보냈으면 이긴 사람(사람만)에게 1승.
   개인전은 사람이 둘 이상, 팀전은 양쪽 팀에 사람이 있어야 한다. 보스전·도전은 세지 않는다 */
function tryRank(run, fin) { if (run.ranked || !run.rep || !module.exports.onWin) return; const c = run.cfg, hum = run.pl.length; if (c.mode !== 'ffa' && c.mode !== 'team') return;
  if (hum < 2 || (c.mode === 'team' && new Set(run.pl.map(p => p.team)).size < 2)) return;
  const cnt = new Map(); for (const v of run.rep.values()) cnt.set(v, (cnt.get(v) || 0) + 1); let key = null;
  for (const [v, n] of cnt) if (n >= 2) key = v;
  if (key == null && fin) { const live = run.pl.map((p, i) => i).filter(i => run.pl[i].ws); const vs = new Set(live.map(i => run.rep.get(i))); if (live.length && vs.size === 1 && !vs.has(undefined)) key = [...vs][0]; }
  if (key == null) return; run.ranked = true;
  for (const i of JSON.parse(key)) { const p = run.pl[i]; if (p && p.rk) try { module.exports.onWin(p.rk, p.name); } catch (e) { console.error('bbt rank', e); } } }
function endRun(r) { if (r.run) tryRank(r.run, true); r.run = null; r.ready.fill(false); if (r.seats.some(Boolean)) pushInfo(r); }
function frame(r) {
  const run = r.run; run.f++; const m = { t: 'f', f: run.f, i: run.pl.map(p => p.inp), a: run.pl.map(p => p.seq || 0) /* 각자의 입력을 몇 번째 것까지 받았는지(내 캐릭터 미리 움직이기에 쓴다) */ }; if (run.evq.length) { m.e = run.evq; run.evq = []; }
  const s = JSON.stringify(m); for (const p of run.pl) { if (p.ws) send(p.ws, s); p.inp = [p.inp[0], p.inp[1], p.inp[2], 0]; } // 방향·꾹 누름은 이어지고, 한 번짜리는 지운다
  if (run.f % 200 === 0) for (const k of run.hs.keys()) if (k < run.f - 400) run.hs.delete(k);
  if (run.f > 30 * 60 * 20 || (run.endAt && run.f >= run.endAt)) endRun(r); // 한 판이 20분이 넘으면 끝낸다
}
function onHash(r, ws, m) { // 상태 지문 비교: 기준과 다르면 그 사람을 다시 맞춘다
  const run = r.run, i = run.pl.findIndex(p => p.ws === ws); if (i < 0 || run.pl[i].sync) return; const f = int(m.f, 0, 1e9, -1), h = int(m.h, -2147483648, 4294967295, 0); if (f < run.f - 400 || f > run.f) return;
  let o = run.hs.get(f); if (!o) run.hs.set(f, o = {}); o[i] = h; const ref = refOf(run); if (ref < 0 || o[ref] == null) return;
  for (const k in o) if (+k !== ref && o[k] !== o[ref] && run.pl[k] && run.pl[k].ws && !run.pl[k].sync) { console.log('bbt desync room', r.id, 'frame', f, 'player', k); askSnap(r, +k); }
}

/* ---------- 방 ---------- */
function leaveRoom(ws) {
  const r = rooms.get(ws.room); ws.room = null; if (!r) return; const i = seatOf(r, ws); if (i >= 0) { r.seats[i] = null; r.ready[i] = false; }
  leaveRun(r, ws);
  if (!r.seats.some(Boolean)) { rooms.delete(r.id); return; }
  if (r.host === ws) r.host = r.seats.find(Boolean); pushInfo(r);
}
function onMsg(ws, m) {
  const t = m.t;
  if (t === 'i') { const r = rooms.get(ws.room), run = r && r.run; if (!run) return; const p = run.pl.find(q => q.ws === ws); if (!p || !Array.isArray(m.i)) return; const a = m.i, b = p.inp; p.seq = int(m.q, 0, 2e9, p.seq || 0);
    b[0] = int(a[0], -1, 1, 0); b[1] = int(a[1], -1, 1, 0); b[2] = int(a[2], 0, 1, 0); b[3] |= int(a[3], 0, 63, 0); return; }
  if (t === 'h') { const r = rooms.get(ws.room); if (r && r.run) onHash(r, ws, m); return; }
  if (t === 'snap') { const r = rooms.get(ws.room), run = r && r.run; if (!run) return; const ref = refOf(run); if (ref < 0 || run.pl[ref].ws !== ws) return; const to = run.pl[int(m.to, 0, MAX_SEAT - 1, -1)]; if (!to || !to.ws || typeof m.s !== 'string' || m.s.length > SNAP_MAX) return;
    send(to.ws, { t: 'snap', f: int(m.f, 0, 1e9, 0), s: m.s }); to.sync = false; return; }
  if (t === 'end') { const r = rooms.get(ws.room), run = r && r.run; if (!run) return; { const pi = run.pl.findIndex(p => p.ws === ws), hum = run.pl.length; if (pi >= 0 && Array.isArray(m.w) && m.w.length <= 8) { const w = [...new Set(m.w.map(x => int(x, -1, 99, -1)))].filter(x => x >= 0 && x < hum).sort((a, b) => a - b); (run.rep || (run.rep = new Map())).set(pi, JSON.stringify(w)); tryRank(run, false); } } const ref = refOf(run); if (ref >= 0 && run.pl[ref].ws === ws && !run.endAt) run.endAt = run.f + 90; return; } // 다른 사람도 끝 장면까지 받도록 3초 더 보낸 뒤 끝낸다
  if (t === 'hello') { ws.name = str(m.name, 10) || '빱알이'; ws.ch = int(m.ch, 0, NCH - 1, 0); ws.cid = str(m.cid, 24); if (typeof m.k === 'string' && /^[A-Za-z0-9+/=_.-]{8,128}$/.test(m.k)) ws.rk = m.k; return send(ws, { t: 'hi' }); }
  if (t === 'list') return send(ws, { t: 'rooms', list: listOf() });
  if (t === 'create') {
    if (ws.room) leaveRoom(ws); if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: '방이 가득 찼어요. 잠시 뒤에 다시 시도해 주세요.' });
    const mode = MODES.includes(m.mode) ? m.mode : 'ffa';
    const r = { id: newId(), title: str(m.title, 20) || (ws.name || '빱알이') + '의 유모차 대전', pw: str(m.pw, 12), host: ws, seats: new Array(MAX_SEAT).fill(null), ready: new Array(MAX_SEAT).fill(false), cfg: { mode, map: mode === 'boss' ? 12 : int(m.map, 0, NMAP - 2, 0), pc: int(m.pc, 0, 7, 0), df: int(m.df, 0, NDIFF - 1, 1) }, run: null };
    ws.team = 0; r.seats[0] = ws; rooms.set(r.id, r); ws.room = r.id; return pushInfo(r);
  }
  if (t === 'join') {
    const r = rooms.get(str(m.id, 8)); if (!r) return send(ws, { t: 'err', m: '방이 없어졌어요.' });
    if (r.pw && str(m.pw, 12) !== r.pw) return send(ws, { t: 'err', m: '비밀번호가 달라요.', pw: 1, id: r.id });
    if (ws.room === r.id) return pushInfo(r); if (ws.room) leaveRoom(ws);
    const i = r.seats.indexOf(null); if (i < 0) return send(ws, { t: 'err', m: '자리가 다 찼어요.' });
    
    r.seats[i] = ws; r.ready[i] = false; ws.room = r.id; ws.ch = freeCh(r, ws.ch, ws); { const a = r.seats.filter(o => o && o !== ws && (o.team | 0) === 0).length, b = r.seats.filter(o => o && o !== ws && (o.team | 0) === 1).length; ws.team = a <= b ? 0 : 1; } pushInfo(r); if (r.run) joinRun(r, ws); return;
  }
  if (t === 'leave') { if (ws.room) leaveRoom(ws); return send(ws, { t: 'left' }); }
  const r = rooms.get(ws.room); if (!r) return; const i = seatOf(r, ws); if (i < 0) return;
  if (t === 'ch') { if (r.run) return; const c = int(m.ch, 0, NCH - 1, 0); if (r.seats.some(s => s && s !== ws && s.ch === c)) return send(ws, { t: 'err', m: '다른 사람이 고른 캐릭터예요.' }); ws.ch = c; return pushInfo(r); }
  if (t === 'ready') { if (r.run) return; r.ready[i] = !!m.v; return pushInfo(r); }
  if (t === 'team') { if (r.run) return; ws.team = int(m.v, 0, 1, 0); return pushInfo(r); }
  if (t === 'cfg') { if (ws !== r.host || r.run) return; if (MODES.includes(m.mode)) { r.cfg.mode = m.mode; if (m.mode === 'boss') r.cfg.map = 12; else if (r.cfg.map === 12) r.cfg.map = 0; } if (Number.isInteger(m.map) && m.map >= 0 && m.map < NMAP && (r.cfg.mode === 'boss') === (m.map === 12)) r.cfg.map = m.map; if (Number.isInteger(m.pc) && m.pc >= 0 && m.pc <= 7) r.cfg.pc = m.pc; if (Number.isInteger(m.df) && m.df >= 0 && m.df < NDIFF) r.cfg.df = m.df; if (typeof m.title === 'string') r.title = str(m.title, 20) || r.title; return pushInfo(r); }
  if (t === 'start') { if (ws !== r.host || r.run) return; if (r.seats.some((s, k) => s && s !== r.host && !r.ready[k])) return send(ws, { t: 'err', m: '아직 준비하지 않은 사람이 있어요.' }); if (r.cfg.mode !== 'boss' && r.seats.filter(Boolean).length + r.cfg.pc < 2) return send(ws, { t: 'err', m: '두 명 이상이어야 시작할 수 있어요. PC로 채워 보세요.' }); if (r.cfg.mode === 'team') { const tm = new Set(r.seats.filter(Boolean).map(o => o.team | 0)); if (tm.size < 2 && r.cfg.pc < 1) return send(ws, { t: 'err', m: '두 팀으로 나뉘어야 해요. 팀을 바꾸거나 PC로 채워 보세요.' }); } startRun(r); return pushInfo(r); }
  if (t === 'say') { const s = str(m.s, 60); if (s) for (const o of r.seats) if (o) send(o, { t: 'say', p: i, name: ws.name, s }); return; }
}
function attach() {
  const sw = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  sw.on('connection', ws => {
    ws.room = null; ws.last = Date.now(); ws.cnt = 0; ws.name = '빱알이'; ws.ch = 0; ws.cid = ''; ws.team = 0;
    ws.on('message', (raw, isBin) => { ws.last = Date.now(); if (isBin || ++ws.cnt > 160) return ws.terminate(); let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; } if (!m || typeof m !== 'object') return; try { onMsg(ws, m); } catch (e) { console.error('bbt msg', e); } });
    ws.on('pong', () => { ws.last = Date.now(); }); ws.on('close', () => leaveRoom(ws)); ws.on('error', () => { });
  });
  let tick = 0;
  setInterval(() => { const t = Date.now(); tick++; for (const ws of sw.clients) { ws.cnt = 0; if (t - ws.last > 45000) ws.terminate(); else if (tick % 10 === 0) try { ws.ping(); } catch (e) { } } }, 1000);
  zTick = () => { let any = false; const now = Number(process.hrtime.bigint() / 1000000n); for (const r of rooms.values()) if (r.run) { any = true; const run = r.run; if (!run.nx || now - run.nx > 250) run.nx = now; /* 처음이거나 크게 밀렸으면 지금부터 다시 센다 */ let n = 0; while (r.run === run && now >= run.nx && n++ < 3) { run.nx += FRAME_MS; try { frame(r); } catch (e) { console.error('bbt frame', e); endRun(r); } } }
    if (!any && ![...rooms.values()].some(r => r.run)) { clearInterval(zTimer); zTimer = null; } }; // 5ms 마다 살펴서, 때가 된 방만 묶음을 내보낸다(시계가 밀려도 평균 빠르기는 정확히 1초 30번). v1.65 진행 중인 판이 하나도 없으면 타이머를 끈다
  zWake();
  return sw;
}
function roomsHttp(res) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(listOf())); }
module.exports = { attach, rooms, roomsHttp, timerOn: () => !!zTimer, onWin: null }; // onWin(랭킹 키, 이름) — server.js 가 채움
