'use strict';
// Bütün oyun qaydaları yalnız burada (serverdə) icra olunur.
const crypto = require('crypto');
const { fail } = require('./errors');
const { clean } = require('./filter');
const { MIN, MAX, MAFIA_TEAM, ACTORS, rolesFor, teamOf } = require('./roles');

const MAX_SPECTATORS = 20;
const MAX_ROUNDS = 30;
const REACTIONS = ['😂', '🤔', '👀', '😱', '👏', '🔪'];
const DEFAULT_TIMES = {
  nightMin: 8000, night: 60000, result: 6000, confirm: 5000, botMin: 2000, botMax: 7000,
  lobbyGrace: 300000, hostGrace: 30000, restore: 45000,
};
const DEFAULT_SETTINGS = { preset: 'extended', day: 180, vote: 60, voteChange: false, tie: 'none', tournament: 0 };
const SETTING_VALUES = {
  preset: ['classic', 'extended'], day: [60, 120, 180, 300], vote: [30, 60, 90], voteChange: [true, false],
  tie: ['none', 'revote', 'random'], tournament: [0, 3, 5],
};
const BOT_NAMES = ['Elvin', 'Sevda', 'Murad', 'Aynur', 'Tofiq', 'Lalə', 'Vüsal', 'Nərmin', 'Emin', 'Zəhra', 'Kənan', 'Fidan'];
const pick = (list) => (list.length ? list[crypto.randomInt(list.length)] : undefined);
const newId = () => crypto.randomUUID();
const newToken = () => crypto.randomBytes(24).toString('hex');

class Room {
  constructor(code, { onChange = () => {}, onEnd = () => {}, times = {} } = {}) {
    this.code = code;
    this.onChange = onChange;
    this.onEnd = onEnd;
    // times.day / times.vote verilibsə (testlər), otaq ayarını əvəz edir
    this.times = { ...DEFAULT_TIMES, ...times };
    this.settings = { ...DEFAULT_SETTINGS };
    this.players = [];
    this.spectators = [];
    this.banned = [];
    this.hostId = null;
    this.license = null;
    this.matches = [];
    this.tournament = null;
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
    this.minNightAt = 0;
    this.history = [];
    this.secretLog = [];
    this.picks = new Map();   // gecə: playerId → [target, target2]
    this.votes = new Map();
    this.skip = new Set();    // "səsverməyə hazıram"
    this.lastSaved = null;
    this.lastGuarded = null;
    this.lastVote = null;
    this.candidates = null;   // təkrar səsvermə namizədləri
    this.shortened = false;
    this.winner = null;
    this.news = [];
  }

