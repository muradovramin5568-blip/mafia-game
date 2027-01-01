'use strict';
// Yeni nəsil mexanikaların test ssenariləri
const assert = require('assert');
const { sleep, tmp, sockets, boot, client, makeRoom, id } = require('./helpers');
const { createStore } = require('../src/store');
const { MAFIA_TEAM } = require('../src/roles');
const evidence = require('../src/evidence');
const custom = require('../src/custom');
const ai = require('../src/ai');
const { Room } = require('../src/game');

const FIVE = ['mafia', 'komissar', 'hekim', 'sakin', 'sakin'];
const pid = (c) => c.profile.profile.id;

// Otaq qurur, ayarları açır, rolları sabitləyib gecəni başladır
async function game(srv, roles = FIVE, settings = {}, { force, prefix } = {}) {
  const ctx = await makeRoom(srv, roles.length, prefix);
  const { cs, room } = ctx;
  for (const [key, value] of Object.entries(settings)) await cs[0].ok('setting', { key, value });
  if (force !== undefined) room.forceEvent = force;
  await cs[0].ok('start');
  setRoles(ctx, roles);
  return ctx;
}
function setRoles({ cs, room }, roles) {
  cs.forEach((c, i) => { room.player(id(c)).role = roles[i]; });
}
// Gecə: actions = [[aktyor, hədəf, ikinci]]
async function night(actions) {
  for (const [c, t, t2] of actions) await c.ok('night', { target: typeof t === 'string' ? t : id(t), target2: t2 && id(t2) });
  await sleep(80);
}
const standard = ([m, k, h, s1, s2]) => [[m, s1], [k, s2], [h, h]];
async function toVote(cs, room) {
  for (const c of cs) if (room.player(id(c)).alive) await c.emit('skipday');
  await sleep(30);
  assert.equal(room.phase, 'vote');
}
async function voteAll(cs, room, target) {
  for (const c of cs) {
    if (!room.player(id(c)).alive || room.phase !== 'vote') continue;
    await c.ok('vote', { target: id(c) === id(target) ? 'skip' : id(target) });
  }
  await sleep(20);
}
// Tam bir oyun: gecə → şəhər Mafiyanı asır
async function playToEnd(ctx) {
  const { cs, room } = ctx;
  await night(standard(cs));
  await toVote(cs, room);
  await voteAll(cs, room, cs[0]);
  await sleep(30);
  assert.equal(room.phase, 'ended');
  assert.equal(room.winner, 'town');
}

