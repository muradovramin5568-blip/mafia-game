// Isolated module: uses only the /pole namespace.
const { randomUUID } = require('crypto');
const { Game } = require('./engine');
module.exports = function attach(io) {
  const nsp = io.of('/pole'), rooms = new Map();
  const makeCode = () => { let c; do { c = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(); } while (rooms.has(c)); return c; };
  const send = code => {
    const r = rooms.get(code); if (!r) return;
    const g = r.game, key = [g.stage, g.turn, g.phase, g.used.length, g.spin?.n].join(':');
    const live = ['spin', 'letter', 'prize', 'super', 'superSolve'].includes(g.phase) && g.players.some(p => p.online);
    if (!live || r.key !== key) {
      clearTimeout(r.timer); r.key = live ? key : null; r.deadline = 0;
      if (live) {
        const ms = Math.max(1, Number(g.rules.turnSeconds) * 1000); r.deadline = Date.now() + ms;
        r.timer = setTimeout(() => { r.key = null; g.timeout(); send(code); }, ms);
      }
    }
    nsp.to(code).emit('state', { ...g.view(), code, viewers: r.viewers.size, timeLeft: r.deadline ? Math.max(0, r.deadline - Date.now()) : 0 });
  };
  const cleanup = code => {
    const r = rooms.get(code); if (!r) return;
    if (!r.game.players.some(p => p.online) && !r.viewers.size) {
      clearTimeout(r.timer); r.cleanupTimer = setTimeout(() => {
        const latest = rooms.get(code);
        if (latest && !latest.game.players.some(p => p.online) && !latest.viewers.size) { clearTimeout(latest.timer); rooms.delete(code); }
      }, 5 * 60 * 1000);
    } else { clearTimeout(r.cleanupTimer); }
  };
  nsp.on('connection', s => {
    let code, token, isViewer = false;
    const on = (ev, fn) => s.on(ev, (d, ack) => {
      try { const out = fn(d || {}); if (code) send(code); ack?.({ ok: true, ...out }); }
      catch (e) { ack?.({ ok: false, error: e.message }); }
    });
    const enter = (c, d) => {
      const r = rooms.get(c); if (!r) throw new Error('Otaq tapılmadı');
      if (code) throw new Error('Artıq otaqdasınız');
      const old = d.token && r.game.players.find(p => p.id === d.token);
      if (old) {
        if (old.online) throw new Error('Bu oyunçu artıq başqa bağlantı ilə oyundadır');
        token = old.id; old.online = true;
      } else if (!d.spectate) {
        const id = randomUUID(); r.game.join(id, d.name); token = id;
      } else { r.viewers.add(s.id); isViewer = true; }
      code = c; s.data.name = String(old?.name || d.name || 'Tamaşaçı').slice(0, 20); s.join(c);
      clearTimeout(r.cleanupTimer); return { code, token, isOwner: r.owner === token };
    };
    on('create', d => {
      if (code) throw new Error('Artıq otaqdasınız');
      const c = makeCode(); rooms.set(c, { game: new Game(d.lang), viewers: new Set(), owner: null, timer: null, cleanupTimer: null, key: null, deadline: 0 });
      const out = enter(c, d); rooms.get(c).owner = out.token; out.isOwner = true; return out;
    });
    on('join', d => enter(String(d.code || '').trim().toUpperCase(), d));
    on('next', () => { const r = rooms.get(code); if (!r || r.owner !== token) throw new Error('Yalnız otaq sahibi raundu başlada bilər'); r.game.next(); });
    on('act', d => { if (!token) throw new Error('Tamaşaçı oyun hərəkəti edə bilməz'); const r = rooms.get(code); if (!r) throw new Error('Otaq tapılmadı'); r.game.act(token, d.type, d.value); });
    on('chat', d => {
      if (!code) throw new Error('Əvvəlcə otağa qoşulun');
      const text = String(d.text || '').trim().slice(0, 160); if (!text) return;
      const now = Date.now(); s.data.lastChat = s.data.lastChat || 0;
      if (now - s.data.lastChat < 700) throw new Error('Mesaj göndərmək üçün bir az gözləyin');
      s.data.lastChat = now; nsp.to(code).emit('chat', { name: s.data.name, text });
    });
    s.on('disconnect', () => {
      const r = rooms.get(code); if (!r) return;
      if (isViewer) r.viewers.delete(s.id);
      const p = r.game.players.find(x => x.id === token); if (p) p.online = false;
      if (r.owner === token) {
        const nextOwner = r.game.players.find(x => x.online);
        r.owner = nextOwner?.id || null;
      }
      send(code); cleanup(code);
    });
  });
  return { rooms };
};
