'use strict';
const socket = io();
const $ = (id) => document.getElementById(id);
const ROLES = {
  mafia: { name: 'Mafiya', icon: '🔪', text: 'Hər gecə bir oyunçunu seçib aradan götürün. Kimliyinizi gizlədin.' },
  komissar: { name: 'Komissar', icon: '🕵️', text: 'Hər gecə bir oyunçunu yoxlayın və Mafiyanı ifşa edin.' },
  hekim: { name: 'Həkim', icon: '💉', text: 'Hər gecə bir oyunçunu (özünüzü də) xilas edin. Eyni adamı ardıcıl iki gecə olmaz.' },
  sakin: { name: 'Sakin', icon: '🏙️', text: 'Müzakirədə diqqətli olun və Mafiyanı səsvermə ilə tapın.' },
};
const ord = (n) => `${n}-${n % 10 === 0 ? 'cu' : ['', 'ci', 'ci', 'cü', 'cü', 'ci', 'cı', 'ci', 'ci', 'cu'][n % 10]}`;
const PHASES = { lobby: 'Gözləmə otağı', night: '🌙 Gecə', day: '☀️ Gün', vote: '🗳️ Səsvermə', ended: 'Oyun bitdi' };

let state = null;
let prev = null;
let endsAt = null;
let roleHidden = false;
let winClosed = false;
let phaseTotal = 0;
let revealTimer;

// Sessiya: hər tab ayrıca (sessionStorage), tab bağlanarsa bərpa üçün localStorage
const store = {
  get(area) { try { return JSON.parse(window[area].getItem('mafia')); } catch { return null; } },
  set(v) { for (const a of ['sessionStorage', 'localStorage']) try { window[a].setItem('mafia', JSON.stringify(v)); } catch {} },
  clear() { for (const a of ['sessionStorage', 'localStorage']) try { window[a].removeItem('mafia'); } catch {} },
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3000);
}

function send(event, data = {}, done) {
  if (!socket.connected) return toast('Serverlə əlaqə yoxdur.');
  socket.emit(event, data, (res) => {
    if (!res.ok) toast(res.error);
    done?.(res);
  });
}

function enter(res) {
  if (!res.ok) return;
  store.set({ code: res.code, token: res.token });
  history.replaceState(null, '', location.pathname);
}

function goHome() {
  state = prev = null;
  closeReveal();
  $('home').classList.remove('hidden');
  $('game').classList.add('hidden');
  $('win').classList.add('hidden');
  $('leaveBtn').classList.add('hidden');
  document.body.dataset.sky = 'night';
  $('resumeBtn').classList.toggle('hidden', !store.get('localStorage'));
}

socket.on('connect', () => {
  $('offline').classList.add('hidden');
  const s = store.get('sessionStorage');
  if (s) socket.emit('resume', s, (res) => { if (!res.ok) { store.clear(); goHome(); toast(res.error); } });
});
socket.on('disconnect', () => $('offline').classList.remove('hidden'));
socket.on('replaced', () => {
  try { sessionStorage.removeItem('mafia'); } catch {}
  goHome();
  toast('Bu oyunçu başqa pəncərədə açıldı.');
});
socket.on('state', (s) => {
  prev = state;
  state = s;
  endsAt = s.timeLeft === null ? null : Date.now() + s.timeLeft;
  if (!prev || prev.phase !== s.phase || prev.round !== s.round) phaseTotal = s.timeLeft || 0;
  effects();
  render();
});

function effects() {
  const s = state;
  if (!prev) return;
  if (!prev.me.role && s.me.role) { roleHidden = false; setTimeout(showReveal, 1900); }
  if (s.phase === 'lobby' && s.players.length > prev.players.length) Sound.play('join');
  const died = s.players.some((p) => !p.alive && prev.players.find((x) => x.id === p.id)?.alive);
  if (died) Sound.play('death');
  if (s.phase !== prev.phase) {
    if (s.phase === 'ended') { winClosed = false; setTimeout(() => Sound.play('win'), died ? 900 : 0); return; }
    const sound = { night: 'night', day: 'day', vote: 'vote' }[s.phase];
    if (sound) setTimeout(() => Sound.play(sound), died ? 900 : 0);
    if (s.phase === 'night' || s.phase === 'day') flash(s.phase === 'night' ? '🌙 Gecə düşdü' : '☀️ Səhər açıldı');
  } else if (s.chat.length && s.chat.at(-1).n !== prev.chat.at(-1)?.n && s.chat.at(-1).from !== myName()) {
    Sound.play('message');
  }
}

