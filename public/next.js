'use strict';
// Yeni nəsil mexanikaların interfeysi (bütün qaydalar serverdə icra olunur)
const NEXT_GEN = ['turns', 'voice', 'trial', 'evidence', 'missions', 'events', 'story'];
const TRIAL = ['defense', 'questions', 'verdict'];
const ABILITY_COST = { none: 0, check: 3, protect: 3, shoot: 3, block: 2, guard: 2, track: 2 };
const PASSIVE_COST = { none: 0, armor: 2, double: 2 };
const ROLE_ICONS = ['🧙', '🕯️', '🎭', '🔮', '⚗️', '🏹', '🐺', '🦉', '🧿', '⚓'];
const THROWS = { tomato: '🍅', rose: '🌹', egg: '🥚', heart: '❤️', clown: '🤡' };
const GESTURES = { point: '👉', knock: '✊', laugh: '🤣', shrug: '🤷' };
let armed = null; // atmaq üçün seçilmiş əşya və ya "point"

// ---------- rollar ----------
const customRole = (r) => state?.customRoles?.find((c) => c.key === r);
function roleName(r, fallback) {
  const c = customRole(r);
  if (c) return c.name;
  return /^c\d$/.test(r) ? fallback || t('role.custom') : t(`role.${r}`);
}
const roleIcon = (r) => customRole(r)?.icon ?? ICONS[r] ?? '🎭';
const powers = (c) => [c.ability !== 'none' && t(`abil.${c.ability}`), c.passive !== 'none' && t(`pass.${c.passive}`)].filter(Boolean).join(' · ');
const roleDesc = (r) => (customRole(r) ? powers(customRole(r)) : t(`desc.${r}`));
function roleArt(node, r) {
  if (customRole(r)) node.replaceChildren(el('span', 'custom-emblem', roleIcon(r)));
  else node.innerHTML = emblem(r); // sabit daxili SVG
}

// ---------- otaq ayarları ----------
function nextSettings(isHost) {
  const s = state;
  const box = el('div', 'nextgen');
  box.append(el('div', 'muted', t('set.next')));
  for (const key of NEXT_GEN) {
    const row = el('label', 'rule', t(`set.${key}`));
    const check = el('input');
    Object.assign(check, { type: 'checkbox', checked: !!s.settings[key], disabled: !isHost });
    check.onchange = () => send('setting', { key, value: check.checked });
    row.append(check);
    box.append(row);
  }
  if (isHost) {
    const all = NEXT_GEN.every((k) => s.settings[k]);
    box.append(button(t(all ? 'set.none' : 'set.all'), 'ghost small', () => NEXT_GEN.forEach((key) => send('setting', { key, value: !all }))));
  }
  return box;
}

// ---------- məhkəmə ----------
function trialPrompt(items, say, actions) {
  const s = state;
  const accused = s.players.find((p) => p.id === s.trial.accused);
  const me = s.me;
  const mine = accused.id === me.id;
  const playing = me.alive && !me.spectator;
  items.push(avatar(accused.avatar, 'avatar big'));
  if (s.phase === 'defense') {
    say(mine ? t('trial.defendYou') : t('trial.defend', { name: accused.name }), 'big');
    if (mine) actions(button(t('trial.done'), 'primary', () => send('trial.next')));
  } else if (s.phase === 'questions') {
    say(t('trial.ask', { name: accused.name }), 'big');
    if (playing) {
      const alive = s.players.filter((p) => p.alive);
      const b = button(t('trial.ready', { a: alive.filter((p) => p.skip).length, b: alive.length }), 'primary', () => send('trial.next'));
      b.disabled = alive.find((p) => p.id === me.id)?.skip;
      actions(b);
    }
  } else if (playing && !mine) {
    if (s.trial.mine === null) {
      say(t('trial.decide', { name: accused.name }), 'big');
      actions(button(t('trial.guilty'), 'primary', () => send('verdict', { guilty: true })),
        button(t('trial.innocent'), '', () => send('verdict', { guilty: false })));
    } else say(t('trial.myVote'), 'big');
  } else say(t('trial.waitJury'), 'big');
}

function rematchButton() {
  const s = state;
  const humans = s.players.filter((p) => !p.bot && !p.left && p.connected);
  const mine = s.rematch.includes(s.me.id);
  return button(t(mine ? 'btn.rematchCancel' : 'btn.rematch', { a: s.rematch.length, b: humans.length }), 'primary', () => send('rematch'));
}

