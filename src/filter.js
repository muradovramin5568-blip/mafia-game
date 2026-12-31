'use strict';
// Sadə təhqir süzgəci (az/tr/en/ru). Siyahını ehtiyaca görə genişləndirin.
const WORDS = ['sikdir', 'siktir', 'sikim', 'amcıq', 'amciq', 'amk', 'orospu', 'oruspu', 'qəhbə', 'qehbe', 'kahpe', 'gijdıllaq', 'gicdillaq', 'peysər', 'peyser', 'götveren', 'gotveren', 'piç', 'yarrak', 'fuck', 'fucking', 'shit', 'bitch', 'asshole', 'cunt', 'сука', 'блять', 'бля', 'хуй', 'пизда'];
const set = new Set(WORDS);
function clean(text) {
  return text.replace(/[\p{L}\p{N}]+/gu, (w) => (set.has(w.toLocaleLowerCase('az')) || set.has(w.toLowerCase()) ? '*'.repeat(w.length) : w));
}
module.exports = { clean };
