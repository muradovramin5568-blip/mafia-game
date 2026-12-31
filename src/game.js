'use strict';
// Bütün oyun qaydaları yalnız burada (serverdə) icra olunur.
const crypto = require('crypto');

const MIN = 5;
const MAX = 12;
// 5–6 oyunçu: 1 Mafiya, 7–9: 2 Mafiya, 10–12: 3 Mafiya
const mafiaCount = (n) => (n >= 10 ? 3 : n >= 7 ? 2 : 1);
const rolesFor = (n) => [
  ...Array(mafiaCount(n)).fill('mafia'), 'komissar', 'hekim',
  ...Array(n - mafiaCount(n) - 2).fill('sakin'),
];
const ROLE_NAMES = { mafia: 'Mafiya', komissar: 'Komissar', hekim: 'Həkim', sakin: 'Sakin' };
const ACTION_ROLES = ['mafia', 'komissar', 'hekim'];
const DEFAULT_TIMES = { nightMin: 8000, night: 60000, day: 180000, vote: 60000, lobbyGrace: 300000, hostGrace: 30000 };
// Azərbaycan dilində sıra şəkilçisi: 1-ci, 3-cü, 6-cı, 9-cu
const ord = (n) => `${n}-${n % 10 === 0 ? 'cu' : ['', 'ci', 'ci', 'cü', 'cü', 'ci', 'cı', 'ci', 'ci', 'cu'][n % 10]}`;

const REACTIONS = ['😂', '🤔', '👀', '😱', '👏', '🔪'];

class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

class Room {
  constructor(code, onChange, times = {}) {
    this.code = code;
    this.onChange = onChange;
    this.times = { ...DEFAULT_TIMES, ...times };
    this.players = [];
    this.hostId = null;
    this.matches = [];       // əvvəlki oyunların nəticələri
    this.chat = [];
    this.seq = 0;
    this.timers = new Set();
    this.resetState();
  }

  resetState() {
    this.clearTimers();
    this.phase = 'lobby';
    this.round = 0;
    this.deadline = null;
    this.history = [];
    this.secretLog = [];     // yalnız oyun bitəndə açılır
    this.actions = {};
    this.mafiaPicks = new Map();
    this.votes = new Map();
    this.ready = new Set();
    this.checks = [];
    this.lastSaved = null;
    this.lastVote = null;
    this.winner = null;
    this.announcement = null;
  }