// ---------- tapşırıq, hadisə, sübut, hekayə ----------
function card(title, ...nodes) {
  const box = el('section', 'panel');
  box.append(el('h3', '', title), ...nodes);
  return box;
}
function renderNext() {
  const s = state;
  const playing = s.phase !== 'lobby' && s.phase !== 'ended';
  const top = [];
  if (playing && s.event) {
    const name = s.history.findLast?.((h) => h.k === `ev.${s.event.type}`)?.p ?? {};
    const banner = el('div', 'event-banner', t(`ev.${s.event.type}`, name));
    top.push(banner);
  }
  if (playing && s.me.doubleVote) top.push(el('div', 'event-banner', t('ev.youDouble')));
  if (playing && s.me.silenced) top.push(el('div', 'event-banner', t('ev.youSilenced')));
  if (playing && s.me.mission && !roleHidden) top.push(card(t('mis.title'), el('div', '', t(s.me.mission.k, s.me.mission.p))));
  $('nextTop').replaceChildren(...top);

  const bottom = [];
  if (s.phase !== 'lobby' && s.evidence.length) {
    bottom.push(card(t('clue.title'), ...[...s.evidence].reverse().map((e) => el('div', 'line', `${e.round}. ${t(e.k, e.p)}`))));
  }
  if (s.phase !== 'lobby' && s.story?.lines.length) {
    const lines = s.story.lines.slice(-4).map((l) => el('p', 'story-line', t(l.k, l.p)));
    bottom.push(card(t('story.title'), ...lines));
  }
  $('nextBottom').replaceChildren(...bottom);
  Voice.render();
}

function memoriesNodes() {
  const s = state;
  const nodes = [];
  if (s.story?.lines.length) {
    const box = el('details', 'rules');
    box.append(el('summary', '', t('story.title')), ...s.story.lines.map((l) => el('p', 'story-line', t(l.k, l.p))));
    nodes.push(box);
  }
  if (s.missionResults.length) {
    nodes.push(el('h3', '', t('mis.results')), ...s.missionResults.map((m) => el('div', m.done ? 'good' : 'muted', `${m.done ? '✅' : '✖️'} ${m.name}: ${t(m.k, m.p)}`)));
  }
  const m = s.memories;
  if (!m) return nodes;
  const grid = el('div', 'stats');
  const stat = (label, value) => {
    const c = el('div', 'stat');
    c.append(el('b', '', value), el('span', 'muted', t(label)));
    grid.append(c);
  };
  if (m.mvp) stat('mem.mvp', m.mvp);
  if (m.firstVictim) stat('mem.firstVictim', m.firstVictim);
  for (const key of ['mostVoted', 'chattiest', 'tomatoes', 'roses', 'healer', 'detective']) if (m[key]) stat(`mem.${key}`, `${m[key].name} (${m[key].n})`);
  nodes.push(el('h3', '', t('mem.title')), el('div', 'muted', t('mem.length', { r: m.rounds, m: m.minutes })), grid);
  return nodes;
}

// ---------- əşya atmaq ----------
function renderThrows(box) {
  for (const [item, emoji] of Object.entries(THROWS)) {
    const b = button(emoji, `emoji throw${armed === item ? ' on' : ''}`, () => {
      armed = armed === item ? null : item;
      $('reactions').replaceChildren();
      renderReactions();
      renderPlayers();
      if (armed) toast(t('throw.hint'));
    });
    box.append(b);
  }
  box.append(el('span', 'sep'));
  for (const [type, emoji] of Object.entries(GESTURES)) {
    const b = button(emoji, `emoji gesture${armed === type ? ' on' : ''}`, () => {
      if (type !== 'point') return send('gesture', { type });
      armed = armed === type ? null : type;
      $('reactions').replaceChildren();
      renderReactions();
      renderPlayers();
      if (armed) toast(t('gest.hint'));
    });
    b.title = t(`gest.${type}`);
    b.setAttribute('aria-label', b.title);
    box.append(b);
  }
}
function throwButton(p) {
  const s = state;
  if (!armed || p.id === s.me.id || p.left || s.phase === 'night' || s.me.spectator || (!s.me.alive && s.phase !== 'ended')) return null;
  if (armed === 'point') {
    // Bir dəfə göstərəndən sonra düymələr yığışır
    return button(GESTURES.point, 'act throw-at', () => send('gesture', { type: 'point', target: p.id }, () => {
      armed = null;
      $('reactions').replaceChildren();
      renderReactions();
      renderPlayers();
    }));
  }
  return button(THROWS[armed], 'act throw-at', () => send('throw', { target: p.id, item: armed }));
}
const cardOf = (id) => document.querySelector(`.player[data-id="${CSS.escape(id)}"]`);
socket.on('thrown', ({ from, to, emoji }) => {
  const target = cardOf(to)?.getBoundingClientRect();
  if (!target) return;
  const source = cardOf(from)?.getBoundingClientRect() ?? target;
  const fly = el('div', 'thrown', emoji);
  fly.style.left = `${source.left + source.width / 2}px`;
  fly.style.top = `${source.top + 30}px`;
  fly.style.setProperty('--dx', `${target.left + target.width / 2 - source.left - source.width / 2}px`);
  fly.style.setProperty('--dy', `${target.top - source.top}px`);
  document.body.append(fly);
  Sound.play('message');
  setTimeout(() => { cardOf(to)?.classList.add('hit'); }, 650);
  setTimeout(() => { fly.remove(); cardOf(to)?.classList.remove('hit'); }, 1500);
});

