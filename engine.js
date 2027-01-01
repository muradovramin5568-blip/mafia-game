const { randomInt } = require('crypto');
const WORDS = require('./words');
const RULES = {
  vowelCost: 250, prizeSector: 1000, prizes: ['Hədiyyə qutusu', 'Oyun dəsti', 'Kitab', 'Sürpriz mükafat'],
  superLetters: 4, turnSeconds: 45,
  sectors: [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 'PRIZE', 'BANKRUPT', 'PASS', 'DOUBLE', 'EXTRA', 'FREE']
};
const ALPHA = { az: 'ABCÇDEƏFGĞHXIİJKQLMNOÖPRSŞTUÜVYZ', ru: 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', en: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' };
const VOWELS = { az: 'AEƏIİOÖUÜ', ru: 'АЕЁИОУЫЭЮЯ', en: 'AEIOU' };
const ROUNDS = ['1-ci raund', '2-ci raund', '3-cü raund', 'Final', 'Superfinal'];
const need = (ok, msg) => { if (!ok) throw new Error(msg); };

class Game {
  constructor(lang = 'az', rules = {}, rand = randomInt) {
    this.lang = ALPHA[lang] ? lang : 'az';
    this.rules = { ...RULES, ...rules, sectors: [...(rules.sectors || RULES.sectors)], prizes: [...(rules.prizes || RULES.prizes)] };
    this.rand = rand; this.players = []; this.stage = -1; this.phase = 'lobby'; this.winners = [];
    this.used = []; this.deck = []; this.say = 'Xoş gəlmisiniz! Yeddi iştirakçı gözləyirik.';
  }
  join(id, name) {
    need(this.phase === 'lobby' && this.players.length < 7, 'Otaq doludur və ya oyun başlayıb');
    need(!this.players.some(p => p.id === id), 'Bu oyunçu artıq qoşulub');
    this.players.push({ id, name: String(name || 'Oyunçu').trim().slice(0, 20) || 'Oyunçu', score: 0, letters: [], out: false, prizes: [], online: true });
  }
  get current() { return this.seats?.[this.turn]; }
  upper(s) { return String(s ?? '').trim().toLocaleUpperCase(this.lang); }
  next() {
    need(['lobby', 'roundEnd'].includes(this.phase), 'Raund hələ bitməyib');
    if (this.phase === 'lobby') {
      need(this.players.length === 7, 'Başlamaq üçün dəqiq 7 oyunçu lazımdır');
      this.deck = WORDS.filter(w => w.lang === this.lang);
    }
    const s = ++this.stage, p = this.players, w = this.winners;
    need(s <= 4, 'Oyun artıq başa çatıb');
    this.seats = [[p[0], p[1], p[2]], [w[0], p[3], p[4]], [w[1], p[5], p[6]], [w[0], w[1], w[2]], [w[3]]][s];
    need(this.seats?.every(Boolean), 'Növbəti raund üçün iştirakçı tapılmadı');
    this.seats.forEach(x => Object.assign(x, { score: 0, letters: [], out: false }));
    need(this.deck.length, 'Bu dildə kifayət qədər sual yoxdur');
    this.q = this.deck.splice(this.rand(this.deck.length), 1)[0];
    Object.assign(this, { turn: 0, used: [], spin: null, extra: false, superWon: false, phase: s === 4 ? 'super' : 'spin' });
    this.say = `${ROUNDS[s]}. İştirakçılar: ${this.seats.map(x => x.name).join(', ')}. Sual: ${this.q.question}`;
  }
  pass(msg) {
    if (this.extra) { this.extra = false; this.phase = 'spin'; this.say = `${msg} Əlavə gediş sizdə qalır.`; return; }
    for (let i = 1; i <= this.seats.length; i++) {
      const t = (this.turn + i) % this.seats.length;
      if (!this.seats[t].out) { this.turn = t; this.phase = this.stage === 4 ? 'super' : 'spin'; this.say = `${msg} Növbə: ${this.current.name}.`; return; }
    }
    this.win([...this.seats].sort((a, b) => b.score - a.score)[0], msg);
  }
  win(p, msg = '') {
    this.winners[this.stage] = p; this.phase = 'roundEnd';
    this.say = `${msg} Cavab: ${this.q.answer}. Raundun qalibi: ${p.name}!`;
  }
  reveal(letter) { this.used.push(letter); return [...this.q.answer].filter(c => c === letter).length; }
  solved() { return [...this.q.answer].every(c => this.used.includes(c)); }
  act(id, type, value) {
    const p = this.current;
    need(p && p.id === id, 'Sizin növbəniz deyil');
    const L = this.upper(value), vowel = VOWELS[this.lang].includes(L);
    const letter = () => need(L.length === 1 && ALPHA[this.lang].includes(L) && !this.used.includes(L), 'Bu hərfi seçmək olmaz');
    if (type === 'spin') {
      need(this.phase === 'spin', 'İndi çarxı fırlatmaq olmaz');
      const index = this.rand(this.rules.sectors.length), v = this.rules.sectors[index];
      this.spin = { index, value: v, n: (this.spin?.n || 0) + 1 };
      if (v === 'PASS') return this.pass('Pas!');
      if (v === 'BANKRUPT') { p.score = 0; return this.pass('Müflis! Xallar sıfırlandı.'); }
      if (v === 'EXTRA') { this.extra = true; this.say = 'Əlavə gediş! Yenidən fırladın.'; return; }
      if (v === 'FREE') {
        const hidden = [...this.q.answer].filter(c => !this.used.includes(c));
        if (!hidden.length) return this.win(p, 'Bütün hərflər açıldı!');
        const free = hidden[this.rand(hidden.length)]; this.reveal(free);
        if (this.solved()) return this.win(p, 'Hədiyyə hərfi sözü tamamladı!');
        this.phase = 'spin'; this.say = `Hədiyyə! ${free} hərfi pulsuz açıldı. Yenidən fırladın.`; return;
      }
      this.phase = v === 'PRIZE' ? 'prize' : 'letter';
      this.say = v === 'PRIZE' ? 'Mükafat sektoru! Mükafatı götürün, yoxsa oyuna davam edin?' : `${v === 'DOUBLE' ? 'İkiqat xal' : v + ' xal'}. Samit hərf seçin.`;
    } else if (type === 'prize') {
      need(this.phase === 'prize', 'Mükafat təklifi yoxdur');
      if (value === 'take') {
        const item = this.rules.prizes[this.rand(this.rules.prizes.length)];
        p.prizes.push(item); p.out = true; this.extra = false; return this.pass(`${p.name} mükafat götürdü: ${item}.`);
      }
      need(value === 'play', 'Yanlış seçim'); this.spin.value = this.rules.prizeSector; this.phase = 'letter'; this.say = 'Oyun davam edir! Samit hərf seçin.';
    } else if (type === 'letter' || type === 'vowel') {
      const buy = type === 'vowel';
      need(this.phase === (buy ? 'spin' : 'letter'), 'İndi hərf seçmək olmaz'); letter();
      need(vowel === buy, buy ? 'Sait seçin' : 'Samit seçin');
      if (buy) { need(p.score >= this.rules.vowelCost, 'Sait almaq üçün xalınız çatmır'); p.score -= this.rules.vowelCost; }
      const n = this.reveal(L); p.letters.push(L);
      if (!n) return this.pass(`${L} hərfi sözdə yoxdur.`);
      if (!buy) p.score += (this.spin.value === 'DOUBLE' ? 200 : Number(this.spin.value)) * n;
      if (this.solved()) return this.win(p, 'Bütün hərflər açıldı!');
      this.phase = 'spin'; this.say = `${L} hərfi var: ${n} dəfə! Yenidən fırladın.`;
    } else if (type === 'solve') {
      need(['spin', 'letter'].includes(this.phase), 'İndi cavab demək olmaz');
      if (L === this.q.answer) return this.win(p, 'Düzgün cavab!');
      p.out = true; this.extra = false; this.pass(`Səhv cavab! ${p.name} bu raunddan çıxır.`);
    } else if (type === 'superLetter') {
      need(this.phase === 'super', 'Superfinal mərhələsi deyil'); letter();
      this.reveal(L); p.letters.push(L);
      if (this.used.length >= this.rules.superLetters) { this.phase = 'superSolve'; this.say = 'Hərflər seçildi. İndi sözü tapın — bir cəhdiniz var.'; }
      else this.say = `${L} hərfi seçildi. Daha ${this.rules.superLetters - this.used.length} hərf seçin.`;
    } else if (type === 'superSolve') {
      need(this.phase === 'superSolve', 'Əvvəlcə superfinal hərflərini seçin');
      this.superWon = L === this.q.answer; this.phase = 'end';
      this.say = `${this.superWon ? 'Superfinalı qazandınız!' : 'Bu dəfə alınmadı.'} Cavab: ${this.q.answer}. Çempion: ${p.name}.`;
    } else need(false, 'Naməlum əmr');
  }
  timeout() {
    if (['spin', 'letter', 'prize'].includes(this.phase)) { this.extra = false; this.pass('Vaxt bitdi!'); }
    else if (['super', 'superSolve'].includes(this.phase)) { this.superWon = false; this.phase = 'end'; this.say = `Vaxt bitdi! Cavab: ${this.q.answer}.`; }
  }
  view() {
    const done = ['roundEnd', 'end'].includes(this.phase);
    const pub = ({ id, ...p }) => p;
    return { lang: this.lang, phase: this.phase, round: ROUNDS[this.stage] || 'Lobbi', say: this.say, spin: this.spin,
      sectors: this.rules.sectors, alphabet: [...ALPHA[this.lang]], vowels: VOWELS[this.lang], used: this.used,
      question: this.q?.question, category: this.q?.category, turn: this.turn, currentPlayer: this.current?.name || null,
      board: this.q ? [...this.q.answer].map(c => done || this.used.includes(c) ? c : null) : [],
      lobby: this.players.map(p => p.name), seats: (this.seats || []).map(pub),
      stage: this.stage, totalRounds: 5, vowelCost: this.rules.vowelCost, superLetters: this.rules.superLetters };
  }
}
module.exports = { Game, RULES };
