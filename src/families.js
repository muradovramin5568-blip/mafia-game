'use strict';
// Ailələr və ailə çempionatı
const crypto = require('crypto');
const { fail } = require('./errors');
const { clean } = require('./filter');

const MAX_FAMILIES = 5000;
const MAX_MEMBERS = 20;
const NEEDED = 3; // oyunun çempionata sayılması üçün lazım olan ailə üzvü
const TOTALS = [3, 5, 10];

function createFamilies(store, profiles) {
  const save = (f) => store.put('families', f.id, f);
  const of = (pid) => store.all('families').find((f) => f.members.includes(pid));
  const need = (pid) => of(pid) || fail('err.noFamily');
  const owner = (pid) => { const f = need(pid); if (f.owner !== pid) fail('err.familyOwner'); return f; };

  const table = (champ) => champ && {
    total: champ.total, played: champ.played,
    scores: Object.values(champ.scores).sort((a, b) => b.points - a.points || b.wins - a.wins),
  };

  return {
    NEEDED,
    of,
    view(pid, online = () => false) {
      const f = of(pid);
      if (!f) return null;
      return {
        name: f.name, code: f.code, owner: f.owner === pid, needed: NEEDED,
        members: f.members.map((id) => {
          const p = profiles.get(id);
          return p && { id, name: p.name, avatar: p.avatar, online: online(id), head: f.owner === id, points: f.totals[id]?.points || 0, wins: f.totals[id]?.wins || 0 };
        }).filter(Boolean).sort((a, b) => b.points - a.points),
        championship: table(f.championship),
        champions: f.champions.slice(-10).reverse(),
      };
    },
    create(pid, rawName) {
      if (of(pid)) fail('err.familyHave');
      if (store.all('families').length >= MAX_FAMILIES) fail('err.busy');
      const name = String(rawName ?? '').replace(/[\p{C}<>{}]/gu, '').replace(/\s+/g, ' ').trim();
      if (name.length < 2 || name.length > 24 || clean(name) !== name) fail('err.familyName');
      let code;
      do code = crypto.randomBytes(4).toString('hex').toUpperCase(); while (store.all('families').some((f) => f.code === code));
      const f = { id: crypto.randomUUID(), code, name, owner: pid, members: [pid], totals: {}, championship: null, champions: [] };
      save(f);
    },
    join(pid, code) {
      if (of(pid)) fail('err.familyHave');
      const f = store.all('families').find((x) => x.code === String(code ?? '').trim().toUpperCase()) || fail('err.familyCode');
      if (f.members.length >= MAX_MEMBERS) fail('err.familyFull', { max: MAX_MEMBERS });
      f.members.push(pid);
      save(f);
    },
    leave(pid) {
      const f = need(pid);
      f.members = f.members.filter((x) => x !== pid);
      if (!f.members.length) { store.del('families', f.id); return; }
      if (f.owner === pid) f.owner = f.members[0];
      save(f);
    },
    start(pid, total) {
      const f = owner(pid);
      if (!TOTALS.includes(total)) fail('err.target');
      f.championship = { total, played: 0, scores: {} };
      save(f);
    },
    stop(pid) {
      const f = owner(pid);
      f.championship = null;
      save(f);
    },
    // Oyun bitəndə çağırılır
    record(match) {
      for (const f of store.all('families')) {
        const mine = match.players.filter((r) => r.pid && f.members.includes(r.pid));
        if (mine.length < NEEDED) continue;
        const champ = f.championship;
        for (const r of mine) {
          const points = (r.won ? 3 : 0) + (r.survived ? 1 : 0) + (r.mission?.done ? 1 : 0);
          for (const board of champ ? [f.totals, champ.scores] : [f.totals]) {
            const s = (board[r.pid] ??= { name: r.name, points: 0, wins: 0, games: 0 });
            s.name = r.name;
            s.points += points;
            s.wins += r.won ? 1 : 0;
            s.games += 1;
          }
        }
        if (champ) {
          champ.played += 1;
          if (champ.played >= champ.total) {
            const top = table(champ).scores[0];
            f.champions.push({ at: Date.now(), name: top.name, points: top.points, games: champ.total });
            f.championship = null;
          }
        }
        save(f);
      }
    },
  };
}

module.exports = { createFamilies, NEEDED, TOTALS };