const tests = {
  async 'revanş: hamı razılaşanda eyni heyətlə yeni oyun'() {
    const srv = await boot(tmp());
    const ctx = await game(srv);
    const { cs, room } = ctx;
    await cs[1].no('rematch', {}, 'err.now');
    await playToEnd(ctx);
    const before = room.players.map((p) => p.id).join();
    for (const c of cs.slice(0, 4)) await c.ok('rematch');
    await sleep(20);
    assert.equal(room.phase, 'ended', 'hamı razılaşmayıb');
    assert.equal(cs[0].state.rematch.length, 4);
    await cs[4].ok('rematch');
    await sleep(30);
    assert.equal(room.phase, 'night');
    assert.equal(room.round, 1);
    assert.equal(room.players.map((p) => p.id).join(), before);
    assert.ok(room.players.every((p) => p.role && p.alive && p.notes.length === 0));
    assert.deepEqual(cs[0].state.rematch, []);
    assert.equal(room.matches.length, 1, 'otaq tarixçəsi saxlanılır');
    await srv.close();
  },

  async 'revanş: biri çıxsa və heyət çatmasa gözləmə otağı'() {
    const srv = await boot(tmp());
    const ctx = await game(srv);
    const { cs, room } = ctx;
    await playToEnd(ctx);
    for (const c of cs.slice(0, 4)) await c.ok('rematch');
    await cs[4].ok('leave');
    await sleep(30);
    assert.equal(room.phase, 'lobby');
    assert.equal(room.players.length, 4);
    await srv.close();
  },

  async 'reaksiyalar: əşya atmaq, limit, gecə qadağası, xatirə və MVP'() {
    const srv = await boot(tmp());
    const ctx = await game(srv);
    const { cs, room } = ctx;
    const [mafia, kom, doc, s1, s2] = cs;
    await s1.no('throw', { target: id(s2), item: 'tomato' }, 'err.now');
    await night([[mafia, s1], [kom, mafia], [doc, s1]]);
    await s1.no('throw', { target: id(s1), item: 'tomato' }, 'err.target');
    await s1.no('throw', { target: id(mafia), item: 'bomb' }, 'err.target');
    await s1.no('throw', { target: id(mafia), item: '__proto__' }, 'err.target');
    await s1.ok('throw', { target: id(mafia), item: 'tomato' });
    await s1.no('throw', { target: id(mafia), item: 'tomato' }, 'err.slow');
    await s2.ok('throw', { target: id(kom), item: 'rose' });
    await sleep(20);
    assert.deepEqual(s2.events.thrown, { from: id(s2), to: id(kom), item: 'rose', emoji: '🌹' });
    await s1.ok('chat', { text: 'məncə odur' });
    await toVote(cs, room);
    await voteAll(cs, room, mafia);
    const m = s1.state.memories;
    assert.equal(m.tomatoes.name, mafia.name);
    assert.equal(m.roses.name, kom.name);
    assert.equal(m.mostVoted.name, mafia.name);
    assert.equal(m.chattiest.name, s1.name);
    assert.equal(m.healer.name, doc.name);
    assert.equal(m.detective.name, kom.name);
    assert.equal(m.timeline[0].how, 'vote');
    assert.ok(m.mvp);
    const mine = (await mafia.ok('memories')).memories;
    assert.equal(mine.games, 1);
    assert.equal(mine.tomatoes, 1);
    assert.equal(mine.partners.length, 3);
    await srv.close();
  },

  async 'gizli tapşırıqlar: şəxsi, serverdə yoxlanır, mükafatlanır'() {
    const srv = await boot(tmp());
    const ctx = await game(srv, FIVE, { missions: true });
    const { cs, room } = ctx;
    for (const p of room.players) {
      assert.ok(p.mission?.k.startsWith('mis.'));
      if (p.mission.key === 'nemesis' && p.role === 'mafia') assert.notEqual(room.player(p.mission.target).role, 'mafia');
    }
    // Rollar testdə sabitləndiyi üçün tapşırıqları da sabitləyirik
    const keys = ['talk', 'survive', 'clean', 'abstain', 'guardian'];
    room.players.forEach((p, i) => { p.mission = { key: keys[i], k: `mis.${keys[i]}`, p: {}, target: id(cs[1]) }; });
    await night(standard(cs));
    const view = cs[2].state;
    assert.equal(view.me.mission.k, 'mis.clean');
    assert.ok(!JSON.stringify(view.players).includes('mis.'), 'başqasının tapşırığı görünməməlidir');
    assert.equal(view.missionResults.length, 0);
    await toVote(cs, room);
    await voteAll(cs, room, cs[0]);
    const results = Object.fromEntries(cs[0].state.missionResults.map((r) => [r.name, r.done]));
    assert.deepEqual(cs.map((c) => results[c.name]), [false, true, false, false, true]);
    // "Təmiz ad" ən azı 2 gecəlik oyun tələb edir
    // 25 qələbə + 5 sağ qalmaq + 10 tapşırıq
    assert.equal((await cs[1].ok('profile.get')).profile.points, 40);
    await srv.close();
    const srv2 = await boot(tmp());
    const off = await game(srv2);
    assert.ok(off.room.players.every((p) => !p.mission));
    await srv2.close();
  },

  async 'hadisələr: duman, sükut, gizli səsvermə, ikiqat səs, çoxluq, vaxt'() {
    const srv = await boot(tmp());
    // Duman: Komissar nəticə almır
    let ctx = await game(srv, FIVE, { events: true }, { force: 'fog', prefix: 'A' });
    await ctx.cs[1].ok('night', { target: id(ctx.cs[0]) });
    assert.equal(ctx.cs[1].state.me.notes.length, 0, 'nəticə gecənin sonunda verilir');
    await night([[ctx.cs[0], ctx.cs[3]], [ctx.cs[2], ctx.cs[2]]]);
    assert.deepEqual(ctx.cs[1].state.me.notes.map((n) => n.k), ['note.fog']);
    assert.equal(ctx.cs[0].state.event.type, 'fog');

    // Dumansız gecədə nəticə gəlir
    ctx = await game(srv, FIVE, { events: true }, { force: null, prefix: 'B' });
    await night(standard(ctx.cs).map(([c, t]) => (c === ctx.cs[1] ? [c, ctx.cs[0]] : [c, t])));
    assert.equal(ctx.cs[1].state.me.notes[0].k, 'note.mafia');

    // Sükut
    ctx = await game(srv, FIVE, { events: true }, { force: 'silence', prefix: 'C' });
    const muted = ctx.cs.find((c) => id(c) === ctx.room.event.target);
    await night(standard(ctx.cs));
    if (ctx.room.player(id(muted)).alive) {
      await muted.no('chat', { text: 'salam' }, 'err.silenced');
      assert.equal(muted.state.me.silenced, true);
    }

    // Gizli səsvermə
    ctx = await game(srv, FIVE, { events: true }, { force: 'secret', prefix: 'D' });
    await night(standard(ctx.cs));
    ctx.room.forceEvent = null;
    await toVote(ctx.cs, ctx.room);
    await voteAll(ctx.cs, ctx.room, ctx.cs[4]);
    assert.deepEqual(ctx.cs[0].state.lastVote.rows, []);
    assert.ok(!ctx.cs[0].state.history.some((h) => h.k === 'log.votes'));

    // İkiqat səs: 2-yə qarşı 2 bərabərlik ikiqat səslə pozulur
    ctx = await game(srv, FIVE, { events: true }, { force: 'double', prefix: 'E' });
    await night([[ctx.cs[0], ctx.cs[3]], [ctx.cs[1], ctx.cs[4]], [ctx.cs[2], ctx.cs[3]]]);
    ctx.room.event.target = id(ctx.cs[1]);
    await toVote(ctx.cs, ctx.room);
    const [m, k, h, s1, s2] = ctx.cs;
    await k.ok('vote', { target: id(m) });
    await h.ok('vote', { target: id(s1) });
    await s1.ok('vote', { target: id(m) });
    await s2.ok('vote', { target: id(s1) });
    assert.equal(k.state.me.doubleVote, true);
    await m.ok('vote', { target: 'skip' });
    await sleep(20);
    assert.equal(ctx.room.player(id(m)).alive, false);

    // Mütləq çoxluq: 5 səsdən 2-si kifayət etmir
    ctx = await game(srv, FIVE, { events: true }, { force: 'majority', prefix: 'F' });
    await night([[ctx.cs[0], ctx.cs[3]], [ctx.cs[1], ctx.cs[4]], [ctx.cs[2], ctx.cs[3]]]);
    await toVote(ctx.cs, ctx.room);
    const v = ctx.cs;
    for (const [c, t] of [[v[0], id(v[4])], [v[1], id(v[4])], [v[2], 'skip'], [v[3], id(v[0])], [v[4], id(v[0])]]) await c.ok('vote', { target: t });
    await sleep(20);
    assert.equal(ctx.cs[0].state.lastVote.eliminated, null);

    // Komendant saatı və bayram müzakirə vaxtını dəyişir
    for (const [type, factor, prefix] of [['curfew', 0.5, 'G'], ['festival', 1.5, 'H']]) {
      ctx = await game(srv, FIVE, { events: true }, { force: type, prefix });
      await night(standard(ctx.cs));
      assert.ok(Math.abs(ctx.room.deadline - Date.now() - 20000 * factor) < 2000);
    }
    await srv.close();
  },

  async 'sübutlar həmişə doğrudur və rol açmır'() {
    const names = new Set();
    for (let i = 0; i < 400; i++) {
      const room = new Room('000000');
      for (let n = 0; n < 7; n++) room.addPlayer(`P${n}`);
      const roles = ['don', 'mafia', 'komissar', 'hekim', 'sakin', 'sakin', 'sakin'];
      room.players.forEach((p, n) => { p.role = roles[n]; });
      room.settings.evidence = true;
      room.round = 1;
      const visited = [room.players[4].id];
      evidence.afterNight(room, visited, [room.players[0].id]);
      const byName = (x) => room.players.find((p) => p.name === x);
      for (const e of room.evidence) {
        names.add(e.k);
        if (e.k === 'clue.trio') assert.equal([e.p.a, e.p.b, e.p.c].filter((x) => MAFIA_TEAM.includes(byName(x).role)).length, 1);
        if (e.k === 'clue.pair') assert.ok([e.p.a, e.p.b].some((x) => !MAFIA_TEAM.includes(byName(x).role)));
        if (e.k === 'clue.count') assert.equal(e.p.n, 2);
        if (e.k === 'clue.visit') assert.equal(byName(e.p.name).id, visited[0]);
      }
      for (const p of room.players) {
        for (const n of p.notes) assert.equal(n.k === 'clue.moved', n.p.name === 'P0');
      }
      assert.ok(room.viewFor(room.players[5]).evidence.every((e) => !('ids' in e)));
      room.destroy();
    }
    assert.deepEqual([...names].sort(), ['clue.count', 'clue.pair', 'clue.trio', 'clue.visit']);
  },

  async 'dinamik süjet qərarlara görə dəyişir'() {
    const srv = await boot(tmp());
    const ctx = await game(srv, FIVE, { story: true });
    const { cs, room } = ctx;
    assert.ok(cs[0].state.story.lines[0].k.startsWith('story.intro.'));
    await night(standard(cs));
    await toVote(cs, room);
    await voteAll(cs, room, cs[4]); // günahsız asılır
    await sleep(80);
    const keys = cs[0].state.story.lines.map((l) => l.k);
    assert.ok(keys.includes('story.death') && keys.includes('story.innocent'), keys.join());
    await srv.close();
  },

  async 'məhkəmə: müdafiə, sual-cavab, hökm'() {
    const srv = await boot(tmp());
    const ctx = await game(srv, FIVE, { trial: true });
    const { cs, room } = ctx;
    const [m, k, h, s1, s2] = cs;
    await night([[m, s2], [k, m], [h, h]]);
    await toVote(cs, room);
    await voteAll(cs, room, s1);
    assert.equal(room.phase, 'defense');
    assert.equal(room.player(id(s1)).alive, true, 'məhkəməsiz çıxarılmır');
    await k.no('chat', { text: 'mən deyim' }, 'err.defense');
    await s1.ok('chat', { text: 'mən günahsızam' });
    await k.no('trial.next', {}, 'err.defense');
    await k.no('verdict', { guilty: true }, 'err.now');
    await s1.ok('trial.next');
    assert.equal(room.phase, 'questions');
    await k.ok('chat', { text: 'gecə harada idin?' });
    for (const c of [m, k, h, s1]) await c.ok('trial.next');
    await sleep(20);
    assert.equal(room.phase, 'verdict');
    await s1.no('verdict', { guilty: false }, 'err.now');
    await m.ok('verdict', { guilty: true });
    await m.no('verdict', { guilty: false }, 'err.voted');
    assert.deepEqual(k.state.trial.voted, [id(m)]);
    assert.equal(k.state.trial.mine, null, 'başqasının hökmü gizlidir');
    await k.ok('verdict', { guilty: false });
    await h.ok('verdict', { guilty: false });
    await sleep(100);
    assert.equal(room.player(id(s1)).alive, true, 'bəraət');
    assert.equal(room.phase, 'night');
    // İkinci gecə: Mafiya məhkum edilir
    await night([[m, h], [k, s1], [h, s1]]);
    await toVote(cs, room);
    await voteAll(cs, room, m);
    await m.ok('trial.next');
    for (const c of cs) if (room.player(id(c)).alive) await c.ok('trial.next');
    await sleep(20);
    for (const c of [k, s1]) await c.ok('verdict', { guilty: true }); // Həkim ikinci gecə ölüb
    await sleep(30);
    assert.equal(room.winner, 'town');
    await srv.close();
  },

  async 'məhkəmə: müttəhim çıxsa ləğv olunur, restart sonrası bərpa'() {
    const dir = tmp();
    let srv = await boot(dir);
    const roles = ['mafia', 'komissar', 'hekim', 'sakin', 'sakin', 'sakin'];
    const ctx = await game(srv, roles, { trial: true });
    const { cs, code } = ctx;
    let { room } = ctx;
    await night([[cs[0], cs[5]], [cs[1], cs[0]], [cs[2], cs[2]]]);
    await toVote(cs, room);
    await voteAll(cs, room, cs[3]);
    assert.equal(room.phase, 'defense');
    await sleep(30);
    await srv.close();
    srv = await boot(dir);
    room = srv.rooms.get(code);
    assert.equal(room.phase, 'defense');
    assert.equal(room.trial.accused, id(cs[3]));
    const back = await client(srv);
    await back.ok('resume', { code, token: cs[3].token });
    await back.ok('leave');
    assert.notEqual(room.trial?.accused, id(cs[3]));
    assert.ok(['result', 'night'].includes(room.phase));
    await srv.close();
  },

  async 'xüsusi rollar: balans, icazə, gecə bacarıqları'() {
    for (const bad of [
      { name: 'X', icon: '🧙', ability: 'check', passive: 'none' },
      { name: 'Güclü', icon: '🧙', ability: 'shoot', passive: 'armor' },
      { name: 'Boş', icon: '🧙', ability: 'none', passive: 'none' },
      { name: 'Yad', icon: '💣', ability: 'check', passive: 'none' },
      { name: 'Yad', icon: '🧙', ability: 'constructor', passive: 'none' },
    ]) assert.throws(() => custom.validate(bad), JSON.stringify(bad));

    const srv = await boot(tmp());
    const blocker = { name: 'Keşikçi', icon: '🔮', ability: 'block', passive: 'armor' };
    const tracker = { name: 'İzçi', icon: '🦉', ability: 'track', passive: 'double' };
    const { cs, room } = await makeRoom(srv, 5);
    await cs[1].no('custom.add', { role: blocker }, 'err.hostOnly');
    await cs[0].ok('custom.add', { role: blocker });
    await cs[0].ok('custom.add', { role: tracker });
    await cs[0].no('custom.add', { role: { ...blocker, name: 'Üçüncü' } }, 'err.roleMax');
    assert.deepEqual([...cs[1].state.composition].sort(), ['c1', 'c2', 'hekim', 'komissar', 'mafia']);
    await cs[0].ok('start');
    setRoles({ cs, room }, ['mafia', 'komissar', 'hekim', 'c1', 'c2']);
    const [m, k, h, b, t] = cs;
    // Blok Komissarı dayandırır, İzçi Mafiyanın kimə getdiyini görür
    await night([[m, h], [k, m], [h, k], [b, k], [t, m]]);
    assert.deepEqual(k.state.me.notes.map((n) => n.k), ['note.blocked']);
    assert.equal(t.state.me.notes[0].k, 'note.track');
    assert.equal(t.state.me.notes[0].p.b, h.name);
    assert.equal(room.player(id(h)).alive, false);
    // Zireh bir dəfə qoruyur; ikiqat səs
    await toVote(cs, room);
    assert.equal(t.state.me.doubleVote, true);
    for (const c of [m, k, b, t]) await c.ok('vote', { target: 'skip' });
    await sleep(80);
    await night([[m, b], [k, b], [b, k], [t, m]]);
    assert.equal(room.player(id(b)).alive, true, 'zireh qorumalıdır');
    assert.ok(room.player(id(b)).armorUsed);
    assert.equal(b.state.me.notes.at(-1).k, 'note.armor');
    // Mafiya bloklandığı gecə heç kim ölmür
    await toVote(cs, room);
    for (const c of [m, k, b, t]) await c.ok('vote', { target: 'skip' });
    await sleep(80);
    await night([[m, t], [k, m], [b, m], [t, k]]);
    assert.equal(room.player(id(t)).alive, true);
    assert.equal(cs[0].state.news[0].k, 'log.nobody');
    await srv.close();

    // Atıcı: bir dəfəlik güllə, "pas"; reytinqsiz
    const srv2 = await boot(tmp());
    const r = await makeRoom(srv2, 5);
    await r.cs[0].ok('custom.add', { role: { name: 'Atıcı', icon: '🏹', ability: 'shoot', passive: 'none' } });
    await r.cs[0].ok('start');
    setRoles(r, ['mafia', 'komissar', 'hekim', 'c1', 'sakin']);
    const [m2, k2, h2, gun, s] = r.cs;
    await night([[m2, s], [k2, m2], [h2, s], [gun, 'pass']]);
    assert.equal(r.room.phase, 'day');
    await toVote(r.cs, r.room);
    for (const c of r.cs) await c.ok('vote', { target: 'skip' });
    await sleep(80);
    await night([[m2, s], [k2, h2], [h2, h2], [gun, m2]]);
    assert.equal(r.room.phase, 'ended');
    assert.equal(r.room.winner, 'town');
    assert.equal((await gun.ok('profile.get')).profile.games, 0, 'xüsusi rollu oyun reytinqsizdir');
    // Profildə saxlamaq
    await gun.ok('roles.save', { role: blocker });
    await gun.no('roles.save', { role: { ...blocker, ability: 'check' } }, 'err.roleOver');
    assert.equal((await gun.ok('roles.list')).roles.length, 1);
    await gun.ok('roles.delete', { name: 'Keşikçi' });
    assert.equal((await gun.ok('roles.list')).roles.length, 0);
    await srv2.close();
  },

  async 'AI personajlar: hər şey açıq olan bot oyunları sona çatır'() {
    const srv = await boot(tmp());
    const host = await client(srv);
    await host.ok('register', { name: 'Sahib' });
    const { code } = await host.ok('create', { name: 'Sahib' });
    const room = srv.rooms.get(code);
    for (const key of ['trial', 'evidence', 'missions', 'events', 'story']) await host.ok('setting', { key, value: true });
    for (let i = 0; i < 11; i++) await host.ok('bot.add');
    assert.deepEqual([...new Set(room.players.filter((p) => p.bot).map((p) => p.persona))].sort(), [...ai.PERSONAS].sort());
    await host.ok('custom.add', { role: { name: 'Keşikçi', icon: '🔮', ability: 'block', passive: 'armor' } });
    await host.ok('custom.add', { role: { name: 'Atıcı', icon: '🏹', ability: 'shoot', passive: 'none' } });
    await host.ok('start');
    for (let game = 0; game < 3; game++) {
      const limit = Date.now() + 60000;
      let sent = '';
      while (room.phase !== 'ended') {
        assert.ok(Date.now() < limit, `oyun ilişdi: ${room.phase} ${room.round}`);
        const s = host.state;
        const me = room.player(id(host));
        const key = `${room.phase}:${room.round}`;
        if (me.alive && sent !== key) {
          sent = key;
          const other = room.alive().find((p) => p !== me && !MAFIA_TEAM.includes(p.role));
          if (room.phase === 'night' && s.me.action) await host.emit('night', { target: me.role === 'hekim' ? me.id : other?.id, target2: room.alive().filter((p) => p !== me && p !== other)[0]?.id });
          if (room.phase === 'day') await host.emit('skipday');
          if (room.phase === 'vote') await host.emit('vote', { target: 'skip' });
          if (['defense', 'questions'].includes(room.phase)) await host.emit('trial.next');
          if (room.phase === 'verdict') await host.emit('verdict', { guilty: false });
        }
        await sleep(30);
      }
      await sleep(50);
      assert.ok(host.state.memories && host.state.missionResults.length === 12);
      assert.ok(host.state.story.lines.length >= 2);
      if (game < 2) await host.ok('rematch');
    }
    await srv.close();
  },

  async 'AI danışığı: model yalnız botun gördüyünü alır, xətada hazır cümlə'() {
    const prompts = [];
    let fail = false;
    const llm = async (p) => { prompts.push(p); if (fail) throw new Error('x'); return 'Mən şübhələnirəm <b>'; };
    const srv = await boot(tmp(), { llm });
    const host = await client(srv);
    const { code } = await host.ok('create', { name: 'Sahib' });
    const room = srv.rooms.get(code);
    for (let i = 0; i < 4; i++) await host.ok('bot.add');
    await host.ok('start');
    const bots = room.players.filter((p) => p.bot);
    ['sakin', 'mafia', 'komissar', 'hekim', 'sakin'].forEach((r, i) => { room.players[i].role = r; });
    room.phase = 'day';
    room.clearTimers();
    room.chat.push({ n: 999, ch: 'mafia', from: bots[0].name, text: 'GIZLI-MAFIYA' });
    room.botSay(bots[2], 'day', { name: 'Sahib' });
    await sleep(20);
    assert.ok(room.chat.some((m) => m.text === 'Mən şübhələnirəm <b>'));
    assert.ok(!JSON.stringify(prompts).includes('GIZLI-MAFIYA'), 'gizli çat modelə getməməlidir');
    assert.ok(!prompts[0].user.includes('mafia'), 'başqa rollar modelə getməməlidir');
    fail = true;
    room.botSay(bots[3], 'day', { name: 'Sahib' });
    await sleep(20);
    assert.ok(room.chat.at(-1).k?.startsWith('ai.'));
    // fetch-lə sorğu formatı
    let sent;
    const call = ai.createLLM({ key: 'k', fetchImpl: async (url, o) => { sent = { url, ...o }; return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'salam' }] }) }; } });
    assert.equal(await call({ system: 's', user: 'u' }), 'salam');
    assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(JSON.parse(sent.body).model, 'claude-haiku-5-5');
    assert.equal(ai.createLLM({ key: '' }), null);
    await srv.close();
  },

  async 'ailə çempionatı'() {
    const srv = await boot(tmp());
    const ctx = await game(srv, FIVE);
    const { cs, room } = ctx;
    const [a, b, c, d] = cs;
    const family = (await a.ok('family.create', { name: 'Məmmədovlar' })).family;
    await a.no('family.create', { name: 'İkinci' }, 'err.familyHave');
    await b.no('family.join', { code: 'YOXDUR00' }, 'err.familyCode');
    await b.ok('family.join', { code: family.code });
    await c.ok('family.join', { code: family.code });
    await b.no('family.start', { total: 3 }, 'err.familyOwner');
    await a.no('family.start', { total: 4 }, 'err.target');
    await a.ok('family.start', { total: 3 });
    await d.no('friend.invite', { id: pid(a) }, 'err.target');
    await b.ok('friend.invite', { id: pid(a) }); // ailə üzvünü dəvət etmək olur
    for (let i = 0; i < 3; i++) {
      await playToEnd(ctx);
      if (i < 2) {
        for (const x of cs) await x.ok('rematch');
        await sleep(30);
        setRoles(ctx, FIVE);
      }
    }
    assert.equal(room.matches.length, 3);
    const view = (await c.ok('family.get')).family;
    assert.equal(view.championship, null, 'çempionat bitib');
    assert.equal(view.champions.length, 1);
    assert.equal(view.champions[0].games, 3);
    assert.equal(view.members.length, 3);
    assert.ok(view.members[0].points > 0);
    await a.ok('family.leave');
    assert.equal((await b.ok('family.get')).family.owner, true);
    await srv.close();
  },

  async 'səsli danışıq icazələri və siqnallaşma'() {
    const srv = await boot(tmp());
    const { cs, room } = await makeRoom(srv, 6);
    const [m, k, h, s1, s2, s3] = cs;
    const signal = async (from, to) => {
      delete to.events['voice.signal'];
      from.socket.emit('voice.signal', { to: id(to), data: { sdp: 'x'.repeat(8000) } });
      await sleep(40);
      return to.events['voice.signal']?.from === id(from);
    };
    await m.no('voice.join', {}, 'err.voiceOff');
    await m.ok('setting', { key: 'voice', value: true });
    assert.equal(await signal(m, k), false, 'qoşulmadan siqnal getmir');
    for (const c of cs) await c.ok('voice.join');
    assert.equal(await signal(m, k), true);
    await m.ok('start');
    setRoles({ cs, room }, ['mafia', 'komissar', 'hekim', 'sakin', 'sakin', 'mafia']);
    await k.ok('voice.leave');
    await k.ok('voice.join');
    await sleep(30);
    assert.deepEqual(m.state.voice.links, [{ id: id(s3), send: true, hear: true }], 'gecə yalnız mafiya');
    assert.deepEqual(k.state.voice.links, []);
    assert.equal(await signal(m, s3), true);
    assert.equal(await signal(m, k), false);
    assert.equal(await signal(k, m), false);
    await night([[m, s2], [s3, s2], [k, s1], [h, h]]);
    await sleep(30);
    // Gündüz: ölən yalnız dinləyir
    const link = (from, to) => from.state.voice.links.find((l) => l.id === id(to));
    assert.deepEqual(link(s2, k), { id: id(k), send: false, hear: true });
    assert.deepEqual(link(k, s2), { id: id(s2), send: true, hear: false });
    s2.socket.disconnect();
    await sleep(40);
    assert.ok(!k.state.voice.members.includes(id(s2)));
    await srv.close();
  },

  async 'söz növbəsi: yalnız növbədəki danışır və eşidilir'() {
    const srv = await boot(tmp());
    const { cs, room } = await game(srv, FIVE, { turns: true, voice: true });
    for (const c of cs) await c.ok('voice.join');
    await night(standard(cs));
    assert.equal(room.phase, 'day');
    const find = (pid_) => cs.find((c) => id(c) === pid_);
    const total = cs[0].state.turn.total;
    const heard = [];
    for (let n = 1; n <= total; n++) {
      await sleep(20);
      const turn = cs[0].state.turn;
      assert.equal(turn.no, n);
      const speaker = find(turn.speaker);
      const other = cs.find((c) => c !== speaker && room.player(id(c)).alive);
      heard.push(turn.speaker);
      assert.ok(speaker.state.voice.links.some((l) => l.send), 'danışan eşidilir');
      assert.ok(other.state.voice.links.every((l) => !l.send), 'qalanlar susur');
      await other.no('chat', { text: 'mən də' }, 'err.turn');
      await other.no('turn.done', {}, 'err.now');
      await other.no('skipday', {}, 'err.now');
      await speaker.ok('chat', { text: `sözüm ${n}` });
      await speaker.ok('turn.done');
    }
    await sleep(30);
    assert.equal(new Set(heard).size, total);
    assert.equal(room.phase, 'vote');
    assert.equal(cs[0].state.turn, null);
    await srv.close();
  },

  async 'söz növbəsi: vaxt bitəndə və danışan çıxanda keçir, botlar dayanmır'() {
    const srv = await boot(tmp(), { times: { ...require('./helpers').times, turn: 150 } });
    const { cs, room } = await game(srv, FIVE, { turns: true });
    await night(standard(cs));
    const first = room.turn.i;
    await sleep(250);
    assert.ok(room.turn === null || room.turn.i > first, 'vaxt bitəndə növbə keçir');
    await sleep(900);
    assert.equal(room.phase, 'vote');
    await srv.close();

    const r = new Room('1', { times: { ...require('./helpers').times, turn: 20000 } });
    const host = r.addPlayer('Host');
    for (let i = 0; i < 4; i++) r.addBot(host);
    r.setSetting(host, 'turns', true);
    r.round = 1;
    r.players.forEach((p, i) => Object.assign(p, { role: ['sakin', 'mafia', 'komissar', 'hekim', 'sakin'][i] }));
    r.phase = 'night';
    r.startDay();
    assert.equal(r.speaker(), host);
    r.leave(host);
    assert.notEqual(r.speaker(), host, 'danışan çıxanda növbə keçir');
    await sleep(600);
    assert.equal(r.turn, null, 'botlar öz növbələrini bitirir');
    r.destroy();
  },

  async 'jestlər: icazə, hədəf və tezlik'() {
    const srv = await boot(tmp());
    const { cs, room } = await game(srv);
    const [m, k, h, s1] = cs;
    await m.no('gesture', { type: 'knock' }, 'err.now');
    await night(standard(cs));
    await k.ok('gesture', { type: 'point', target: id(m) });
    await sleep(20);
    assert.deepEqual(h.events.gesture, { from: id(k), type: 'point', to: id(m) });
    await k.no('gesture', { type: 'knock' }, 'err.slow');
    await h.no('gesture', { type: 'point', target: id(h) }, 'err.target');
    await h.no('gesture', { type: 'dance' }, 'err.target');
    const dead = cs.find((c) => !room.player(id(c)).alive);
    await dead.no('gesture', { type: 'laugh' }, 'err.now');
    await srv.close();
  },
};

(async () => {
  for (const [name, run] of Object.entries(tests)) {
    await run();
    console.log(`✅ ${name}`);
  }
  sockets.forEach((s) => s.disconnect());
  console.log('✅ Yeni mexanikaların testləri keçdi');
  process.exit(0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
