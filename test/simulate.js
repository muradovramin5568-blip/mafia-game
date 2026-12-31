'use strict';
// npm test — virtual oyunçularla tam yoxlama
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { createServer } = require('../server');
const { createStore } = require('../src/store');
const { rolesFor, ROLES } = require('../src/roles');
const { Room } = require('../src/game');
const { makeCode } = require('../src/subscription');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const times = { nightMin: 30, night: 20000, day: 20000, vote: 20000, result: 40, confirm: 300, botMin: 10, botMax: 60, lobbyGrace: 3000, hostGrace: 150, restore: 3000 };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-'));
const sockets = [];

async function boot(dir, extra = {}) {
  const srv = await createServer({ times, store: await createStore({ url: process.env.TEST_DATABASE_URL, dir }), ...extra });
  await new Promise((r) => srv.server.listen(0, r));
  srv.url = `http://localhost:${srv.server.address().port}`;
  return srv;
}
let ipSeq = 0;
async function client(srv) {
  ipSeq += 1;
  const c = { socket: io(srv.url, { transports: ['websocket'], forceNew: true, extraHeaders: { 'x-forwarded-for': `10.0.${ipSeq >> 8}.${ipSeq & 255}` } }), state: null, events: {} };
  sockets.push(c.socket);
  c.socket.on('state', (s) => { c.state = s; });
  c.socket.onAny((ev, data) => { c.events[ev] = data; });
  c.emit = (ev, data) => new Promise((r) => c.socket.emit(ev, data, r));
  c.ok = async (ev, data) => { const res = await c.emit(ev, data); assert.ok(res.ok, `${ev}: ${res.error?.k}`); await sleep(5); return res; };
  c.no = async (ev, data, key) => { const res = await c.emit(ev, data); assert.equal(res.ok, false, `${ev} rədd edilməli idi`); if (key) assert.equal(res.error.k, key); };
  await new Promise((r) => c.socket.on('connect', r));
  return c;
}
// n nəfərlik otaq: profil, qoşulma, hazır
async function makeRoom(srv, n, prefix = 'P') {
  const cs = [];
  let code;
  for (let i = 0; i < n; i++) {
    const c = await client(srv);
    c.name = `${prefix}${i}`;
    c.profile = await c.ok('register', { name: c.name });
    const res = i === 0 ? await c.ok('create', { name: c.name }) : await c.ok('join', { name: c.name, code });
    code ??= res.code;
    c.token = res.token;
    if (i) await c.ok('ready', { value: true });
    cs.push(c);
  }
  await sleep(30);
  return { cs, code, room: srv.rooms.get(code) };
}
const id = (c) => c.state.me.id;
// Rolları testdə sabitləmək üçün
function deal(cs, room, roles) {
  cs.forEach((c, i) => { room.player(id(c)).role = roles[i]; });
}
const by = (cs, room, role) => cs.filter((c) => room.player(id(c)).role === role);

