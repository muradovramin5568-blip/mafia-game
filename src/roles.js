'use strict';
const MIN = 5;
const MAX = 12;
const ROLES = ['mafia', 'don', 'komissar', 'hekim', 'sakin', 'maniak', 'muhafize', 'jurnalist'];
const MAFIA_TEAM = ['mafia', 'don'];
const ACTORS = ['mafia', 'don', 'komissar', 'hekim', 'muhafize', 'maniak', 'jurnalist'];

// [don, mafia, muhafize, maniak, jurnalist] — komissar və həkim həmişə 1, qalanı sakin
const EXTENDED = {
  5: [0, 1, 0, 0, 0], 6: [0, 1, 1, 0, 0], 7: [1, 1, 0, 0, 0], 8: [1, 1, 1, 0, 0],
  9: [1, 1, 1, 1, 0], 10: [1, 2, 1, 0, 1], 11: [1, 2, 1, 1, 1], 12: [1, 2, 1, 1, 1],
};

function rolesFor(n, preset = 'extended') {
  const size = Math.min(MAX, Math.max(MIN, n));
  let [don, mafia, muhafize, maniak, jurnalist] = EXTENDED[size];
  if (preset === 'classic') [don, mafia, muhafize, maniak, jurnalist] = [0, size >= 10 ? 3 : size >= 7 ? 2 : 1, 0, 0, 0];
  const list = [
    ...Array(don).fill('don'), ...Array(mafia).fill('mafia'), 'komissar', 'hekim',
    ...Array(muhafize).fill('muhafize'), ...Array(maniak).fill('maniak'), ...Array(jurnalist).fill('jurnalist'),
  ];
  while (list.length < size) list.push('sakin');
  return list;
}

const teamOf = (role) => (MAFIA_TEAM.includes(role) ? 'mafia' : role === 'maniak' ? 'maniak' : 'town');

module.exports = { MIN, MAX, ROLES, MAFIA_TEAM, ACTORS, rolesFor, teamOf };
