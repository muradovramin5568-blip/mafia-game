'use strict';
// Bütün oyun qaydaları yalnız burada (serverdə) icra olunur.
const crypto = require('crypto');
const { fail } = require('./errors');
const { clean } = require('./filter');
const { MIN, MAX, MAFIA_TEAM, ACTORS, rolesFor, teamOf } = require('./roles');
const memories = require('./memories');
const missions = require('./missions');
const events = require('./events');
const evidence = require('./evidence');
const story = require('./story');
const custom = require('./custom');
const ai = require('./ai');
const voice = require('./voice');

const MAX_SPECTATORS = 20;
const MAX_ROUNDS = 30;
const REACTIONS = ['😂', '🤔', '👀', '😱', '👏', '🔪'];
const GESTURES = ['point', 'knock', 'laugh', 'shrug'];
const DEFAULT_TIMES = {
  nightMin: 8000, night: 60000, result: 6000, confirm: 5000, turn: 30000, botMin: 2000, botMax: 7000, defense: 30000, questions: 45000, verdict: 30000,
  lobbyGrace: 300000, hostGrace: 30000, restore: 45000,
};
const DEFAULT_SETTINGS = {
  preset: 'extended', day: 180, vote: 60, voteChange: false, tie: 'none', tournament: 0,
  trial: false, evidence: false, missions: false, events: false, story: false, voice: false, turns: false,
};
const SETTING_VALUES = {
  preset: ['classic', 'extended'], day: [60, 120, 180, 300], vote: [30, 60, 90], voteChange: [true, false],
  tie: ['none', 'revote', 'random'], tournament: [0, 3, 5],
  trial: [true, false], evidence: [true, false], missions: [true, false], events: [true, false], story: [true, false], voice: [true, false], turns: [true, false],
};
const LIVE = ['night', 'day', 'vote', 'defense', 'questions', 'verdict', 'result'];
const BOT_NAMES = ['Elvin', 'Sevda', 'Murad', 'Aynur', 'Tofiq', 'Lalə', 'Vüsal', 'Nərmin', 'Emin', 'Zəhra', 'Kənan', 'Fidan'];
const pick = (list) => (list.length ? list[crypto.randomInt(list.length)] : undefined);
const newId = () => crypto.randomUUID();
const newToken = () => crypto.randomBytes(24).toString('hex');

