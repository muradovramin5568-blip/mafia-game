'use strict';
// Təsadüfi hadisələr: hər oyunda fərqli, hər biri oyunda ən çox bir dəfə
const crypto = require('crypto');

const EVENTS = ['fog', 'curfew', 'festival', 'secret', 'silence', 'double', 'majority'];
const CHANCE = 45; // faiz
const pick = (list) => list[crypto.randomInt(list.length)];

function roll(room) {
  room.event = null;
  if (!room.settings.events) return;
  // forceEvent yalnız testlər üçündür
  let type = room.forceEvent;
  if (type === undefined) {
    const left = EVENTS.filter((e) => !room.usedEvents.includes(e));
    if (!left.length || crypto.randomInt(100) >= CHANCE) return;
    type = pick(left);
  }
  if (!type) return;
  room.usedEvents.push(type);
  const event = { type, round: room.round, target: null };
  if (type === 'silence' || type === 'double') event.target = pick(room.alive()).id;
  room.event = event;
  // Səsi ikiqat sayılan oyunçu açıqlanmır
  const p = type === 'silence' ? { name: room.player(event.target).name } : {};
  room.log(`ev.${type}`, p, 'event');
}

const is = (room, type) => room.event?.type === type;
const dayFactor = (room) => (is(room, 'curfew') ? 0.5 : is(room, 'festival') ? 1.5 : 1);
const silenced = (room, p) => is(room, 'silence') && room.event.target === p.id;

module.exports = { EVENTS, roll, is, dayFactor, silenced };
