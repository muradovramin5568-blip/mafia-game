'use strict';
const socket = io();
const $ = (id) => document.getElementById(id);
const ICONS = { mafia: '🔪', don: '🎩', komissar: '🕵️', hekim: '💉', sakin: '🏙️', maniak: '🪓', muhafize: '🛡️', jurnalist: '📰' };
const REACT = ['😂', '🤔', '👀', '😱', '👏', '🔪'];
const CHAT_EMOJI = ['😀', '😂', '😅', '😉', '😎', '🤔', '🤨', '😱', '😭', '😡', '👍', '👎', '👏', '🙏', '👀', '🔪', '🎩', '💉', '🕵️', '❤️'];

// ---------- saxlama ----------
const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
// Sessiya: hər tab ayrıca (sessionStorage), tab bağlanarsa bərpa üçün localStorage
const store = {
  get(area) { try { return JSON.parse(window[area].getItem('mafia')); } catch { return null; } },
  set(v) { for (const a of ['sessionStorage', 'localStorage']) try { window[a].setItem('mafia', JSON.stringify(v)); } catch {} },
  clear() { for (const a of ['sessionStorage', 'localStorage']) try { window[a].removeItem('mafia'); } catch {} },
};

// ---------- dil ----------
let lang = local.get('lang') || ({ tr: 'tr', en: 'en' }[navigator.language?.slice(0, 2)] || 'az');
if (!I18N[lang]) lang = 'az';
function t(key, p = {}) {
  const text = I18N[lang][key] ?? I18N.az[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, n) => {
    if (n === 'role') return roleName(p.role);
    if (n === 'place') return t(`story.place.${p.theme}`);
    if (n === 'winner') return t(`log.win.${p.winner}`).replace(/[!.]$/, '');
    if (n === 'rows') return p.rows.map((r) => `${r.voter} → ${voteTarget(r)}`).join(', ');
    return p[n] ?? '';
  });
}
const voteTarget = (r) => (r.none ? t('res.novote') : r.target ?? t('res.nobody'));
function applyLang() {
  document.documentElement.lang = lang;
  for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
  for (const e of document.querySelectorAll('[data-i18n-ph]')) e.placeholder = t(e.dataset.i18nPh);
  $('reactions').replaceChildren();
  if (state) render();
}

// ---------- köməkçilər ----------
let state = null;
let prev = null;
let profile = null;
let config = {};
let endsAt = null;
let phaseTotal = 0;
let roleHidden = false;
let winClosed = false;
let firstPick = null;
let channel = 'main';
let panel = null;
let revealTimer;
let verdictTimer;
let narrator = (() => { try { return localStorage.getItem('narrator') === '1'; } catch { return false; } })();
let toastTimer;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(text, cls, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = () => { Sound.play('click'); onClick(); };
  return b;
}
function avatar(i, cls = 'avatar mini') {
  const a = el('div', cls);
  a.innerHTML = avatarSVG(Number(i) || 0); // yalnız rəqəmdən qurulur
  return a;
}
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3000);
}
function send(event, data = {}, done) {
  if (!socket.connected) return toast(t('msg.noServer'));
  socket.emit(event, data, (res) => {
    if (!res.ok) toast(t(res.error.k, res.error.p));
    done?.(res);
  });
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const area = el('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) return toast(text);
  }
  toast(t('msg.copied'));
}

// ---------- danışanlar (səs və ya yeni mesaj) ----------
const talkUntil = new Map();
function talking(id, ms) { talkUntil.set(id, Math.max(talkUntil.get(id) || 0, performance.now() + ms)); }
window.isTalking = (id) => (talkUntil.get(id) || 0) > performance.now();
setInterval(() => {
  for (const card of document.querySelectorAll('.player[data-id]')) card.classList.toggle('talking', window.isTalking(card.dataset.id));
}, 150);

// ---------- profil və qoşulma ----------
function setProfile(p) {
  profile = p;
  if (p && !$('name').value) $('name').value = p.name;
}
function hello(done) {
  socket.emit('hello', { token: local.get('profile') || '' }, (res) => {
    if (res.ok) {
      setProfile(res.profile);
      badge(res.requests);
    } else toast(t(res.error.k));
    done?.();
  });
}
// Otaq yaratmazdan/qoşulmazdan əvvəl profil avtomatik yaradılır
function ensureProfile(name, then) {
  if (profile) return then();
  send('register', { name }, (res) => {
    if (!res.ok) return;
    if (res.token) local.set('profile', res.token);
    setProfile(res.profile);
    then();
  });
}
function badge(n) {
  $('reqBadge').textContent = n || '';
  $('reqBadge').classList.toggle('hidden', !n);
}
function enter(res) {
  if (!res.ok) return;
  store.set({ code: res.code, token: res.token });
  history.replaceState(null, '', location.pathname);
  closeModal();
}
function goHome() {
  Voice.stop(false);
  window.Compact?.off();
  state = prev = null;
  armed = null;
  firstPick = null;
  channel = 'main';
  closeReveal();
  for (const id of ['game', 'win', 'leaveBtn', 'verdict']) $(id).classList.add('hidden');
  $('home').classList.remove('hidden');
  document.body.dataset.sky = 'night';
  Sound.mood('night');
  $('resumeBtn').classList.toggle('hidden', !store.get('localStorage'));
}

socket.on('connect', () => {
  $('offline').classList.add('hidden');
  hello(() => {
    const s = store.get('sessionStorage');
    if (s) socket.emit('resume', s, (res) => { if (!res.ok) { store.clear(); goHome(); toast(t(res.error.k)); } });
  });
});
socket.on('disconnect', () => $('offline').classList.remove('hidden'));
socket.on('replaced', () => {
  try { sessionStorage.removeItem('mafia'); } catch {}
  goHome();
  toast(t('msg.replaced'));
});
socket.on('kicked', ({ k }) => { store.clear(); goHome(); toast(t(k)); });
socket.on('friends.changed', () => {
  if (!profile) return;
  socket.emit('friends', {}, (res) => { if (res.ok) { badge(res.requests.length); if (panel === 'friends') drawFriends(res); } });
});
socket.on('invite', ({ from, code }) => {
  if (state?.code === code) return;
  if (!confirm(t('msg.invite', { from, code }))) return;
  const go = () => send('join', { name: $('name').value || profile.name, code }, enter);
  if (!state) return go();
  send('leave', {}, (res) => { if (res.ok) { store.clear(); goHome(); go(); } });
});