// Oyun başlayanda rol kartı çevrilərək açılır
function showReveal() {
  if (!state?.me.role) return;
  const r = ROLES[state.me.role];
  $('revealIcon').textContent = r.icon;
  $('revealName').textContent = r.name;
  $('revealText').textContent = r.text;
  $('reveal').dataset.role = state.me.role;
  $('reveal').classList.remove('hidden');
  clearTimeout(revealTimer);
  revealTimer = setTimeout(closeReveal, 6000);
}
function closeReveal() { clearTimeout(revealTimer); $('reveal').classList.add('hidden'); }

function flash(text) {
  const f = $('flash');
  f.textContent = text;
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
}

const myName = () => state.players.find((p) => p.id === state.me.id)?.name;

function render() {
  const s = state;
  const me = s.me;
  const isHost = s.hostId === me.id;
  $('home').classList.add('hidden');
  $('game').classList.remove('hidden');
  $('leaveBtn').classList.remove('hidden');
  document.body.dataset.sky = s.phase === 'day' || s.phase === 'vote' ? 'day' : 'night';
  $('roomCode').textContent = s.code;
  $('phaseName').textContent = PHASES[s.phase] + (s.round && s.phase !== 'ended' ? ` · ${s.round}` : '');
  tick();

  $('announce').classList.toggle('hidden', !s.announcement);
  $('announce').textContent = s.announcement || '';

  renderRole();
  renderPrompt(isHost);
  renderPlayers();
  renderReactions();
  renderVoteResult();
  renderChat();
  renderHistory();
  renderWin(isHost);
}

function renderRole() {
  const box = $('roleCard');
  const role = state.me.role;
  box.classList.toggle('hidden', !role);
  if (!role) return;
  const r = ROLES[role];
  box.className = `role ${roleHidden ? 'covered' : role}`;
  box.replaceChildren(
    el('div', 'role-icon', roleHidden ? '🂠' : r.icon),
    el('div', 'role-info'),
  );
  const info = box.lastChild;
  info.append(
    el('div', 'muted', roleHidden ? 'Rolunuz gizlədilib' : 'Sizin gizli rolunuz'),
    el('strong', '', roleHidden ? '• • • • •' : r.name),
    el('div', '', roleHidden ? 'Göstərmək üçün toxunun.' : `${r.text} (Gizlətmək üçün toxunun.)`),
  );
}

function button(text, cls, onClick) {
  const b = el('button', cls, text);
  b.onclick = () => { Sound.play('click'); onClick(); };
  return b;
}

