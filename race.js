'use strict';
/* 빱찌배 아무나 경마 — 같이 하기. 주소: wss://<게임 서버>/race
   서버가 하는 일: 방 목록, 단계(걸기 → 뒷거래 → 경주 → 정산) 시간 재기, 치즈 계산.
   경주 자체는 각자 브라우저가 같은 씨앗으로 똑같이 계산하고, 들어온 순서만 서버에 알려 준다(여럿이 다르면 많은 쪽을 믿음).
   방: 최대 4명. 방장이 나가면 다음 사람이 방장이 된다. */
const { WebSocketServer } = require('ws');
const rooms = new Map(); let seq = 1, pid = 1;
const DEALS = { shoe: ['up', 15, .7], cheer: ['up', 10, .7], vita: ['up', 25, .65], note: ['up', 5, 1], oil: ['dn', 15, .7], screw: ['dn', 20, .7], milk: ['dn', 20, .7] };
const TRACKS = ['turf', 'apt', 'hwy', 'office', 'mart', 'wed', 'beach'], TCOST = 40, HIDE = 10, LOANS = [50, 100, 300], CALLC = { audit: 20, tip: 15 };
const IDS = ['bbabjji', 'goseum', 'barcode', 'sene', 'dalgareum', 'jiae', 'bami', 'mandu', 'iseu', 'chiwa', 'mungbek', 'midwae', 'banban', 'snurse', 'darai', 'benihu', 'bbang', 'chiyak', 'gidarim', 'prurose', 'jisehan'];
const SEC = { bet: +process.env.RACE_BET || 50, deal: +process.env.RACE_DEAL || 45, bid: +process.env.RACE_BID || 8, race: 330, result: +process.env.RACE_RESULT || 40 };
const txt = (v, n) => String(v == null ? '' : v).replace(/[<>&"'`\\\u0000-\u001f]/g, '').trim().slice(0, n);
const num = (v, a, b, d) => { v = Math.floor(+v); return Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };
const mix = l => { l = l.slice(); for (let i = l.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [l[i], l[j]] = [l[j], l[i]]; } return l; };
const topK = n => n >= 8 ? 3 : n >= 5 ? 2 : 1;
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
const list = () => [...rooms.values()].map(r => ({ id: r.id, title: r.title, host: (r.ps.find(p => p.id === r.host) || {}).name || '', n: r.ps.length, rounds: r.rounds, pw: r.pw ? 1 : 0, on: r.phase !== 'wait' && r.phase !== 'end' ? 1 : 0, full: r.ps.length > 3 ? 1 : 0 }));
// 한 사람에게 보일 만큼만: 남의 숨긴 표와 뒷거래는 경주가 시작돼야 보임
function view(r, me) { const open = r.phase === 'race' || r.phase === 'result' || r.phase === 'end', see = p => p === me || open; return { id: r.id, title: r.title, host: r.host, rounds: r.rounds, round: r.round, n: r.n, phase: r.phase, seed: r.seed, ids: r.ids, cast: r.cast, trk: open ? r.trk : null, trkBy: open ? r.trkBy : null, trkNo: open ? r.trkNo : null, trkV: open ? r.trkV : 0, trkB: open ? r.trkB : 0, bid: r.phase === 'bid' ? { n: r.bid, price: r.price, step: STEP[r.bid], bn: BONUS[r.bid + 1], back: Math.floor((me.paid || 0) / 2), inn: me.trk && me.paid ? 1 : 0, last: r.bid === STEP.length - 1 ? 1 : 0 } : null, callee: r.callee, y: r.y, left: Math.max(0, r.end - Date.now()), players: r.ps.map(p => ({ id: p.id, name: p.name, cheese: p.cheese, debt: p.debt, ban: p.ban, rdy: p.rdy ? 1 : 0, hit: p.hit, nd: p.nd, nl: p.nl, gain: p.gain, bet: !p.bet ? null : r.phase === 'bet' && p !== me ? { hide: 1 } : p.bet.hide && !see(p) ? { hide: 1 } : p.bet, deals: see(p) ? p.deals : [], tr: open ? p.tr : null })) }; }
const push = (r, ph) => { for (const p of r.ps) send(p.ws, { t: 'st', q: view(r, p), ph: ph ? 1 : 0 }); };
function phase(r, ph, sec) { clearTimeout(r.tm); r.phase = ph; r.end = Date.now() + (sec || 0) * 1000; for (const p of r.ps) p.rdy = ph === 'deal' && !p.bet || ph === 'bid' && !p.paid ? 1 : 0; /* 안 건 사람은 뒷거래를 기다리게 하지 않음 */ push(r, 1); if (sec) r.tm = setTimeout(() => { try { next(r); } catch (e) { console.error('race phase', e); } }, sec * 1000 + 2500); }
const CASTC = ['a', 'b', 'c', 'd'], CASTH = ['p', 'q', 'r', 's', 't', 'u'];
function round(r) { r.round++; r.seed = Math.random() * 1e9 | 0; r.ids = mix(IDS).slice(0, r.n); r.cast = { c: CASTC[r.round % 4], h: r.hs[r.round % 6] }; r.trk = null; r.trkBy = null; r.trkNo = []; r.trkV = 0; r.trkB = 0; r.bid = 0; r.y = undefined; r.callee = 0; r.ords = []; for (const p of r.ps) { p.bet = null; p.deals = []; p.trk = null; p.tr = null; p.paid = 0; p.gain = 0; if (p.cheese < 10 && !p.ban) p.cheese = 30; } phase(r, 'bet', SEC.bet); }
function next(r) {
  if (r.phase === 'bet') { if (r.ps.some(p => p.bet)) phase(r, 'deal', SEC.deal); else { r.phase = 'deal'; next(r); } }
  else if (r.phase === 'deal') { if (one(inn(r))) setT(r); else { r.bid = 0; r.price = TCOST; for (const p of r.ps) p.y = 0; phase(r, 'bid', SEC.bid); } }
  else if (r.phase === 'bid') bidUp(r);
  else if (r.phase === 'race') { settle(r); phase(r, 'result', SEC.result); }
  else if (r.phase === 'result') { if (r.round >= r.rounds) phase(r, 'end'); else round(r); }
}
// 트랙 바꾸기: 고른 트랙이 갈리면 돈을 더 얹는 레이스. 진 사람은 그만뒀든 끝까지 버텼든 절반을 수수료로 뗀다(소닉: 뒷거래는 비정한 거다). 끝까지 남은 트랙으로 바뀐다. 다 그만두거나 다섯 번을 버티면 뽑는다. 많이 얹고 이기면 맞혔을 때 배당에 덤(BONUS)
const STEP = [5, 5, 10, 10, 20], BONUS = [0, 5, 8, 12, 16, 20], inn = r => r.ps.filter(p => p.trk && p.paid), one = l => new Set(l.map(p => p.trk)).size < 2;
function drop(r, p) { const v = Math.floor(p.paid / 2); p.cheese += v; p.nd--; p.tr = { k: p.trk, ok: 0 }; r.trkNo.push({ n: p.name, k: p.trk, v }); p.paid = 0; }
function setT(r) { const l = inn(r); if (l.length) { r.trk = l[Math.random() * l.length | 0].trk; for (const p of l) if (p.trk !== r.trk) drop(r, p); const w = inn(r); for (const p of w) p.tr = { k: p.trk, ok: 1 }; r.trkB = BONUS[r.bid] || 0; if (r.trkB) for (const p of w) if (p.bet) p.bet.bn = r.trkB; r.trkBy = w.map(p => p.name).join(', '); r.trkV = Math.max(...w.map(p => p.paid)); } go(r); }
function bidUp(r) { const l = inn(r), s = STEP[r.bid]; if (one(l)) return setT(r); const up = l.filter(p => p.y && p.cheese >= s); if (!up.length) return setT(r); for (const p of l) if (up.includes(p)) { p.cheese -= s; p.paid += s; } else drop(r, p); r.price += s; r.bid++; if (one(up) || r.bid >= STEP.length) return setT(r); for (const p of up) p.y = 0; phase(r, 'bid', SEC.bid); }
function go(r) { for (const p of r.ps) for (const d of p.deals) d.ok = Math.random() < DEALS[d.k][2] ? 1 : 0; const l = r.ps.filter(p => !p.ban), c = l[Math.random() * l.length | 0] || r.ps[0]; r.callee = c ? c.id : 0; phase(r, 'race', SEC.race); }
function settle(r) { const c = {}; let ord = null, m = 0; for (const o of r.ords) { const k = o.join(); c[k] = (c[k] || 0) + 1; if (c[k] > m) { m = c[k]; ord = o; } }
  for (const p of r.ps) { let g = 0; const b = p.bet; if (b && ord) { const at = b.ids.map(i => ord.indexOf(i) + 1), n = ord.length, win = b.k === 'win' ? at[0] === 1 : b.k === 'top' ? at[0] <= topK(n) : b.k === 'duo' ? at[0] + at[1] === 3 : at[0] === n; if (win) { g = Math.floor(b.v * b.o * (100 + (b.bn || 0)) / 100); p.hit++; } p.gain = g - b.v; } else if (b) { g = b.v; } p.cheese += g; if (p.ban) { p.ban = 0; p.debt = null; } else if (p.debt) { if (p.cheese >= p.debt.due) p.cheese -= p.debt.due; else { p.cheese = 0; p.ban = 1; } p.debt = null; } } }
const all = r => r.ps.length && r.ps.every(p => p.rdy);
function leave(ws) { const r = ws.room; if (!r) return; ws.room = null; const p = r.ps.find(q => q.ws === ws); r.ps = r.ps.filter(q => q !== p); if (!r.ps.length) { clearTimeout(r.tm); rooms.delete(r.id); return; } if (p && r.host === p.id) r.host = r.ps[0].id; if (p && r.phase === 'race' && r.callee === p.id && r.y === undefined) { r.y = 0; for (const q of r.ps) send(q.ws, { t: 'ans', y: 0 }); } if (r.phase !== 'wait' && r.phase !== 'end' && r.ps.length < 2) { const q = r.ps[0]; send(q.ws, { t: 'gone', s: '다른 사람이 모두 나가서 방이 닫혔습니다' }); q.ws.room = null; clearTimeout(r.tm); rooms.delete(r.id); return; } push(r, 0); if (['bet', 'deal', 'bid', 'race', 'result'].includes(r.phase) && all(r)) next(r); }
function join(ws, r, name) { const p = { id: pid++, ws, name: txt(name, 8) || '손님', cheese: 100, debt: null, ban: 0, bet: null, deals: [], hit: 0, nd: 0, nl: 0, gain: 0, rdy: 0 }; ws.room = r; ws.p = p; r.ps.push(p); if (!r.host) r.host = p.id; send(ws, { t: 'you', id: p.id }); push(r, 0); send(ws, { t: 'st', q: view(r, p), ph: 1 }); }
function onMsg(ws, m) {
  if (m.t === 'ping') return send(ws, { t: 'pong' });
  if (m.t === 'list') return send(ws, { t: 'list', l: list() });
  if (m.t === 'create') { if (ws.room) return; if (rooms.size >= 60) return send(ws, { t: 'err', s: '방이 너무 많습니다. 잠시 뒤에 다시 해 주세요' }); const r = { id: 'R' + (seq++), title: txt(m.title, 16) || '아무나 들어오세요', pw: txt(m.pw, 8), rounds: num(m.rounds, 1, 10, 5), n: num(m.n, 4, 12, 8), ps: [], host: 0, phase: 'wait', round: 0, end: 0, hs: mix(CASTH), ords: [] }; rooms.set(r.id, r); return join(ws, r, m.name); }
  if (m.t === 'join') { if (ws.room) return; const r = rooms.get(String(m.id)); if (!r) return send(ws, { t: 'err', s: '없어진 방입니다' }); if (r.pw && r.pw !== txt(m.pw, 8)) return send(ws, { t: 'err', s: '비밀번호가 다릅니다' }); if (r.ps.length > 3) return send(ws, { t: 'err', s: '방이 꽉 찼습니다' }); if (r.phase !== 'wait' && r.phase !== 'end') return send(ws, { t: 'err', s: '이미 경주가 시작된 방입니다' }); return join(ws, r, m.name); }
  if (m.t === 'leave') return leave(ws);
  const r = ws.room, p = ws.p; if (!r || !p) return;
  if (m.t === 'start') { if (p.id !== r.host || r.ps.length < 2 || r.phase !== 'wait' && r.phase !== 'end') return; r.round = 0; r.hs = mix(CASTH); for (const q of r.ps) Object.assign(q, { cheese: 100, debt: null, ban: 0, hit: 0, nd: 0, nl: 0, gain: 0 }); return round(r); }
  if (m.t === 'bet' && r.phase === 'bet' && !p.rdy) { const b = m.b; if (b && !p.ban && ['win', 'top', 'duo', 'last'].includes(b.k) && Array.isArray(b.ids) && b.ids.length === (b.k === 'duo' ? 2 : 1) && b.ids.every(i => r.ids.includes(i)) && new Set(b.ids).size === b.ids.length) { const hide = b.hide && p.cheese > HIDE ? 1 : 0, v = num(b.v, 1, p.cheese - (hide ? HIDE : 0), 0), o = Math.max(1, Math.min(120, +b.o || 1)); if (v > 0) { p.bet = { k: b.k, ids: b.ids.slice(), v, o: Math.round(o * 10) / 10, hide }; p.cheese -= v + (hide ? HIDE : 0); } } p.rdy = 1; push(r, 0); if (all(r)) next(r); return; }
  if (m.t === 'loan' && (r.phase === 'bet' || r.phase === 'deal') && !p.debt && !p.ban && LOANS.includes(+m.p)) { p.debt = { p: +m.p, due: Math.round(m.p * 1.5) }; p.cheese += +m.p; p.nl++; return push(r, 0); }
  if (m.t === 'deal' && r.phase === 'deal' && !p.rdy) { if (!p.ban && p.bet) { for (const d of (Array.isArray(m.l) ? m.l : []).slice(0, 2)) { const D = d && DEALS[d.k]; if (!D || !r.ids.includes(d.id) || p.cheese < D[1] || p.deals.some(q => q.k === d.k)) continue; p.cheese -= D[1]; p.nd++; p.deals.push({ k: d.k, id: d.id, ok: 1 }); } if (m.trk && TRACKS.includes(m.trk) && p.cheese >= TCOST) { p.cheese -= TCOST; p.nd++; p.trk = m.trk; p.paid = TCOST; } } p.rdy = 1; push(r, 0); if (all(r)) next(r); return; }
  if (m.t === 'bid' && r.phase === 'bid' && !p.rdy) { p.y = m.y ? 1 : 0; p.rdy = 1; push(r, 0); if (all(r)) next(r); return; }
  if (m.t === 'ans' && r.phase === 'race' && r.y === undefined && (p.id === r.callee || m.late)) { r.y = m.y ? 1 : 0; const c = CALLC[m.k]; if (r.y && c && p.id === r.callee) p.cheese = Math.max(0, p.cheese - c); for (const q of r.ps) send(q.ws, { t: 'ans', y: r.y }); return; }
  if (m.t === 'done' && r.phase === 'race' && !p.rdy) { if (Array.isArray(m.o) && m.o.length === r.ids.length && r.ids.every(i => m.o.includes(i))) r.ords.push(m.o.map(String)); p.rdy = 1; push(r, 0); if (all(r)) next(r); else if (r.ords.length === 1) { clearTimeout(r.tm); r.end = Date.now() + 25000; r.tm = setTimeout(() => next(r), 25000); } return; }
  if (m.t === 'next' && r.phase === 'result' && !p.rdy) { p.rdy = 1; push(r, 0); if (all(r)) next(r); }
}
function attach() { const w = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  w.on('connection', ws => { ws.room = null; ws.last = Date.now(); ws.cnt = 0;
    ws.on('message', (raw, isBin) => { ws.last = Date.now(); if (isBin || ++ws.cnt > 40) return ws.terminate(); let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; } if (!m || typeof m !== 'object') return; try { onMsg(ws, m); } catch (e) { console.error('race msg', e); } });
    ws.on('close', () => leave(ws)); ws.on('error', () => { }); });
  setInterval(() => { const t = Date.now(); for (const ws of w.clients) { ws.cnt = 0; if (t - ws.last > 45000) ws.terminate(); } }, 1000);
  return w; }
module.exports = { attach, rooms };
