'use strict';
// Server mətn yox, açar göndərir; tərcümə brauzerdə aparılır (az/tr/en).
class GameError extends Error {
  constructor(key, params) { super(key); this.key = key; this.params = params; }
}
const fail = (key, params) => { throw new GameError(key, params); };
module.exports = { GameError, fail };