function renderPrompt(isHost) {
  const s = state;
  const me = s.me;
  const box = $('prompt');
  const items = [];
  const say = (t, cls = '') => items.push(el('p', cls, t));

  if (s.phase === 'lobby') {
    const n = s.players.length;
    const online = s.players.filter((p) => p.connected).length;
    say(`Oyunçular: ${n}/${s.max}`, 'big');
    const meter = el('div', 'meter');
    const fill = el('i');
    fill.style.width = `${(n / s.max) * 100}%`;
    meter.append(fill);
    items.push(meter);
    const total = Math.max(s.min, n);
    const chips = el('div', 'chips');
    for (const t of [`🔪 ${s.mafiaTotal} Mafiya`, '🕵️ 1 Komissar', '💉 1 Həkim', `🏙️ ${total - s.mafiaTotal - 2} Sakin`]) chips.append(el('span', 'chip', t));
    items.push(chips, el('div', 'muted', 'Avatarınızı seçin:'), avatarPicker());
    if (isHost) {
      const b = button('Oyunu başlat', 'primary', () => send('start'));
      b.disabled = !(n >= s.min && online === n);
      items.push(b);
      if (b.disabled) say(`Ən azı ${s.min} oyunçu qoşulu olanda başlada bilərsiniz (maksimum ${s.max}).`, 'muted');
    } else {
      say(n < s.min ? 'Digər oyunçular gözlənilir…' : 'Otaq sahibinin oyunu başlatması gözlənilir…', 'muted');
    }
  } else if (!me.alive && s.phase !== 'ended') {
    say('Siz oyundan çıxmısınız. İzləyə bilərsiniz, amma səs verə və yaza bilməzsiniz.', 'muted');
  } else if (s.phase === 'night') {
    if (!me.action) say('Gözlərinizi yumun… Şəhər yatır.', 'big');
    else if (me.action.chosen) say('Seçiminiz qəbul edildi. Səhəri gözləyin.', 'big');
    else say({ mafia: 'Qurbanı seçin', komissar: 'Kimi yoxlayırsınız?', hekim: 'Kimi xilas edirsiniz?' }[me.role], 'big');
  } else if (s.phase === 'day') {
    const alive = s.players.filter((p) => p.alive);
    say('Müzakirə edin: Mafiya kimdir?', 'big');
    const ready = s.players.find((p) => p.id === me.id).ready;
    const b = button(`Səsverməyə hazıram (${alive.filter((p) => p.ready).length}/${alive.length})`, 'primary', () => send('ready'));
    b.disabled = ready;
    items.push(b);
  } else if (s.phase === 'vote') {
    say(me.vote ? 'Səsiniz qəbul edildi. Digərləri gözlənilir…' : 'Kimi oyundan çıxaraq?', 'big');
    if (!me.vote) items.push(button('Heç kimə səs vermirəm', 'ghost', () => send('vote', { target: 'skip' })));
  } else {
    say(s.winner === 'town' ? 'Şəhər qalib gəldi!' : 'Mafiya qalib gəldi!', 'big');
    items.push(button('Nəticəyə bax', '', () => { winClosed = false; renderWin(isHost); }));
    if (!isHost) say('Yeni oyunu otaq sahibi başlada bilər.', 'muted');
  }

  if (me.checks.length) {
    const list = el('div', 'checks');
    list.append(el('div', 'muted', 'Yoxlama nəticələriniz (yalnız siz görürsünüz):'));
    for (const c of me.checks) list.append(el('div', c.mafia ? 'bad' : 'good', `${ord(c.round)} gecə: ${c.name} — ${c.mafia ? 'MAFİYADIR!' : 'Mafiya deyil'}`));
    items.push(list);
  }
  if (isHost && !['lobby', 'ended'].includes(s.phase)) {
    items.push(button('Otağı yenidən başlat', 'ghost small', () => { if (confirm('Cari oyun dayandırılsın?')) send('restart'); }));
  }
  box.replaceChildren(...items);
}

