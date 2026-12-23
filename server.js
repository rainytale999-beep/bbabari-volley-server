'use strict';
/* ===== 빱알이 배구 — 게임 서버 =====
   하는 일: (1) index.html·assets 제공  (2) 방 관리  (3) 경기 계산(초당 60번)  (4) 접속자에게 화면 상태 전송
   실행: npm install  →  npm start   (기본 포트 8080, 환경변수 PORT 로 변경) */
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const Core = require('./core.js'), R = require('./room.js'), Fight = require('./fight.js'), Night = require('./night.js'), Soccer = require('./soccer.js'), Brawl = require('./brawl.js'), Shoot = require('./shoot.js'), Quiz = require('./quiz.js'), Zombie = require('./zombie.js'), King = require('./king.js'), Bbt = require('./bbt.js'), Bbd = require('./bbd.js'), Katana = require('./katana.js'), Race = require('./race.js'); // v1.78 아무나 경마(/race) // v1.76 빱찌3D 카타나 채팅(/katana) // v1.70 빱트리스!!(/bbt) // v1.66 빱찌의 패왕전설(/king) // v1.63 잠못드는 빱찌의 밤(/zombie) // v1.46 지구정복 자격시험(/quiz) // v1.30 격투 연결 중계(배구와 따로)

const SERVER_VER = '1.78'; // 첫 화면 글자에 표시(배포가 반영됐는지 확인용)
const PORT = +process.env.PORT || 8080, ROOT = path.join(__dirname, '..');
const MAX_ROOMS = 40, MAX_SPECS = 10, DT = Core.DT;
const MIME = { '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.txt': 'text/plain; charset=utf-8' };

/* v1.36 랭킹: 솔로 = PC와 혼자 하기 승리 수(앱이 보냄, 45초에 1번까지), 대전 = 온라인에서 사람끼리 붙어 이긴 횟수(서버가 직접 셈), 도전 = 도전 모드 최고 점수(앱이 보냄)
   저장 파일은 서버 폴더 바깥(한 단계 위)에 둔다 → GitHub 자동 배포로 서버 파일이 바뀌어도 기록은 남는다 */
/* v1.38 랭킹이 서버 재시작(자동 배포)마다 초기화되던 문제: 서버 폴더 위(/opt)는 서버 계정(ubuntu)이 쓸 수 없어 저장이 늘 실패했음
   → 서버 계정의 홈 폴더(/home/ubuntu/bbv_rank.json)에 저장. GitHub 배포와 상관없는 자리라 기록이 남는다. 저장 상태는 /health 에 표시 */
const RANK_FILE = process.env.RANK_FILE || path.join(require('os').homedir(), 'bbv_rank.json'), CHAL_KINDS = ['serve', 'spike', 'recv', 'rally']; // v1.40 스파이크 리시브 추가
let RK = { solo: {}, duel: {}, chal: { serve: {}, spike: {}, recv: {}, rally: {} }, chalV: 2, shoot: {}, quiz: {}, zomb: {}, king: {}, bbt: {}, bbd: {}, brawl: {}, night: {} }, rkDirty = false; const rkSoloAt = new Map();
let rkSave = '아직 저장 안 함';
try { const o = JSON.parse(fs.readFileSync(RANK_FILE, 'utf8')); if (o && o.solo) RK.solo = o.solo; if (o && o.duel) RK.duel = o.duel; if (o && o.shoot) RK.shoot = o.shoot; if (o && o.quiz) RK.quiz = o.quiz; if (o && o.zomb) RK.zomb = o.zomb; if (o && o.king) RK.king = o.king; if (o && o.bbt) RK.bbt = o.bbt; if (o && o.bbd) RK.bbd = o.bbd; if (o && o.brawl) RK.brawl = o.brawl; if (o && o.night) RK.night = o.night; if (o && o.chal && o.chalV === 2) for (const c of CHAL_KINDS) RK.chal[c] = o.chal[c] || {}; else if (o && o.chal) rkDirty = true; rkSave = '불러옴'; } // v1.40 도전은 점수제로 바뀌어 예전(연속·회) 기록은 한 번 비움
catch (e) { if (e.code === 'ENOENT') rkDirty = true; else rkSave = '불러오기 실패: ' + e.message; } // 파일이 없으면 바로 한 번 저장해서 쓸 수 있는 자리인지 확인
setInterval(() => { if (!rkDirty) return; rkDirty = false; const tmp = RANK_FILE + '.tmp'; fs.writeFile(tmp, JSON.stringify(RK), e => { if (e) { rkDirty = true; rkSave = '저장 실패: ' + e.message; return console.error('rank save', e.message); }
  fs.rename(tmp, RANK_FILE, e2 => { rkSave = e2 ? '저장 실패: ' + e2.message : '저장 OK ' + new Date().toISOString().slice(11, 19); }); }); }, 10000).unref();
