'use strict';
// 5 və 12 virtual oyunçu ilə oyun testi: npm test
const assert = require('assert');
const { io } = require('socket.io-client');
const { createServer } = require('../server');
const { rolesFor } = require('../src/game');
const { makeCode } = require('../src/subscription');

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
  assert.ok((await cs[5].emit('join', { name: 'Altıncı', code: created.code })).ok, '6-cı oyunçu qəbul edilməlidir');
  assert.ok((await cs[5].emit('leave')).ok);
  assert.equal((await cs[1].emit('start')).ok, false, 'yalnız sahib başlada bilər');
  const mineAvatar = host.state.players[0].avatar;
  assert.equal((await cs[1].emit('avatar', { avatar: mineAvatar })).ok, false, 'tutulmuş avatar');
  assert.equal((await cs[1].emit('avatar', { avatar: 99 })).ok, false);
  let got = null;
  cs[2].socket.on('reaction', (r) => { got = r; });
  assert.ok((await cs[1].emit('react', { emoji: '👏' })).ok);
  assert.equal((await cs[1].emit('react', { emoji: '<img>' })).ok, false);
  await sleep(100);
  assert.equal(got.emoji, '👏');
  assert.ok((await host.emit('start')).ok);
  await sleep(100);
  assert.equal((await host.emit('react', { emoji: '👀' })).ok, false, 'gecə reaksiya olmaz');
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

  // 12 nəfərlik otaq: 3 Mafiya, 13-cü qəbul edilmir
  const big = [];
  for (let k = 0; k < 13; k++) big.push(await client());
  const room = await big[0].emit('create', { name: 'Oyunçu0' });
  for (let k = 1; k < 12; k++) assert.ok((await big[k].emit('join', { name: `Oyunçu${k}`, code: room.code })).ok);
  assert.equal((await big[12].emit('join', { name: 'Artıq', code: room.code })).ok, false);
  assert.ok((await big[0].emit('start')).ok);
  await sleep(150);
  const twelve = big.slice(0, 12);
  const gang = twelve.filter((c) => c.state.me.role === 'mafia');
  assert.equal(gang.length, 3);
  assert.equal(new Set(twelve.map((c) => c.state.players.find((p) => p.id === c.state.me.id).avatar)).size, 12);
  for (const c of twelve) {
    const seen = c.state.players.filter((p) => p.role && p.id !== c.state.me.id);
    assert.equal(seen.length, gang.includes(c) ? 2 : 0, 'yalnız Mafiya yoldaşlarını görür');
  }
  const town = twelve.filter((c) => !gang.includes(c));
  assert.equal((await gang[0].emit('night', { target: gang[1].state.me.id })).ok, false);
  const victim = town.find((c) => c.state.me.role === 'sakin');
  for (const g of gang) assert.ok((await g.emit('night', { target: victim.state.me.id })).ok);
  await sleep(50);
  assert.equal(gang[0].state.me.action.team.length, 3);
  assert.ok((await town.find((c) => c.state.me.role === 'komissar').emit('night', { target: gang[0].state.me.id })).ok);
  assert.ok((await town.find((c) => c.state.me.role === 'hekim').emit('night', { target: gang[0].state.me.id })).ok);
  await sleep(200);
  assert.equal(victim.state.phase, 'day');
  assert.equal(victim.state.me.alive, false);
  assert.deepEqual([5, 6, 7, 9, 10, 12].map((n) => rolesFor(n).filter((x) => x === 'mafia').length), [1, 1, 2, 2, 3, 3]);
  big.forEach((c) => c.socket.disconnect());
  await sleep(100);

  // Ödənişli rejim: kodsuz, saxta və vaxtı bitmiş kodla otaq yaradılmır
  const paid = createServer({ times, subSecret: 's'.repeat(32), adminKey: 'admin-acari-123456' });
  await new Promise((r) => paid.server.listen(0, r));
  const base = `http://localhost:${paid.server.address().port}`;
  const post = (key) => fetch(`${base}/admin/code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, days: 30 }) });
  assert.equal((await post('yanlış')).status, 403);
  const { code: license } = await (await post('admin-acari-123456')).json();
  const buyer = async (lic) => {
    const s = io(base, { transports: ['websocket'], forceNew: true });
    await new Promise((r) => s.on('connect', r));
    const res = await new Promise((r) => s.emit('create', { name: 'Alıcı', license: lic }, r));
    return { s, res };
  };
  const tries = [await buyer(''), await buyer(license.slice(0, -1) + (license.endsWith('0') ? '1' : '0')),
    await buyer(makeCode('s'.repeat(32), 1, Date.now() - 5 * 86400000)), await buyer(license), await buyer(license)];
  assert.deepEqual(tries.map((x) => x.res.ok), [false, false, false, true, false]);
  tries.forEach((x) => x.s.disconnect());
  paid.io.close();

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