const EMOJIS = ['😂', '🤔', '👀', '😱', '👏', '🔪'];
function renderReactions() {
  const s = state;
  const can = s.phase !== 'night' && (s.me.alive || s.phase === 'ended');
  $('reactions').classList.toggle('hidden', !can);
  if ($('reactions').childElementCount) return;
  for (const emoji of EMOJIS) {
    const b = el('button', 'emoji', emoji);
    b.onclick = () => send('react', { emoji });
    $('reactions').append(b);
  }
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

// Geniş ekranda həmişə, telefonda 8 nəfərə qədər dairəvi masa; çoxdursa şəbəkə
function seatAtTable(cards) {
  const box = $('players');
  const wide = box.clientWidth >= 640;
  const table = wide || cards.length <= 8;
  box.classList.toggle('table', table);
  if (!table) return cards;
  const mine = Math.max(0, state.players.findIndex((p) => p.id === state.me.id));
  cards.forEach((card, i) => {
    const angle = Math.PI / 2 + (2 * Math.PI * (i - mine)) / cards.length; // siz həmişə aşağıdasınız
    card.style.left = `calc(50% + ${Math.cos(angle).toFixed(4)} * (50% - var(--seat) / 2))`;
    card.style.top = `calc(50% + ${Math.sin(angle).toFixed(4)} * (50% - 80px))`;
  });
  const center = el('div', 'felt');
  const alive = state.players.filter((p) => p.alive).length;
  center.append(
    el('div', 'felt-icon', { lobby: '🎩', night: '🌙', day: '☀️', vote: '🗳️', ended: '🏆' }[state.phase]),
    el('div', 'muted', state.phase === 'lobby' ? `${state.players.length}/${state.max}` : `Sağ: ${alive}`),
  );
  return [center, ...cards];
}
window.addEventListener('resize', () => { if (state) renderPlayers(); });

function avatarPicker() {
  const s = state;
  const wrap = el('div', 'picker');
  const taken = new Set(s.players.filter((p) => p.id !== s.me.id).map((p) => p.avatar));
  const current = s.players.find((p) => p.id === s.me.id).avatar;
  for (let i = 0; i < s.max; i++) {
    const b = el('button', `pick${i === current ? ' on' : ''}`);
    b.innerHTML = avatarSVG(i);
    b.setAttribute('aria-label', `Avatar ${i + 1}`);
    b.disabled = taken.has(i);
    b.onclick = () => send('avatar', { avatar: i });
    wrap.append(b);
  }
  return wrap;
}

function renderPlayers() {
  const s = state;
  const me = s.me;
  const cards = s.players.map((p) => {
    const card = el('div', `player${p.alive ? '' : ' dead'}${p.id === me.id ? ' me' : ''}`);
    card.dataset.id = p.id;
    const before = prev?.players.find((x) => x.id === p.id);
    if (!before) card.classList.add('enter');
    const av = el('div', 'avatar');
    av.innerHTML = avatarSVG(p.avatar); // yalnız server tərəfindən verilən rəqəmdən qurulur
    av.append(el('span', `dot ${p.connected ? 'on' : 'off'}`));
    if (!p.alive) card.append(el('div', `stamp${before?.alive ? ' new' : ''}`, p.left ? 'ÇIXDI' : 'ÖLDÜ'));
    card.append(av, el('div', 'pname', p.name + (p.id === s.hostId ? ' 👑' : '')));
    card.append(el('div', 'status', p.left ? 'Oyundan çıxıb' : p.connected ? (p.id === me.id ? 'Siz' : 'Onlayn') : 'Bağlantı kəsilib'));
    if (p.role && (!p.alive || s.phase === 'ended' || (p.id === me.id && !roleHidden))) card.append(el('div', 'tag', ROLES[p.role].name));
    if (p.voted) card.append(el('div', 'badge', 'Səs verdi'));
    if (p.ready) card.append(el('div', 'badge', 'Hazırdır'));

    if (s.phase === 'night' && me.action && p.alive) {
      const picks = me.action.team.filter((t) => t.target === p.id).map((t) => t.by);
      if (picks.length) card.append(el('div', 'badge', `🔪 ${picks.join(', ')}`));
      if (me.action.chosen === p.id) card.classList.add('chosen');
      else if (!me.action.chosen && !me.action.blocked.includes(p.id)) {
        const label = { mafia: 'Seç', komissar: 'Yoxla', hekim: 'Xilas et' }[me.role];
        card.append(button(label, 'act', () => send('night', { target: p.id })));
      }
    }
    if (s.phase === 'vote' && me.alive) {
      if (me.vote === p.id) card.classList.add('chosen');
      else if (!me.vote && p.alive && p.id !== me.id) card.append(button('Səs ver', 'act', () => send('vote', { target: p.id })));
    }
    return card;
  });
  // Boş yerlər yalnız minimum saya qədər göstərilir
  for (let i = s.players.length; s.phase === 'lobby' && i < s.min; i++) {
    const card = el('div', 'player empty');
    card.append(el('div', 'avatar', '?'), el('div', 'pname', 'Boş yer'));
    cards.push(card);
  }
  $('players').replaceChildren(...seatAtTable(cards));
}

function renderVoteResult() {
  const v = state.lastVote;
  const box = $('voteResult');
  box.classList.toggle('hidden', !v);
  if (!v) return;
  const nodes = [el('h3', '', `${ord(v.round)} günün səsvermə nəticəsi`)];
  for (const c of v.counts) {
    const row = el('div', 'bar');
    const fill = el('i');
    fill.style.width = `${(c.count / v.rows.length) * 100}%`;
    row.append(fill, el('span', '', `${c.name}: ${c.count} səs`));
    nodes.push(row);
  }
  nodes.push(el('div', 'muted', v.rows.map((r) => `${r.voter} → ${r.target}`).join(' · ')));
  nodes.push(el('p', '', v.eliminated ? `Çıxarıldı: ${v.eliminated.name} (${ROLES[v.eliminated.role].name})` : 'Heç kim çıxarılmadı.'));
  box.replaceChildren(...nodes);
}

function renderChat() {
  const s = state;
  const log = $('chatLog');
  log.replaceChildren(...s.chat.map((m) => {
    const row = el('div', 'msg');
    row.append(el('b', '', `${m.from}: `), document.createTextNode(m.text));
    return row;
  }));
  log.scrollTop = log.scrollHeight;
  const can = s.phase !== 'night' && (s.me.alive || s.phase === 'ended');
  $('chatInput').disabled = !can;
  $('chatInput').placeholder = can ? 'Mesaj yazın…' : s.phase === 'night' ? 'Gecə danışmaq olmaz' : 'Siz oyundan çıxmısınız';
}

function renderHistory() {
  const log = $('history');
  log.replaceChildren(...state.history.map((h) => el('div', `h ${h.type}`, h.text)));
  log.scrollTop = log.scrollHeight;
  const m = state.matches.map((g) => el('div', 'muted', `Oyun ${g.no}: ${g.winner === 'town' ? 'Şəhər' : 'Mafiya'} qalib (${g.rounds} gecə, Mafiya: ${g.mafia})`));
  $('matches').replaceChildren(...m);
}

function renderWin(isHost) {
  const s = state;
  const show = s.phase === 'ended' && !winClosed;
  $('win').classList.toggle('hidden', !show);
  if (!show) return;
  const town = s.winner === 'town';
  $('win').dataset.winner = s.winner;
  $('winTitle').textContent = town ? 'ŞƏHƏR QALİB GƏLDİ!' : 'MAFİYA QALİB GƏLDİ!';
  const mine = (s.me.role === 'mafia') !== town;
  $('winSub').textContent = mine ? 'Təbriklər, siz qazandınız!' : 'Bu dəfə uduzdunuz.';
  $('winRoles').replaceChildren(...s.players.map((p) => el('li', '', `${p.name} — ${ROLES[p.role]?.name ?? ''}`)));
  $('winLog').replaceChildren(...s.secretLog.map((t) => el('div', '', t)));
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

function tick() {
  const left = state && endsAt !== null && phaseTotal ? Math.max(0, (endsAt - Date.now()) / phaseTotal) : 0;
  $('timebar').style.width = `${Math.min(1, left) * 100}%`;
  if (!state || endsAt === null) { $('timer').textContent = ''; return; }
  const sec = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  $('timer').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
setInterval(tick, 500);

async function copy(text, ok) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = el('textarea');
    t.value = text;
    document.body.append(t);
    t.select();
    const done = document.execCommand('copy');
    t.remove();
    if (!done) return toast(text);
  }
  toast(ok);
}

document.addEventListener('pointerdown', () => Sound.unlock());
document.addEventListener('keydown', () => Sound.unlock());
$('createBtn').onclick = () => {
  const license = $('license').value.trim();
  send('create', { name: $('name').value, license }, (res) => {
    if (res.ok && license) try { localStorage.setItem('license', license); } catch {}
    enter(res);
  });
};
fetch('/config').then((r) => r.json()).then((c) => {
  $('subBox').classList.toggle('hidden', !c.paid);
  $('subContact').textContent = c.contact;
  try { $('license').value = localStorage.getItem('license') || ''; } catch {}
}).catch(() => {});
$('joinBtn').onclick = () => {
  if (!/^\d{6}$/.test($('code').value)) return toast('6 rəqəmli kodu daxil edin.');
  send('join', { name: $('name').value, code: $('code').value }, enter);
};
$('code').oninput = () => { $('code').value = $('code').value.replace(/\D/g, ''); };
$('code').onkeydown = (e) => { if (e.key === 'Enter') $('joinBtn').click(); };
$('resumeBtn').onclick = () => {
  const s = store.get('localStorage');
  if (s) send('resume', s, (res) => { if (res.ok) store.set(s); else { store.clear(); goHome(); } });
};
$('reveal').onclick = closeReveal;
$('roleCard').onclick = () => { roleHidden = !roleHidden; renderRole(); renderPlayers(); };
$('copyCode').onclick = () => copy(state.code, 'Kod kopyalandı!');
$('copyLink').onclick = () => copy(`${location.origin}/?otaq=${state.code}`, 'Dəvət linki kopyalandı!');
$('leaveBtn').onclick = () => {
  if (!confirm('Otaqdan çıxmaq istəyirsiniz?')) return;
  send('leave', {}, (res) => { if (res.ok) { store.clear(); goHome(); } });
};
$('restartBtn').onclick = () => send('restart');
$('closeWin').onclick = () => { winClosed = true; $('win').classList.add('hidden'); };
$('soundBtn').textContent = Sound.muted ? '🔇' : '🔊';
$('soundBtn').onclick = () => { Sound.unlock(); $('soundBtn').textContent = Sound.toggle() ? '🔇' : '🔊'; };
$('chatForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('chatInput').value.trim();
  if (text) send('chat', { text }, (res) => { if (res.ok) $('chatInput').value = ''; });
};

const invite = new URLSearchParams(location.search).get('otaq');
if (invite) $('code').value = invite.replace(/\D/g, '').slice(0, 6);
$('resumeBtn').classList.toggle('hidden', !store.get('localStorage') || !!store.get('sessionStorage'));