const tkOk = k => typeof k === 'string' && /^[A-Za-z0-9+/=_.-]{8,128}$/.test(k);
const rkName = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 12) || '이름없음';
function rkTab(type, kind) { return type === 'solo' ? RK.solo : type === 'duel' ? RK.duel : type === 'shoot' ? RK.shoot : type === 'quiz' ? RK.quiz : type === 'zomb' ? RK.zomb : type === 'king' ? RK.king : type === 'bbt' ? RK.bbt : type === 'bbd' ? RK.bbd : type === 'brawl' ? RK.brawl : type === 'night' ? RK.night : type === 'chal' && CHAL_KINDS.includes(kind) ? RK.chal[kind] : null; }
function rkTop(tab, k) { const all = Object.entries(tab).sort((a, b) => b[1].s - a[1].s || a[1].t - b[1].t); const i = tkOk(k) ? all.findIndex(e => e[0] === k) : -1;
  return { top: all.slice(0, 50).map(([kk, v]) => ({ n: v.n, s: v.s, me: kk === k ? 1 : 0 })), me: i >= 0 ? { r: i + 1, s: all[i][1].s } : null, total: all.length }; }
function rankHttp(req, res) {
  const hd = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
  if (req.method === 'OPTIONS') { res.writeHead(204, hd); return res.end(); }
  if (req.method !== 'POST') { res.writeHead(405, hd); return res.end('{}'); }
  let body = ''; req.on('data', d => { body += d; if (body.length > 2048) req.destroy(); });
  req.on('end', () => { let m = null, out = { ok: 0 }; try { m = JSON.parse(body); } catch (e) { }
    if (m && m.a === 'get') { const tab = rkTab(m.type, m.kind); if (tab) out = Object.assign({ ok: 1 }, rkTop(tab, m.k)); }
    else if (m && m.a === 'solo' && tkOk(m.k)) { const t = Date.now(), last = rkSoloAt.get(m.k) || 0; // 한 판은 아무리 빨라도 45초 넘게 걸린다
      if (t - last > 45000) { rkSoloAt.set(m.k, t); if (rkSoloAt.size > 20000) rkSoloAt.clear(); const o = RK.solo[m.k] || (RK.solo[m.k] = { n: '', s: 0, t: 0 }); o.s++; o.n = rkName(m.n); o.t = t; rkDirty = true; } out = { ok: 1 }; }
    else if (m && m.a === 'shoot' && tkOk(m.k)) { const sc = Math.floor(+m.s); // v1.39 은하 대소동 최고 점수(한 판 끝날 때 앱이 보냄)
      if (sc > 0 && sc <= 5000000) { const o = RK.shoot[m.k]; if (!o || sc > o.s) { RK.shoot[m.k] = { n: rkName(m.n), s: sc, t: Date.now() }; rkDirty = true; } else if (o.n !== rkName(m.n)) { o.n = rkName(m.n); rkDirty = true; } } out = { ok: 1 }; }
    else if (m && m.a === 'quiz' && tkOk(m.k)) { const sc = Math.floor(+m.s); // v1.46 자격시험 '끝없는 시험' 최고 점수
      if (sc > 0 && sc <= 5000000) { const o = RK.quiz[m.k]; if (!o || sc > o.s) { RK.quiz[m.k] = { n: rkName(m.n), s: sc, t: Date.now() }; rkDirty = true; } else if (o.n !== rkName(m.n)) { o.n = rkName(m.n); rkDirty = true; } } out = { ok: 1 }; }
    else if (m && (m.a === 'zomb' || m.a === 'king' || m.a === 'bbd' || m.a === 'brawl' || m.a === 'night') && tkOk(m.k)) { /* v1.74 학살공주 빱찌 = 한 판 최고 점수 */ /* v1.73 대난투 = 한 판 최고 점수 */ /* v1.72 방위대 = 맵별 최고 점수 합 */ const tab = RK[m.a], sc = Math.floor(+m.s); // v1.69 빱찌의 밤 = 한 판 최고 점수, 패왕전설 = 스테이지별 최고 점수 합(둘 다 난이도 배율 적용, 앱이 보냄)
      if (sc > 0 && sc <= 50000000) { const o = tab[m.k]; if (!o || sc > o.s) { tab[m.k] = { n: rkName(m.n), s: sc, t: Date.now() }; rkDirty = true; } else if (o.n !== rkName(m.n)) { o.n = rkName(m.n); rkDirty = true; } } out = { ok: 1 }; }
    else if (m && m.a === 'chal' && tkOk(m.k)) { const tab = rkTab('chal', m.kind), sc = Math.floor(+m.s); // v1.43 도전 점수 최대: 서브·스파이크·리시브 300점(10번×10점×지옥 1.8배×수동 1.5배=270), 랠리 20000점
      if (tab && sc >= 0 && sc <= ({ serve: 300, spike: 300, recv: 300, rally: 20000 })[m.kind]) { const o = tab[m.k]; if (!o || sc > o.s) { tab[m.k] = { n: rkName(m.n), s: sc, t: Date.now() }; rkDirty = true; } else if (o.n !== rkName(m.n)) { o.n = rkName(m.n); rkDirty = true; } out = { ok: 1 }; } }
    res.writeHead(200, hd); res.end(JSON.stringify(out)); });
}
Bbt.onWin = (k, n) => { if (!tkOk(k)) return; const o = RK.bbt[k] || (RK.bbt[k] = { n: '', s: 0, t: 0 }); o.s++; o.n = rkName(n); o.t = Date.now(); rkDirty = true; }; // v1.71 빱트리스 멀티 승리 수
function rankDuel(room) { // 온라인 경기가 끝나면: 양쪽 팀에 사람이 1명 이상 있을 때만, 이긴 팀의 (토스) 사람에게 1승
  const S = room.S, cfg = room.cfg; if (!S || cfg.boss || cfg.chal) return;
  const hum = [0, 0], win = []; S.players.forEach((p, i) => { const sl = cfg.slots[i]; if (!sl || sl.kind !== 'human') return; hum[p.team]++; if (p.team === S.winner) win.push(sl.id); });
  if (!hum[0] || !hum[1]) return;
  for (const id of win) { const ws = room.clients.get(id); if (!ws || !tkOk(ws.tk)) continue; const o = RK.duel[ws.tk] || (RK.duel[ws.tk] = { n: '', s: 0, t: 0 }); o.s++; o.n = rkName(ws.name); o.t = Date.now(); rkDirty = true; }
}

