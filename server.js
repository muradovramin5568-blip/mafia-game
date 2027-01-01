'use strict';
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Room } = require('./src/game');
const { GameError, fail } = require('./src/errors');
const { createStore } = require('./src/store');
const { createProfiles } = require('./src/profiles');
const { clean } = require('./src/filter');
const { makeCode, checkCode } = require('./src/subscription');
const { createFamilies } = require('./src/families');
const { createLLM } = require('./src/ai');
const custom = require('./src/custom');
const voice = require('./src/voice');

const MAX_ROOMS = 500;
const EMPTY_ROOM_TTL = 10 * 60 * 1000;

async function createServer({
  times,
  store,
  subSecret = process.env.SUB_SECRET,
  adminKey = process.env.ADMIN_KEY,
  contact = process.env.SUB_CONTACT || '',
  // AI personajların sərbəst danışığı: yalnız açar verilibsə
  llm = createLLM({ key: process.env.ANTHROPIC_API_KEY, model: process.env.AI_MODEL || undefined }),
  env = process.env,
} = {}) {
  store ??= await createStore();
  const profiles = createProfiles(store);
  const families = createFamilies(store, profiles);
  const iceServers = [{ urls: env.STUN_URL || 'stun:stun.l.google.com:19302' }];
  if (env.TURN_URL) iceServers.push({ urls: env.TURN_URL.split(','), username: env.TURN_USER || '', credential: env.TURN_PASS || '' });
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.get('/healthz', (req, res) => res.send('ok'));
  app.use(express.static(path.join(__dirname, 'public')));
  // public/portraits/1.jpg … 12.jpg varsa, çəkilmiş avatarın yerinə göstərilir
  const portraits = {};
  try {
    for (const f of fs.readdirSync(path.join(__dirname, 'public', 'portraits'))) {
      const m = /^([1-9]|1[0-2])\.(jpe?g|png|webp)$/i.exec(f);
      if (m) portraits[Number(m[1]) - 1] = `portraits/${f}`;
    }
  } catch {}
  app.get('/config', (req, res) => res.json({
    paid: !!subSecret, contact, persistent: store.persistent, portraits, iceServers, ai: !!llm,
  }));

  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 64000 });
  const rooms = new Map();
  const online = new Map();   // profileId → Set(socketId)
  const limits = new Map();   // "növ:IP" → say
  const limit = (key, max) => { const n = (limits.get(key) || 0) + 1; limits.set(key, n); return n <= max; };
  const sweep = setInterval(() => limits.clear(), 60 * 1000);
  sweep.unref();

  function dropRoom(room) {
    room.destroy();
    clearTimeout(room.cleanup);
    rooms.delete(room.code);
    store.del('rooms', room.code);
  }

  function broadcast(room) {
    if (rooms.get(room.code) !== room) return;
    for (const p of room.members()) {
      if (p.socketId) io.to(p.socketId).emit('state', room.viewFor(p));
    }
    store.put('rooms', room.code, room.snapshot());
    if (room.players.some((p) => p.connected && !p.bot)) {
      clearTimeout(room.cleanup);
      room.cleanup = null;
    } else if (!room.cleanup) {
      room.cleanup = setTimeout(() => dropRoom(room), EMPTY_ROOM_TTL);
      room.cleanup.unref();
    }
  }
  const roomOptions = () => ({ onChange: broadcast, onEnd: (m) => { profiles.record(m); families.record(m); }, times, llm });

  // Server yenidən başlayanda otaqlar bərpa olunur (1 saatdan köhnələr silinir)
  for (const data of store.all('rooms')) {
    if (Date.now() - data.savedAt > 3600000) { store.del('rooms', data.code); continue; }
    try {
      const room = Room.restore(data, roomOptions());
      rooms.set(room.code, room);
      room.cleanup = setTimeout(() => dropRoom(room), EMPTY_ROOM_TTL);
      room.cleanup.unref();
    } catch (e) {
      console.error('Otaq bərpa olunmadı:', e.message);
      store.del('rooms', data.code);
    }
  }

  // ---------- admin ----------
  const sha = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  function admin(handler) {
    return [express.json({ limit: '2kb' }), (req, res) => {
      const ip = `admin:${req.headers['x-forwarded-for']?.split(',').pop() || req.socket.remoteAddress}`;
      if (!adminKey || adminKey.length < 12) return res.status(404).json({ error: 'Admin paneli qurulmayıb (ADMIN_KEY).' });
      if ((limits.get(ip) || 0) >= 10) return res.status(429).json({ error: 'Bir dəqiqə gözləyin.' });
      if (!crypto.timingSafeEqual(sha(req.body?.key), sha(adminKey))) {
        limit(ip, 10);
        return res.status(403).json({ error: 'Admin açarı səhvdir.' });
      }
      try { res.json(handler(req.body)); } catch (e) {
        res.status(400).json({ error: e.message });
      }
    }];
  }
  app.post('/admin/code', admin(({ days }) => {
    const n = Number(days);
    if (!subSecret) throw new Error('Ödənişli rejim qurulmayıb (SUB_SECRET).');
    if (!Number.isInteger(n) || n < 1 || n > 366) throw new Error('Müddət 1–366 gün olmalıdır.');
    return { code: makeCode(subSecret, n) };
  }));
  app.post('/admin/overview', admin(({ search }) => {
    const q = String(search || '').toLocaleLowerCase('az');
    const all = store.all('profiles');
    return {
      persistent: store.persistent,
      profiles: all.length,
      matches: store.all('matches').length,
      online: online.size,
      rooms: [...rooms.values()].map((r) => ({ code: r.code, phase: r.phase, players: r.players.filter((p) => !p.bot).length, bots: r.players.filter((p) => p.bot).length, spectators: r.spectators.length })),
      users: all.filter((p) => !q || p.name.toLocaleLowerCase('az').includes(q) || p.code.toLowerCase() === q)
        .sort((a, b) => b.createdAt - a.createdAt).slice(0, 30)
        .map((p) => ({ id: p.id, name: p.name, code: p.code, games: p.games, points: p.points, banned: p.banned })),
    };
  }));
  app.post('/admin/close', admin(({ code }) => {
    const room = rooms.get(String(code));
    if (!room) throw new Error('Otaq tapılmadı.');
    for (const p of room.members()) if (p.socketId) io.to(p.socketId).emit('kicked', { k: 'msg.closed' });
    dropRoom(room);
    return { ok: true };
  }));
  app.post('/admin/ban', admin(({ id, banned }) => {
    profiles.setBanned(String(id), banned);
    if (banned) for (const sid of online.get(String(id)) || []) io.sockets.sockets.get(sid)?.disconnect(true);
    return { ok: true };
  }));

  // ---------- socket ----------
  function cleanName(raw) {
    const name = String(raw ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 16 || name.startsWith('🤖')) fail('err.name');
    if (clean(name) !== name) fail('err.badName');
    return name;
  }

  io.on('connection', (socket) => {
    const ip = String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',').pop().trim();
    let room = null;
    let me = null;
    let profile = null;
    let budget = 30;
    let signals = 300;   // səs siqnalları üçün ayrıca limit
    const refill = setInterval(() => { budget = Math.min(30, budget + 5); signals = Math.min(300, signals + 20); }, 1000);

    const active = () => room && me && me.socketId === socket.id && rooms.get(room.code) === room && !!room.member(me.id);

    function setProfile(p) {
      if (profile) { online.get(profile.id)?.delete(socket.id); if (!online.get(profile.id)?.size) online.delete(profile.id); }
      profile = p;
      if (p) { if (!online.has(p.id)) online.set(p.id, new Set()); online.get(p.id).add(socket.id); }
    }
    const needProfile = () => { if (!profile) fail('err.noProfile'); return profile; };

    const attach = (r, p) => {
      if (p.socketId && p.socketId !== socket.id) io.sockets.sockets.get(p.socketId)?.emit('replaced');
      room = r;
      me = p;
      r.connect(p, socket.id);
    };

    // where: 'room' = otaqda olmalıdır, 'out' = otaqdan kənarda, 'any' = fərqi yoxdur
    function on(event, handler, where = 'room') {
      socket.on(event, (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (--budget < 0) { budget = 0; fail('err.slow'); }
          if (where === 'room' && !active()) fail('err.notInRoom');
          if (where === 'out' && active()) fail('err.inRoom');
          const extra = handler(data && typeof data === 'object' ? data : {});
          if (where !== 'any' && room) broadcast(room);
          reply({ ok: true, ...extra });
        } catch (err) {
          if (!(err instanceof GameError)) console.error(err);
          reply({ ok: false, error: err instanceof GameError ? { k: err.key, p: err.params } : { k: 'err.server' } });
        }
      });
    }

    // ----- profil, reytinq, dostlar -----
    on('hello', ({ token }) => {
      const p = profiles.auth(token);
      if (p?.banned) fail('err.banned');
      setProfile(p);
      return { profile: p ? profiles.summary(p) : null, requests: p?.requests.length || 0 };
    }, 'any');
    on('register', ({ name, avatar }) => {
      if (profile) return { profile: profiles.summary(profile) };
      const clean_ = cleanName(name);
      if (!limit(`reg:${ip}`, 20)) fail('err.slow');
      const { token, profile: p } = profiles.register(clean_, Number.isInteger(avatar) && avatar >= 0 && avatar < 12 ? avatar : 0);
      setProfile(p);
      return { token, profile: profiles.summary(p) };
    }, 'any');
    on('profile.update', ({ name, avatar }) => {
      profiles.update(needProfile(), { name: name ? cleanName(name) : null, avatar });
      return { profile: profiles.summary(profile) };
    }, 'any');
    on('profile.get', () => ({ profile: profiles.summary(needProfile()), history: profiles.history(profile.id) }), 'any');
    on('leaderboard', ({ period }) => ({ rows: profiles.leaderboard(period === 'week' ? 'week' : 'all') }), 'any');

    const friendList = () => {
      const view = (id) => {
        const p = profiles.get(id);
        return p && { id, name: p.name, avatar: p.avatar, online: online.has(id) };
      };
      return { code: needProfile().code, friends: profile.friends.map(view).filter(Boolean), requests: profile.requests.map(view).filter(Boolean) };
    };
    const ping = (id, event, data) => { for (const sid of online.get(id) || []) io.to(sid).emit(event, data); };
    on('friends', friendList, 'any');
    on('friend.add', ({ code }) => {
      if (!limit(`friend:${ip}`, 20)) fail('err.slow');
      const other = profiles.addFriend(needProfile(), code);
      ping(other.id, 'friends.changed', {});
      return friendList();
    }, 'any');
    on('friend.accept', ({ id }) => { profiles.acceptFriend(needProfile(), String(id)); ping(String(id), 'friends.changed', {}); return friendList(); }, 'any');
    on('friend.remove', ({ id }) => { profiles.removeFriend(needProfile(), String(id)); ping(String(id), 'friends.changed', {}); return friendList(); }, 'any');
    on('friend.invite', ({ id }) => {
      const mine = needProfile();
      if (!mine.friends.includes(String(id)) && !families.of(mine.id)?.members.includes(String(id))) fail('err.target');
      if (!active()) fail('err.notInRoom');
      if (!online.has(String(id))) fail('err.friendOffline');
      if (!limit(`invite:${profile.id}`, 10)) fail('err.slow');
      ping(String(id), 'invite', { from: profile.name, code: room.code });
    }, 'any');

    on('memories', () => ({ memories: profiles.memories(needProfile().id) }), 'any');

    // ----- ailə -----
    const familyView = () => ({ family: families.view(needProfile().id, (id) => online.has(id)) });
    on('family.get', familyView, 'any');
    on('family.create', ({ name }) => {
      if (!limit(`family:${ip}`, 10)) fail('err.slow');
      families.create(needProfile().id, name);
      return familyView();
    }, 'any');
    on('family.join', ({ code }) => {
      if (!limit(`family:${ip}`, 10)) fail('err.slow');
      families.join(needProfile().id, code);
      return familyView();
    }, 'any');
    on('family.leave', () => { families.leave(needProfile().id); return familyView(); }, 'any');
    on('family.start', ({ total }) => { families.start(needProfile().id, total); return familyView(); }, 'any');
    on('family.stop', () => { families.stop(needProfile().id); return familyView(); }, 'any');

    // ----- istifadəçi rolları (profildə saxlanılır) -----
    const myRoles = () => ({ roles: needProfile().customRoles || [] });
    on('roles.list', myRoles, 'any');
    on('roles.save', ({ role }) => {
      const p = needProfile();
      const clean_ = custom.validate(role);
      const rest = (p.customRoles || []).filter((r) => r.name !== clean_.name);
      if (rest.length >= custom.MAX_SAVED) fail('err.roleMax', { max: custom.MAX_SAVED });
      profiles.saveRoles(p, [...rest, clean_]);
      return myRoles();
    }, 'any');
    on('roles.delete', ({ name }) => {
      profiles.saveRoles(needProfile(), (profile.customRoles || []).filter((r) => r.name !== name));
      return myRoles();
    }, 'any');

    // ----- otaq -----
    on('create', ({ name, license, avatar }) => {
      if (rooms.size >= MAX_ROOMS) fail('err.busy');
      if (!limit(`create:${ip}`, 20)) fail('err.slow');
      const nick = cleanName(name);
      let sub = null;
      if (subSecret) {
        sub = checkCode(subSecret, license);
        if (!sub) fail('err.license');
        if ([...rooms.values()].some((x) => x.license === sub && x.players.some((p) => p.connected && !p.bot))) fail('err.licenseBusy');
      }
      let code;
      do code = String(crypto.randomInt(100000, 1000000)); while (rooms.has(code));
      const r = new Room(code, roomOptions());
      r.license = sub;
      const p = r.addPlayer(nick, { pid: profile?.id, avatar: avatar ?? profile?.avatar });
      rooms.set(code, r);
      attach(r, p);
      return { code, token: p.token };
    }, 'out');

    const findRoom = (code) => {
      if ((limits.get(`join:${ip}`) || 0) >= 60) fail('err.slow');
      const r = rooms.get(String(code));
      if (!r) { limit(`join:${ip}`, 60); fail('err.noRoom'); }
      return r;
    };
    on('join', ({ name, code, spectate }) => {
      const r = findRoom(code);
      const p = r.addPlayer(cleanName(name), { pid: profile?.id, avatar: profile?.avatar, spectator: !!spectate });
      attach(r, p);
      return { code: r.code, token: p.token };
    }, 'out');
    on('resume', ({ code, token }) => {
      const r = rooms.get(String(code));
      const p = r && typeof token === 'string' && r.members().find((x) => x.token === token);
      if (!p) fail('err.gone');
      attach(r, p);
      return { code: r.code, token };
    }, 'out');

    on('start', () => room.start(me));
    on('restart', () => room.restart(me));
    on('ready', ({ value }) => room.setReady(me, value));
    on('sit', () => room.sit(me));
    on('setting', ({ key, value }) => room.setSetting(me, String(key), value));
    on('kick', ({ id }) => {
      const t = room.kick(me, String(id));
      if (t.socketId) io.to(t.socketId).emit('kicked', { k: 'msg.kicked' });
    });
    on('bot.add', () => room.addBot(me));
    on('bot.remove', () => room.removeBot(me));
    on('night', ({ target, target2 }) => room.nightAction(me, String(target), String(target2)));
    on('skipday', () => room.readyToVote(me));
    on('vote', ({ target }) => room.vote(me, String(target)));
    on('back', () => room.touch(me));
    on('avatar', ({ avatar }) => {
      room.setAvatar(me, avatar);
      if (profile && me.pid === profile.id) profiles.update(profile, { avatar });
    });
    on('chat', ({ text, channel }) => {
      const msg = String(text ?? '').replace(/[\p{Cc}]/gu, ' ').trim().slice(0, 200);
      if (msg) room.say(me, msg, String(channel || 'main'));
    });
    on('react', ({ emoji }) => {
      room.react(me, emoji);
      for (const p of room.members()) if (p.socketId) io.to(p.socketId).emit('reaction', { id: me.id, emoji });
    });
    on('rematch', () => room.rematch(me));
    on('turn.done', () => room.turnDone(me));
    on('gesture', ({ type, target }) => {
      const gesture = room.gesture(me, String(type), String(target));
      for (const p of room.members()) if (p.socketId) io.to(p.socketId).emit('gesture', gesture);
    });
    on('throw', ({ target, item }) => {
      const thrown = room.throwItem(me, String(target), String(item));
      for (const p of room.members()) if (p.socketId) io.to(p.socketId).emit('thrown', thrown);
    });
    on('trial.next', () => room.trialNext(me));
    on('verdict', ({ guilty }) => room.verdict(me, guilty === true));
    on('custom.add', ({ role }) => room.addCustom(me, role));
    on('custom.remove', ({ key }) => room.removeCustom(me, String(key)));
    on('voice.join', () => { if (!room.settings.voice) fail('err.voiceOff'); me.voice = true; });
    on('voice.leave', () => { me.voice = false; });
    // WebRTC siqnalları yalnız hazırda danışmağa icazəsi olan cütlərə ötürülür
    socket.on('voice.signal', (msg) => {
      if (!active() || --signals < 0 || !me.voice || !room.settings.voice) return;
      const other = room.member(String(msg?.to));
      if (!other?.socketId || !msg.data || typeof msg.data !== 'object') return;
      if (!voice.canTalk(room, me, other) && !voice.canTalk(room, other, me)) return;
      io.to(other.socketId).emit('voice.signal', { from: me.id, data: msg.data });
    });
    on('leave', () => {
      const r = room;
      r.leave(me);
      room = null;
      me = null;
      broadcast(r);
    });

    socket.on('disconnect', () => {
      clearInterval(refill);
      if (active()) { room.disconnect(me); broadcast(room); }
      setProfile(null);
    });
  });

  async function close() {
    clearInterval(sweep);
    for (const r of rooms.values()) { store.put('rooms', r.code, r.snapshot()); r.destroy(); clearTimeout(r.cleanup); }
    rooms.clear();
    io.close();
    server.close();
    await store.close();
  }

  return { app, server, io, rooms, store, profiles, families, close };
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().then(({ server, store, close }) => {
    server.listen(port, '0.0.0.0', () => console.log(`Mafiya serveri işləyir: http://localhost:${port} (${store.persistent ? 'Postgres' : 'fayl anbarı'})`));
    // Render yenidən yayımlayanda vəziyyət saxlanılır
    for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { close().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
  }).catch((e) => { console.error('Server başlamadı:', e.message); process.exit(1); });
}

module.exports = { createServer };
