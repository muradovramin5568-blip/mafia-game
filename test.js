const http = require('http'), assert = require('assert'), { Server } = require('socket.io'), client = require('socket.io-client');
const srv = http.createServer(), io = new Server(srv), { rooms } = require('./socket')(io);
const call = (s, e, d = {}) => new Promise(r => s.emit(e, d, r));
srv.listen(0, async () => {
  const open = () => client(`http://localhost:${srv.address().port}/pole`, { forceNew: true, transports: ['websocket'] });
  const socks = Array.from({ length: 7 }, open), tokens = [];
  const { code, token } = await call(socks[0], 'create', { name: 'P0', lang: 'az' }); tokens.push(token);
  for (let i = 1; i < 7; i++) tokens.push((await call(socks[i], 'join', { code, name: 'P' + i })).token);
  const viewer = open(); let seen; viewer.on('state', s => seen = s);
  assert((await call(viewer, 'join', { code, spectate: true })).ok);
  assert(!(await call(viewer, 'act', { type: 'spin' })).ok);
  assert(!(await call(socks[1], 'next')).ok);
  const g = rooms.get(code).game;
  for (let round = 0; round < 4; round++) {
    assert((await call(socks[0], 'next')).ok);
    const i = tokens.indexOf(g.current.id);
    assert(!(await call(socks[(i + 1) % 7], 'act', { type: 'spin' })).ok);
    if (round === 1) { // reconnect
      socks[i].disconnect(); socks[i] = open();
      assert((await call(socks[i], 'join', { code, token: tokens[i] })).ok);
    }
    assert(!JSON.stringify(g.view()).includes(g.q.answer));
    assert((await call(socks[i], 'act', { type: 'solve', value: g.q.answer })).ok);
  }
  await call(socks[0], 'next');
  const i = tokens.indexOf(g.current.id);
  for (const l of ['B', 'K', 'M', 'A']) assert((await call(socks[i], 'act', { type: 'superLetter', value: l })).ok);
  assert((await call(socks[i], 'act', { type: 'superSolve', value: g.q.answer })).ok);
  await new Promise(r => setTimeout(r, 100));
  assert(seen.phase === 'end' && g.superWon);
  // wheel rules with a fixed result
  const { Game, RULES } = require('./engine');
  let sector = 0; const t = new Game('az', {}, n => n === RULES.sectors.length ? sector : 0);
  for (let k = 0; k < 7; k++) t.join('u' + k, 'u' + k);
  t.next(); t.current.score = 500; sector = RULES.sectors.indexOf('BANKRUPT'); t.act('u0', 'spin');
  assert(t.seats[0].score === 0 && t.turn === 1);
  sector = RULES.sectors.indexOf(100); t.act('u1', 'spin'); t.act('u1', 'letter', 'd');
  assert(t.seats[1].score === 100);
  sector = RULES.sectors.indexOf('FREE'); const before = t.used.length; t.act('u1', 'spin');
  assert(t.used.length === before + 1);
  const turn = t.turn; t.timeout(); assert(t.turn !== turn);
  // server timer passes the turn by itself
  const solo = open(); const r2 = await call(solo, 'create', { name: 'A' });
  for (let k = 1; k < 7; k++) await call(open(), 'join', { code: r2.code, name: 'B' + k });
  const g2 = rooms.get(r2.code).game; g2.rules.turnSeconds = 0.2;
  await call(solo, 'next'); await new Promise(r => setTimeout(r, 300));
  assert(g2.turn !== 0);
  console.log('BÜTÜN TESTLƏR KEÇDİ'); process.exit(0);
});
