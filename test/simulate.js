'use strict';
// 5 virtual oyunçu ilə tam oyun testi: npm test
const assert = require('assert');
const { io } = require('socket.io-client');
const { createServer } = require('../server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const times = { nightMin: 50, night: 3000, day: 3000, vote: 3000, lobbyGrace: 2000, hostGrace: 200 };

(async () => {
  const { server, io: ioServer, rooms } = createServer({ times });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;

  async function client() {
    const c = { socket: io(url, { transports: ['websocket'], forceNew: true }), state: null };
    c.socket.on('state', (s) => { c.state = s; });
    c.emit = (ev, data) => new Promise((r) => c.socket.emit(ev, data, r));
    await new Promise((r) => c.socket.on('connect', r));
    return c;
  }
  const names = ['Aysel', 'Orxan', 'Nigar', 'Rəşad', 'Leyla'];
  const cs = [];
  for (let i = 0; i < 6; i++) cs.push(await client());
  const [host] = cs;

  const created = await host.emit('create', { name: names[0] });
  assert.match(created.code, /^\d{6}$/);
  const tokens = [created.token];
  assert.equal((await host.emit('start')).ok, false, '1 nəfərlə başlamamalıdır');
  for (let i = 1; i < 5; i++) {
    const res = await cs[i].emit('join', { name: names[i], code: created.code });
    assert.ok(res.ok, res.error);
    tokens.push(res.token);
  }
  const sixth = await cs[5].emit('join', { name: 'Altıncı', code: created.code });
  assert.equal(sixth.ok, false, '6-cı oyunçu qəbul edilməməlidir');
  assert.equal((await cs[1].emit('start')).ok, false, 'yalnız sahib başlada bilər');
  assert.ok((await host.emit('start')).ok);
  await sleep(100);
  const players = cs.slice(0, 5);

  const roles = players.map((c) => c.state.me.role);
  assert.deepEqual([...roles].sort(), ['hekim', 'komissar', 'mafia', 'sakin', 'sakin']);
  for (const c of players) {
    for (const p of c.state.players) if (p.id !== c.state.me.id) assert.equal(p.role, null, 'rol sızması');
    assert.equal(JSON.stringify(c.state).includes('token'), false, 'token sızması');
  }
  const by = (role) => players.find((c) => c.state.me.role === role);
  const mafia = by('mafia'); const kom = by('komissar'); const doc = by('hekim');
  const [s1, s2] = players.filter((c) => c.state.me.role === 'sakin');
  const id = (c) => c.state.me.id;

  // Gecə 1: həkim qurbanı xilas edir
  assert.equal((await s1.emit('night', { target: id(mafia) })).ok, false);
  assert.equal((await mafia.emit('night', { target: id(mafia) })).ok, false);
  assert.equal((await host.emit('chat', { text: 'salam' })).ok, false, 'gecə söhbət olmaz');
  assert.ok((await mafia.emit('night', { target: id(s1) })).ok);
  assert.ok((await doc.emit('night', { target: id(s1) })).ok);
  assert.ok((await kom.emit('night', { target: id(mafia) })).ok);
  await sleep(200);
  assert.equal(host.state.phase, 'day');
  assert.ok(players.every((c) => c.state.players.every((p) => p.alive)));
  assert.equal(kom.state.me.checks[0].mafia, true);
  assert.equal(mafia.state.me.checks.length, 0);
  assert.ok((await s2.emit('chat', { text: '<b>test</b>' })).ok);

  // Yenidən qoşulma
  const i = players.indexOf(s2);
  const oldRole = s2.state.me.role;
  s2.socket.disconnect();
  await sleep(100);
  const other = players.find((c) => c !== s2);
  assert.ok(other.state.players.some((p) => !p.connected), 'bağlantı statusu görünməlidir');
  const back = await client();
  assert.ok((await back.emit('resume', { code: created.code, token: tokens[i] })).ok);
  await sleep(100);
  assert.equal(back.state.me.role, oldRole);
  players[i] = back;

  // Səsvermə 1: bərabərlik → heç kim çıxmır
  for (const c of players) assert.ok((await c.emit('ready')).ok);
  await sleep(100);
  assert.equal(host.state.phase, 'vote');
  for (const c of players) assert.ok((await c.emit('vote', { target: 'skip' })).ok);
  await sleep(100);
  assert.equal(host.state.phase, 'night');
  assert.equal(host.state.lastVote.eliminated, null);

  // Gecə 2: eyni adamı ardıcıl xilas etmək olmaz
  assert.equal((await doc.emit('night', { target: id(s1) })).ok, false);
  const s2b = back;
  assert.ok((await doc.emit('night', { target: id(doc) })).ok);
  assert.ok((await mafia.emit('night', { target: id(kom) })).ok);
  assert.ok((await kom.emit('night', { target: id(s2b === s2 ? s1 : s1) })).ok);
  await sleep(200);
  const komView = host.state.players.find((p) => p.id === id(kom));
  assert.equal(komView.alive, false);
  assert.equal(komView.role, 'komissar', 'çıxan oyunçunun rolu göstərilməlidir');
  assert.equal((await kom.emit('chat', { text: 'x' })).ok, false, 'ölü oyunçu yaza bilməz');

  // Səsvermə 2: Mafiya çıxarılır → şəhər qalibdir
  const living = players.filter((c) => c.state.me.alive);
  for (const c of living) await c.emit('ready');
  for (const c of living) assert.ok((await c.emit('vote', { target: c === mafia ? id(doc) : id(mafia) })).ok);
  await sleep(100);
  assert.equal(host.state.phase, 'ended');
  assert.equal(host.state.winner, 'town');
  assert.ok(host.state.players.every((p) => p.role));

  // Yenidən başlatma, sonra Mafiyanın qələbəsi
  assert.ok((await host.emit('restart')).ok);
  await sleep(100);
  assert.equal(host.state.phase, 'lobby');
  assert.ok(players.every((c) => c.state.me.role === null));
  assert.ok((await host.emit('start')).ok);
  await sleep(100);
  const m = by('mafia');
  for (let n = 0; n < 6 && host.state.phase !== 'ended'; n++) {
    const victim = players.find((c) => c !== m && c.state.me.alive);
    await m.emit('night', { target: id(victim) });
    await sleep(3200);
    if (host.state.phase !== 'day') continue;
    for (const c of players.filter((x) => x.state.me.alive)) await c.emit('ready');
    for (const c of players.filter((x) => x.state.me.alive)) await c.emit('vote', { target: 'skip' });
    await sleep(100);
  }
  assert.equal(host.state.winner, 'mafia');
  assert.equal(host.state.matches.length, 2);

  // Sahib ayrılanda sahiblik ötürülür
  await host.emit('restart');
  host.socket.disconnect();
  await sleep(500);
  assert.notEqual(players[1].state.hostId, players[1].state.players[0].id);

  [...cs, back].forEach((c) => c.socket.disconnect());
  for (const r of rooms.values()) { r.clearTimers(); clearTimeout(r.cleanup); r.players.forEach((p) => { clearTimeout(p.graceTimer); clearTimeout(p.hostTimer); }); }
  ioServer.close();
  server.close();
  console.log('✅ Bütün testlər keçdi');
  process.exit(0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
