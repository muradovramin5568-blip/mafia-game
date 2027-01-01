'use strict';
// Oyun xatirələri: statistika toplanması, ən yaddaqalan anlar, MVP
const { teamOf } = require('./roles');

// Atıla bilən əşyalar
const ITEMS = { tomato: '🍅', rose: '🌹', egg: '🥚', heart: '❤️', clown: '🤡' };

const freshStats = () => ({
  startedAt: Date.now(), votesFor: {}, voteLog: {}, msgs: {}, items: {}, saves: {}, finds: {}, goodVotes: {}, deaths: [], votedOut: [],
});
const bump = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };

function recordVote(room, voter, targetId) {
  const s = room.stats;
  (s.voteLog[voter.id] ??= []).push(targetId);
  if (targetId === 'skip') return;
  bump(s.votesFor, targetId);
  const t = room.player(targetId);
  if (t && teamOf(t.role) !== teamOf(voter.role)) bump(s.goodVotes, voter.id);
}

function best(room, valueOf) {
  let top = null;
  for (const p of room.players) {
    const n = valueOf(p);
    if (n > 0 && (!top || n > top.n)) top = { name: p.name, n };
  }
  return top;
}

function mvpOf(room, results) {
  const s = room.stats;
  const score = (r) => (r.won ? 3 : 0) + (r.survived ? 1 : 0) + (r.mission?.done ? 2 : 0)
    + 2 * (s.saves[r.id] || 0) + 2 * (s.finds[r.id] || 0) + (s.goodVotes[r.id] || 0);
  const top = [...results].sort((a, b) => score(b) - score(a) || b.won - a.won)[0];
  return top && score(top) > 0 ? top : null;
}

function build(room, results) {
  const s = room.stats;
  const mvp = mvpOf(room, results);
  if (mvp) mvp.mvp = true;
  for (const r of results) r.items = { ...(s.items[r.id] || {}) };
  return {
    rounds: room.round,
    minutes: Math.max(1, Math.round((Date.now() - s.startedAt) / 60000)),
    mvp: mvp?.name ?? null,
    firstVictim: s.deaths[0]?.name ?? null,
    mostVoted: best(room, (p) => s.votesFor[p.id] || 0),
    chattiest: best(room, (p) => s.msgs[p.id] || 0),
    tomatoes: best(room, (p) => (s.items[p.id]?.tomato || 0) + (s.items[p.id]?.egg || 0)),
    roses: best(room, (p) => (s.items[p.id]?.rose || 0) + (s.items[p.id]?.heart || 0)),
    healer: best(room, (p) => s.saves[p.id] || 0),
    detective: best(room, (p) => s.finds[p.id] || 0),
    timeline: s.deaths.slice(),
  };
}

module.exports = { ITEMS, freshStats, bump, recordVote, build };