  // ---------- taymerlər ----------
  clearTimers() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); }
  later(ms, fn) {
    const t = setTimeout(() => { this.timers.delete(t); fn(); this.onChange(this); }, ms);
    this.timers.add(t);
  }
  destroy() {
    this.clearTimers();
    for (const p of [...this.players, ...this.spectators]) { clearTimeout(p.graceTimer); clearTimeout(p.hostTimer); }
  }
  // Cari mərhələnin taymerlərini qurur (bərpa zamanı da istifadə olunur)
  schedule() {
    this.clearTimers();
    if (!this.deadline) return;
    const left = Math.max(0, this.deadline - Date.now());
    const next = { night: 'resolveNight', day: 'startVote', vote: 'resolveVote', result: 'startNight' }[this.phase];
    if (!next) return;
    this.later(left, () => this[next]());
    if (this.phase === 'night') this.later(Math.max(0, this.minNightAt - Date.now()), () => this.advanceIfComplete());
    this.scheduleBots();
  }
  enter(phase, ms) {
    this.phase = phase;
    this.deadline = Date.now() + ms;
  }

  // ---------- oyunçular ----------
  player(id) { return this.players.find((p) => p.id === id); }
  member(id) { return this.player(id) || this.spectators.find((p) => p.id === id); }
  members() { return [...this.players, ...this.spectators]; }
  alive() { return this.players.filter((p) => p.alive); }
  isDeadOrWatching(p) { return p.spectator || (this.phase !== 'lobby' && !p.alive); }

  log(k, p = {}, type = 'info') {
    const entry = { n: ++this.seq, t: Date.now(), round: this.round, type, k, p };
    this.history.push(entry);
    if (this.history.length > 200) this.history.shift();
    if (type !== 'info' && type !== 'vote') this.pushChat({ ch: 'main', sys: true, k, p });
  }
  pushChat(msg) {
    this.chat.push({ n: ++this.seq, t: Date.now(), ...msg });
    if (this.chat.length > 200) this.chat.shift();
  }

  freeAvatar(wanted) {
    const used = new Set(this.players.map((p) => p.avatar));
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < MAX && !used.has(wanted)) return wanted;
    return pick([...Array(MAX).keys()].filter((i) => !used.has(i))) ?? 0;
  }

  uniqueName(name) {
    const taken = new Set(this.members().map((p) => p.name.toLocaleLowerCase('az')));
    return !taken.has(name.toLocaleLowerCase('az'));
  }

  addPlayer(name, { pid = null, avatar, bot = false, spectator = false } = {}) {
    if (pid && this.banned.includes(pid)) fail('err.kicked');
    if (!spectator) {
      if (this.phase !== 'lobby') fail('err.running');
      if (this.players.length >= MAX) fail('err.full', { max: MAX });
    } else if (this.spectators.length >= MAX_SPECTATORS) fail('err.specFull');
    if (!this.uniqueName(name)) fail('err.nameTaken');
    // Eyni profil bir otaqda iki dəfə statistikaya düşməsin
    if (pid && this.members().some((p) => p.pid === pid)) pid = null;
    const p = {
      id: newId(), token: bot ? null : newToken(), pid, name, bot, spectator,
      avatar: spectator ? (avatar ?? 0) : this.freeAvatar(avatar),
      socketId: null, connected: true, alive: !spectator, left: false, role: null,
      ready: bot, afk: false, missed: 0, goneSince: null, notes: [], chatTimes: [], lastText: '',
    };
    (spectator ? this.spectators : this.players).push(p);
    if (!this.hostId && !bot && !spectator) this.hostId = p.id;
    this.log(spectator ? 'log.watch' : 'log.join', { name: p.name });
    return p;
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
    if (p.spectator) {
      p.graceTimer = setTimeout(() => { this.remove(p); this.onChange(this); }, 60000);
      return;
    }
    p.hostTimer = setTimeout(() => { this.passHost(); this.onChange(this); }, this.times.hostGrace);
    if (this.phase === 'lobby') {
      p.ready = false;
      p.graceTimer = setTimeout(() => { this.remove(p); this.onChange(this); }, this.times.lobbyGrace);
    }
  }

  passHost(now = false) {
    const host = this.player(this.hostId);
    if (host?.connected) return;
    if (!now && host?.goneSince && Date.now() - host.goneSince < this.times.hostGrace - 5) return;
    const next = this.players.find((p) => p.connected && !p.bot);
    if (next) this.hostId = next.id;
  }

  remove(p) {
    clearTimeout(p.graceTimer);
    clearTimeout(p.hostTimer);
    if (p.spectator) { this.spectators = this.spectators.filter((x) => x !== p); return; }
    this.players = this.players.filter((x) => x !== p);
    if (this.hostId === p.id) {
      this.hostId = null;
      this.passHost(true);
      this.hostId ??= this.players.find((x) => !x.bot)?.id ?? null;
    }
    this.log('log.leave', { name: p.name });
  }

  leave(p) {
    if (p.spectator || this.phase === 'lobby' || this.phase === 'ended') { this.remove(p); return; }
    if (p.alive) {
      p.alive = false;
      this.log('log.quit', { name: p.name, role: p.role }, 'death');
    }
    // Rol tarixçədə qalsın deyə siyahıdan silinmir, "çıxdı" kimi işarələnir
    Object.assign(p, { left: true, connected: false, socketId: null, token: null });
    this.votes.delete(p.id);
    for (const [by, t] of this.votes) if (t === p.id) this.votes.delete(by);
    this.skip.delete(p.id);
    this.picks.delete(p.id);
    for (const [by, t] of this.picks) if (t.includes(p.id)) this.picks.delete(by);
    this.passHost(true);
    if (!this.checkWin()) this.advanceIfComplete();
  }

  requireHost(p) { if (p.id !== this.hostId) fail('err.hostOnly'); }

  kick(host, id) {
    this.requireHost(host);
    const t = this.member(id);
    if (!t || t === host) fail('err.target');
    if (!t.spectator && !['lobby', 'ended'].includes(this.phase)) fail('err.kickRunning');
    if (t.pid) this.banned.push(t.pid);
    this.remove(t);
    t.token = null;
    return t;
  }

  addBot(host) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    const name = pick(BOT_NAMES.map((n) => `🤖 ${n}`).filter((n) => this.uniqueName(n)));
    this.addPlayer(name, { bot: true });
  }
  removeBot(host) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    const bot = [...this.players].reverse().find((p) => p.bot);
    if (bot) this.remove(bot);
  }

  // İzləyici boş yer olanda oyunçu olur və əksinə
  sit(p) {
    if (this.phase !== 'lobby') fail('err.running');
    if (p.spectator) {
      if (this.players.length >= MAX) fail('err.full', { max: MAX });
      this.spectators = this.spectators.filter((x) => x !== p);
      Object.assign(p, { spectator: false, alive: true, ready: false, avatar: this.freeAvatar(p.avatar) });
      this.players.push(p);
    } else {
      if (p.id === this.hostId) fail('err.hostWatch');
      if (this.spectators.length >= MAX_SPECTATORS) fail('err.specFull');
      this.players = this.players.filter((x) => x !== p);
      Object.assign(p, { spectator: true, alive: false, ready: false });
      this.spectators.push(p);
    }
  }

  setReady(p, value) {
    if (this.phase !== 'lobby' || p.spectator) fail('err.now');
    p.ready = !!value;
  }

  setSetting(host, key, value) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    if (!Object.hasOwn(SETTING_VALUES, key) || !SETTING_VALUES[key].includes(value)) fail('err.target');
    this.settings[key] = value;
    if (key === 'tournament') this.tournament = null;
  }

  setAvatar(p, i) {
    if (this.phase !== 'lobby' || p.spectator) fail('err.avatarLocked');
    if (!Number.isInteger(i) || i < 0 || i >= MAX) fail('err.target');
    if (this.players.some((x) => x !== p && x.avatar === i)) fail('err.avatarTaken');
    p.avatar = i;
  }

  react(p, emoji) {
    if (!REACTIONS.includes(emoji)) fail('err.target');
    if (this.phase === 'night' || p.spectator || (!p.alive && this.phase !== 'ended')) fail('err.now');
    const now = Date.now();
    if (now - (p.lastReaction || 0) < 800) fail('err.slow');
    p.lastReaction = now;
    this.touch(p);
  }

  touch(p) { p.missed = 0; p.afk = false; }

  // ---------- oyun axını ----------
  start(host) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    if (this.players.length < MIN) fail('err.needPlayers', { min: MIN });
    if (!this.players.every((x) => x.connected)) fail('err.offline');
    if (!this.players.every((x) => x.ready || x.id === this.hostId)) fail('err.notReady');
    const roles = rolesFor(this.players.length, this.settings.preset);
    for (let i = roles.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [roles[i], roles[j]] = [roles[j], roles[i]];
    }
    const t = this.settings.tournament;
    if (t && (!this.tournament || this.tournament.played >= this.tournament.total)) {
      this.tournament = { total: t, played: 0, scores: {} };
    }
    this.resetState();
    this.chat = [];
    this.players.forEach((x, i) => Object.assign(x, { role: roles[i], alive: true, left: false, notes: [], afk: false, missed: 0 }));
    this.log('log.start', {}, 'phase');
    this.startNight();
  }

  restart(host) {
    this.requireHost(host);
    const gone = this.players.filter((x) => x.left || (!x.connected && !x.bot));
    this.resetState();
    this.chat = [];
    this.players = this.players.filter((x) => !gone.includes(x));
    for (const x of gone) { clearTimeout(x.graceTimer); clearTimeout(x.hostTimer); }
    for (const x of this.players) Object.assign(x, { role: null, alive: true, ready: x.bot, notes: [], afk: false, missed: 0 });
    this.log('log.restart', {}, 'phase');
  }

  startNight() {
    this.round += 1;
    if (this.round > MAX_ROUNDS) { this.finish('draw'); return; }
    this.picks = new Map();
    this.minNightAt = Date.now() + this.times.nightMin + crypto.randomInt(Math.ceil(this.times.nightMin / 2) + 1);
    this.enter('night', this.times.night);
    this.log('log.night', { n: this.round }, 'phase');
    this.schedule();
  }

  mafiaAlive() { return this.alive().filter((p) => MAFIA_TEAM.includes(p.role)); }

  nightAction(p, targetId, target2Id) {
    if (this.phase !== 'night') fail('err.now');
    if (p.spectator || !p.alive || !ACTORS.includes(p.role)) fail('err.noAction');
    if (this.picks.has(p.id)) fail('err.acted');
    const get = (id) => { const t = this.player(id); if (!t || !t.alive) fail('err.target'); return t; };
    const t = get(targetId);
    let t2 = null;
    if (MAFIA_TEAM.includes(p.role) && MAFIA_TEAM.includes(t.role)) fail('err.mafiaTarget');
    if (['komissar', 'maniak', 'muhafize', 'jurnalist'].includes(p.role) && t.id === p.id) fail('err.self');
    if (p.role === 'hekim' && t.id === this.lastSaved) fail('err.repeat');
    if (p.role === 'muhafize' && t.id === this.lastGuarded) fail('err.repeat');
    if (p.role === 'don') {
      t2 = get(target2Id);
      if (t2.id === p.id) fail('err.self');
      p.notes.push({ round: this.round, k: t2.role === 'komissar' ? 'note.donYes' : 'note.donNo', p: { name: t2.name }, bad: t2.role === 'komissar' });
    }
    if (p.role === 'jurnalist') {
      t2 = get(target2Id);
      if (t2.id === p.id || t2.id === t.id) fail('err.two');
      const same = teamOf(t.role) === teamOf(t2.role);
      p.notes.push({ round: this.round, k: same ? 'note.same' : 'note.diff', p: { a: t.name, b: t2.name }, bad: !same });
    }
    if (p.role === 'komissar') {
      // Don özünü Komissardan gizlədə bilir
      const bad = t.role === 'mafia';
      p.notes.push({ round: this.round, k: bad ? 'note.mafia' : 'note.clean', p: { name: t.name }, bad, target: t.id });
    }
    this.picks.set(p.id, t2 ? [t.id, t2.id] : [t.id]);
    this.touch(p);
    this.advanceIfComplete();
  }

  mafiaTarget() {
    const tally = new Map();
    let donPick;
    for (const m of this.mafiaAlive()) {
      const t = this.picks.get(m.id)?.[0];
      if (!t) continue;
      tally.set(t, (tally.get(t) || 0) + 1);
      if (m.role === 'don') donPick = t;
    }
    if (!tally.size) return undefined;
    const max = Math.max(...tally.values());
    const top = [...tally.keys()].filter((id) => tally.get(id) === max);
    return top.includes(donPick) ? donPick : pick(top);
  }

  markMissed(people) {
    for (const p of people) {
      if (p.bot) continue;
      p.missed += 1;
      if (p.missed >= 2 && !p.afk) { p.afk = true; this.log('log.afk', { name: p.name }); }
    }
  }

  resolveNight() {
    if (this.phase !== 'night') return;
    this.markMissed(this.alive().filter((p) => ACTORS.includes(p.role) && !this.picks.has(p.id)));
    const actor = (role) => this.alive().find((p) => p.role === role);
    const choice = (role) => { const a = actor(role); return a && this.picks.get(a.id)?.[0]; };
    const healed = choice('hekim') ?? null;
    const guard = actor('muhafize');
    const guarded = choice('muhafize') ?? null;
    const mafiaPick = this.mafiaTarget();
    const maniacPick = choice('maniak');
    const victims = new Set();
    for (const target of [mafiaPick, maniacPick]) {
      if (!target || target === healed) continue;
      if (target === guarded && guard) { if (guard.id !== healed) victims.add(guard.id); continue; }
      victims.add(target);
    }
    const name = (id) => this.player(id)?.name ?? '—';
    const acts = [['mafia', mafiaPick], ['komissar', choice('komissar')], ['hekim', healed], ['muhafize', guarded], ['maniak', maniacPick]];
    for (const [role, t] of acts) if (t) this.secretLog.push({ k: 'secret.act', p: { n: this.round, role, name: name(t) } });
    this.lastSaved = healed;
    this.lastGuarded = guarded;
    this.news = [];
    for (const id of victims) {
      const v = this.player(id);
      v.alive = false;
      this.news.push({ k: 'log.killed', p: { name: v.name, role: v.role } });
      this.log('log.killed', { name: v.name, role: v.role }, 'death');
    }
    if (!victims.size) { this.news.push({ k: 'log.nobody', p: {} }); this.log('log.nobody', {}, 'safe'); }
    if (!this.checkWin()) this.startDay();
  }

  startDay() {
    this.skip = new Set();
    this.candidates = null;
    this.enter('day', this.times.day ?? this.settings.day * 1000);
    this.log('log.day', { n: this.round }, 'phase');
    this.schedule();
  }

  readyToVote(p) {
    if (this.phase !== 'day' || !p.alive) fail('err.now');
    this.skip.add(p.id);
    this.touch(p);
    this.advanceIfComplete();
  }

  startVote() {
    if (!['day', 'vote'].includes(this.phase)) return;
    this.votes = new Map();
    this.shortened = false;
    this.enter('vote', this.times.vote ?? this.settings.vote * 1000);
    this.log(this.candidates ? 'log.revote' : 'log.vote', {}, 'phase');
    this.schedule();
  }

  vote(p, targetId) {
    if (this.phase !== 'vote' || p.spectator || !p.alive) fail('err.now');
    if (this.votes.has(p.id) && !this.settings.voteChange) fail('err.voted');
    if (targetId !== 'skip') {
      const t = this.player(targetId);
      if (!t || !t.alive || t.id === p.id || (this.candidates && !this.candidates.includes(t.id))) fail('err.target');
    }
    this.votes.set(p.id, targetId);
    this.touch(p);
    this.advanceIfComplete();
  }

  resolveVote() {
    if (this.phase !== 'vote') return;
    this.markMissed(this.alive().filter((p) => !this.votes.has(p.id)));
    const tally = new Map();
    for (const t of this.votes.values()) tally.set(t, (tally.get(t) || 0) + 1);
    const max = Math.max(0, ...tally.values());
    const top = [...tally.keys()].filter((id) => tally.get(id) === max);
    const tied = top.filter((id) => id !== 'skip');
    const name = (id) => (id === 'skip' ? null : this.player(id)?.name ?? '—');
    const rows = this.alive().map((v) => ({
      voter: v.name,
      target: this.votes.has(v.id) ? name(this.votes.get(v.id)) : null,
      none: !this.votes.has(v.id),
    }));
    const counts = [...tally].map(([id, c]) => ({ name: name(id), count: c })).sort((a, b) => b.count - a.count);
    this.log('log.votes', { rows }, 'vote');

    let out = top.length === 1 && tied.length === 1 ? this.player(tied[0]) : null;
    if (!out && tied.length >= 2) {
      if (this.settings.tie === 'random') out = this.player(pick(tied));
      else if (this.settings.tie === 'revote' && !this.candidates) {
        this.candidates = tied;
        this.startVote();
        return;
      }
    }
    this.lastVote = { round: this.round, rows, counts, eliminated: out ? { name: out.name, role: out.role } : null };
    this.news = [];
    if (out) {
      out.alive = false;
      this.news.push({ k: 'log.voted', p: { name: out.name, role: out.role } });
      this.log('log.voted', { name: out.name, role: out.role }, 'death');
    } else {
      this.news.push({ k: 'log.tie', p: {} });
      this.log('log.tie', {}, 'safe');
    }
    this.candidates = null;
    this.enter('result', this.times.result);
    if (!this.checkWin()) this.schedule();
  }

  advanceIfComplete() {
    const need = this.alive().filter((p) => !p.afk);
    if (this.phase === 'night') {
      if (Date.now() >= this.minNightAt - 5 && need.filter((p) => ACTORS.includes(p.role)).every((p) => this.picks.has(p.id))) this.resolveNight();
    } else if (this.phase === 'day') {
      if (need.length && need.every((p) => this.skip.has(p.id))) this.startVote();
    } else if (this.phase === 'vote') {
      if (!need.length || !need.every((p) => this.votes.has(p.id))) return;
      if (!this.settings.voteChange) this.resolveVote();
      else if (!this.shortened && this.deadline - Date.now() > this.times.confirm) {
        // Səsi dəyişmək üçün qısa vaxt saxlanılır
        this.shortened = true;
        this.deadline = Date.now() + this.times.confirm;
        this.schedule();
      }
    }
  }

  winnerNow() {
    const alive = this.alive();
    const mafia = this.mafiaAlive().length;
    const maniac = alive.filter((p) => p.role === 'maniak').length;
    const others = alive.length - mafia;
    if (!alive.length) return 'draw';
    if (!mafia && !maniac) return 'town';
    if (!mafia) return alive.length <= 2 ? 'maniak' : null;
    if (!maniac) return mafia >= others ? 'mafia' : null;
    if (mafia === 1 && alive.length === 2) return 'draw';
    return mafia > others ? 'mafia' : null;
  }

  checkWin() {
    if (['lobby', 'ended'].includes(this.phase)) return true;
    const w = this.winnerNow();
    if (!w) return false;
    this.finish(w);
    return true;
  }

  finish(winner) {
    this.clearTimers();
    this.phase = 'ended';
    this.deadline = null;
    this.winner = winner;
    this.log(`log.win.${winner}`, {}, 'win');
    const results = this.players.map((p) => ({
      id: p.id, pid: p.pid, name: p.name, role: p.role, bot: p.bot,
      won: !p.left && teamOf(p.role) === winner, survived: p.alive, draw: winner === 'draw' && !p.left,
    }));
    this.matches.push({
      no: this.matches.length + 1, winner, rounds: this.round,
      mafia: this.players.filter((p) => MAFIA_TEAM.includes(p.role)).map((p) => p.name).join(', '),
    });
    const t = this.tournament;
    if (t && this.settings.tournament && t.played < t.total) {
      t.played += 1;
      for (const r of results) {
        const s = (t.scores[r.id] ??= { name: r.name, points: 0, wins: 0 });
        s.points += (r.won ? 3 : 0) + (r.survived ? 1 : 0);
        s.wins += r.won ? 1 : 0;
      }
    }
    // Botlu oyunlar reytinqə düşmür
    this.onEnd({ winner, rounds: this.round, ranked: !this.players.some((p) => p.bot), players: results });
  }

  say(p, text, channel = 'main') {
    const dead = this.isDeadOrWatching(p);
    const ended = this.phase === 'ended';
    if (channel === 'main') {
      if (this.phase === 'night') fail('err.nightTalk');
      // Ölənlər və izləyicilər canlı müzakirəyə qarışa bilməz
      if (dead && !ended && this.phase !== 'lobby') fail('err.deadTalk');
    } else if (channel === 'mafia') {
      if (p.spectator || !p.alive || !MAFIA_TEAM.includes(p.role) || ended) fail('err.now');
    } else if (channel === 'dead') {
      if (!dead) fail('err.now');
    } else fail('err.target');
    const now = Date.now();
    if (now < (p.mutedUntil || 0)) fail('err.muted');
    p.chatTimes = p.chatTimes.filter((x) => now - x < 10000);
    const repeat = text === p.lastText && now - (p.chatTimes.at(-1) || 0) < 10000;
    if (p.chatTimes.length >= 6 || repeat) {
      if (!repeat) p.mutedUntil = now + 15000;
      fail(repeat ? 'err.repeatMsg' : 'err.muted');
    }
    p.chatTimes.push(now);
    p.lastText = text;
    this.pushChat({ ch: channel, from: p.name, avatar: p.avatar, text: clean(text) });
    this.touch(p);
  }

  // ---------- botlar ----------
  scheduleBots() {
    if (!['night', 'day', 'vote'].includes(this.phase)) return;
    for (const bot of this.alive().filter((p) => p.bot)) {
      const ms = this.times.botMin + crypto.randomInt(Math.max(1, this.times.botMax - this.times.botMin));
      const phase = this.phase;
      this.later(ms, () => { if (this.phase === phase && bot.alive) this.botAct(bot); });
    }
  }

  botAct(bot) {
    const others = this.alive().filter((p) => p !== bot);
    try {
      if (this.phase === 'night') {
        if (!ACTORS.includes(bot.role) || this.picks.has(bot.id)) return;
        let pool = others;
        let t;
        if (MAFIA_TEAM.includes(bot.role)) {
          pool = others.filter((p) => !MAFIA_TEAM.includes(p.role));
          const mate = this.mafiaAlive().find((m) => this.picks.has(m.id));
          t = mate ? this.player(this.picks.get(mate.id)[0]) : pick(pool);
        } else if (bot.role === 'hekim') t = pick([...others, bot].filter((p) => p.id !== this.lastSaved));
        else if (bot.role === 'muhafize') t = pick(others.filter((p) => p.id !== this.lastGuarded));
        else if (bot.role === 'komissar') {
          const known = new Set(bot.notes.map((n) => n.target));
          t = pick(others.filter((p) => !known.has(p.id))) || pick(others);
        } else t = pick(pool);
        const t2 = bot.role === 'don' ? pick(others) : bot.role === 'jurnalist' ? pick(others.filter((p) => p !== t)) : null;
        if (t) this.nightAction(bot, t.id, t2?.id);
      } else if (this.phase === 'day') {
        if (crypto.randomInt(3) === 0) this.pushChat({ ch: 'main', from: bot.name, avatar: bot.avatar, k: `bot.${crypto.randomInt(4)}` });
        this.readyToVote(bot);
      } else if (this.phase === 'vote' && !this.votes.has(bot.id)) {
        let pool = others.filter((p) => !this.candidates || this.candidates.includes(p.id));
        if (MAFIA_TEAM.includes(bot.role)) pool = pool.filter((p) => !MAFIA_TEAM.includes(p.role));
        const known = bot.notes.find((n) => n.bad && n.target && this.player(n.target)?.alive);
        const leader = pick(pool.filter((p) => [...this.votes.values()].includes(p.id)));
        const t = (known && pool.find((p) => p.id === known.target)) || (leader && crypto.randomInt(2) ? leader : pick(pool));
        this.vote(bot, t ? t.id : 'skip');
      }
    } catch (e) {
      if (!e.key) console.error(e);
    }
  }

  // ---------- görünüş: hər kəsə YALNIZ görməli olduğu göndərilir ----------
  viewFor(me) {
    const ended = this.phase === 'ended';
    const playing = !me.spectator;
    const isMafia = playing && MAFIA_TEAM.includes(me.role);
    const dead = this.isDeadOrWatching(me);
    let action = null;
    if (playing && me.alive && this.phase === 'night' && ACTORS.includes(me.role)) {
      const blocked = isMafia ? this.players.filter((p) => MAFIA_TEAM.includes(p.role)).map((p) => p.id)
        : me.role === 'hekim' ? [this.lastSaved] : me.role === 'muhafize' ? [this.lastGuarded, me.id] : [me.id];
      action = {
        chosen: this.picks.get(me.id) ?? null,
        blocked,
        team: isMafia ? this.mafiaAlive().filter((m) => this.picks.has(m.id)).map((m) => ({ by: m.name, target: this.picks.get(m.id)[0] })) : [],
      };
    }
    const channels = ['main'];
    if (isMafia && me.alive && !ended) channels.push('mafia');
    if (dead && this.phase !== 'lobby' && !ended) channels.push('dead');
    const canSee = (m) => ended || m.ch === 'main' || (m.ch === 'mafia' && isMafia) || (m.ch === 'dead' && dead);
    return {
      code: this.code,
      phase: this.phase,
      round: this.round,
      timeLeft: this.deadline ? Math.max(0, this.deadline - Date.now()) : null,
      hostId: this.hostId,
      min: MIN,
      max: MAX,
      settings: this.settings,
      composition: rolesFor(Math.max(MIN, this.players.length), this.settings.preset),
      players: this.players.map((p) => ({
        id: p.id, name: p.name, avatar: p.avatar, bot: p.bot, pid: p.pid,
        connected: p.connected, left: p.left, alive: p.alive, ready: p.ready, afk: p.afk,
        role: ended || (!p.alive && this.phase !== 'lobby') || p.id === me.id || (isMafia && MAFIA_TEAM.includes(p.role)) ? p.role : null,
        voted: this.phase === 'vote' && this.votes.has(p.id),
        skip: this.phase === 'day' && this.skip.has(p.id),
      })),
      spectators: this.spectators.map((s) => ({ id: s.id, name: s.name })),
      me: {
        id: me.id, spectator: me.spectator, role: me.role, alive: me.alive, afk: me.afk, action,
        vote: this.votes.get(me.id) ?? null,
        notes: playing ? me.notes : [],
      },
      channels,
      candidates: this.candidates,
      news: this.news,
      lastVote: this.lastVote,
      winner: this.winner,
      history: this.history,
      secretLog: ended ? this.secretLog : [],
      matches: this.matches,
      tournament: this.tournament && { ...this.tournament, scores: Object.values(this.tournament.scores).sort((a, b) => b.points - a.points) },
      chat: this.chat.filter(canSee),
    };
  }

  // ---------- server yenidən başlayanda saxlama/bərpa ----------
  snapshot() {
    const person = ({ graceTimer, hostTimer, socketId, ...p }) => p;
    const { onChange, onEnd, times, timers, players, spectators, picks, votes, skip, cleanup, ...rest } = this;
    return {
      ...rest, players: players.map(person), spectators: spectators.map(person),
      picks: [...picks], votes: [...votes], skip: [...skip], savedAt: Date.now(),
    };
  }

  static restore(data, options) {
    const room = new Room(data.code, options);
    const { players, spectators, picks, votes, skip, savedAt, ...rest } = data;
    Object.assign(room, rest);
    room.picks = new Map(picks);
    room.votes = new Map(votes);
    room.skip = new Set(skip);
    room.spectators = [];
    room.players = players.map((p) => ({ ...p, socketId: null, connected: p.bot, goneSince: p.bot ? null : Date.now() }));
    if (room.deadline) {
      // Oyunçuların qayıtmasına vaxt verilir
      room.deadline = Date.now() + Math.max(room.times.restore, room.deadline - savedAt);
      if (room.phase === 'night') room.minNightAt = Date.now() + room.times.nightMin;
      room.schedule();
    }
    for (const p of room.players.filter((x) => !x.bot)) {
      if (room.phase === 'lobby') p.graceTimer = setTimeout(() => { room.remove(p); room.onChange(room); }, room.times.lobbyGrace);
    }
    return room;
  }
}

module.exports = { Room, REACTIONS, DEFAULT_SETTINGS };
