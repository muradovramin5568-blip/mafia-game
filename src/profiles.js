'use strict';
// Profil, statistika, reytinq və dostlar
const crypto = require('crypto');
const { fail } = require('./errors');

const MAX_PROFILES = 20000;
const MAX_MATCHES = 3000;
const MAX_FRIENDS = 100;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const levelOf = (xp) => Math.floor(Math.sqrt(xp / 100)) + 1;

// Həftə Bazar ertəsi 00:00 (Bakı, UTC+4) başlayır
function weekStart(now = Date.now()) {
  const d = new Date(now + 4 * 3600000);
  const day = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) - 4 * 3600000;
}

function createProfiles(store) {
  const byToken = new Map(store.all('profiles').map((p) => [p.tokenHash, p.id]));
  const get = (id) => store.get('profiles', id);
  const save = (p) => store.put('profiles', p.id, p);

  const summary = (p) => {
    const favorite = Object.entries(p.roles).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      id: p.id, code: p.code, name: p.name, avatar: p.avatar, games: p.games, wins: p.wins, losses: p.losses,
      draws: p.draws, points: p.points, xp: p.xp, level: levelOf(p.xp),
      nextXp: levelOf(p.xp) ** 2 * 100, winRate: p.games ? Math.round((p.wins / p.games) * 100) : 0, favorite,
    };
  };

  return {
    get,
    summary,
    auth(token) {
      if (typeof token !== 'string' || token.length < 32) return null;
      const id = byToken.get(hash(token));
      return id ? get(id) : null;
    },
    register(name, avatar = 0) {
      if (store.all('profiles').length >= MAX_PROFILES) fail('err.busy');
      const token = crypto.randomBytes(24).toString('hex');
      let code;
      do code = crypto.randomBytes(4).toString('hex').toUpperCase(); while (store.all('profiles').some((p) => p.code === code));
      const p = {
        id: crypto.randomUUID(), tokenHash: hash(token), code, name, avatar,
        games: 0, wins: 0, losses: 0, draws: 0, points: 0, xp: 0, roles: {}, friends: [], requests: [], banned: false, createdAt: Date.now(),
      };
      save(p);
      byToken.set(p.tokenHash, p.id);
      return { token, profile: p };
    },
    update(p, { name, avatar }) {
      if (name) p.name = name;
      if (Number.isInteger(avatar) && avatar >= 0 && avatar < 12) p.avatar = avatar;
      save(p);
    },
    setBanned(id, value) {
      const p = get(id);
      if (!p) fail('err.target');
      p.banned = !!value;
      save(p);
    },
    record(match) {
      const players = match.players.map((r) => {
        const points = match.ranked && !r.bot ? (r.won ? 25 : r.draw ? 10 : 5) + (r.survived ? 5 : 0) + (r.mission?.done ? 10 : 0) : 0;
        return {
          pid: r.pid, name: r.name, role: r.role, roleName: r.roleName || null, won: r.won, survived: r.survived, bot: r.bot, points,
          mvp: !!r.mvp, mission: !!r.mission?.done, items: r.items || {},
        };
      });
      if (match.ranked) {
        for (const r of match.players) {
          const p = r.pid && get(r.pid);
          if (!p) continue;
          p.games += 1;
          if (r.won) p.wins += 1; else if (r.draw) p.draws += 1; else p.losses += 1;
          p.points += players.find((x) => x.pid === r.pid).points;
          p.xp += (r.won ? 100 : r.draw ? 60 : 40) + (r.survived ? 20 : 0) + (r.mission?.done ? 20 : 0);
          p.roles[r.role] = (p.roles[r.role] || 0) + 1;
          save(p);
        }
      }
      const id = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      store.put('matches', id, { id, at: Date.now(), winner: match.winner, rounds: match.rounds, ranked: match.ranked, players });
      const all = store.all('matches');
      if (all.length > MAX_MATCHES) for (const old of all.sort((a, b) => a.at - b.at).slice(0, all.length - MAX_MATCHES)) store.del('matches', old.id);
    },
    history(pid) {
      return store.all('matches').filter((m) => m.players.some((x) => x.pid === pid))
        .sort((a, b) => b.at - a.at).slice(0, 30)
        .map((m) => ({ at: m.at, winner: m.winner, rounds: m.rounds, ranked: m.ranked, count: m.players.length, mine: m.players.find((x) => x.pid === pid) }));
    },
    saveRoles(p, roles) { p.customRoles = roles; save(p); },
    // Bütün oyunlardan (botlular da daxil) şəxsi xatirələr
    memories(pid) {
      const games = store.all('matches').filter((m) => m.players.some((x) => x.pid === pid)).sort((a, b) => a.at - b.at);
      const out = { games: games.length, mvp: 0, missions: 0, streak: 0, tomatoes: 0, roses: 0, partners: [] };
      const partners = new Map();
      let streak = 0;
      for (const m of games) {
        const mine = m.players.find((x) => x.pid === pid);
        out.mvp += mine.mvp ? 1 : 0;
        out.missions += mine.mission ? 1 : 0;
        out.tomatoes += (mine.items?.tomato || 0) + (mine.items?.egg || 0);
        out.roses += (mine.items?.rose || 0) + (mine.items?.heart || 0);
        streak = mine.won ? streak + 1 : 0;
        out.streak = Math.max(out.streak, streak);
        for (const x of m.players) {
          if (!x.pid || x.pid === pid) continue;
          const s = partners.get(x.pid) || { name: x.name, games: 0 };
          s.name = x.name;
          s.games += 1;
          partners.set(x.pid, s);
        }
      }
      out.partners = [...partners.values()].sort((a, b) => b.games - a.games).slice(0, 3);
      return out;
    },
    leaderboard(period) {
      let rows;
      if (period === 'week') {
        const sums = new Map();
        const since = weekStart();
        for (const m of store.all('matches')) {
          if (!m.ranked || m.at < since) continue;
          for (const x of m.players) {
            if (!x.pid) continue;
            const s = sums.get(x.pid) || { games: 0, wins: 0, points: 0 };
            s.games += 1; s.wins += x.won ? 1 : 0; s.points += x.points;
            sums.set(x.pid, s);
          }
        }
        rows = [...sums].map(([id, s]) => ({ p: get(id), ...s }));
      } else {
        rows = store.all('profiles').filter((p) => p.games).map((p) => ({ p, games: p.games, wins: p.wins, points: p.points }));
      }
      return rows.filter((r) => r.p && !r.p.banned)
        .sort((a, b) => b.points - a.points || b.wins - a.wins)
        .slice(0, 50)
        .map((r) => ({ id: r.p.id, name: r.p.name, avatar: r.p.avatar, level: levelOf(r.p.xp), games: r.games, wins: r.wins, points: r.points }));
    },
    addFriend(me, code) {
      const other = store.all('profiles').find((p) => p.code === String(code || '').trim().toUpperCase());
      if (!other || other.id === me.id) fail('err.friendCode');
      if (me.friends.includes(other.id)) fail('err.friendAlready');
      if (me.requests.includes(other.id)) return this.acceptFriend(me, other.id);
      if (other.requests.length >= MAX_FRIENDS) fail('err.busy');
      if (!other.requests.includes(me.id)) { other.requests.push(me.id); save(other); }
      return other;
    },
    acceptFriend(me, id) {
      const other = get(id);
      if (!other || !me.requests.includes(id)) fail('err.target');
      if (me.friends.length >= MAX_FRIENDS || other.friends.length >= MAX_FRIENDS) fail('err.busy');
      me.requests = me.requests.filter((x) => x !== id);
      other.requests = other.requests.filter((x) => x !== me.id);
      if (!me.friends.includes(id)) me.friends.push(id);
      if (!other.friends.includes(me.id)) other.friends.push(me.id);
      save(me); save(other);
      return other;
    },
    removeFriend(me, id) {
      me.friends = me.friends.filter((x) => x !== id);
      me.requests = me.requests.filter((x) => x !== id);
      save(me);
      const other = get(id);
      if (other) { other.friends = other.friends.filter((x) => x !== me.id); save(other); }
    },
  };
}

module.exports = { createProfiles, weekStart, levelOf };
