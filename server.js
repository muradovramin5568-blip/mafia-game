'use strict';
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Room, GameError } = require('./src/game');
const { makeCode, checkCode } = require('./src/subscription');

const MAX_ROOMS = 500;
const EMPTY_ROOM_TTL = 10 * 60 * 1000;

function createServer({
  times,
  // Ödənişli rejim yalnız SUB_SECRET təyin ediləndə işə düşür
  subSecret = process.env.SUB_SECRET,
  adminKey = process.env.ADMIN_KEY,
  contact = process.env.SUB_CONTACT || '',
} = {}) {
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
  app.get('/config', (req, res) => res.json({ paid: !!subSecret, contact }));

  let adminFails = 0;
  setInterval(() => { adminFails = 0; }, 60 * 1000).unref();
  app.post('/admin/code', express.json({ limit: '1kb' }), (req, res) => {
    if (!subSecret || !adminKey || adminKey.length < 12) return res.status(404).json({ error: 'Ödənişli rejim qurulmayıb.' });
    if (adminFails >= 10) return res.status(429).json({ error: 'Bir dəqiqə gözləyin.' });
    const hash = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
    if (!crypto.timingSafeEqual(hash(req.body?.key), hash(adminKey))) {
      adminFails += 1;
      return res.status(403).json({ error: 'Admin açarı səhvdir.' });
    }
    const days = Number(req.body.days);
    if (!Number.isInteger(days) || days < 1 || days > 366) return res.status(400).json({ error: 'Müddət 1–366 gün olmalıdır.' });
    res.json({ code: makeCode(subSecret, days) });
  });

  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 4096 });
  const rooms = new Map();
  const badJoins = new Map(); // IP → kod təxminetmə cəhdləri

  function broadcast(room) {
    for (const p of room.players) {
      if (p.socketId) io.to(p.socketId).emit('state', room.viewFor(p));
    }
    if (room.players.some((p) => p.connected)) {
      clearTimeout(room.cleanup);
      room.cleanup = null;
    } else if (!room.cleanup) {
      room.cleanup = setTimeout(() => { room.clearTimers(); rooms.delete(room.code); }, EMPTY_ROOM_TTL);
      room.cleanup.unref();
    }
  }

  function cleanName(raw) {
    const name = String(raw ?? '').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 16) throw new GameError('Ad 2–16 simvol olmalıdır.');
    return name;
  }

  io.on('connection', (socket) => {
    const ip = String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',').pop().trim();
    let room = null;
    let me = null;
    let budget = 20;
    const refill = setInterval(() => { budget = Math.min(20, budget + 4); }, 1000);

    const attach = (r, p) => {
      if (p.socketId && p.socketId !== socket.id) io.sockets.sockets.get(p.socketId)?.emit('replaced');
      room = r;
      me = p;
      r.connect(p, socket.id);
    };

    // Oyunçunun bu soketə hələ də aid olub-olmadığını yoxlayır
    const active = () => room && me && me.socketId === socket.id && rooms.get(room.code) === room && room.players.includes(me);

    function on(event, handler, { needsRoom = true } = {}) {
      socket.on(event, (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (--budget < 0) { budget = 0; throw new GameError('Çox tez-tez sorğu göndərirsiniz.'); }
          if (needsRoom && !active()) throw new GameError('Siz otaqda deyilsiniz.');
          if (!needsRoom && active()) throw new GameError('Siz artıq otaqdasınız.');
          const extra = handler(data && typeof data === 'object' ? data : {});
          if (room) broadcast(room);
          reply({ ok: true, ...extra });
        } catch (err) {
          if (!(err instanceof GameError)) console.error(err);
          reply({ ok: false, error: err instanceof GameError ? err.message : 'Server xətası.' });
        }
      });
    }

    on('create', ({ name, license }) => {
      if (rooms.size >= MAX_ROOMS) throw new GameError('Server doludur, sonra yenidən cəhd edin.');
      const clean = cleanName(name);
      let sub = null;
      if (subSecret) {
        sub = checkCode(subSecret, license);
        if (!sub) throw new GameError('Abunə kodu yanlışdır və ya vaxtı bitib.');
        const busy = [...rooms.values()].some((x) => x.license === sub && x.players.some((p) => p.connected));
        if (busy) throw new GameError('Bu abunə kodu ilə artıq aktiv otaq var.');
      }
      let code;
      do code = String(crypto.randomInt(100000, 1000000)); while (rooms.has(code));
      const r = new Room(code, broadcast, times);
      r.license = sub;
      rooms.set(code, r);
      const p = r.addPlayer(clean);
      attach(r, p);
      return { code, token: p.token };
    }, { needsRoom: false });

    on('join', ({ name, code }) => {
      const tries = badJoins.get(ip) || 0;
      if (tries >= 60) throw new GameError('Çox sayda yanlış cəhd. Bir dəqiqə gözləyin.');
      const r = rooms.get(String(code));
      if (!r) { badJoins.set(ip, tries + 1); throw new GameError('Belə otaq tapılmadı.'); }
      const p = r.addPlayer(cleanName(name));
      attach(r, p);
      return { code: r.code, token: p.token };
    }, { needsRoom: false });

    on('resume', ({ code, token }) => {
      const r = rooms.get(String(code));
      const p = r && typeof token === 'string' && r.players.find((x) => x.token === token);
      if (!p) throw new GameError('Əvvəlki oyun artıq mövcud deyil.');
      attach(r, p);
      return { code: r.code, token };
    }, { needsRoom: false });

    on('start', () => room.start(me));
    on('restart', () => room.restart(me));
    on('night', ({ target }) => room.nightAction(me, String(target)));
    on('ready', () => room.readyToVote(me));
    on('vote', ({ target }) => room.vote(me, String(target)));
    on('chat', ({ text }) => {
      const clean = String(text ?? '').replace(/[\p{Cc}]/gu, ' ').trim().slice(0, 200);
      if (clean) room.say(me, clean);
    });
    on('avatar', ({ avatar }) => room.setAvatar(me, avatar));
    on('react', ({ emoji }) => {
      room.react(me, emoji);
      for (const p of room.players) {
        if (p.socketId) io.to(p.socketId).emit('reaction', { id: me.id, emoji });
      }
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
    });
  });

  const sweep = setInterval(() => badJoins.clear(), 60 * 1000);
  sweep.unref();
  return { server, io, rooms };
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().server.listen(port, '0.0.0.0', () => console.log(`Mafiya serveri işləyir: http://localhost:${port}`));
}

module.exports = { createServer };