class Room {
  constructor(code, { onChange = () => {}, onEnd = () => {}, times = {}, llm = null } = {}) {
    this.llm = llm;
    this.custom = [];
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
    this.turn = null;         // söz növbəsi: { order, i }
    this.candidates = null;   // təkrar səsvermə namizədləri
    this.shortened = false;
    this.winner = null;
    this.news = [];
    this.stats = memories.freshStats();
    this.evidence = [];
    this.event = null;
    this.usedEvents = [];
    this.story = null;
    this.trial = null;
    this.memories = null;
    this.pendingNotes = [];
    this.missionResults = [];
    this.rematchVotes = [];
    this.aiCalls = 0;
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
    const next = {
      night: 'resolveNight', day: this.turn ? 'nextTurn' : 'startVote', vote: 'resolveVote', result: 'startNight',
      defense: 'startQuestions', questions: 'startVerdict', verdict: 'resolveVerdict',
    }[this.phase];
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
      voice: false, persona: bot ? ai.PERSONAS[this.players.filter((x) => x.bot).length % ai.PERSONAS.length] : null,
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
    p.voice = false;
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
    if (p.spectator || this.phase === 'lobby') { this.remove(p); return; }
    if (this.phase === 'ended') { this.remove(p); this.maybeRematch(); return; }
    if (p.alive) {
      p.alive = false;
      this.log('log.quit', { name: p.name, role: p.role }, 'death');
    }
    // Rol tarixçədə qalsın deyə siyahıdan silinmir, "çıxdı" kimi işarələnir
    Object.assign(p, { left: true, connected: false, socketId: null, token: null, voice: false });
    this.votes.delete(p.id);
    for (const [by, t] of this.votes) if (t === p.id) this.votes.delete(by);
    this.skip.delete(p.id);
    this.picks.delete(p.id);
    for (const [by, t] of this.picks) if (t.includes(p.id)) this.picks.delete(by);
    this.passHost(true);
    if (this.checkWin()) return;
    // Müttəhim çıxıbsa məhkəmə ləğv olunur
    if (this.trial?.accused === p.id) { this.toResult(); return; }
    delete this.trial?.votes[p.id];
    this.advanceIfComplete();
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

  // ---------- jestlər ----------
  gesture(p, type, targetId) {
    if (!GESTURES.includes(type)) fail('err.target');
    if (this.phase === 'night' || p.spectator || (!p.alive && this.phase !== 'ended')) fail('err.now');
    let to = null;
    if (type === 'point') {
      const t = this.player(targetId);
      if (!t || t === p || t.left) fail('err.target');
      to = t.id;
    }
    const now = Date.now();
    if (now - (p.lastGesture || 0) < 1500) fail('err.slow');
    p.lastGesture = now;
    this.touch(p);
    return { from: p.id, type, to };
  }

  // ---------- söz növbəsi ----------
  speaker() { return this.phase === 'day' && this.turn ? this.player(this.turn.order[this.turn.i]) : null; }
  // Növbəti danışa bilən oyunçuya keçir; qalmayıbsa səsvermə başlayır
  nextTurn() {
    if (this.phase !== 'day' || !this.turn) return;
    const turn = this.turn;
    while (++turn.i < turn.order.length) {
      if (!this.canSpeak(this.player(turn.order[turn.i]))) continue;
      this.deadline = Date.now() + this.times.turn * events.dayFactor(this);
      this.schedule();
      return;
    }
    this.turn = null;
    this.startVote();
  }
  canSpeak(p) { return !!p && p.alive && !p.afk && (p.bot || p.connected) && !events.silenced(this, p); }
  turnDone(p) {
    if (this.speaker() !== p) fail('err.now');
    this.touch(p);
    this.nextTurn();
  }

  // ---------- atılan əşyalar ----------
  throwItem(p, targetId, item) {
    const emoji = Object.hasOwn(memories.ITEMS, item) && memories.ITEMS[item];
    const t = this.player(targetId);
    if (!emoji || !t || t === p || t.left) fail('err.target');
    if (this.phase === 'night' || p.spectator || (!p.alive && this.phase !== 'ended')) fail('err.now');
    const now = Date.now();
    if (now - (p.lastThrow || 0) < 1500) fail('err.slow');
    p.lastThrow = now;
    const got = (this.stats.items[t.id] ??= {});
    memories.bump(got, item);
    // Oyun bitəndən sonra atılanlar da xatirəyə düşür
    this.touch(p);
    return { from: p.id, to: t.id, item, emoji };
  }

  // ---------- istifadəçi rolları ----------
  addCustom(host, def) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    if (this.custom.length >= custom.MAX_IN_ROOM) fail('err.roleMax', { max: custom.MAX_IN_ROOM });
    const role = custom.validate(def);
    if (this.custom.some((c) => c.name === role.name)) fail('err.roleName');
    const key = this.custom.some((c) => c.key === 'c1') ? 'c2' : 'c1';
    this.custom.push({ key, ...role });
  }
  removeCustom(host, key) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    this.custom = this.custom.filter((c) => c.key !== key);
  }
  customOf(p) { return this.custom.find((c) => c.key === p.role); }
  composition(n) {
    const roles = rolesFor(n, this.settings.preset);
    for (const c of this.custom) {
      const i = roles.indexOf('sakin');
      if (i >= 0) roles[i] = c.key;
    }
    return roles;
  }
  isActor(p) {
    if (ACTORS.includes(p.role)) return true;
    const c = this.customOf(p);
    return !!c && c.ability !== 'none' && !(c.ability === 'shoot' && p.used);
  }

  // ---------- oyun axını ----------
  start(host) {
    this.requireHost(host);
    if (this.phase !== 'lobby') fail('err.running');
    if (this.players.length < MIN) fail('err.needPlayers', { min: MIN });
    if (!this.players.every((x) => x.connected)) fail('err.offline');
    if (!this.players.every((x) => x.ready || x.id === this.hostId)) fail('err.notReady');
    this.deal();
  }

  deal() {
    const roles = this.composition(this.players.length);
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
    this.players.forEach((x, i) => Object.assign(x, {
      role: roles[i], alive: true, left: false, notes: [], afk: false, missed: 0, used: false, armorUsed: false, lastTarget: null,
    }));
    missions.assign(this);
    this.log('log.start', {}, 'phase');
    story.begin(this);
    this.startNight();
  }

  toLobby() {
    const gone = this.players.filter((x) => x.left || (!x.connected && !x.bot));
    this.resetState();
    this.chat = [];
    this.players = this.players.filter((x) => !gone.includes(x));
    for (const x of gone) { clearTimeout(x.graceTimer); clearTimeout(x.hostTimer); }
    for (const x of this.players) {
      Object.assign(x, { role: null, alive: true, ready: x.bot, notes: [], afk: false, missed: 0, mission: null });
    }
    if (!this.player(this.hostId)) { this.hostId = null; this.passHost(true); }
    this.log('log.restart', {}, 'phase');
  }

  restart(host) {
    this.requireHost(host);
    this.toLobby();
  }

  // Revanş: otaqdakı bütün onlayn oyunçular razılaşanda eyni heyətlə dərhal yeni oyun
  rematch(p) {
    if (this.phase !== 'ended' || p.spectator || p.left) fail('err.now');
    const i = this.rematchVotes.indexOf(p.id);
    if (i >= 0) this.rematchVotes.splice(i, 1);
    else this.rematchVotes.push(p.id);
    this.maybeRematch();
  }
  maybeRematch() {
    if (this.phase !== 'ended' || !this.rematchVotes.length) return;
    const humans = this.players.filter((x) => !x.bot && !x.left && x.connected);
    if (!humans.length || !humans.every((x) => this.rematchVotes.includes(x.id))) return;
    this.toLobby();
    // Heyət çatmırsa gözləmə otağında qalırıq
    if (this.players.length >= MIN) this.deal();
  }

  startNight() {
    this.round += 1;
    if (this.round > MAX_ROUNDS) { this.finish('draw'); return; }
    this.picks = new Map();
    this.pendingNotes = [];
    this.trial = null;
    events.roll(this);
    this.minNightAt = Date.now() + this.times.nightMin + crypto.randomInt(Math.ceil(this.times.nightMin / 2) + 1);
    this.enter('night', this.times.night);
    this.log('log.night', { n: this.round }, 'phase');
    this.schedule();
  }

  mafiaAlive() { return this.alive().filter((p) => MAFIA_TEAM.includes(p.role)); }

  // Nəticələr gecənin sonunda verilməlidirsə (hadisələr və ya bloklayan rol)
  deferNotes() { return this.settings.events || this.custom.some((c) => c.ability === 'block'); }
  note(p, note, find = false) {
    if (this.deferNotes()) { this.pendingNotes.push({ id: p.id, note, find }); return; }
    p.notes.push(note);
    if (find) memories.bump(this.stats.finds, p.id);
  }

  nightAction(p, targetId, target2Id) {
    if (this.phase !== 'night') fail('err.now');
    if (p.spectator || !p.alive || !this.isActor(p)) fail('err.noAction');
    if (this.picks.has(p.id)) fail('err.acted');
    const own = this.customOf(p);
    // Bir dəfəlik atəş saxlanıla bilər
    if (own?.ability === 'shoot' && targetId === 'pass') {
      this.picks.set(p.id, []);
      this.touch(p);
      this.advanceIfComplete();
      return;
    }
    const get = (id) => { const t = this.player(id); if (!t || !t.alive) fail('err.target'); return t; };
    const t = get(targetId);
    let t2 = null;
    if (MAFIA_TEAM.includes(p.role) && MAFIA_TEAM.includes(t.role)) fail('err.mafiaTarget');
    if (['komissar', 'maniak', 'muhafize', 'jurnalist'].includes(p.role) && t.id === p.id) fail('err.self');
    if (own && own.ability !== 'protect' && t.id === p.id) fail('err.self');
    if (own && ['protect', 'guard'].includes(own.ability) && t.id === p.lastTarget) fail('err.repeat');
    if (p.role === 'hekim' && t.id === this.lastSaved) fail('err.repeat');
    if (p.role === 'muhafize' && t.id === this.lastGuarded) fail('err.repeat');
    if (p.role === 'don') {
      t2 = get(target2Id);
      if (t2.id === p.id) fail('err.self');
      const found = t2.role === 'komissar';
      this.note(p, { round: this.round, k: found ? 'note.donYes' : 'note.donNo', p: { name: t2.name }, bad: found });
    }
    if (p.role === 'jurnalist') {
      t2 = get(target2Id);
      if (t2.id === p.id || t2.id === t.id) fail('err.two');
      const same = teamOf(t.role) === teamOf(t2.role);
      this.note(p, { round: this.round, k: same ? 'note.same' : 'note.diff', p: { a: t.name, b: t2.name }, bad: !same });
    }
    if (p.role === 'komissar' || own?.ability === 'check') {
      // Don özünü Komissardan gizlədə bilir
      const bad = t.role === 'mafia';
      this.note(p, { round: this.round, k: bad ? 'note.mafia' : 'note.clean', p: { name: t.name }, bad, target: t.id }, bad);
    }
    if (own?.ability === 'shoot') p.used = true;
    this.picks.set(p.id, t2 ? [t.id, t2.id] : [t.id]);
    this.touch(p);
    this.advanceIfComplete();
  }

  mafiaTarget(blocked = new Set()) {
    const tally = new Map();
    let donPick;
    for (const m of this.mafiaAlive()) {
      const t = !blocked.has(m.id) && this.picks.get(m.id)?.[0];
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
    this.markMissed(this.alive().filter((p) => this.isActor(p) && !this.picks.has(p.id)));
    const alive = this.alive();
    const withAbility = (ability) => alive.filter((p) => this.customOf(p)?.ability === ability);
    // 1) bloklama
    const blocked = new Set(withAbility('block').map((p) => this.picks.get(p.id)?.[0]).filter(Boolean));
    const effective = (p) => (p && !blocked.has(p.id) ? this.picks.get(p.id)?.[0] : undefined);
    const actor = (role) => alive.find((p) => p.role === role);
    const choice = (role) => effective(actor(role));
    // 2) müalicə və qoruma
    const healers = [actor('hekim'), ...withAbility('protect')].filter((p) => effective(p));
    const guards = [actor('muhafize'), ...withAbility('guard')].filter((p) => effective(p));
    const healed = new Set(healers.map(effective));
    const healedId = choice('hekim') ?? null;
    const guardedId = choice('muhafize') ?? null;
    // 3) hücumlar
    const mafiaPick = this.mafiaTarget(blocked);
    const maniacPick = choice('maniak');
    const shots = withAbility('shoot').map(effective).filter(Boolean);
    const victims = new Set();
    const armored = new Set();
    for (const target of [mafiaPick, maniacPick, ...shots]) {
      if (!target) continue;
      if (healed.has(target)) {
        for (const h of healers) if (effective(h) === target) memories.bump(this.stats.saves, h.id);
        continue;
      }
      const guard = guards.find((g) => effective(g) === target);
      if (guard) {
        memories.bump(this.stats.saves, guard.id);
        if (!healed.has(guard.id)) victims.add(guard.id);
        continue;
      }
      // 4) zireh bir dəfə qoruyur
      const t = this.player(target);
      if (armored.has(target)) continue;
      if (this.customOf(t)?.passive === 'armor' && !t.armorUsed) {
        t.armorUsed = true;
        armored.add(target);
        t.notes.push({ round: this.round, k: 'note.armor', p: {}, bad: false });
        continue;
      }
      victims.add(target);
    }
    const name = (id) => this.player(id)?.name ?? '—';
    const acts = [['mafia', mafiaPick], ['komissar', choice('komissar')], ['hekim', healedId], ['muhafize', guardedId], ['maniak', maniacPick],
      ...this.custom.map((c) => [c.key, effective(actor(c.key))])];
    for (const [role, t] of acts) if (t) this.secretLog.push({ k: 'secret.act', p: { n: this.round, role, name: name(t) } });
    this.deliverNotes(blocked);
    this.lastSaved = healedId;
    this.lastGuarded = guardedId;
    for (const p of [...healers, ...guards]) if (this.customOf(p)) p.lastTarget = effective(p);
    const visited = [...new Set([...this.picks].filter(([id]) => !blocked.has(id)).flatMap(([, t]) => t))];
    const moved = [...this.picks].filter(([id, t]) => !blocked.has(id) && t.length).map(([id]) => id);
    this.news = [];
    const dead = [];
    for (const id of victims) {
      const v = this.player(id);
      v.alive = false;
      dead.push(v);
      this.stats.deaths.push({ round: this.round, name: v.name, role: v.role, how: 'night' });
      this.news.push({ k: 'log.killed', p: { name: v.name, role: v.role } });
      this.log('log.killed', { name: v.name, role: v.role }, 'death');
    }
    if (!victims.size) { this.news.push({ k: 'log.nobody', p: {} }); this.log('log.nobody', {}, 'safe'); }
    story.night(this, dead);
    if (this.checkWin()) return;
    evidence.afterNight(this, visited, moved);
    this.startDay();
  }

  deliverNotes(blocked) {
    const fog = events.is(this, 'fog');
    // İzləmə: hədəf bu gecə kimin yanına gedib
    for (const p of this.alive()) {
      const target = this.customOf(p)?.ability === 'track' && this.picks.get(p.id)?.[0];
      if (!target) continue;
      const went = blocked.has(target) ? undefined : this.picks.get(target)?.[0];
      const note = went
        ? { k: 'note.track', p: { a: this.player(target).name, b: this.player(went)?.name ?? '—' } }
        : { k: 'note.trackNone', p: { a: this.player(target).name } };
      this.pendingNotes.push({ id: p.id, note: { round: this.round, bad: false, ...note } });
    }
    const told = new Set();
    for (const { id, note, find } of this.pendingNotes) {
      const p = this.player(id);
      if (!p) continue;
      if (blocked.has(id)) continue;
      if (fog) {
        if (!told.has(id)) p.notes.push({ round: this.round, k: 'note.fog', p: {}, bad: false });
        told.add(id);
        continue;
      }
      p.notes.push(note);
      if (find) memories.bump(this.stats.finds, id);
    }
    for (const id of blocked) {
      const p = this.player(id);
      if (p && this.picks.has(id)) p.notes.push({ round: this.round, k: 'note.blocked', p: {}, bad: false });
    }
    this.pendingNotes = [];
  }

  startDay() {
    this.skip = new Set();
    this.candidates = null;
    this.enter('day', (this.times.day ?? this.settings.day * 1000) * events.dayFactor(this));
    this.log('log.day', { n: this.round }, 'phase');
    this.turn = null;
    if (!this.settings.turns) { this.schedule(); return; }
    // Hər raund başqa oyunçu başlayır
    const order = this.alive().map((p) => p.id);
    order.push(...order.splice(0, (this.round - 1) % order.length));
    this.turn = { order, i: -1 };
    this.nextTurn();
  }

  readyToVote(p) {
    if (this.phase !== 'day' || !p.alive || this.turn) fail('err.now');
    this.skip.add(p.id);
    this.touch(p);
    this.advanceIfComplete();
  }

  startVote() {
    if (!['day', 'vote'].includes(this.phase)) return;
    this.turn = null;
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

  // Səsin çəkisi: "ikiqat səs" rolu və ya hadisəsi
  weight(p) {
    const own = this.customOf(p)?.passive === 'double' ? 2 : 1;
    const bonus = events.is(this, 'double') && this.event.target === p.id ? 1 : 0;
    return own + bonus;
  }

  resolveVote() {
    if (this.phase !== 'vote') return;
    this.markMissed(this.alive().filter((p) => !this.votes.has(p.id)));
    const tally = new Map();
    for (const [by, t] of this.votes) {
      const voter = this.player(by);
      tally.set(t, (tally.get(t) || 0) + this.weight(voter));
      memories.recordVote(this, voter, t);
    }
    const max = Math.max(0, ...tally.values());
    const top = [...tally.keys()].filter((id) => tally.get(id) === max);
    const tied = top.filter((id) => id !== 'skip');
    const name = (id) => (id === 'skip' ? null : this.player(id)?.name ?? '—');
    const secret = events.is(this, 'secret');
    const rows = secret ? [] : this.alive().map((v) => ({
      voter: v.name,
      target: this.votes.has(v.id) ? name(this.votes.get(v.id)) : null,
      none: !this.votes.has(v.id),
    }));
    const counts = [...tally].map(([id, c]) => ({ name: name(id), count: c })).sort((a, b) => b.count - a.count);
    const total = this.alive().reduce((sum, p) => sum + this.weight(p), 0);
    if (!secret) this.log('log.votes', { rows }, 'vote');

    let out = top.length === 1 && tied.length === 1 ? this.player(tied[0]) : null;
    if (!out && tied.length >= 2) {
      if (this.settings.tie === 'random') out = this.player(pick(tied));
      else if (this.settings.tie === 'revote' && !this.candidates) {
        this.candidates = tied;
        this.startVote();
        return;
      }
    }
    if (out && events.is(this, 'majority') && max * 2 <= total) out = null;
    this.lastVote = { round: this.round, rows, counts, total, eliminated: null };
    this.candidates = null;
    if (out && this.settings.trial) { this.startTrial(out); return; }
    if (out) this.eliminate(out);
    else {
      this.news = [{ k: 'log.tie', p: {} }];
      this.log('log.tie', {}, 'safe');
      story.vote(this, null);
    }
    this.toResult();
  }

  eliminate(out) {
    out.alive = false;
    this.lastVote.eliminated = { name: out.name, role: out.role };
    this.stats.votedOut.push(out.id);
    this.stats.deaths.push({ round: this.round, name: out.name, role: out.role, how: 'vote' });
    this.news = [{ k: 'log.voted', p: { name: out.name, role: out.role } }];
    this.log('log.voted', { name: out.name, role: out.role }, 'death');
    story.vote(this, out);
  }

  toResult() {
    this.trial = null;
    this.enter('result', this.times.result);
    if (!this.checkWin()) this.schedule();
  }

  // ---------- məhkəmə ----------
  startTrial(accused) {
    this.trial = { accused: accused.id, votes: {} };
    this.news = [{ k: 'trial.accused', p: { name: accused.name } }];
    this.enter('defense', this.times.defense);
    this.log('trial.accused', { name: accused.name }, 'phase');
    this.schedule();
  }
  startQuestions() {
    if (this.phase !== 'defense') return;
    this.skip = new Set();
    this.news = [];
    this.enter('questions', this.times.questions);
    this.log('trial.questions', {}, 'phase');
    this.schedule();
  }
  startVerdict() {
    if (this.phase !== 'questions') return;
    this.enter('verdict', this.times.verdict);
    this.log('trial.verdict', {}, 'phase');
    this.schedule();
  }
  // Müdafiəni müttəhim bitirir; sual-cavab hamı hazır olanda bitir
  trialNext(p) {
    if (p.spectator || !p.alive) fail('err.now');
    this.touch(p);
    if (this.phase === 'defense') {
      if (this.trial.accused !== p.id) fail('err.defense');
      this.startQuestions();
    } else if (this.phase === 'questions') {
      this.skip.add(p.id);
      this.advanceIfComplete();
    } else fail('err.now');
  }
  verdict(p, guilty) {
    if (this.phase !== 'verdict' || p.spectator || !p.alive || this.trial.accused === p.id) fail('err.now');
    if (Object.hasOwn(this.trial.votes, p.id)) fail('err.voted');
    this.trial.votes[p.id] = !!guilty;
    this.touch(p);
    this.advanceIfComplete();
  }
  resolveVerdict() {
    if (this.phase !== 'verdict') return;
    const accused = this.player(this.trial.accused);
    let yes = 0;
    let no = 0;
    for (const [id, guilty] of Object.entries(this.trial.votes)) {
      const w = this.weight(this.player(id));
      if (guilty) yes += w; else no += w;
    }
    this.log('trial.count', { a: yes, b: no }, 'vote');
    if (yes > no) this.eliminate(accused);
    else {
      this.news = [{ k: 'trial.acquit', p: { name: accused.name } }];
      this.log('trial.acquit', { name: accused.name }, 'safe');
      story.vote(this, null, accused);
    }
    this.lastVote.verdict = { name: accused.name, guilty: yes, innocent: no };
    this.toResult();
  }

  advanceIfComplete() {
    const need = this.alive().filter((p) => !p.afk);
    if (this.phase === 'night') {
      if (Date.now() >= this.minNightAt - 5 && need.filter((p) => this.isActor(p) || this.picks.has(p.id)).every((p) => this.picks.has(p.id))) this.resolveNight();
    } else if (this.phase === 'day') {
      if (this.turn) { if (!this.speaker()?.alive) this.nextTurn(); }
      else if (need.length && need.every((p) => this.skip.has(p.id))) this.startVote();
    } else if (this.phase === 'questions') {
      if (need.length && need.every((p) => this.skip.has(p.id))) this.startVerdict();
    } else if (this.phase === 'verdict') {
      const jury = need.filter((p) => p.id !== this.trial.accused);
      if (jury.length && jury.every((p) => Object.hasOwn(this.trial.votes, p.id))) this.resolveVerdict();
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
    this.trial = null;
    this.turn = null;
    this.log(`log.win.${winner}`, {}, 'win');
    const results = this.players.map((p) => ({
      id: p.id, pid: p.pid, name: p.name, role: p.role, bot: p.bot, roleName: this.customOf(p)?.name ?? null,
      won: !p.left && teamOf(p.role) === winner, survived: p.alive, draw: winner === 'draw' && !p.left,
      mission: missions.evaluate(this, p),
    }));
    this.missionResults = results.filter((r) => r.mission).map((r) => ({ name: r.name, ...r.mission }));
    story.end(this, winner);
    this.memories = memories.build(this, results);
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
    // Botlu və istifadəçi rollu oyunlar reytinqə düşmür
    const ranked = !this.players.some((p) => p.bot) && !this.custom.length;
    this.onEnd({ winner, rounds: this.round, ranked, players: results });
  }

  say(p, text, channel = 'main') {
    const dead = this.isDeadOrWatching(p);
    const ended = this.phase === 'ended';
    if (channel === 'main') {
      if (this.phase === 'night') fail('err.nightTalk');
      // Ölənlər və izləyicilər canlı müzakirəyə qarışa bilməz
      if (dead && !ended && this.phase !== 'lobby') fail('err.deadTalk');
      if (this.phase === 'defense' && this.trial.accused !== p.id) fail('err.defense');
      if (this.speaker() && this.speaker() !== p) fail('err.turn');
      if (['day', 'vote', 'questions', 'verdict'].includes(this.phase) && events.silenced(this, p)) fail('err.silenced');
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
    if (channel === 'main') {
      if (LIVE.includes(this.phase)) memories.bump(this.stats.msgs, p.id);
      if (!p.bot) this.botsHear(p, text);
    }
    this.touch(p);
  }

  // ---------- botlar (AI personajlar) ----------
  scheduleBots() {
    if (!['night', 'day', 'vote', 'defense', 'questions', 'verdict'].includes(this.phase)) return;
    const turn = this.turn?.i;
    for (const bot of this.alive().filter((p) => p.bot && (!this.speaker() || this.speaker() === p))) {
      const ms = this.times.botMin + crypto.randomInt(Math.max(1, this.times.botMax - this.times.botMin));
      const phase = this.phase;
      this.later(ms, () => { if (this.phase === phase && this.turn?.i === turn && bot.alive) this.botAct(bot); });
    }
  }

  // Botun replikası: dil modeli qoşuludursa ondan, yoxsa hazır cümlələrdən
  botSay(bot, situation, params = {}) {
    if (events.silenced(this, bot) && situation !== 'defense') return;
    const fallback = () => this.pushChat({ ch: 'main', from: bot.name, avatar: bot.avatar, ...ai.line(bot, situation, params) });
    if (!this.llm || this.aiCalls >= ai.MAX_LLM_CALLS) { fallback(); return; }
    this.aiCalls += 1;
    const phase = this.phase;
    const round = this.round;
    const about = params.name ? `${situation} (${params.name})` : situation;
    Promise.resolve().then(() => this.llm(ai.prompt(this, bot, about))).then((raw) => {
      if (this.phase !== phase || this.round !== round || !bot.alive) return;
      const text = clean(String(raw || '').replace(/[\p{C}]/gu, ' ').trim().slice(0, 200));
      if (text) this.pushChat({ ch: 'main', from: bot.name, avatar: bot.avatar, text });
      else fallback();
      this.onChange(this);
    }).catch(() => {
      if (this.phase !== phase || this.round !== round) return;
      fallback();
      this.onChange(this);
    });
  }

  // Adı çəkilən bot cavab verir
  botsHear(from, text) {
    if (!['day', 'vote', 'defense', 'questions', 'verdict'].includes(this.phase) || this.speaker()) return;
    const said = text.toLocaleLowerCase('az');
    const bot = this.alive().find((b) => b.bot && said.includes(b.name.replace('🤖 ', '').toLocaleLowerCase('az')));
    if (!bot || (this.phase === 'defense' && this.trial.accused !== bot.id)) return;
    if (Date.now() - (bot.lastReply || 0) < 4000) return;
    bot.lastReply = Date.now();
    this.later(this.times.botMin, () => { if (bot.alive) this.botSay(bot, 'reply', { name: from.name }); });
  }

  botAct(bot) {
    const others = this.alive().filter((p) => p !== bot);
    try {
      if (this.phase === 'night') {
        if (!this.isActor(bot) || this.picks.has(bot.id)) return;
        const own = this.customOf(bot);
        let pool = others;
        let t;
        if (MAFIA_TEAM.includes(bot.role)) {
          pool = others.filter((p) => !MAFIA_TEAM.includes(p.role));
          const mate = this.mafiaAlive().find((m) => this.picks.has(m.id));
          t = mate ? this.player(this.picks.get(mate.id)[0]) : pick(pool);
        } else if (bot.role === 'hekim') t = pick([...others, bot].filter((p) => p.id !== this.lastSaved));
        else if (bot.role === 'muhafize') t = pick(others.filter((p) => p.id !== this.lastGuarded));
        else if (bot.role === 'komissar' || own?.ability === 'check') {
          const known = new Set(bot.notes.map((n) => n.target));
          t = pick(others.filter((p) => !known.has(p.id))) || pick(others);
        } else if (own?.ability === 'shoot') {
          const bad = others.find((p) => bot.notes.some((n) => n.bad && n.target === p.id));
          if (!bad && this.round < 3) { this.nightAction(bot, 'pass'); return; }
          t = bad || ai.suspect(this, bot, others);
        } else if (own) t = pick(others.filter((p) => p.id !== bot.lastTarget));
        else t = pick(pool);
        const t2 = bot.role === 'don' ? pick(others) : bot.role === 'jurnalist' ? pick(others.filter((p) => p !== t)) : null;
        if (t) this.nightAction(bot, t.id, t2?.id);
      } else if (this.phase === 'day') {
        const chance = { aggressive: 80, quiet: 15, logical: 55, joker: 60 }[bot.persona] ?? 30;
        if (this.turn || crypto.randomInt(100) < chance) {
          const who = ai.suspect(this, bot, others.filter((p) => !MAFIA_TEAM.includes(bot.role) || !MAFIA_TEAM.includes(p.role)));
          this.botSay(bot, 'day', { name: who?.name ?? '' });
        }
        if (this.turn) this.nextTurn();
        else this.readyToVote(bot);
      } else if (this.phase === 'vote' && !this.votes.has(bot.id)) {
        let pool = others.filter((p) => !this.candidates || this.candidates.includes(p.id));
        if (MAFIA_TEAM.includes(bot.role)) pool = pool.filter((p) => !MAFIA_TEAM.includes(p.role));
        const t = ai.suspect(this, bot, pool);
        this.vote(bot, t ? t.id : 'skip');
      } else if (this.phase === 'defense' && this.trial.accused === bot.id) {
        this.botSay(bot, 'defense');
        this.trialNext(bot);
      } else if (this.phase === 'questions') {
        const accused = this.player(this.trial.accused);
        if (accused !== bot && crypto.randomInt(3) === 0) this.botSay(bot, 'question', { name: accused.name });
        this.trialNext(bot);
      } else if (this.phase === 'verdict' && this.trial.accused !== bot.id) {
        const accused = this.player(this.trial.accused);
        const guilty = MAFIA_TEAM.includes(bot.role) ? !MAFIA_TEAM.includes(accused.role)
          : bot.notes.some((n) => n.target === accused.id) ? bot.notes.some((n) => n.bad && n.target === accused.id)
            : crypto.randomInt(100) < 60;
        this.verdict(bot, guilty);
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
    const own = this.customOf(me);
    if (playing && me.alive && this.phase === 'night' && this.isActor(me)) {
      const blocked = isMafia ? this.players.filter((p) => MAFIA_TEAM.includes(p.role)).map((p) => p.id)
        : me.role === 'hekim' ? [this.lastSaved] : me.role === 'muhafize' ? [this.lastGuarded, me.id]
          : own?.ability === 'protect' ? [me.lastTarget] : own?.ability === 'guard' ? [me.lastTarget, me.id] : [me.id];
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
      composition: this.composition(Math.max(MIN, this.players.length)),
      customRoles: this.custom,
      trial: this.trial && {
        accused: this.trial.accused, voted: Object.keys(this.trial.votes),
        mine: Object.hasOwn(this.trial.votes, me.id) ? this.trial.votes[me.id] : null,
      },
      evidence: this.evidence.map(({ ids, ...e }) => e),
      event: this.event && { type: this.event.type, round: this.event.round },
      story: this.story && { theme: this.story.theme, lines: this.story.lines },
      memories: ended ? this.memories : null,
      missionResults: ended ? this.missionResults : [],
      rematch: this.rematchVotes,
      voice: voice.view(this, me),
      players: this.players.map((p) => ({
        id: p.id, name: p.name, avatar: p.avatar, bot: p.bot, pid: p.pid, persona: p.persona, voice: !!p.voice,
        connected: p.connected, left: p.left, alive: p.alive, ready: p.ready, afk: p.afk,
        role: ended || (!p.alive && this.phase !== 'lobby') || p.id === me.id || (isMafia && MAFIA_TEAM.includes(p.role)) ? p.role : null,
        voted: this.phase === 'vote' && this.votes.has(p.id),
        skip: ['day', 'questions'].includes(this.phase) && this.skip.has(p.id),
      })),
      spectators: this.spectators.map((s) => ({ id: s.id, name: s.name })),
      me: {
        id: me.id, spectator: me.spectator, role: me.role, alive: me.alive, afk: me.afk, action,
        vote: this.votes.get(me.id) ?? null,
        notes: playing ? me.notes : [],
        mission: playing && me.mission ? { k: me.mission.k, p: me.mission.p } : null,
        doubleVote: playing && LIVE.includes(this.phase) && this.weight(me) > 1,
        silenced: events.silenced(this, me),
      },
      channels,
      candidates: this.candidates,
      turn: this.speaker() && {
        speaker: this.turn.order[this.turn.i],
        no: this.turn.i + 1,
        total: this.turn.order.length,
        next: this.turn.order.slice(this.turn.i + 1).find((id) => this.canSpeak(this.player(id))) ?? null,
      },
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
    const { onChange, onEnd, times, timers, llm, forceEvent, players, spectators, picks, votes, skip, cleanup, ...rest } = this;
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

module.exports = { Room, REACTIONS, GESTURES, DEFAULT_SETTINGS };