socket.on('state', (s) => {
  prev = state;
  state = s;
  endsAt = s.timeLeft === null ? null : Date.now() + s.timeLeft;
  if (!prev || prev.phase !== s.phase || prev.round !== s.round || prev.turn?.no !== s.turn?.no) { phaseTotal = s.timeLeft || 0; firstPick = null; }
  if (s.turn && s.turn.speaker === s.me.id && prev?.turn?.speaker !== s.me.id) {
    toast(t('turn.you'));
    navigator.vibrate?.(200);
  }
  // Yazılı mesaj da personajı "danışdırır"
  if (prev) {
    const seen = prev.chat.at(-1)?.n ?? 0;
    for (const m of s.chat) {
      const who = m.n > seen && !m.sys && m.ch === 'main' && s.players.find((p) => p.name === m.from);
      if (who) talking(who.id, 2500);
    }
  }
  if (!s.channels.includes(channel)) channel = 'main';
  // Yeni açılan gizli kanala avtomatik keçid
  if (prev && s.phase === 'night' && prev.phase !== 'night' && s.channels.includes('mafia')) channel = 'mafia';
  if (prev && s.phase !== 'night' && channel === 'mafia') channel = 'main';
  if (prev && !prev.channels.includes('dead') && s.channels.includes('dead')) channel = 'dead';
  effects();
  render();
});

function effects() {
  const s = state;
  const bright = ['day', 'vote', 'result', ...TRIAL].includes(s.phase);
  Sound.mood(['vote', ...TRIAL].includes(s.phase) ? 'tense' : s.phase === 'lobby' ? 'lobby' : bright ? 'day' : 'night');
  Weather.set(!bright);
  if (!prev) return;
  if (!prev.me.role && s.me.role) { roleHidden = false; setTimeout(showReveal, 2300); }
  if (s.phase === 'lobby' && s.players.length > prev.players.length) Sound.play('join');
  const dead = s.phase === 'lobby' ? [] : s.players.filter((p) => !p.alive && prev.players.find((x) => x.id === p.id)?.alive);
  const changed = s.phase !== prev.phase;
  if (changed && (s.phase === 'night' || s.phase === 'day')) flash(s.phase);
  // Ölüm / hökm səhnəsi mərhələ keçidindən sonra göstərilir
  if (dead.length) setTimeout(() => showVerdict(dead), changed && s.phase !== 'result' && s.phase !== 'ended' ? 2100 : 0);
  else if (changed && s.phase === 'result') showVerdict([]);
  if (changed) {
    if (s.news.length && (s.phase === 'day' || s.phase === 'result')) speak(s.news.map((n) => t(n.k, n.p)).join(' '));
    else if (s.phase === 'night') speak(t('log.night', { n: s.round }));
    else if (s.phase === 'ended') speak(t(`log.win.${s.winner}`));
    else if (s.phase === 'defense') speak(t('trial.accused', { name: s.players.find((p) => p.id === s.trial.accused)?.name }));
    if (s.phase === 'ended') { winClosed = false; setTimeout(() => Sound.play('win'), dead.length ? 2500 : 0); return; }
    const sound = { night: 'night', day: 'day', vote: 'vote', defense: 'vote', verdict: 'heart' }[s.phase];
    if (sound) setTimeout(() => Sound.play(sound), dead.length ? 900 : 0);
  } else {
    const last = s.chat.at(-1);
    if (last && last.n !== prev.chat.at(-1)?.n && !last.sys && last.from !== myName()) Sound.play('message');
  }
}
// Aparıcı səsi: yalnız cihazda həmin dilin səsi varsa oxunur
function speak(text) {
  const synth = window.speechSynthesis;
  if (!synth || !narrator || !Sound.vol.sfx) return;
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang));
  if (!voice) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 0.9;
  u.pitch = 0.75;
  u.volume = Sound.vol.sfx;
  synth.speak(u);
}
Weather.thunder(() => Sound.play('thunder'));
function flash(kind) {
  const f = $('flash');
  $('flashArt').innerHTML = SCENE[kind]; // sabit daxili SVG
  $('flashText').textContent = t(`flash.${kind}`).replace(/^\S+\s/, '');
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
}
function showVerdict(dead) {
  const box = $('verdict');
  const nodes = [];
  if (dead.length) {
    for (const p of dead) {
      const card = el('div', 'victim');
      const art = el('div', 'emblem-wrap');
      if (p.role) roleArt(art, p.role);
      card.append(avatar(p.avatar, 'avatar big'), el('div', 'stamp new', t(p.left ? 'p.gone' : 'p.dead')), el('h2', '', p.name));
      if (p.role) card.append(art, el('div', 'victim-role', roleName(p.role)));
      nodes.push(card);
    }
    Sound.play('death');
  } else nodes.push(el('div', 'gavel', '⚖️'), el('h2', '', t('res.none')));
  box.replaceChildren(...nodes);
  box.classList.remove('hidden');
  clearTimeout(verdictTimer);
  verdictTimer = setTimeout(() => box.classList.add('hidden'), 3800);
}
function showReveal() {
  const role = state?.me.role;
  if (!role) return;
  roleArt($('revealIcon'), role);
  Sound.play('card');
  $('revealName').textContent = roleName(role);
  $('revealText').textContent = roleDesc(role);
  $('reveal').dataset.role = role;
  $('reveal').classList.remove('hidden');
  clearTimeout(revealTimer);
  revealTimer = setTimeout(closeReveal, 6000);
}
function closeReveal() { clearTimeout(revealTimer); $('reveal').classList.add('hidden'); }

