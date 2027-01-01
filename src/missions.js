'use strict';
// Gizli tapşırıqlar: hər oyunçuya bir dənə, nəticə serverdə yoxlanılır
const crypto = require('crypto');
const { teamOf } = require('./roles');

const pick = (list) => list[crypto.randomInt(list.length)];

// can: bu oyunçuya verilə bilərmi; done: oyunun sonunda yerinə yetirilibmi
const MISSIONS = {
  survive: { done: (room, p) => p.alive },
  voteEnemy: {
    can: (room, p) => teamOf(p.role) !== 'mafia',
    done: (room, p) => (room.stats.voteLog[p.id] || []).some((id) => { const t = room.player(id); return t && teamOf(t.role) !== teamOf(p.role); }),
  },
  talk: { done: (room, p) => (room.stats.msgs[p.id] || 0) >= 5 },
  guardian: { target: () => true, done: (room, p, m) => !!room.player(m.target)?.alive },
  nemesis: {
    // Mafiyaya öz yoldaşını asdırmaq tapşırığı verilmir
    target: (p, t) => !(teamOf(p.role) === 'mafia' && teamOf(t.role) === 'mafia'),
    done: (room, p, m) => room.stats.votedOut.includes(m.target),
  },
  rose: {
    can: (room, p) => room.players.some((x) => x !== p && !x.bot),
    done: (room, p) => (room.stats.items[p.id]?.rose || 0) > 0,
  },
  clean: { done: (room, p) => room.round >= 2 && !room.stats.votesFor[p.id] },
  abstain: { done: (room, p) => (room.stats.voteLog[p.id] || []).includes('skip') },
};

function assign(room) {
  for (const p of room.players) {
    p.mission = null;
    if (!room.settings.missions) continue;
    const key = pick(Object.keys(MISSIONS).filter((k) => !MISSIONS[k].can || MISSIONS[k].can(room, p)));
    const def = MISSIONS[key];
    const mission = { key, k: `mis.${key}`, p: {} };
    if (def.target) {
      const t = pick(room.players.filter((x) => x !== p && def.target(p, x)));
      mission.target = t.id;
      mission.p = { name: t.name };
    }
    p.mission = mission;
  }
}

function evaluate(room, p) {
  const m = p.mission;
  if (!m) return null;
  return { k: m.k, p: m.p, done: !p.left && !!MISSIONS[m.key].done(room, p, m) };
}

module.exports = { MISSIONS, assign, evaluate };