// ---------- jestlər ----------
socket.on('gesture', ({ from, type, to }) => {
  window.Table3D?.gesture(from, type, to);
  const source = cardOf(from)?.getBoundingClientRect();
  if (!source) return;
  // 3D söndürülübsə də hamı jesti görsün
  const name = to ? ` ${state.players.find((p) => p.id === to)?.name ?? ''}` : '';
  const fly = el('div', 'fly gest', `${GESTURES[type]}${name}`);
  fly.style.left = `${source.left + source.width / 2}px`;
  fly.style.top = `${source.top + 10}px`;
  document.body.append(fly);
  setTimeout(() => fly.remove(), 1800);
});

// ---------- xüsusi rollar ----------
function drawRoles(saved) {
  const inRoom = state?.customRoles ?? [];
  const isHost = state && state.hostId === state.me.id && state.phase === 'lobby';
  const row = (r, ...buttons) => {
    const e = el('div', 'line');
    const info = el('div', 'grow');
    info.append(el('b', '', `${r.icon} ${r.name}`), el('div', 'muted', powers(r)));
    e.append(info, ...buttons);
    return e;
  };
  const again = (res) => { if (res.ok && panel === 'roles') drawRoles(res.roles); };
  const nodes = [el('h2', '', t('roles.title')), el('p', 'muted', t('roles.note'))];
  if (state) {
    nodes.push(el('h3', '', t('roles.inRoom', { a: inRoom.length })), ...inRoom.map((r) => row(r,
      ...(isHost ? [button('✕', 'small ghost', () => send('custom.remove', { key: r.key }, () => setTimeout(() => drawRoles(saved), 60)))] : []))));
  }
  nodes.push(el('h3', '', t('roles.saved')), ...saved.map((r) => row(r,
    ...(isHost ? [button(t('roles.add'), 'small primary', () => send('custom.add', { role: r }, (res) => { if (res.ok) setTimeout(() => drawRoles(saved), 60); }))] : []),
    button(t('roles.delete'), 'small ghost', () => send('roles.delete', { name: r.name }, again)))));

  const name = field(t('roles.name'), '', 16);
  const select = (values, prefix) => {
    const sel = el('select');
    for (const v of values) { const o = el('option', '', t(`${prefix}.${v}`)); o.value = v; sel.append(o); }
    return sel;
  };
  const ability = select(Object.keys(ABILITY_COST), 'abil');
  const passive = select(Object.keys(PASSIVE_COST), 'pass');
  let icon = ROLE_ICONS[0];
  const icons = el('div', 'picker');
  ROLE_ICONS.forEach((x, i) => {
    const b = button(x, `pick${i ? '' : ' on'}`, () => {
      icon = x;
      icons.querySelectorAll('.pick').forEach((n) => n.classList.toggle('on', n === b));
    });
    icons.append(b);
  });
  const cost = el('div', 'muted');
  const save = button(t('roles.save'), 'primary', () => send('roles.save', { role: { name: name.value, icon, ability: ability.value, passive: passive.value } }, again));
  const recount = () => {
    const n = ABILITY_COST[ability.value] + PASSIVE_COST[passive.value];
    cost.textContent = t('roles.cost', { a: n });
    cost.className = n > 4 ? 'bad' : 'muted';
    save.disabled = n > 4 || n === 0;
  };
  ability.onchange = passive.onchange = recount;
  recount();
  const labelled = (label, node) => { const l = el('label', 'stack', t(label)); l.append(node); return l; };
  nodes.push(el('h3', '', t('roles.new')), name, icons, labelled('roles.ability', ability), labelled('roles.passive', passive), cost, save);
  modal(...nodes);
}
panels.roles = () => {
  ensureProfile($('name').value, () => send('roles.list', {}, (res) => { if (res.ok && panel === 'roles') drawRoles(res.roles); }));
};