const meIn = () => state.players.find((p) => p.id === state.me.id);
const myName = () => meIn()?.name ?? state.spectators.find((p) => p.id === state.me.id)?.name;

// ---------- çəkiliş ----------
function render() {
  const s = state;
  const isHost = s.hostId === s.me.id;
  $('home').classList.add('hidden');
  $('game').classList.remove('hidden');
  $('leaveBtn').classList.remove('hidden');
  document.body.dataset.sky = ['day', 'vote', 'result', ...TRIAL].includes(s.phase) ? 'day' : 'night';
  $('roomCode').textContent = s.code;
  $('phaseName').textContent = t(`phase.${s.phase}`) + (s.round && s.phase !== 'ended' ? ` · ${s.round}` : '');
  tick();
  $('announce').classList.toggle('hidden', !s.news.length || s.phase === 'lobby');
  $('announce').replaceChildren(...s.news.map((n) => el('div', '', t(n.k, n.p))));
  renderRole();
  renderPrompt(isHost);
  window.Compact?.before();
  renderPlayers();
  renderReactions();
  renderVoteResult();
  renderChat();
  renderSide(isHost);
  renderWin(isHost);
  renderNext();
  window.Compact?.after();
}

function renderRole() {
  const box = $('roleCard');
  const role = state.me.role;
  box.classList.toggle('hidden', !role);
  if (!role) return;
  box.className = `role ${roleHidden ? 'covered' : role}`;
  const info = el('div');
  if (roleHidden) info.append(el('strong', '', '• • • • •'), el('div', '', t('role.hidden')));
  else info.append(el('div', 'muted', t('role.yours')), el('strong', '', roleName(role)), el('div', '', `${roleDesc(role)} ${t('role.tapHide')}`));
  const icon = el('div', 'role-icon', roleHidden ? '🂠' : undefined);
  if (!roleHidden) roleArt(icon, role);
  box.replaceChildren(icon, info);
}

function chips(roles) {
  const box = el('div', 'chips');
  const count = roles.reduce((m, r) => m.set(r, (m.get(r) || 0) + 1), new Map());
  for (const [r, n] of count) {
    const c = el('span', 'chip', `${roleIcon(r)} ${n} ${roleName(r)}`);
    c.title = roleDesc(r);
    box.append(c);
  }
  return box;
}

function settingsBox(isHost) {
  const s = state;
  const box = el('details', 'rules');
  box.open = rulesOpen;
  box.ontoggle = () => { rulesOpen = box.open; };
  box.append(el('summary', '', `⚙️ ${t('set.title')}`));
  const options = {
    preset: ['classic', 'extended'], day: [60, 120, 180, 300], vote: [30, 60, 90], voteChange: [false, true],
    tie: ['none', 'revote', 'random'], tournament: [0, 3, 5],
  };
  const label = (key, v) => {
    if (key === 'preset' || key === 'tie') return t(`set.${key}.${v}`);
    if (key === 'voteChange') return t(v ? 'yes' : 'no');
    if (key === 'tournament' && !v) return t('off');
    return String(v);
  };
  for (const [key, values] of Object.entries(options)) {
    const row = el('label', 'rule', t(`set.${key}`));
    const select = el('select');
    values.forEach((v, i) => {
      const o = el('option', '', label(key, v));
      o.value = i;
      o.selected = s.settings[key] === v;
      select.append(o);
    });
    select.disabled = !isHost;
    select.onchange = () => send('setting', { key, value: values[select.value] });
    row.append(select);
    box.append(row);
  }
  box.append(nextSettings(isHost));
  if (isHost) box.append(button(t('roles.title'), 'ghost small', () => openPanel('roles')));
  return box;
}
let rulesOpen = false;

function avatarPicker() {
  const s = state;
  const wrap = el('div', 'picker');
  const taken = new Set(s.players.filter((p) => p.id !== s.me.id).map((p) => p.avatar));
  for (let i = 0; i < s.max; i++) {
    const b = el('button', `pick${i === meIn().avatar ? ' on' : ''}`);
    b.type = 'button';
    b.innerHTML = avatarSVG(i);
    b.setAttribute('aria-label', `Avatar ${i + 1}`);
    b.disabled = taken.has(i);
    b.onclick = () => send('avatar', { avatar: i });
    wrap.append(b);
  }
  return wrap;
}

