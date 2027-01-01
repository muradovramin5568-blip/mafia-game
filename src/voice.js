'use strict';
// Səsli danışıq icazələri: kim kimi eşidə bilər (siqnallaşma da yalnız bu cütlərə ötürülür)
const { MAFIA_TEAM } = require('./roles');
const events = require('./events');

function canTalk(room, from, to) {
  if (from === to || !from.voice || !to.voice) return false;
  const phase = room.phase;
  if (phase === 'lobby' || phase === 'ended') return true;
  const out = (p) => p.spectator || !p.alive;
  // Ölülər və izləyicilər yalnız öz aralarında; sağları isə (gecədən başqa) eşidirlər
  if (out(from)) return out(to);
  if (phase === 'night') {
    return MAFIA_TEAM.includes(from.role) && !out(to) && MAFIA_TEAM.includes(to.role);
  }
  if (phase === 'defense') return room.trial?.accused === from.id;
  if (events.silenced(room, from)) return false;
  // Söz növbəsində yalnız növbədəki oyunçu eşidilir
  if (phase === 'day' && room.turn) return room.turn.order[room.turn.i] === from.id;
  return true;
}

function view(room, me) {
  if (!room.settings.voice) return null;
  const links = [];
  if (me.voice) {
    for (const other of room.members()) {
      const send = canTalk(room, me, other);
      const hear = canTalk(room, other, me);
      if (send || hear) links.push({ id: other.id, send, hear });
    }
  }
  return { on: !!me.voice, members: room.members().filter((p) => p.voice).map((p) => p.id), links };
}

module.exports = { canTalk, view };
