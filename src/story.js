'use strict';
// Dinamik süjet: oyunçuların qərarlarına görə dəyişən hekayə (yalnız açıq məlumatlardan)
const crypto = require('crypto');
const { teamOf } = require('./roles');

const THEMES = ['port', 'theatre', 'village', 'train'];

function add(room, k, p = {}) {
  if (!room.story) return;
  room.story.lines.push({ round: room.round, k: `story.${k}`, p: { theme: room.story.theme, ...p } });
}

function begin(room) {
  room.story = null;
  if (!room.settings.story) return;
  room.story = { theme: THEMES[crypto.randomInt(THEMES.length)], wrong: 0, quiet: 0, lines: [] };
  add(room, `intro.${room.story.theme}`);
}

function night(room, victims) {
  if (!room.story) return;
  if (!victims.length) { room.story.quiet += 1; add(room, room.story.quiet > 1 ? 'calm2' : 'calm'); }
  else if (victims.length > 1) add(room, 'bloody', { name: victims.map((v) => v.name).join(', ') });
  else add(room, teamOf(victims[0].role) === 'town' && victims[0].role !== 'sakin' ? 'lostKey' : 'death', { name: victims[0].name, role: victims[0].role });
}

function vote(room, out, acquitted) {
  if (!room.story) return;
  if (acquitted) return add(room, 'acquit', { name: acquitted.name });
  if (!out) return add(room, 'indecision');
  const team = teamOf(out.role);
  if (team === 'mafia') add(room, 'caught', { name: out.name });
  else if (team === 'maniak') add(room, 'maniac', { name: out.name });
  else { room.story.wrong += 1; add(room, room.story.wrong > 1 ? 'innocent2' : 'innocent', { name: out.name }); }
}

function end(room, winner) {
  if (!room.story) return;
  const twist = winner === 'town' && room.story.wrong ? 'end.townCost' : `end.${winner}`;
  add(room, twist);
}

module.exports = { THEMES, begin, night, vote, end };