function renderPrompt(isHost) {
  const s = state;
  const me = s.me;
  const box = $('prompt');
  const items = [];
  const say = (text, cls = '') => items.push(el('p', cls, text));
  const actions = (...buttons) => { const row = el('div', 'actions'); row.append(...buttons); items.push(row); };

  if (s.phase === 'lobby') {
    const n = s.players.length;
    say(t('lobby.players', { a: n, b: s.max }), 'big');
    const meter = el('div', 'meter');
    const fill = el('i');
    fill.style.width = `${(n / s.max) * 100}%`;
    meter.append(fill);
    items.push(meter, chips(s.composition));
    if (me.spectator) {
      say(t('lobby.watching'), 'muted');
      actions(button(t('btn.sit'), 'primary', () => send('sit')));
    } else {
      items.push(el('div', 'muted', t('lobby.avatar')), avatarPicker());
      if (isHost) {
        const start = button(t('btn.start'), 'primary', () => send('start'));
        start.disabled = !(n >= s.min && s.players.every((p) => p.connected && (p.ready || p.id === me.id)));
        const add = button(t('btn.addBot'), 'ghost', () => send('bot.add'));
        add.disabled = n >= s.max;
        const row = [start, add];
        if (s.players.some((p) => p.bot)) row.push(button(t('btn.removeBot'), 'ghost', () => send('bot.remove')));
        actions(...row);
        if (start.disabled) say(t('lobby.need', { min: s.min }), 'muted');
      } else {
        const ready = meIn().ready;
        actions(
          button(t(ready ? 'btn.unready' : 'btn.ready'), ready ? 'ghost' : 'primary', () => send('ready', { value: !ready })),
          button(t('btn.stand'), 'ghost', () => send('sit')),
        );
        say(t('lobby.wait'), 'muted');
      }
      if (s.players.some((p) => p.bot)) say(t('lobby.botNote'), 'muted');
    }
    items.push(settingsBox(isHost));
  } else if (s.phase === 'ended') {
    say(t(`win.${s.winner}`), 'big');
    const buttons = [button(t('btn.result'), '', () => { winClosed = false; renderWin(isHost); })];
    if (!me.spectator) buttons.unshift(rematchButton());
    actions(...buttons);
    if (!me.spectator) say(t('rematch.note'), 'muted');
  } else if (s.trial) {
    trialPrompt(items, say, actions);
  } else if (me.spectator) {
    say(t('lobby.watching'), 'muted');
  } else if (!me.alive) {
    say(t('dead.note'), 'muted');
  } else if (s.phase === 'night') {
    if (!me.action) say(t('night.sleep'), 'big');
    else if (me.action.chosen) say(t('night.done'), 'big');
    else if (customRole(me.role)) {
      say(t('night.custom'), 'big');
      if (customRole(me.role).ability === 'shoot') actions(button(t('btn.pass'), 'ghost', () => send('night', { target: 'pass' })));
    } else say(t(`night.${me.role}${firstPick ? '2' : ''}`), 'big');
  } else if (s.phase === 'day' && s.turn) {
    const nameOf = (id) => s.players.find((p) => p.id === id)?.name ?? '—';
    const mine = s.turn.speaker === me.id;
    say(mine ? t('turn.you') : t('turn.now', { name: nameOf(s.turn.speaker) }), 'big');
    say(`${t('turn.count', { a: s.turn.no, b: s.turn.total })}${s.turn.next ? ` · ${t('turn.next', { name: nameOf(s.turn.next) })}` : ''}`, 'muted');
    if (mine) actions(button(t('turn.done'), 'primary', () => send('turn.done')));
  } else if (s.phase === 'day') {
    const alive = s.players.filter((p) => p.alive);
    say(t('day.talk'), 'big');
    const b = button(t('btn.skipday', { a: alive.filter((p) => p.skip).length, b: alive.length }), 'primary', () => send('skipday'));
    b.disabled = meIn().skip;
    actions(b);
  } else if (s.phase === 'vote') {
    if (s.candidates) say(t('vote.revote'), 'bad');
    say(me.vote ? t('vote.done') : t('vote.ask'), 'big');
    if (me.vote && s.settings.voteChange) say(t('vote.change'), 'muted');
    if (!me.vote || (s.settings.voteChange && me.vote !== 'skip')) actions(button(t('btn.skipvote'), 'ghost', () => send('vote', { target: 'skip' })));
  }

  if (me.afk && me.alive) { say(t('afk.you'), 'bad'); actions(button(t('btn.back'), 'primary', () => send('back'))); }
  if (me.notes.length) {
    const list = el('div', 'checks');
    list.append(el('div', 'muted', t('notes.title')));
    for (const n of me.notes) list.append(el('div', n.bad ? 'bad' : 'good', `${n.round}. ${t(n.k, n.p)}`));
    items.push(list);
  }
  if (isHost && !['lobby', 'ended'].includes(s.phase)) {
    items.push(button(t('btn.restart'), 'ghost small', () => { if (confirm(t('msg.confirmRestart'))) send('restart'); }));
  }
  box.replaceChildren(...items);
}

function nightButton(p) {
  const me = state.me;
  const two = ['don', 'jurnalist'].includes(me.role);
  const second = two && firstPick;
  if (second) {
    if (firstPick === p.id && me.role === 'jurnalist') return null;
    if (p.id === me.id) return null;
  } else if (me.action.blocked.includes(p.id)) return null;
  const key = me.role === 'hekim' ? 'btn.save' : me.role === 'muhafize' ? 'btn.guard'
    : me.role === 'komissar' || (me.role === 'don' && second) || me.role === 'jurnalist' ? 'btn.check' : 'btn.pick';
  const own = customRole(me.role)?.ability;
  const label = own ? `btn.${{ check: 'check', protect: 'save', guard: 'guard', block: 'block', shoot: 'shoot', track: 'track' }[own]}` : key;
  return button(t(label), 'act', () => {
    if (two && !firstPick) { firstPick = p.id; renderPrompt(state.hostId === me.id); renderPlayers(); return; }
    send('night', two ? { target: firstPick, target2: p.id } : { target: p.id }, (res) => { if (!res.ok) { firstPick = null; render(); } });
  });
}