  clearTimers() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); }
  later(ms, fn) {
    const t = setTimeout(() => { this.timers.delete(t); fn(); this.onChange(this); }, ms);
    this.timers.add(t);
  }

  player(id) { return this.players.find((p) => p.id === id); }
  alive() { return this.players.filter((p) => p.alive); }
  log(text, type = 'info') { this.history.push({ n: ++this.seq, round: this.round, type, text }); }

  addPlayer(name) {
    if (this.phase !== 'lobby') fail('Bu otaqda oyun artıq gedir.');
    if (this.players.length >= MAX) fail(`Otaq doludur (${MAX}/${MAX}).`);
    const key = name.toLocaleLowerCase('az');
    if (this.players.some((p) => p.name.toLocaleLowerCase('az') === key)) fail('Bu ad otaqda artıq var.');
    const used = new Set(this.players.map((p) => p.avatar));
    const free = [...Array(MAX).keys()].filter((i) => !used.has(i));
    const p = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(24).toString('hex'),
      name,
      avatar: free[crypto.randomInt(free.length)],
      connected: true,
      socketId: null,
      alive: true,
      role: null,
      graceTimer: null,
    };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.log(`${p.name} otağa qoşuldu.`);
    return p;
  }

  setAvatar(p, i) {
    if (this.phase !== 'lobby') fail('Avatar yalnız oyundan əvvəl dəyişdirilir.');
    if (!Number.isInteger(i) || i < 0 || i >= MAX) fail('Yanlış avatar.');
    if (this.players.some((x) => x !== p && x.avatar === i)) fail('Bu avatar artıq seçilib.');
    p.avatar = i;
  }

  // Reaksiyalar yaddaşda saxlanmır. Gecə qadağandır ki, rol barədə işarə verilməsin.
  react(p, emoji) {
    if (!REACTIONS.includes(emoji)) fail('Yanlış reaksiya.');
    if (this.phase === 'night' || (!p.alive && this.phase !== 'ended')) fail('Hazırda reaksiya göndərmək olmaz.');
    const now = Date.now();
    if (now - (p.lastReaction || 0) < 800) fail('Bir az gözləyin.');
    p.lastReaction = now;
  }

  connect(p, socketId) {
    clearTimeout(p.graceTimer);
    clearTimeout(p.hostTimer);
    p.socketId = socketId;
    p.connected = true;
    p.goneSince = null;
    this.passHost();
  }

  disconnect(p) {
    p.connected = false;
    p.socketId = null;
    p.goneSince = Date.now();
    // Telefonda tətbiq dəyişəndə sahiblik dərhal itməsin.
    p.hostTimer = setTimeout(() => { this.passHost(); this.onChange(this); }, this.times.hostGrace);
    if (this.phase === 'lobby') {
      p.graceTimer = setTimeout(() => { this.remove(p); this.onChange(this); }, this.times.lobbyGrace);
    }
  }

  passHost(now = false) {
    const host = this.player(this.hostId);
    if (host?.connected) return;
    if (!now && host?.goneSince && Date.now() - host.goneSince < this.times.hostGrace - 5) return;
    const next = this.players.find((p) => p.connected);
    if (next) this.hostId = next.id;
  }

  remove(p) {
    clearTimeout(p.graceTimer);
    this.players = this.players.filter((x) => x !== p);
    if (this.hostId === p.id) { this.hostId = null; this.passHost(true); this.hostId ??= this.players[0]?.id ?? null; }
    this.log(`${p.name} otaqdan çıxdı.`);
  }

  // Oyunçu "Otaqdan çıx" düyməsini basdıqda
  leave(p) {
    const running = !['lobby', 'ended'].includes(this.phase);
    const wasAlive = p.alive;
    if (running && wasAlive) {
      p.alive = false;
      this.log(`${p.name} oyunu tərk etdi. Rolu: ${ROLE_NAMES[p.role]}.`, 'death');
      this.secretLog.push(`${p.name} (${ROLE_NAMES[p.role]}) oyunu tərk etdi.`);
    }
    // Rol açıqlamasının tarixçədə qalması üçün oyunçu siyahıdan silinmir, "çıxdı" kimi işarələnir.
    if (running) {
      p.left = true;
      p.connected = false;
      p.socketId = null;
      p.token = null;
      this.votes.delete(p.id);
      for (const [voter, target] of this.votes) if (target === p.id) this.votes.delete(voter);
      this.ready.delete(p.id);
      for (const r of ACTION_ROLES) if (this.actions[r] === p.id) delete this.actions[r];
      if (p.role && this.actions[p.role] && wasAlive && p.role !== 'mafia') delete this.actions[p.role];
      this.mafiaPicks.delete(p.id);
      for (const [by, target] of this.mafiaPicks) if (target === p.id) this.mafiaPicks.delete(by);
      this.passHost(true);
      if (!this.checkWin()) this.advanceIfComplete();
    } else {
      this.remove(p);
    }
  }

  start(p) {
    if (p.id !== this.hostId) fail('Oyunu yalnız otaq sahibi başlada bilər.');
    if (this.phase !== 'lobby') fail('Oyun artıq başlayıb.');
    if (this.players.length < MIN || !this.players.every((x) => x.connected)) {
      fail(`Ən azı ${MIN} oyunçu olmalı və hamısı qoşulu olmalıdır.`);
    }
    const roles = rolesFor(this.players.length);
    for (let i = roles.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [roles[i], roles[j]] = [roles[j], roles[i]];
    }
    this.resetState();
    this.chat = [];
    this.players.forEach((x, i) => { x.role = roles[i]; x.alive = true; x.left = false; });
    this.log('Oyun başladı. Rollar gizli şəkildə paylandı.', 'phase');
    this.startNight();
  }

  restart(p) {
    if (p.id !== this.hostId) fail('Otağı yalnız sahibi yenidən başlada bilər.');
    const gone = this.players.filter((x) => x.left || !x.connected);
    this.resetState();
    this.chat = [];
    this.players = this.players.filter((x) => !gone.includes(x));
    for (const x of gone) clearTimeout(x.graceTimer);
    for (const x of this.players) { x.role = null; x.alive = true; }
    this.log('Otaq yenidən başladıldı.', 'phase');
  }

  startNight() {
    this.clearTimers();
    this.phase = 'night';
    this.round += 1;
    this.actions = {};
    this.mafiaPicks = new Map();
    this.minNightPassed = false;
    this.deadline = Date.now() + this.times.night;
    this.log(`${ord(this.round)} gecə. Şəhər yatır...`, 'phase');
    // Minimum müddət: gecənin sürəti hansı rolun sağ olduğunu ələ verməsin.
    this.later(this.times.nightMin + crypto.randomInt(Math.ceil(this.times.nightMin / 2) + 1), () => {
      this.minNightPassed = true;
      this.advanceIfComplete();
    });
    this.later(this.times.night, () => this.resolveNight());
  }

  nightAction(p, targetId) {
    if (this.phase !== 'night') fail('Hazırda gecə deyil.');
    if (!p.alive || !ACTION_ROLES.includes(p.role)) fail('Sizin gecə hərəkətiniz yoxdur.');
    const acted = p.role === 'mafia' ? this.mafiaPicks.has(p.id) : this.actions[p.role];
    if (acted) fail('Seçiminizi artıq etmisiniz.');
    const t = this.player(targetId);
    if (!t || !t.alive) fail('Yanlış seçim.');
    if (p.role === 'mafia' && t.role === 'mafia') fail('Mafiya üzvünü seçə bilməzsiniz.');
    if (p.role === 'komissar' && t.id === p.id) fail('Özünüzü seçə bilməzsiniz.');
    if (p.role === 'hekim' && t.id === this.lastSaved) fail('Eyni oyunçunu ardıcıl iki gecə xilas edə bilməzsiniz.');
    if (p.role === 'mafia') this.mafiaPicks.set(p.id, t.id);
    else this.actions[p.role] = t.id;
    if (p.role === 'komissar') this.checks.push({ round: this.round, targetId: t.id, name: t.name, mafia: t.role === 'mafia' });
    this.advanceIfComplete();
  }

  // Bir neçə Mafiya varsa, ən çox səs alan hədəf; bərabərlikdə təsadüfi
  mafiaTarget() {
    const tally = new Map();
    for (const [by, t] of this.mafiaPicks) if (this.player(by)?.alive) tally.set(t, (tally.get(t) || 0) + 1);
    if (!tally.size) return undefined;
    const max = Math.max(...tally.values());
    const top = [...tally.keys()].filter((id) => tally.get(id) === max);
    return top[crypto.randomInt(top.length)];
  }

  resolveNight() {
    if (this.phase !== 'night') return;
    const { komissar, hekim } = this.actions;
    const mafia = this.mafiaTarget();
    const name = (id) => this.player(id)?.name ?? '—';
    this.secretLog.push(`${ord(this.round)} gecə: Mafiya → ${name(mafia)}, Komissar → ${name(komissar)}, Həkim → ${name(hekim)}.`);
    this.lastSaved = hekim ?? null;
    const victim = mafia && mafia !== hekim ? this.player(mafia) : null;
    if (victim && victim.alive) {
      victim.alive = false;
      this.announcement = `Gecə ${victim.name} öldürüldü. Rolu: ${ROLE_NAMES[victim.role]}.`;
      this.log(this.announcement, 'death');
    } else {
      this.announcement = 'Bu gecə heç kim ölmədi.';
      this.log(this.announcement, 'safe');
    }
    if (!this.checkWin()) this.startDay();
  }

  startDay() {
    this.clearTimers();
    this.phase = 'day';
    this.ready = new Set();
    this.deadline = Date.now() + this.times.day;
    this.log(`${ord(this.round)} gün. Müzakirə başlayır.`, 'phase');
    this.later(this.times.day, () => this.startVote());
  }

  readyToVote(p) {
    if (this.phase !== 'day' || !p.alive) fail('Hazırda bu mümkün deyil.');
    this.ready.add(p.id);
    this.advanceIfComplete();
  }

  startVote() {
    if (this.phase !== 'day') return;
    this.clearTimers();
    this.phase = 'vote';
    this.votes = new Map();
    this.deadline = Date.now() + this.times.vote;
    this.log('Səsvermə başladı.', 'phase');
    this.later(this.times.vote, () => this.resolveVote());
  }

  vote(p, targetId) {
    if (this.phase !== 'vote' || !p.alive) fail('Hazırda səs verə bilməzsiniz.');
    if (this.votes.has(p.id)) fail('Siz artıq səs vermisiniz.');
    if (targetId !== 'skip') {
      const t = this.player(targetId);
      if (!t || !t.alive || t.id === p.id) fail('Yanlış seçim.');
    }
    this.votes.set(p.id, targetId);
    this.advanceIfComplete();
  }

  resolveVote() {
    if (this.phase !== 'vote') return;
    const tally = new Map();
    for (const t of this.votes.values()) tally.set(t, (tally.get(t) || 0) + 1);
    const max = Math.max(0, ...tally.values());
    const top = [...tally.entries()].filter(([, c]) => c === max).map(([id]) => id);
    const out = top.length === 1 && top[0] !== 'skip' ? this.player(top[0]) : null;
    const name = (id) => (id === 'skip' ? 'Heç kim' : this.player(id)?.name ?? '—');
    const rows = this.alive().map((v) => ({
      voter: v.name,
      target: this.votes.has(v.id) ? name(this.votes.get(v.id)) : 'səs vermədi',
    }));
    const counts = [...tally.entries()].map(([id, c]) => ({ name: name(id), count: c })).sort((a, b) => b.count - a.count);
    this.lastVote = { round: this.round, rows, counts, eliminated: out ? { name: out.name, role: out.role } : null };
    this.log(`Səslər: ${rows.map((r) => `${r.voter} → ${r.target}`).join(', ')}.`, 'vote');
    if (out) {
      out.alive = false;
      this.announcement = `Səsvermə ilə ${out.name} oyundan çıxarıldı. Rolu: ${ROLE_NAMES[out.role]}.`;
      this.log(this.announcement, 'death');
    } else {
      this.announcement = 'Səslər bölündü. Heç kim oyundan çıxarılmadı.';
      this.log(this.announcement, 'safe');
    }
    if (!this.checkWin()) this.startNight();
  }

  advanceIfComplete() {
    const alive = this.alive();
    if (this.phase === 'night') {
      const done = alive.filter((p) => ACTION_ROLES.includes(p.role))
        .every((p) => (p.role === 'mafia' ? this.mafiaPicks.has(p.id) : this.actions[p.role]));
      if (done && this.minNightPassed) this.resolveNight();
    } else if (this.phase === 'day') {
      if (alive.every((p) => this.ready.has(p.id))) this.startVote();
    } else if (this.phase === 'vote') {
      if (alive.every((p) => this.votes.has(p.id))) this.resolveVote();
    }
  }

  checkWin() {
    if (['lobby', 'ended'].includes(this.phase)) return true;
    const alive = this.alive();
    const mafia = alive.filter((p) => p.role === 'mafia').length;
    if (mafia > 0 && mafia < alive.length - mafia) return false;
    this.clearTimers();
    this.phase = 'ended';
    this.deadline = null;
    this.winner = mafia === 0 ? 'town' : 'mafia';
    const text = this.winner === 'town' ? 'Şəhər qalib gəldi!' : 'Mafiya qalib gəldi!';
    this.log(text, 'win');
    this.matches.push({
      no: this.matches.length + 1,
      winner: this.winner,
      rounds: this.round,
      mafia: this.players.filter((p) => p.role === 'mafia').map((p) => p.name).join(', '),
    });
    return true;
  }

  say(p, text) {
    if (!['lobby', 'day', 'vote', 'ended'].includes(this.phase)) fail('Gecə danışmaq olmaz.');
    if (!p.alive && this.phase !== 'ended') fail('Oyundan çıxan oyunçu yaza bilməz.');
    this.chat.push({ n: ++this.seq, from: p.name, avatar: p.avatar, text });
    if (this.chat.length > 100) this.chat.shift();
  }

  // Hər oyunçuya YALNIZ görməli olduğu məlumat göndərilir.
  viewFor(me) {
    const ended = this.phase === 'ended';
    const isMafia = me.role === 'mafia';
    let action = null;
    if (me.alive && this.phase === 'night' && ACTION_ROLES.includes(me.role)) {
      action = {
        chosen: (isMafia ? this.mafiaPicks.get(me.id) : this.actions[me.role]) ?? null,
        blocked: isMafia ? this.players.filter((p) => p.role === 'mafia').map((p) => p.id)
          : [me.role === 'hekim' ? this.lastSaved : me.id],
        // Yoldaşların seçimi yalnız Mafiyaya göndərilir
        team: isMafia ? [...this.mafiaPicks].map(([by, t]) => ({ by: this.player(by)?.name, target: t })) : [],
      };
    }
    return {
      code: this.code,
      phase: this.phase,
      round: this.round,
      timeLeft: this.deadline ? Math.max(0, this.deadline - Date.now()) : null,
      hostId: this.hostId,
      min: MIN,
      max: MAX,
      mafiaTotal: mafiaCount(Math.max(MIN, this.players.length)),
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        left: !!p.left,
        alive: p.alive,
        role: ended || !p.alive || p.id === me.id || (isMafia && p.role === 'mafia') ? p.role : null,
        voted: this.phase === 'vote' && this.votes.has(p.id),
        ready: this.phase === 'day' && this.ready.has(p.id),
      })),
      me: {
        id: me.id,
        role: me.role,
        alive: me.alive,
        action,
        vote: this.votes.get(me.id) ?? null,
        checks: me.role === 'komissar' ? this.checks : [],
      },
      announcement: this.announcement,
      lastVote: this.lastVote,
      winner: this.winner,
      history: this.history,
      secretLog: ended ? this.secretLog : [],
      matches: this.matches,
      chat: this.chat,
    };
  }
}

module.exports = { Room, GameError, MIN, MAX, rolesFor, REACTIONS };