// ---------- ailə ----------
function drawFamily(family) {
  const again = (res) => { if (res.ok && panel === 'family') drawFamily(res.family); };
  const nodes = [el('h2', '', t('ui.family'))];
  if (!family) {
    const name = field(t('fam.name'), '', 24);
    const code = field(t('fam.code'), '', 8);
    const row = el('div', 'row');
    row.append(code, button(t('fam.join'), '', () => send('family.join', { code: code.value }, again)));
    nodes.push(el('p', 'muted', t('fam.none')), name, button(t('fam.create'), 'primary', () => send('family.create', { name: name.value }, again)), row);
    return modal(...nodes);
  }
  const head = el('div', 'row');
  head.append(el('b', 'grow', family.name), el('b', 'fcode', family.code), button(t('ui.copyCode'), 'small', () => copy(family.code)));
  nodes.push(head, el('p', 'muted', t('fam.rule')));
  const champ = family.championship;
  if (champ) {
    nodes.push(el('h3', '', t('fam.champ', { a: champ.played, b: champ.total })),
      ...champ.scores.map((p, i) => el('div', 'line', `${i + 1}. ${p.name} — ${p.points} ${t('pts')}`)));
    if (family.owner) nodes.push(button(t('fam.stop'), 'ghost small', () => send('family.stop', {}, again)));
  } else if (family.owner) {
    const row = el('div', 'actions');
    for (const n of [3, 5, 10]) row.append(button(t('fam.start', { n }), 'small', () => send('family.start', { total: n }, again)));
    nodes.push(row);
  }
  nodes.push(el('h3', '', t('fam.members')), ...family.members.map((m) => {
    const row = el('div', 'line');
    row.append(avatar(m.avatar), el('span', 'grow', `${m.head ? '👑 ' : ''}${m.name} ${m.online ? '🟢' : '⚪'}`), el('b', '', `${m.points} ${t('pts')}`));
    if (state && m.online && m.id !== profile.id) row.append(button(t('fr.invite'), 'small', () => send('friend.invite', { id: m.id }, (r) => r.ok && toast(t('fr.invited')))));
    return row;
  }));
  if (family.champions.length) {
    nodes.push(el('h3', '', t('fam.champions')), ...family.champions.map((c) => el('div', 'line', `🏆 ${c.name} — ${c.points} ${t('pts')} · ${new Date(c.at).toLocaleDateString(lang)}`)));
  }
  nodes.push(button(t('fam.leave'), 'ghost small', () => { if (confirm(`${t('fam.leave')}?`)) send('family.leave', {}, again); }));
  modal(...nodes);
}
panels.family = () => {
  modal(el('h2', '', t('ui.family')));
  ensureProfile($('name').value, () => send('family.get', {}, (res) => { if (res.ok && panel === 'family') drawFamily(res.family); }));
};

// ---------- profil xatirələri ----------
function profileMemories() {
  const box = el('div', 'stack');
  send('memories', {}, (res) => {
    if (!res.ok) return;
    const m = res.memories;
    const grid = el('div', 'stats');
    for (const [k, v] of [['mem.games', m.games], ['mem.mvps', m.mvp], ['mem.missions', m.missions], ['mem.streak', m.streak], ['mem.gotTomato', m.tomatoes], ['mem.gotRose', m.roses]]) {
      const c = el('div', 'stat');
      c.append(el('b', '', String(v)), el('span', 'muted', t(k)));
      grid.append(c);
    }
    box.append(el('h3', '', t('mem.mine')), grid);
    if (m.partners.length) box.append(el('div', 'muted', `${t('mem.partners')}: ${m.partners.map((p) => `${p.name} (${p.games})`).join(', ')}`));
  });
  return box;
}