function renderPlayers() {
  const s = state;
  const me = s.me;
  const isHost = s.hostId === me.id;
  const cards = s.players.map((p) => {
    const before = prev?.players.find((x) => x.id === p.id);
    const dead = !p.alive && s.phase !== 'lobby';
    const card = el('div', `player${dead ? ' dead' : ''}${p.id === me.id ? ' me' : ''}${before ? '' : ' enter'}`);
    card.dataset.id = p.id;
    if (dead) card.append(el('div', `stamp${before?.alive ? ' new' : ''}`, t(p.left ? 'p.gone' : 'p.dead')));
    const av = avatar(p.avatar, 'avatar');
    av.append(el('span', `dot ${p.connected ? 'on' : 'off'}`));
    card.append(av, el('div', 'pname', p.name + (p.id === s.hostId ? ' 👑' : '')));
    const status = p.left ? 'p.left' : p.bot ? 'p.bot' : !p.connected ? 'p.offline'
      : s.phase === 'lobby' && p.id !== s.hostId ? (p.ready ? 'p.ready' : 'p.notReady') : p.id === me.id ? 'p.you' : 'p.online';
    const extra = (p.bot ? ` · ${t(`persona.${p.persona}`)}` : '') + (p.afk ? ' · AFK 💤' : '');
    card.append(el('div', `status${status === 'p.ready' ? ' good' : ''}`, t(status) + extra));
    if (p.voice) card.append(el('span', 'mic', '🎙'));
    if (s.trial?.accused === p.id) card.classList.add('accused');
    if (s.turn?.speaker === p.id) { card.classList.add('speaker'); card.append(el('div', 'badge', '🎤')); }
    if (window.isTalking(p.id)) card.classList.add('talking');
    if (p.role && !(p.id === me.id && roleHidden)) card.append(el('div', 'tag', `${roleIcon(p.role)} ${roleName(p.role)}`));
    const toss = throwButton(p);
    if (toss) card.append(toss);
    if (p.voted) card.append(el('div', 'badge', t('p.voted')));
    if (p.skip) card.append(el('div', 'badge', t('p.ready')));

    if (s.phase === 'night' && me.action && p.alive) {
      const picks = me.action.team.filter((x) => x.target === p.id).map((x) => x.by);
      if (picks.length) card.append(el('div', 'badge', `🔪 ${picks.join(', ')}`));
      if (me.action.chosen?.includes(p.id) || firstPick === p.id) card.classList.add('chosen');
      if (!me.action.chosen) { const b = nightButton(p); if (b) card.append(b); }
    }
    if (s.phase === 'vote' && me.alive && !me.spectator) {
      if (me.vote === p.id) card.classList.add('chosen');
      else if ((!me.vote || s.settings.voteChange) && p.alive && p.id !== me.id && (!s.candidates || s.candidates.includes(p.id))) {
        card.append(button(t('btn.vote'), 'act', () => send('vote', { target: p.id })));
      }
    }
    if (isHost && p.id !== me.id && ['lobby', 'ended'].includes(s.phase)) {
      const k = button('✕', 'kick', () => send('kick', { id: p.id }));
      k.title = t('p.kick');
      card.append(k);
    }
    return card;
  });
  // Boş yerlər yalnız minimum saya qədər göstərilir
  for (let i = s.players.length; s.phase === 'lobby' && i < s.min; i++) {
    const card = el('div', 'player empty');
    card.append(el('div', 'avatar', '?'), el('div', 'pname', t('p.empty')));
    cards.push(card);
  }
  const seated = seatAtTable(cards);
  if (seated === window.Table3D && use3d) seat3d(seated, cards);
  else $('players').replaceChildren(...seated);
}

let use3d = local.get('3d') !== '0';
// 3D masa; cihaz dəstəkləmirsə (və ya ayarlardan söndürülübsə) adi dairəvi görünüş
function seatAtTable(cards) {
  const box = $('players');
  const stage = use3d ? window.Table3D : null;
  box.classList.toggle('d3', !!stage);
  if (stage) {
    box.classList.remove('table');
    return stage;
  }
  const full = window.Compact?.stageHeight();
  box.style.height = !stage && full ? `${full}px` : '';
  const table = box.clientWidth >= 640 || cards.length <= 8;
  box.classList.toggle('table', table);
  if (!table) return cards;
  const mine = Math.max(0, state.players.findIndex((p) => p.id === state.me.id));
  cards.forEach((card, i) => {
    const angle = Math.PI / 2 + (2 * Math.PI * (i - mine)) / cards.length; // siz həmişə aşağıdasınız
    card.style.left = `calc(50% + ${Math.cos(angle).toFixed(4)} * (50% - var(--seat) / 2))`;
    card.style.top = `calc(50% + ${Math.sin(angle).toFixed(4)} * (50% - var(--edge)))`;
  });
  return [el('div', 'felt'), ...cards];
}
function seat3d(stage, cards) {
  const s = state;
  const box = $('players');
  const seats = cards.map((_, i) => {
    const p = s.players[i];
    if (!p) return { empty: true };
    return {
      id: p.id, avatar: p.avatar, color: PALETTE[p.avatar % 12], me: p.id === s.me.id, left: p.left,
      dead: !p.alive && s.phase !== 'lobby', accused: s.trial?.accused === p.id, speaker: s.turn?.speaker === p.id,
    };
  });
  // Kətan yerində qalır ki, hər yeniləmədə 3D səhnə sıfırlanmasın
  for (const node of [...box.children]) if (node !== stage.canvas && !node.classList.contains('cine')) node.remove();
  if (!stage.canvas.isConnected) box.append(stage.canvas);
  box.append(...cards);
  stage.layout(box, cards, seats, {
    day: ['day', 'vote', 'result', ...TRIAL].includes(s.phase),
    focus: s.trial?.accused ?? null,
    room: s.code,
    scene: `${s.phase}:${s.round}`,
    title: ['night', 'day', 'vote', 'defense', 'verdict'].includes(s.phase) ? $('phaseName').textContent : null,
    height: window.Compact?.stageHeight(),
    steady: s.phase === 'vote' || s.phase === 'verdict' || !!s.me.action || !!armed,
  });
}
window.addEventListener('table3d', () => { if (state) renderPlayers(); });

function renderReactions() {
  const s = state;
  const can = s.phase !== 'night' && !s.me.spectator && (s.me.alive || s.phase === 'ended' || s.phase === 'lobby');
  $('reactions').classList.toggle('hidden', !can);
  if ($('reactions').childElementCount) return;
  for (const emoji of REACT) $('reactions').append(button(emoji, 'emoji', () => send('react', { emoji })));
  $('reactions').append(el('span', 'sep'));
  renderThrows($('reactions'));
}
socket.on('reaction', ({ id, emoji }) => {
  const card = document.querySelector(`.player[data-id="${CSS.escape(id)}"]`);
  if (!card) return;
  const box = card.getBoundingClientRect();
  const fly = el('div', 'fly', emoji);
  fly.style.left = `${box.left + box.width / 2}px`;
  fly.style.top = `${box.top + 20}px`;
  document.body.append(fly);
  Sound.play('message');
  setTimeout(() => fly.remove(), 1800);
});

