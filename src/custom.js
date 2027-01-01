'use strict';
// İstifadəçi rolları: yalnız təhlükəsiz bacarıqlar dəsti və balans limiti
const { fail } = require('./errors');
const { clean } = require('./filter');

const ABILITIES = { none: 0, check: 3, protect: 3, shoot: 3, block: 2, guard: 2, track: 2 };
const PASSIVES = { none: 0, armor: 2, double: 2 };
const ROLE_ICONS = ['🧙', '🕯️', '🎭', '🔮', '⚗️', '🏹', '🐺', '🦉', '🧿', '⚓'];
const BUDGET = 4;
const MAX_IN_ROOM = 2;
const MAX_SAVED = 5;

function validate(def) {
  const name = String(def?.name ?? '').replace(/[\p{C}<>{}]/gu, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 16 || clean(name) !== name) fail('err.roleName');
  const { ability, passive, icon } = def;
  if (!Object.hasOwn(ABILITIES, ability) || !Object.hasOwn(PASSIVES, passive) || !ROLE_ICONS.includes(icon)) fail('err.target');
  if (ability === 'none' && passive === 'none') fail('err.roleEmpty');
  if (ABILITIES[ability] + PASSIVES[passive] > BUDGET) fail('err.roleOver', { max: BUDGET });
  return { name, ability, passive, icon };
}

module.exports = { ABILITIES, PASSIVES, ROLE_ICONS, BUDGET, MAX_IN_ROOM, MAX_SAVED, validate };