const server = http.createServer((req, res) => {
  let u = '/';
  try { u = decodeURIComponent((req.url || '/').split('?')[0]); } catch (e) { }
  if (u === '/') u = '/index.html';
  if (u === '/rank') return rankHttp(req, res);
  if (u === '/rooms') { // 열린 방 목록(방 찾기)
    const list = [];
    for (const room of rooms.values()) { const cfg = room.cfg, own = cfg.slots.find(s => s.kind === 'human' && s.id === cfg.owner), humans = cfg.slots.filter(s => s.kind === 'human').length; list.push({ code: room.code, lock: !!room.pw, title: cfg.title || '', host: own ? own.name : '?', n: cfg.n, humans, max: cfg.n * 2, specs: (cfg.specs || []).length, state: room.S ? (room.over ? 'result' : 'game') : 'lobby' }); }
    list.sort((a, b) => (a.state === 'lobby' ? 0 : 1) - (b.state === 'lobby' ? 0 : 1));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(list.slice(0, 40)));
  }
  if (u === '/bbt/rooms') return Bbt.roomsHttp(res);
  if (u === '/bbd/rooms') return Bbd.roomsHttp(res);
  if (u === '/king/rooms') return King.roomsHttp(res); // v1.66 패왕전설 방 목록
  if (u === '/zombie/rooms') return Zombie.roomsHttp(res); // v1.63 좀비 게임 방 목록
  if (u === '/quiz/rooms') return Quiz.roomsHttp(res); // v1.46 자격시험 방 목록
  if (u === '/shoot/rooms') return Shoot.roomsHttp(res); // 슈팅(빱찌 은하 대소동) 방 목록 — 배구 방 찾기에도 같이 보임
  if (u === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); /* v1.77 닷홈 화면이 /health 를 부를 때 다른 주소라 브라우저 콘솔에 CORS 오류가 찍혀서 허용 헤더를 붙임 */ return res.end('ok rooms=' + rooms.size + ' (경기 중 ' + [...rooms.values()].filter(r => r.S && !r.over).length + ') | 격투 방 ' + Fight.rooms.size + ' | 빱찌 대 만두 방 ' + Night.rooms.size + ' | 슈팅 방 ' + Shoot.rooms.size + ' | 시험 방 ' + Quiz.rooms.size + ' | 패왕 방 ' + King.rooms.size + ' | 빱트리스 방 ' + Bbt.rooms.size + ' | 좀비 방 ' + Zombie.rooms.size + (Zombie.timerOn() ? '(진행 중)' : '') + ' | 최근 10초: CPU ' + cpuPct.toFixed(1) + '%, 40ms 넘게 밀린 횟수 ' + stallShown + ' | 최근 2초 최대 밀림 ' + Math.round(gapMax) + 'ms | 랭킹 솔로 ' + Object.keys(RK.solo).length + '명 · 대전 ' + Object.keys(RK.duel).length + '명 · 은하 ' + Object.keys(RK.shoot).length + '명 · 시험 ' + Object.keys(RK.quiz).length + '명 · 빱찌의 밤 ' + Object.keys(RK.zomb).length + '명 · 패왕 ' + Object.keys(RK.king).length + '명 · ' + rkSave + ' | 서버 v' + SERVER_VER); } // 진단용
  const hello = () => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('빱알이 배구 게임 서버 v' + SERVER_VER + ' 실행 중 (방 ' + rooms.size + '개)'); };
  if (ROOT === path.sep || /^[A-Za-z]:\\$/.test(ROOT)) { if (u === '/index.html') return hello(); res.writeHead(404); return res.end('not found'); } // 서버만 따로 올린 경우(폴더 맨 위): 파일은 제공하지 않는다
  const file = path.normalize(path.join(ROOT, u));
  if ((u !== '/index.html' && !u.startsWith('/assets/') && !u.startsWith('/fonts/')) || !file.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('not found'); }
  fs.readFile(file, (err, buf) => {
    if (err) { if (u === '/index.html') return hello(); res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': u === '/index.html' || u === '/assets/manifest.js' ? 'no-cache' : 'public, max-age=2592000' }); // 그림·소리는 30일 저장(주소 뒤 ?v= 가 바뀌면 새로 받는다)
    res.end(buf);
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
const kawss = Katana.attach(); // v1.76 /katana 는 카타나 같이 접속한 사람끼리 채팅
const rawss = Race.attach(); // v1.78 /race 는 아무나 경마 같이 하기 전용(단계와 치즈 계산은 서버가)
const nwss = Night.attach(); // /night 는 학살공주 빱찌 2인 대전 전용
const socwss = Soccer.attach(); // /soccer 는 빱알이 축구 방(방장 기준 중계)
const rwss = Brawl.attach(); // v1.75 /brawl 은 빱알이 대난투 같이 하기 전용(서버가 경기를 계산)
const fwss = Fight.attach(server); // v1.30 /fight 는 격투 전용
const swss = Shoot.attach(); // v1.37 /shoot 은 슈팅 전용
const kwss = King.attach(), bwss = Bbt.attach(), dwss = Bbd.attach(); // v1.72 /bbd 는 빱알이 방위대 전용 // v1.66 /king 은 패왕전설 전용
const zwss = Zombie.attach(); // v1.63 /zombie 는 좀비 게임 전용
const qwss = Quiz.attach(); // v1.46 /quiz 는 자격시험 전용
server.on('upgrade', (req, socket, head) => { // 주소에 따라 배구(/ws)와 격투(/fight)로 나눈다
  const p = (req.url || '').split('?')[0];
  if (p === '/ws') wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  else if (p === '/fight') fwss.handleUpgrade(req, socket, head, ws => fwss.emit('connection', ws, req));
  else if (p === '/katana') kawss.handleUpgrade(req, socket, head, ws => kawss.emit('connection', ws, req));
  else if (p === '/night') nwss.handleUpgrade(req, socket, head, ws => nwss.emit('connection', ws, req));
  else if (p === '/soccer') socwss.handleUpgrade(req, socket, head, ws => socwss.emit('connection', ws, req));
  else if (p === '/brawl') rwss.handleUpgrade(req, socket, head, ws => rwss.emit('connection', ws, req));
  else if (p === '/shoot') swss.handleUpgrade(req, socket, head, ws => swss.emit('connection', ws, req));
  else if (p === '/quiz') qwss.handleUpgrade(req, socket, head, ws => qwss.emit('connection', ws, req));
  else if (p === '/zombie') zwss.handleUpgrade(req, socket, head, ws => zwss.emit('connection', ws, req));
  else if (p === '/king') kwss.handleUpgrade(req, socket, head, ws => kwss.emit('connection', ws, req));
  else if (p === '/bbt') bwss.handleUpgrade(req, socket, head, ws => bwss.emit('connection', ws, req));
  else if (p === '/race') rawss.handleUpgrade(req, socket, head, ws => rawss.emit('connection', ws, req));
  else if (p === '/bbd') dwss.handleUpgrade(req, socket, head, ws => dwss.emit('connection', ws, req));
  else socket.destroy();
});
const rooms = new Map();
let nextId = 1;
const now = () => Number(process.hrtime.bigint() / 1000000n);
function send(ws, m) { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }
function bc(room, m) { const s = JSON.stringify(m); for (const ws of room.clients.values()) if (ws.readyState === 1) ws.send(s); }
function pub(room) { return { t: 'room', room: room.cfg, state: room.S ? (room.over ? 'result' : 'game') : 'lobby' }; }
function slotOf(room, id) { return room.cfg.slots.findIndex(s => s.kind === 'human' && s.id === id); }
function cleanTitle(v) { return String(v == null ? '' : v).replace(/[<>&"'\u0000-\u001f]/g, '').trim().slice(0, 20) || '빱찌의 지구침공!!'; }
function cleanName(v) { return String(v == null ? '' : v).replace(/[<>&"'\u0000-\u001f]/g, '').trim().slice(0, 10) || '손님'; }

function startMatch(room) {
  const stage = R.pickStage(room.cfg);
  room.S = Core.newGame(R.gameCfg(room.cfg, stage)); room.meta = R.metaOf(room.cfg, stage);
  room.acc = 0; room.stepN = 0; room.evOut = []; room.over = false; room.swapUsed = new Set(); // v0.97 경기 중 PC와 교체는 사람마다 경기당 1번
  for (const ws of room.clients.values()) { ws.inp = 0; ws.latch = 0; send(ws, { t: 'start', meta: room.meta, you: slotOf(room, ws.id) }); }
  bc(room, pub(room));
}
function toLobby(room) { room.S = null; room.over = false; R.afterGame(room.cfg); bc(room, { t: 'lobby' }); bc(room, pub(room)); }

function onHello(ws, m) {
  if (ws.room) return;
  const name = cleanName(m.name);
  let room;
  if (m.create) {
    if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: '서버에 방이 가득 찼어요. 잠시 뒤에 다시 시도해 주세요.' });
    let code; do { code = R.newCode(); } while (rooms.has(code));
    room = { code, cfg: R.mkRoom(3), clients: new Map(), S: null, meta: null, acc: 0, stepN: 0, evOut: [], over: false, overAt: 0 };
    room.cfg.title = cleanTitle(m.title); room.pw = String(m.pw == null ? '' : m.pw).slice(0, 12); room.cfg.lock = !!room.pw; // 비밀번호는 서버만 갖고 있고, 방 정보에는 잠김 여부만 싣는다
    room.cfg.owner = ws.id; R.layoutRoom(room.cfg, [{ id: ws.id, name, ch: R.randCh([]) }]);
    rooms.set(code, room);
  } else {
    room = rooms.get(String(m.code || '').trim().toUpperCase());
    if (!room) return send(ws, { t: 'err', m: '그런 방이 없어요. 코드를 다시 확인해 주세요.' });
    if (room.pw && String(m.pw == null ? '' : m.pw) !== room.pw) return send(ws, { t: 'needpw', code: room.code, bad: m.pw != null && m.pw !== '' });
    const specs = room.cfg.specs || (room.cfg.specs = []);
    const idx = room.S || m.spec ? -1 : R.joinSlot(room.cfg); // v0.97 경기 중인 방·빈자리 없는 방은 관전으로 들어온다
    if (idx < 0) { if (specs.length >= MAX_SPECS) return send(ws, { t: 'full' }); specs.push({ id: ws.id, name }); bc(room, { t: 'toast', m: name + ' 님이 관전하러 왔어요' }); }
    else { room.cfg.slots[idx] = { kind: 'human', id: ws.id, name, ch: R.randCh(R.fixedCh(room.cfg, R.teamOf(room.cfg, idx), idx)) }; bc(room, { t: 'toast', m: name + ' 님이 들어왔어요' }); }
  }
  if (R.RC_CTRLS(m.ctrl)) (room.cfg.pc = room.cfg.pc || {})[ws.id] = m.ctrl; /* v1.59 들어올 때 자기 조작 난이도를 같이 보냄(휴대폰·태블릿 기본값 쉬움) */
  ws.room = room; ws.name = name; room.clients.set(ws.id, ws);
  ws.bin = m.bin === 2 ? 2 : m.bin === 1 ? 1 : 0; // 0 글자, 1 이진 묶음, 2 이진 묶음 + 항목 이름 생략
  ws.hz = m.hz === 60 ? 60 : 30; // 화면 상태를 받는 빈도. 새 화면은 초당 60번, 예전 화면은 30번
  send(ws, { t: 'you', id: ws.id, code: room.code, hz: ws.hz, pk: ws.bin === 2 ? PK : undefined });
  bc(room, pub(room));
  if (room.S) { send(ws, { t: 'start', meta: room.meta, you: slotOf(room, ws.id) }); if (room.over) send(ws, { t: 'result', stats: room.S.players.map(p => p.stats) }); }
}
function onLeave(ws) {
  const room = ws.room; if (!room) return; ws.room = null;
  room.clients.delete(ws.id); if (room.cfg.pc) delete room.cfg.pc[ws.id];
  if (room.cfg.specs) room.cfg.specs = room.cfg.specs.filter(s => s.id !== ws.id);
  const i = slotOf(room, ws.id);
  if (i >= 0) {
    const s = room.cfg.slots[i]; room.cfg.slots[i] = { kind: 'bot', id: '', name: Core.CHARS[s.ch].name, ch: s.ch, auto: true };
    if (room.S) { const p = room.S.players[i]; p.bot = true; p.name = Core.CHARS[s.ch].name; room.meta = R.metaOf(room.cfg, room.S.stage); bc(room, { t: 'meta', meta: room.meta }); }
  }
  if (!room.clients.size) { rooms.delete(room.code); return; }
  bc(room, { t: 'toast', m: ws.name + ' 님이 나갔어요 (PC가 대신합니다)' });
  if (room.cfg.owner === ws.id) { const nx = room.clients.values().next().value; room.cfg.owner = nx.id; bc(room, { t: 'toast', m: nx.name + ' 님이 방장이 됐어요' }); }
  bc(room, pub(room));
}
function onMsg(ws, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'hello') return onHello(ws, m);
  if (m.t === 'tk') { if (tkOk(m.k)) ws.tk = m.k; return; } // v1.36 토스 앱 사용자 표시(랭킹용)
  const room = ws.room; if (!room) return;
  const owner = room.cfg.owner === ws.id;
  if (m.t === 'ping') { send(ws, { t: 'pong', c: +m.c || 0, g: Math.round(gapMax) }); return; } // g: 최근 2초 동안 서버 계산이 가장 길게 밀린 시간(ms)
  if (m.t === 'in') { ws.inp = (m.k | 0) & 255; ws.latch |= ws.inp; if (m.q != null) { ws.seq = (m.q | 0) & 255; ws.seqN = 0; } if (m.l != null) ws.lag = Math.max(0, Math.min(12, m.l | 0)); } // l(v0.61): 그 사람 화면의 공이 몇 틱 전 것인지 // q(v0.60): 입력 번호
  else if (m.t === 'ch' || m.t === 'move' || m.t === 'set' || m.t === 'dope' || m.t === 'role' || m.t === 'pctrl') {
    if (room.S) return;
    const err = R.roomApply(room.cfg, ws.id, m, owner);
    if (err) { if (err !== 'bad') send(ws, { t: 'toast', m: err }); return; }
    bc(room, pub(room));
  }
  else if (m.t === 'spec') { // v0.97 로비에서 선수 → 관전
    if (room.S) return; const i = slotOf(room, ws.id); if (i < 0) return; const specs = room.cfg.specs || (room.cfg.specs = []); if (specs.length >= MAX_SPECS) return send(ws, { t: 'toast', m: '관전 자리가 가득 찼어요' });
    const s = room.cfg.slots[i]; room.cfg.slots[i] = { kind: 'bot', id: '', name: Core.CHARS[s.ch].name, ch: s.ch, auto: true }; specs.push({ id: ws.id, name: ws.name }); bc(room, pub(room));
  }
  else if (m.t === 'play') { // v0.97 관전 → 선수(로비에서는 언제든, 경기 중에는 PC 자리와 교체 1번)
    if (slotOf(room, ws.id) >= 0) return; const specs = room.cfg.specs || []; if (!specs.some(s => s.id === ws.id)) return;
    const cfg = room.cfg, team = m.team === 0 || m.team === 1 ? m.team : -1, pick = () => { if (cfg.boss && team === 1) return -1; /* v1.28 보스전은 우리 팀만 */ if (team >= 0) { for (let i = team * cfg.n; i < (team + 1) * cfg.n; i++) if (cfg.slots[i].kind === 'bot') return i; return -1; } return R.joinSlot(cfg); };
    if (room.S && room.over) return;
    if (room.S && room.swapUsed && room.swapUsed.has(ws.id)) return send(ws, { t: 'toast', m: '경기 중 참여는 한 번만 할 수 있어요' });
    const idx = pick(); if (idx < 0) return send(ws, { t: 'toast', m: team >= 0 ? '그 팀에는 PC 자리가 없어요' : '빈자리가 없어요' });
    cfg.specs = specs.filter(s => s.id !== ws.id);
    if (room.S) { room.swapUsed.add(ws.id); const p = room.S.players[idx]; cfg.slots[idx] = { kind: 'human', id: ws.id, name: ws.name, ch: p.ch }; p.bot = false; p.ctrl = R.pctrlOf(cfg, cfg.slots[idx]) || undefined; /* v1.59 */ p.name = ws.name; p.inp = 0; room.meta = R.metaOf(cfg, room.S.stage); bc(room, { t: 'meta', meta: room.meta }); send(ws, { t: 'seat', you: idx }); bc(room, { t: 'toast', m: ws.name + ' 님이 PC 대신 들어왔어요' }); }
    else cfg.slots[idx] = { kind: 'human', id: ws.id, name: ws.name, ch: R.randCh(R.fixedCh(cfg, R.teamOf(cfg, idx), idx)) };
    bc(room, pub(room));
  }
  else if (m.t === 'dbl') { const i = slotOf(room, ws.id); if (i >= 0 && room.S) Core.askDouble(room.S, i); } // v0.95 묻고 떠블로 가
  else if (m.t === 'emo') { const t = now(); if (t - (ws.emoAt || 0) < 500) return; ws.emoAt = t; const k = m.k | 0; if (k < 0 || k > 7) return; const i = slotOf(room, ws.id); if (i >= 0) bc(room, { t: 'emo', i, k }); }
  else if (m.t === 'chat') { const t = now(); if (t - (ws.chatAt || 0) < 700) return; ws.chatAt = t; const s = String(m.s == null ? '' : m.s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40); if (!s) return; bc(room, { t: 'chat', i: slotOf(room, ws.id), name: ws.name, s }); }
  else if (m.t === 'start') { if (owner && !room.S) startMatch(room); }
  else if (m.t === 'lobby') { if (owner && room.S && room.over) toLobby(room); }
}

wss.on('connection', ws => {
  ws.id = 'p' + (nextId++) + Math.random().toString(36).slice(2, 6); ws.room = null; ws.inp = 0; ws.latch = 0; ws.last = now(); ws.cnt = 0;
  ws.on('message', (raw, isBin) => {
    ws.last = now(); if (isBin || ++ws.cnt > 200) return ws.terminate(); // 초당 200건 넘으면 끊는다
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    try { onMsg(ws, m); } catch (e) { console.error('msg error', e); }
  });
  ws.on('close', () => onLeave(ws));
  ws.on('error', () => { });
});

const PK = Object.keys(R.pack(Core.newGame({ stage: 'beach', target: 7, diff: 'normal', items: true, slots: [{ ch: 0, name: 'a', bot: true }, { ch: 1, name: 'b', bot: true }] }), [])); // 화면 상태의 항목 이름(순서 고정)
/* 경기 계산 루프: 방마다 초당 60스텝. 상태 전송은 접속자마다 초당 60번 또는 30번 */
let last = now(), gapMax = 0, gapCur = 0, gapAt = last, planned = 0, stallN = 0, stallShown = 0, cpuLast = process.cpuUsage(), cpuAt = last, cpuPct = 0;
function tick() {
  const t = now(), gap = t - last, dt = Math.min(0.1, gap / 1000), lateBy = gap - planned; last = t; // lateBy: 깨어나기로 한 시각보다 늦은 정도 = 서버가 밀린 시간
  if (lateBy > gapCur) gapCur = lateBy; if (lateBy > 40) stallN++;
  if (t - gapAt > 2000) { gapMax = gapCur; gapCur = 0; gapAt = t; }
  if (t - cpuAt > 10000) { const u = process.cpuUsage(cpuLast); cpuPct = (u.user + u.system) / 1000 / (t - cpuAt) * 100; cpuLast = process.cpuUsage(); cpuAt = t; stallShown = stallN; stallN = 0; }
  for (const room of rooms.values()) {
    const S = room.S; if (!S) continue;
    room.acc += dt; let guard = 0;
    while (room.acc >= DT && guard++ < 6) {
      room.acc -= DT;
      for (const ws of room.clients.values()) { const i = slotOf(room, ws.id); if (i >= 0 && S.players[i] && !S.players[i].bot) { S.players[i].inp = ws.inp | ws.latch; S.players[i].lagT = ws.lag | 0; } ws.latch = 0; }
      try { Core.step(S); } catch (e) { console.error('step error', e); toLobby(room); break; }
      const acks = []; for (const ws of room.clients.values()) { const i = slotOf(room, ws.id); if (ws.seq != null) { ws.seqN = Math.min(255, (ws.seqN | 0) + 1); if (i >= 0) acks[i] = [ws.seq, ws.seqN]; } } // v0.60 이 입력으로 몇 번 돌았는지 알려 준다
      const evs = S.ev.slice(); for (const e of evs) room.evOut.push(e); S.ev.length = 0;
      const even = (++room.stepN & 1) === 0, out = {}; let pf = null, ps = null; // 같은 내용은 한 번만 만들어 여러 명에게 보낸다
      for (const ws of room.clients.values()) { if (ws.readyState !== 1) continue; const fastC = ws.hz === 60; if (!fastC && !even) continue;
        const key = (fastC ? 'f' : 's') + ws.bin;
        if (!out[key]) { const p = fastC ? (pf || (pf = R.pack(S, evs, acks))) : (ps || (ps = R.pack(S, room.evOut, acks))); out[key] = ws.bin === 2 ? R.enc(PK.map(k => p[k])) : ws.bin ? R.enc(p) : JSON.stringify({ t: 's', s: p }); }
        ws.send(out[key]); }
      if (even) room.evOut = [];
      if (S.phase === 'over' && S.phaseT > 1.6 && !room.over) { room.over = true; room.overAt = t; try { rankDuel(room); } catch (e) { console.error('rank', e); } bc(room, { t: 'result', stats: S.players.map(p => p.stats) }); bc(room, pub(room)); }
    }
    if (room.acc > DT * 6) room.acc = 0;
    if (room.S && room.over && t - room.overAt > 90000) toLobby(room); // 결과 화면에서 1분 30초 지나면 자동으로 로비
  }
  let wait = 50; for (const room of rooms.values()) if (room.S) { const w = (DT - room.acc) * 1000; if (w < wait) wait = w; }
  planned = Math.max(1, Math.ceil(wait)); setTimeout(tick, planned);
}
tick();
setInterval(() => { const t = now(); for (const ws of wss.clients) { ws.cnt = 0; if (t - ws.last > 15000) ws.terminate(); } }, 1000);

server.listen(PORT, () => console.log('빱알이 배구 서버 실행 중 → http://localhost:' + PORT));