function renderVoteResult() {
  const v = state.lastVote;
  const box = $('voteResult');
  box.classList.toggle('hidden', !v);
  if (!v) return;
  const nodes = [el('h3', '', t('res.title', { n: v.round }))];
  for (const c of v.counts) {
    const row = el('div', 'bar');
    const fill = el('i');
    fill.style.width = `${(c.count / v.rows.length) * 100}%`;
    row.append(fill, el('span', '', t('res.row', { name: c.name ?? t('res.nobody'), n: c.count })));
    nodes.push(row);
  }
  nodes.push(el('div', 'muted', v.rows.map((r) => `${r.voter} → ${voteTarget(r)}`).join(' · ')));
  nodes.push(el('p', '', v.eliminated ? t('res.out', v.eliminated) : t('res.none')));
  box.replaceChildren(...nodes);
}

const clock = (ms) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
function renderChat() {
  const s = state;
  const tabs = s.channels.length > 1 ? s.channels.map((c) => button(t(`ch.${c}`), `tab${c === channel ? ' on' : ''}`, () => { channel = c; renderChat(); })) : [];
  $('tabs').replaceChildren(...tabs);
  const log = $('chatLog');
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.replaceChildren(...s.chat.filter((m) => m.ch === channel || (m.sys && channel === 'main')).map((m) => {
    if (m.sys) return el('div', 'sys', t(m.k, m.p));
    const row = el('div', 'msg');
    const body = el('div');
    const head = el('div', 'head');
    head.append(el('b', '', m.from), el('time', '', clock(m.t)));
    body.append(head, el('div', '', m.k ? t(m.k, m.p) : m.text));
    row.append(avatar(m.avatar), body);
    return row;
  }));
  if (atEnd) log.scrollTop = log.scrollHeight;
  const dead = s.me.spectator || (s.phase !== 'lobby' && !s.me.alive);
  const muted = s.me.silenced && ['day', 'vote', 'questions', 'verdict'].includes(s.phase);
  const barred = s.phase === 'defense' && s.trial?.accused !== s.me.id;
  const can = channel !== 'main' || (s.phase !== 'night' && !muted && !barred && (!dead || s.phase === 'ended' || s.phase === 'lobby'));
  $('chatInput').disabled = !can;
  $('chatInput').placeholder = t(can ? 'ui.chatPh' : 'ui.chatOff');
}

function renderSide(isHost) {
  const s = state;
  const spec = $('specBox');
  spec.classList.toggle('hidden', !s.spectators.length);
  spec.replaceChildren(el('h3', '', `👁 ${t('spectators')} (${s.spectators.length})`), ...s.spectators.map((p) => {
    const row = el('div', 'line', p.name);
    if (isHost) row.append(button(t('p.kick'), 'ghost small', () => send('kick', { id: p.id })));
    return row;
  }));
  const log = $('history');
  log.replaceChildren(...s.history.map((h) => el('div', `h ${h.type}`, t(h.k, h.p))));
  log.scrollTop = log.scrollHeight;
  const extra = s.matches.map((g) => el('div', 'muted', t('match', g)));
  const tour = tournamentTable();
  if (tour) extra.push(tour);
  $('matches').replaceChildren(...extra);
}

function tournamentTable() {
  const x = state.tournament;
  if (!x) return null;
  const box = el('div', 'tour');
  box.append(el('h3', '', t('tour.title', { a: x.played, b: x.total })));
  x.scores.forEach((p, i) => box.append(el('div', 'line', `${i + 1}. ${p.name} — ${p.points} ${t('pts')}`)));
  if (x.played >= x.total && x.scores[0]) box.append(el('strong', '', `🏆 ${t('tour.champion', { name: x.scores[0].name })}`));
  return box;
}

function renderWin(isHost) {
  const s = state;
  const show = s.phase === 'ended' && !winClosed;
  $('win').classList.toggle('hidden', !show);
  if (!show) return;
  $('win').dataset.winner = s.winner;
  $('winTitle').textContent = t(`win.${s.winner}`);
  const side = ['mafia', 'don'].includes(s.me.role) ? 'mafia' : s.me.role === 'maniak' ? 'maniak' : 'town';
  $('winSub').textContent = !s.me.role || s.winner === 'draw' ? '' : t(side === s.winner ? 'win.you' : 'win.lost');
  $('winRoles').replaceChildren(...s.players.map((p) => el('li', '', `${p.name} — ${p.role ? `${roleIcon(p.role)} ${roleName(p.role)}` : ''}`)));
  $('winTour').replaceChildren(...[tournamentTable()].filter(Boolean));
  $('winLog').replaceChildren(...s.secretLog.map((x) => el('div', '', t(x.k, x.p))));
  $('winMemories').replaceChildren(...memoriesNodes());
  $('winRematch').replaceChildren(...(s.me.spectator ? [] : [rematchButton()]));
  $('restartBtn').classList.toggle('hidden', !isHost);
  if (!$('confetti').childElementCount) {
    for (let i = 0; i < 60; i++) {
      const c = el('i');
      c.style.left = `${Math.random() * 100}%`;
      c.style.animationDelay = `${Math.random() * 3}s`;
      c.style.background = ['#d4af37', '#b3131b', '#f5e3a1'][i % 3];
      $('confetti').append(c);
    }
  }
}

