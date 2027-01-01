'use strict';
// Sübut sistemi: ipucları HƏMİŞƏ doğrudur, amma natamamdır
const crypto = require('crypto');
const { MAFIA_TEAM } = require('./roles');

const pick = (list) => list[crypto.randomInt(list.length)];
const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const isMafia = (p) => MAFIA_TEAM.includes(p.role);

// visited: bu gecə kimlərinsə hədəf aldığı oyunçular; moved: gecə hərəkət edənlər
function afterNight(room, visited, moved) {
  if (!room.settings.evidence) return;
  const alive = room.alive();
  const mafia = alive.filter(isMafia);
  const others = alive.filter((p) => !isMafia(p));
  const used = new Set(room.evidence.map((e) => e.k));
  const options = [];
  // Üç nəfərdən dəqiq biri Mafiyadır (oyunda bir dəfə)
  if (!used.has('clue.trio') && alive.length >= 5 && mafia.length && others.length >= 2) {
    options.push(() => {
      const trio = shuffle([pick(mafia), ...shuffle(others).slice(0, 2)]);
      return { k: 'clue.trio', p: { a: trio[0].name, b: trio[1].name, c: trio[2].name }, ids: trio.map((p) => p.id) };
    });
  }
  if (!used.has('clue.count') && mafia.length) options.push(() => ({ k: 'clue.count', p: { n: mafia.length } }));
  const seen = alive.filter((p) => visited.includes(p.id));
  if (seen.length) options.push(() => { const p = pick(seen); return { k: 'clue.visit', p: { name: p.name }, ids: [p.id] }; });
  // İki nəfərdən ən azı biri Mafiya deyil
  if (others.length && alive.length >= 3) {
    options.push(() => {
      const a = pick(others);
      const pair = shuffle([a, pick(alive.filter((p) => p !== a))]);
      return { k: 'clue.pair', p: { a: pair[0].name, b: pair[1].name }, ids: pair.map((p) => p.id) };
    });
  }
  if (options.length) {
    const clue = { round: room.round, ...pick(options)() };
    room.evidence.push(clue);
    room.log('clue.new', {}, 'event');
  }
  // Bəzən bir sakin şəxsi müşahidə edir
  const witnesses = alive.filter((p) => p.role === 'sakin');
  if (witnesses.length && crypto.randomInt(2)) {
    const w = pick(witnesses);
    const t = pick(alive.filter((p) => p !== w));
    w.notes.push({ round: room.round, k: moved.includes(t.id) ? 'clue.moved' : 'clue.home', p: { name: t.name }, bad: false });
  }
}

module.exports = { afterNight };