const tests = {
  async 'rol bölgüsü balanslıdır'() {
    for (let n = 5; n <= 12; n++) {
      const r = rolesFor(n);
      assert.equal(r.length, n);
      const mafia = r.filter((x) => x === 'mafia' || x === 'don').length;
      assert.ok(mafia >= 1 && mafia <= 3 && mafia * 2 < n);
      assert.equal(rolesFor(n, 'classic').filter((x) => !['mafia', 'komissar', 'hekim', 'sakin'].includes(x)).length, 0);
    }
    assert.deepEqual([...new Set(rolesFor(12))].sort(), [...ROLES].sort());
  },

  async 'otaq: hazır, kick, izləyici, limit, gizlilik'() {
    const srv = await boot(tmp());
    const { cs, code } = await makeRoom(srv, 5);
    const [host, p1] = cs;
    assert.match(code, /^\d{6}$/);
    await p1.ok('ready', { value: false });
    await host.no('start', {}, 'err.notReady');
    await p1.ok('ready', { value: true });
    await p1.no('start', {}, 'err.hostOnly');
    await p1.no('kick', { id: id(host) }, 'err.hostOnly');
    await p1.no('setting', { key: 'voteChange', value: true }, 'err.hostOnly');
    await host.no('setting', { key: 'day', value: 1 }, 'err.target');
    const spec = await client(srv);
    await spec.ok('join', { name: 'Seyrçi', code, spectate: true });
    const extra = await client(srv);
    await extra.ok('register', { name: 'Artıq' });
    await extra.ok('join', { name: 'Artıq', code });
    await host.ok('kick', { id: id(extra) });
    await sleep(30);
    assert.equal(extra.events.kicked.k, 'msg.kicked');
    await extra.no('join', { name: 'Artıq2', code }, 'err.kicked');
    await host.ok('start');
    await sleep(30);
    for (const c of [...cs, spec]) {
      const text = JSON.stringify(c.state);
      assert.ok(!text.includes('token'), 'token sızması');
      for (const p of c.state.players) if (p.id !== c.state.me.id) assert.equal(p.role, null, 'rol sızması');
    }
    assert.equal(spec.state.me.role, null);
    await spec.no('night', { target: id(host) }, 'err.noAction');
    await spec.no('vote', { target: id(host) });
    await spec.ok('chat', { text: 'salam', channel: 'dead' });
    await sleep(30);
    assert.ok(!host.state.chat.some((m) => m.text === 'salam'), 'izləyici mesajı sağlara görünməməlidir');
    spec.socket.disconnect();
    await sleep(50);
    const specBack = await client(srv);
    await specBack.ok('resume', { code, token: srv.rooms.get(code).spectators[0].token });
    const late = await client(srv);
    await late.no('join', { name: 'Gec', code }, 'err.running');
    await srv.close();
  },

  async '6 nəfər: mühafizəçi, səsvermə, səsi dəyişmək, reytinq'() {
    const srv = await boot(tmp());
    const { cs, room } = await makeRoom(srv, 6);
    const host = cs[0];
    await host.ok('setting', { key: 'voteChange', value: true });
    await host.ok('start');
    deal(cs, room, ['mafia', 'komissar', 'hekim', 'muhafize', 'sakin', 'sakin']);
    const [mafia, kom, doc, guard, s1, s2] = cs;
    await mafia.no('night', { target: id(mafia) }, 'err.mafiaTarget');
    await mafia.no('chat', { text: 'x' }, 'err.nightTalk');
    await mafia.ok('chat', { text: 'gizli', channel: 'mafia' });
    await s1.no('chat', { text: 'x', channel: 'mafia' });
    await mafia.ok('night', { target: id(s1) });
    await mafia.no('night', { target: id(s2) }, 'err.acted');
    await kom.ok('night', { target: id(mafia) });
    await guard.ok('night', { target: id(s1) });
    await doc.ok('night', { target: id(s2) });
    await sleep(80);
    assert.equal(host.state.phase, 'day');
    assert.equal(room.player(id(s1)).alive, true, 'qorunan sağ qalmalıdır');
    assert.equal(room.player(id(guard)).alive, false, 'mühafizəçi qurban getməlidir');
    assert.ok(!s2.state.chat.some((m) => m.text === 'gizli'), 'mafiya çatı sızmamalıdır');
    assert.equal(kom.state.me.notes[0].k, 'note.mafia');
    assert.equal(s1.state.me.notes.length, 0);
    await guard.no('chat', { text: 'mən' }, 'err.deadTalk');
    await s1.ok('chat', { text: 'sən siktir' });
    await sleep(20);
    assert.ok(s2.state.chat.some((m) => m.text === 'sən ******'), 'təhqir gizlədilməlidir');
    await s1.no('chat', { text: 'sən siktir' }, 'err.repeatMsg');
    const living = [mafia, kom, doc, s1, s2];
    for (const c of living) await c.ok('skipday');
    assert.equal(host.state.phase, 'vote');
    for (const c of living) await c.ok('vote', { target: c === mafia ? id(s1) : 'skip' });
    assert.equal(host.state.phase, 'vote', 'səs dəyişmək üçün qısa vaxt qalmalıdır');
    for (const c of [kom, doc, s1, s2]) await c.ok('vote', { target: id(mafia) });
    await sleep(500);
    assert.equal(host.state.phase, 'ended');
    assert.equal(host.state.winner, 'town');
    const me = await kom.ok('profile.get');
    assert.deepEqual([me.profile.games, me.profile.wins, me.profile.points, me.history.length], [1, 1, 30, 1]);
    const lost = await mafia.ok('profile.get');
    assert.deepEqual([lost.profile.losses, lost.profile.points], [1, 5]);
    for (const period of ['all', 'week']) {
      const board = (await host.ok('leaderboard', { period })).rows;
      assert.equal(board.length, 6);
      assert.ok(board[0].points >= board[5].points);
    }
    await host.ok('restart');
    assert.equal(host.state.phase, 'lobby');
    await srv.close();
  },

  async 'don, jurnalist, maniak və təkrar səsvermə'() {
    const srv = await boot(tmp());
    const { cs, room } = await makeRoom(srv, 11);
    const host = cs[0];
    await host.ok('setting', { key: 'tie', value: 'revote' });
    await host.ok('start');
    deal(cs, room, ['don', 'mafia', 'mafia', 'komissar', 'hekim', 'muhafize', 'jurnalist', 'maniak', 'sakin', 'sakin', 'sakin']);
    const [don, m1, m2, kom, doc, guard, press, maniac, s1, s2, s3] = cs;
    await don.no('night', { target: id(s1) });
    await don.ok('night', { target: id(s1), target2: id(kom) });
    await m1.ok('night', { target: id(s2) });
    await m2.ok('night', { target: id(s3) });
    await kom.ok('night', { target: id(don) });
    await doc.ok('night', { target: id(doc) });
    await guard.ok('night', { target: id(kom) });
    await press.no('night', { target: id(don), target2: id(don) }, 'err.two');
    await press.ok('night', { target: id(don), target2: id(m1) });
    await maniac.ok('night', { target: id(s2) });
    await sleep(80);
    assert.equal(host.state.phase, 'day');
    assert.equal(don.state.me.notes[0].k, 'note.donYes');
    assert.equal(kom.state.me.notes[0].k, 'note.clean', 'Don Komissara təmiz görünür');
    assert.equal(press.state.me.notes[0].k, 'note.same');
    assert.equal(room.player(id(s1)).alive, false, 'bərabərlikdə Donun seçimi üstündür');
    assert.equal(room.player(id(s2)).alive, false, 'maniak qurbanı');
    assert.equal(room.player(id(s3)).alive, true);
    const living = cs.filter((c) => room.player(id(c)).alive);
    for (const c of living) await c.ok('skipday');
    // bərabərlik: don ↔ maniak
    const votes = (i, c) => (c === don ? id(maniac) : c === maniac ? id(don) : i === living.length - 1 ? 'skip' : i % 2 ? id(don) : id(maniac));
    const others = living.filter((c) => c !== don && c !== maniac);
    for (let i = 0; i < others.length - 1; i++) await others[i].ok('vote', { target: id(i % 2 ? don : maniac) });
    await others.at(-1).ok('vote', { target: 'skip' });
    await don.ok('vote', { target: id(maniac) });
    await maniac.ok('vote', { target: id(don) });
    void votes;
    await sleep(30);
    assert.equal(host.state.phase, 'vote');
    assert.equal(host.state.candidates.length, 2, 'təkrar səsvermə');
    await s3.no('vote', { target: id(kom) }, 'err.target');
    for (const c of living) await c.ok('vote', { target: c === maniac ? id(don) : id(maniac) });
    await sleep(100);
    assert.equal(room.player(id(maniac)).alive, false);
    assert.equal(host.state.phase, 'night');
    await srv.close();
  },

  async 'qalib şərtləri'() {
    const check = (roles) => {
      const room = new Room('1');
      room.players = roles.map((role, i) => ({ id: String(i), role, alive: true }));
      return room.winnerNow();
    };
    assert.equal(check(['sakin', 'hekim']), 'town');
    assert.equal(check(['mafia', 'sakin']), 'mafia');
    assert.equal(check(['don', 'sakin', 'sakin']), null);
    assert.equal(check(['maniak', 'sakin']), 'maniak');
    assert.equal(check(['maniak', 'sakin', 'sakin']), null);
    assert.equal(check(['mafia', 'maniak']), 'draw');
    assert.equal(check(['mafia', 'don', 'maniak']), 'mafia');
    assert.equal(check([]), 'draw');
  },

  async 'botlarla 12 nəfərlik oyun sona çatır və reytinqə düşmür'() {
    const srv = await boot(tmp());
    const host = await client(srv);
    await host.ok('register', { name: 'Tək' });
    const { code } = await host.ok('create', { name: 'Tək' });
    for (let i = 0; i < 11; i++) await host.ok('bot.add');
    await host.no('bot.add', {});
    await host.ok('setting', { key: 'tournament', value: 3 });
    const room = srv.rooms.get(code);
    for (let game = 0; game < 3; game++) {
      await host.ok('start');
      for (let i = 0; i < 2000 && room.phase !== 'ended'; i++) {
        // insan da oynayır
        if (room.phase === 'day' && host.state.me.alive && !host.state.players[0].skip) await host.emit('skipday');
        if (room.phase === 'vote' && host.state.me.alive && !host.state.me.vote) await host.emit('vote', { target: 'skip' });
        if (room.phase === 'night' && host.state.me.action && !host.state.me.action.chosen) {
          const a = host.state.me.action;
          const targets = host.state.players.filter((p) => p.alive && p.id !== id(host) && !a.blocked.includes(p.id));
          await host.emit('night', { target: targets[0]?.id, target2: targets[1]?.id });
        }
        await sleep(30);
      }
      assert.equal(room.phase, 'ended', `oyun ${game + 1} bitmədi (${room.phase}, raund ${room.round})`);
      await sleep(1200);
      await host.ok('restart');
    }
    assert.equal(room.tournament.played, 3);
    assert.equal((await host.ok('profile.get')).profile.games, 0);
    assert.equal((await host.ok('leaderboard', {})).rows.length, 0);
    await srv.close();
  },

  async 'AFK, yenidən qoşulma, host dəyişməsi və server restartı'() {
    const dir = tmp();
    let srv = await boot(dir);
    const { cs, code, room } = await makeRoom(srv, 5);
    await cs[0].ok('start');
    deal(cs, room, ['mafia', 'komissar', 'hekim', 'sakin', 'sakin']);
    cs[0].socket.disconnect();
    await sleep(300);
    assert.notEqual(room.hostId, id(cs[0]), 'host dəyişməlidir');
    room.resolveNight(); room.startVote(); room.resolveVote();
    assert.equal(room.player(id(cs[0])).afk, true);
    const mine = { id: id(cs[1]), role: room.player(id(cs[1])).role, phase: room.phase };
    await srv.close();
    srv = await boot(dir);
    const again = srv.rooms.get(code);
    assert.ok(again, 'otaq bərpa olunmalıdır');
    assert.equal(again.phase, mine.phase);
    const back = await client(srv);
    await back.ok('hello', { token: cs[1].profile.token });
    await back.ok('resume', { code, token: cs[1].token });
    await sleep(30);
    assert.deepEqual([id(back), back.state.me.role], [mine.id, mine.role]);
    assert.equal((await back.ok('profile.get')).profile.name, 'P1');
    await srv.close();
  },

  async 'dostlar, dəvət, admin, abunə'() {
    const srv = await boot(tmp(), { adminKey: 'admin-acari-123456', subSecret: 's'.repeat(32) });
    const a = await client(srv); const b = await client(srv);
    await a.no('friends', {}, 'err.noProfile');
    const pa = (await a.ok('register', { name: 'Ana' })).profile;
    const pb = (await b.ok('register', { name: 'Bəy' })).profile;
    await a.ok('friend.add', { code: pb.code });
    await a.no('friend.add', { code: 'XXXXXXXX' }, 'err.friendCode');
    await b.ok('friend.accept', { id: pa.id });
    assert.equal((await a.ok('friends')).friends[0].online, true);
    await a.no('create', { name: 'Ana' }, 'err.license');
    await a.no('create', { name: 'Ana', license: makeCode('s'.repeat(32), 1, Date.now() - 5 * 86400000) }, 'err.license');
    const post = async (route, body) => {
      const res = await fetch(`${srv.url}/admin/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json() };
    };
    assert.equal((await post('overview', { key: 'səhv' })).status, 403);
    const key = 'admin-acari-123456';
    const lic = (await post('code', { key, days: 30 })).body.code;
    const { code } = await a.ok('create', { name: 'Ana', license: lic });
    await a.ok('friend.invite', { id: pb.id });
    await sleep(30);
    assert.equal(b.events.invite.code, code);
    const o = (await post('overview', { key })).body;
    assert.equal(o.rooms.length, 1);
    assert.equal(o.profiles, 2);
    await post('close', { key, code });
    await sleep(30);
    assert.equal(srv.rooms.size, 0);
    await post('ban', { key, id: pb.id, banned: true });
    await sleep(30);
    assert.equal(b.socket.connected, false);
    await a.ok('friend.remove', { id: pb.id });
    assert.equal((await a.ok('friends')).friends.length, 0);
    await srv.close();
  },
};

(async () => {
  for (const [name, run] of Object.entries(tests)) {
    await run();
    console.log(`✅ ${name}`);
  }
  sockets.forEach((s) => s.disconnect());
  console.log('✅ Bütün testlər keçdi');
  process.exit(0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