let lastBeat = 0;
function tick() {
  // Səsvermənin son 10 saniyəsində ürək döyüntüsü
  if (state?.phase === 'vote' && endsAt - Date.now() < 10000 && Date.now() - lastBeat > 990) { lastBeat = Date.now(); Sound.play('heart'); }
  const left = state && endsAt !== null && phaseTotal ? Math.max(0, (endsAt - Date.now()) / phaseTotal) : 0;
  $('timebar').style.width = `${Math.min(1, left) * 100}%`;
  if (!state || endsAt === null) { $('timer').textContent = ''; return; }
  const sec = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  $('timer').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
setInterval(tick, 500);

// ---------- pəncərələr: profil, reytinq, dostlar, ayarlar ----------
function closeModal() { panel = null; $('modal').classList.add('hidden'); }
function modal(...nodes) {
  $('modalBody').replaceChildren(...nodes);
  $('modal').classList.remove('hidden');
}
function field(placeholder, value = '', max = 64) {
  const i = el('input');
  i.placeholder = placeholder;
  i.value = value;
  i.maxLength = max;
  return i;
}
const panels = {
  settings() {
    const nodes = [el('h2', '', t('ui.settings'))];
    for (const [kind, key] of [['sfx', 'ui.sfx'], ['music', 'ui.music']]) {
      const range = el('input');
      Object.assign(range, { type: 'range', min: 0, max: 1, step: 0.05, value: Sound.vol[kind] });
      range.oninput = () => { Sound.unlock(); Sound.set(kind, Number(range.value)); };
      const row = el('label', 'rule', t(key));
      row.append(range);
      nodes.push(row);
    }
    const select = el('select');
    for (const [code, name] of [['az', 'Azərbaycan'], ['tr', 'Türkçe'], ['en', 'English']]) {
      const o = el('option', '', name);
      o.value = code;
      o.selected = code === lang;
      select.append(o);
    }
    select.onchange = () => { lang = select.value; local.set('lang', lang); applyLang(); panels.settings(); };
    const row = el('label', 'rule', t('ui.lang'));
    row.append(select);
    const three = el('input');
    Object.assign(three, { type: 'checkbox', checked: use3d });
    three.onchange = () => { use3d = three.checked; local.set('3d', use3d ? '1' : '0'); if (state) renderPlayers(); };
    const threeRow = el('label', 'rule', t('ui.3d'));
    threeRow.append(three);
    nodes.push(threeRow);
    const voice = el('input');
    Object.assign(voice, { type: 'checkbox', checked: narrator });
    voice.onchange = () => { narrator = voice.checked; local.set('narrator', narrator ? '1' : '0'); };
    const voiceRow = el('label', 'rule', t('ui.narrator'));
    voiceRow.append(voice);
    modal(...nodes, voiceRow, row);
  },

  profile() {
    const importBox = () => {
      const input = field(t('prof.key'));
      const row = el('div', 'row');
      row.append(input, button(t('prof.importBtn'), '', () => {
        send('hello', { token: input.value.trim() }, (res) => {
          if (!res.ok) return;
          if (!res.profile) return toast(t('err.target'));
          local.set('profile', input.value.trim());
          setProfile(res.profile);
          panels.profile();
        });
      }));
      return [el('div', 'muted', t('prof.import')), row];
    };
    if (!profile) {
      const input = field(t('ui.namePh'), $('name').value, 16);
      const create = button(t('prof.create'), 'primary', () => { $('name').value = input.value; ensureProfile(input.value, panels.profile); });
      return modal(el('h2', '', t('ui.profile')), el('p', 'muted', t('prof.none')), input, create, ...importBox());
    }
    send('profile.get', {}, (res) => {
      if (!res.ok || panel !== 'profile') return;
      const p = res.profile;
      profile = p;
      const head = el('div', 'prof-head');
      const name = field(t('ui.name'), p.name, 16);
      head.append(avatar(p.avatar, 'avatar'), name);
      let chosen = p.avatar;
      const picker = el('div', 'picker');
      for (let i = 0; i < 12; i++) {
        const b = button('', `pick${i === p.avatar ? ' on' : ''}`, () => {
          chosen = i;
          picker.querySelectorAll('.pick').forEach((x, j) => x.classList.toggle('on', j === i));
        });
        b.innerHTML = avatarSVG(i);
        picker.append(b);
      }
      const save = button(t('prof.save'), 'primary', () => send('profile.update', { name: name.value, avatar: chosen }, (r) => {
        if (!r.ok) return;
        profile = r.profile;
        $('name').value = r.profile.name;
        toast(t('prof.saved'));
        panels.profile();
      }));
      const grid = el('div', 'stats');
      for (const [k, v] of [['prof.level', p.level], ['prof.stats', p.games], ['prof.wins', p.wins], ['prof.losses', p.losses],
        ['prof.rate', `${p.winRate}%`], ['prof.points', p.points], ['prof.fav', p.favorite ? roleName(p.favorite) : '—']]) {
        const c = el('div', 'stat');
        c.append(el('b', '', String(v)), el('span', 'muted', t(k)));
        grid.append(c);
      }
      const xp = el('div', 'meter');
      const fill = el('i');
      const base = (p.level - 1) ** 2 * 100;
      fill.style.width = `${((p.xp - base) / (p.nextXp - base)) * 100}%`;
      xp.append(fill);
      const games = res.history.map((g) => el('div', 'line',
        `${new Date(g.at).toLocaleDateString(lang)} · ${roleIcon(g.mine.role)} ${g.mine.roleName || roleName(g.mine.role)} · ${t(g.mine.won ? 'won' : 'lost')} · ${g.ranked ? `+${g.mine.points} ${t('pts')}` : t('unranked')}${g.mine.mvp ? ' · 🏅' : ''}`));
      const nodes = [el('h2', '', t('ui.profile')), head, picker, save, grid, xp, el('div', 'muted', `XP ${p.xp} / ${p.nextXp}`),
        profileMemories(), button(t('roles.title'), 'ghost', () => openPanel('roles')), el('h3', '', t('prof.history')), ...(games.length ? games : [el('div', 'muted', t('prof.noGames'))]),
        button(t('prof.copyKey'), 'ghost', () => copy(local.get('profile') || '')), ...importBox()];
      if (!config.persistent) nodes.push(el('p', 'muted', t('prof.temp')));
      modal(...nodes);
    });
    modal(el('h2', '', t('ui.profile')));
  },

  leaders(period = 'all') {
    send('leaderboard', { period }, (res) => {
      if (!res.ok || panel !== 'leaders') return;
      const tabs = el('div', 'tabs');
      for (const p of ['all', 'week']) tabs.append(button(t(`lead.${p}`), `tab${p === period ? ' on' : ''}`, () => panels.leaders(p)));
      const rows = res.rows.map((r, i) => {
        const row = el('div', `line leader${r.id === profile?.id ? ' mine' : ''}`);
        row.append(el('b', '', ['🥇', '🥈', '🥉'][i] || `${i + 1}.`), avatar(r.avatar), el('span', 'grow', `${r.name} · ${t('prof.level')} ${r.level}`),
          el('span', '', `${r.wins}/${r.games}`), el('b', '', `${r.points} ${t('pts')}`));
        return row;
      });
      modal(el('h2', '', t('ui.leaders')), tabs, ...(rows.length ? rows : [el('p', 'muted', t('lead.empty'))]));
    });
  },

  friends() {
    if (!profile) return modal(el('h2', '', t('ui.friends')), el('p', 'muted', t('err.noProfile')), button(t('prof.create'), 'primary', () => openPanel('profile')));
    send('friends', {}, (res) => { if (res.ok && panel === 'friends') drawFriends(res); });
  },
};
function drawFriends(data) {
  badge(data.requests.length);
  const mine = el('div', 'row');
  mine.append(el('span', 'muted grow', `${t('fr.code')}: `), el('b', 'fcode', data.code), button(t('ui.copyCode'), 'small', () => copy(data.code)));
  const input = field(t('fr.addPh'), '', 8);
  const add = el('div', 'row');
  add.append(input, button(t('fr.add'), 'primary', () => send('friend.add', { code: input.value }, (r) => { if (r.ok) { toast(t('fr.sent')); drawFriends(r); } })));
  const row = (p, ...buttons) => {
    const e = el('div', 'line');
    e.append(avatar(p.avatar), el('span', 'grow', `${p.name} ${p.online ? '🟢' : '⚪'}`), ...buttons);
    return e;
  };
  const requests = data.requests.map((p) => row(p,
    button(t('fr.accept'), 'small primary', () => send('friend.accept', { id: p.id }, (r) => r.ok && drawFriends(r))),
    button('✕', 'small ghost', () => send('friend.remove', { id: p.id }, (r) => r.ok && drawFriends(r)))));
  const friends = data.friends.map((p) => {
    const buttons = [];
    if (state && p.online) buttons.push(button(t('fr.invite'), 'small', () => send('friend.invite', { id: p.id }, (r) => r.ok && toast(t('fr.invited')))));
    buttons.push(button(t('fr.remove'), 'small ghost', () => send('friend.remove', { id: p.id }, (r) => r.ok && drawFriends(r))));
    return row(p, ...buttons);
  });
  modal(el('h2', '', t('ui.friends')), mine, add,
    ...(requests.length ? [el('h3', '', t('fr.requests')), ...requests] : []),
    ...(friends.length ? friends : [el('p', 'muted', t('fr.empty'))]));
}
function openPanel(name) { panel = name; panels[name](); }

// ---------- hadisələr ----------
document.addEventListener('pointerdown', () => Sound.unlock());
document.addEventListener('keydown', (e) => { Sound.unlock(); if (e.key === 'Escape') closeModal(); });
window.addEventListener('resize', () => { if (state) renderPlayers(); });
for (const b of document.querySelectorAll('[data-panel]')) b.onclick = () => openPanel(b.dataset.panel);
$('modalClose').onclick = closeModal;
$('modal').onclick = (e) => { if (e.target === $('modal')) closeModal(); };

$('createBtn').onclick = () => {
  const name = $('name').value;
  const license = $('license').value.trim();
  ensureProfile(name, () => send('create', { name, license }, (res) => {
    if (res.ok && license) local.set('license', license);
    enter(res);
  }));
};
function join(spectate) {
  if (!/^\d{6}$/.test($('code').value)) return toast(t('msg.code'));
  const name = $('name').value;
  ensureProfile(name, () => send('join', { name, code: $('code').value, spectate }, enter));
}
$('joinBtn').onclick = () => join(false);
$('watchBtn').onclick = () => join(true);
$('code').oninput = () => { $('code').value = $('code').value.replace(/\D/g, ''); };
$('code').onkeydown = (e) => { if (e.key === 'Enter') join(false); };
$('resumeBtn').onclick = () => {
  const s = store.get('localStorage');
  if (s) send('resume', s, (res) => { if (res.ok) store.set(s); else { store.clear(); goHome(); } });
};
$('reveal').onclick = closeReveal;
$('verdict').onclick = () => $('verdict').classList.add('hidden');
$('roleCard').onclick = () => { roleHidden = !roleHidden; renderRole(); renderPlayers(); };
$('copyCode').onclick = () => copy(state.code);
$('copyLink').onclick = () => copy(`${location.origin}/?otaq=${state.code}`);
$('leaveBtn').onclick = () => {
  if (!confirm(t('msg.confirmLeave'))) return;
  send('leave', {}, (res) => { if (res.ok) { store.clear(); goHome(); } });
};
$('restartBtn').onclick = () => send('restart');
$('closeWin').onclick = () => { winClosed = true; $('win').classList.add('hidden'); };
$('emojiBtn').onclick = () => $('emojiBar').classList.toggle('hidden');
for (const emoji of CHAT_EMOJI) {
  $('emojiBar').append(button(emoji, 'emoji', () => {
    if ($('chatInput').disabled) return;
    $('chatInput').value = ($('chatInput').value + emoji).slice(0, 200);
    $('chatInput').focus();
  }));
}
$('chatForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('chatInput').value.trim();
  if (text) send('chat', { text, channel }, (res) => { if (res.ok) { $('chatInput').value = ''; $('emojiBar').classList.add('hidden'); } });
};

fetch('/config').then((r) => r.json()).then((c) => {
  config = c;
  PORTRAITS = c.portraits || {};
  if (state) render();
  $('subBox').classList.toggle('hidden', !c.paid);
  $('subContact').textContent = c.contact;
  $('license').value = local.get('license') || '';
}).catch(() => {});

const invite = new URLSearchParams(location.search).get('otaq');
if (invite) $('code').value = invite.replace(/\D/g, '').slice(0, 6);
applyLang();
$('resumeBtn').classList.toggle('hidden', !store.get('localStorage') || !!store.get('sessionStorage'));
