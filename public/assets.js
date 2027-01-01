'use strict';
// Avatarlar (SVG) və səs effektləri (WebAudio) — xarici fayl tələb olunmur.
const PALETTE = ['#a4161a', '#b08d35', '#3d5a80', '#2f6f4e', '#6d3b8c', '#8a4b2a', '#33696f', '#8c2f52', '#5b6b2a', '#444a9c', '#9a5a12', '#52606d'];

let PORTRAITS = {};
function avatarSVG(i) {
  if (PORTRAITS[i]) return `<img src="${PORTRAITS[i]}" alt="">`;
  const bg = PALETTE[i % 12];
  const skin = ['#f1c7a3', '#d9a07a', '#a9714b', '#f5d5bb'][(i * 3) % 4];
  const hats = [
    '<path d="M14 25h36l-2-4h-5l-3-12q-8-4-16 0l-3 12h-5z" fill="#151012"/><path d="M21 20h22v3H21z" fill="#d4af37"/>',
    '<path d="M18 26q0-18 14-18t14 18l-5-6q-9 3-18-1z" fill="#2b1a10"/>',
    '<path d="M16 22q4-14 20-12 12 2 12 13l4 2H16z" fill="#20242c"/>',
    '<path d="M19 30q-5-22 13-22t13 22q-3-14-13-14t-13 14z" fill="#3a1f12"/><circle cx="32" cy="8" r="6" fill="#3a1f12"/>',
  ];
  const extra = [
    '<path d="M24 39q8-5 16 0-8 2-16 0z" fill="#1c1210"/>',
    '<g fill="#0d0b0c"><rect x="22" y="27" width="9" height="6" rx="2"/><rect x="33" y="27" width="9" height="6" rx="2"/><path d="M30 29h4v1h-4z"/></g>',
    '<g fill="none" stroke="#d4af37" stroke-width="1.5"><circle cx="37" cy="30" r="5"/><path d="M41 34l3 12"/></g>',
    '',
  ];
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" fill="${bg}"/>
    <path d="M10 58q4-15 22-15t22 15q-9 6-22 6t-22-6z" fill="#161114"/><path d="M27 44l5 14 5-14z" fill="#eee"/><path d="M30.5 46h3l1.5 10-3 4-3-4z" fill="#b3131b"/>
    <ellipse cx="32" cy="31" rx="12" ry="14" fill="${skin}"/><circle cx="27" cy="30" r="1.6" fill="#201416"/><circle cx="37" cy="30" r="1.6" fill="#201416"/>
    <path d="M28 40q4 2 8 0" stroke="#7a3b33" stroke-width="1.5" fill="none"/>${hats[i % 4]}${extra[(i + Math.floor(i / 4)) % 4]}</svg>`;
}

// Bütün səslər brauzerdə sintez olunur: film tipli gərginlik musiqisi və bir neçə vurğu effekti.
const Sound = (() => {
  let ctx = null;
  let musicBus = null;
  let sfxBus = null;
  let reverb = null;
  let noiseBuffer = null;
  let mood = 'lobby';
  let timer = null;
  let ducked = false;
  const vol = { sfx: 0.7, music: 0.6 };
  // Yeni açar: köhnə versiyadan qalan səviyyələr yeni balansı pozmasın
  try { Object.assign(vol, JSON.parse(localStorage.getItem('volume2')) || {}); } catch {}
  const musicLevel = () => vol.music * (ducked ? 0.22 : 1); // səsli danışıqda musiqi alçalır

  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) {
      ctx = new AC();
      // Ümumi limiter: heç bir səs cırıltı vermir
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -16;
      limiter.ratio.value = 8;
      limiter.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = musicLevel();
      sfxBus = ctx.createGain();
      sfxBus.gain.value = vol.sfx;
      // Kino zalı əks-sədası
      reverb = ctx.createConvolver();
      const ir = ctx.createBuffer(2, ctx.sampleRate * 2.8, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const data = ir.getChannelData(c);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2.6;
      }
      reverb.buffer = ir;
      const wet = ctx.createGain();
      wet.gain.value = 0.32;
      reverb.connect(wet).connect(limiter);
      for (const bus of [musicBus, sfxBus]) { bus.connect(limiter); bus.connect(reverb); }
      noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (!timer) timer = setInterval(tick, 80);
  }

  const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
  function note(midi, at, dur, { type = 'sawtooth', level = 0.1, attack = 0.02, cutoff = 1600, detune = 0, out = musicBus } = {}) {
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = hz(midi);
    o.detune.value = detune;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(f).connect(g).connect(out);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
  // Simli akkord, mis nəfəsli zərbə, zəng
  const strings = (midi, at, dur, level, out) => { for (const detune of [-9, 7]) note(midi, at, dur, { level, attack: dur * 0.35, cutoff: 1100, detune, out }); };
  const brass = (midi, at, dur, level, out) => { for (const detune of [-6, 6]) note(midi, at, dur, { level, attack: dur * 0.45, cutoff: 750, detune, out }); };
  const bell = (midi, at, level, out) => {
    note(midi, at, 2.2, { type: 'sine', level, attack: 0.008, cutoff: 6000, out });
    note(midi + 19, at, 0.9, { type: 'sine', level: level * 0.25, attack: 0.008, cutoff: 8000, out });
  };
  // Böyük təbil (taiko)
  function boom(at, level, out = musicBus) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(110, at);
    o.frequency.exponentialRampToValueAtTime(38, at + 0.3);
    g.gain.setValueAtTime(level, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + 1);
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const n = ctx.createGain();
    src.buffer = noiseBuffer;
    f.type = 'lowpass';
    f.frequency.value = 320;
    n.gain.setValueAtTime(level * 0.8, at);
    n.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    src.connect(f).connect(n).connect(out);
    src.start(at, 0, 0.2);
  }

  // Hər səhnənin öz templəri; akkordlar re minorda (Dm, B♭, Gm, A)
  const CHORDS = [[38, 50, 53, 57], [34, 46, 50, 53], [31, 43, 46, 50], [33, 45, 49, 52]];
  const TRACKS = {
    lobby: { bpm: 84, ost: 'x...x...x...x.x.', drum: 'x...............', motif: [74, null, null, 77, null, null, 76, null, 74, null, null, null, 69, null, null, null] },
    night: { bpm: 66, ost: '................', drum: 'x..x............', motif: [null, null, null, null, 81, null, null, null, null, null, 80, null, null, null, null, null] },
    day: { bpm: 96, ost: 'x.x.x.x.x.x.x.x.', drum: 'x.......x.....x.', motif: [69, null, null, null, 72, null, 74, null, null, null, 77, null, 76, null, null, null] },
    tense: { bpm: 118, ost: 'xxxxxxxxxxxxxxxx', drum: 'x..x..x.x..x.xxx', motif: null },
  };
  const SHAPE = [0, 0, 2, 0, 1, 0, 2, 3, 0, 0, 2, 0, 1, 0, 3, 2];
  let step = 0;
  let nextAt = 0;
  function playStep(track, at, sixteenth) {
    const i = step % 16;
    const bar = Math.floor(step / 16);
    const chord = CHORDS[bar % 4];
    const bar16 = sixteenth * 16;
    if (i === 0) {
      note(chord[0], at, bar16 * 1.05, { type: 'triangle', level: 0.2, attack: 0.4, cutoff: 300 }); // dərin bas
      chord.slice(1).forEach((m) => strings(m, at, bar16 * 1.1, 0.032));
      if (mood === 'tense' && bar % 2 === 1) { brass(chord[0] + 12, at, bar16, 0.07); brass(chord[0] + 19, at, bar16, 0.05); }
    }
    if (track.ost[i] === 'x') {
      note(chord[1 + (SHAPE[i] % 3)] + (SHAPE[i] === 3 ? 12 : 0), at, sixteenth * 1.5,
        { level: i % 4 === 0 ? 0.085 : 0.055, attack: 0.012, cutoff: mood === 'tense' ? 2400 : 1500 });
    }
    if (track.drum[i] === 'x') boom(at, i === 0 ? 0.42 : 0.24);
    if (track.motif && bar % 2 === 1 && track.motif[i] !== null) bell(track.motif[i], at, 0.07);
  }
  function tick() {
    if (!ctx || ctx.state !== 'running') return;
    if (!vol.music || document.hidden) { nextAt = 0; return; }
    const track = TRACKS[mood] ?? TRACKS.night;
    const sixteenth = 60 / track.bpm / 4;
    if (nextAt < ctx.currentTime) nextAt = ctx.currentTime + 0.05;
    while (nextAt < ctx.currentTime + 0.3) {
      playStep(track, nextAt, sixteenth);
      nextAt += sixteenth;
      step += 1;
    }
  }

  // Yalnız dramatik anlar səslənir; düymə, mesaj və qoşulma səsləri yoxdur
  const effects = {
    night: (t) => { boom(t, 0.7, sfxBus); brass(38, t, 2.6, 0.09, sfxBus); brass(44, t, 2.6, 0.06, sfxBus); },
    day: (t) => { boom(t, 0.45, sfxBus); [62, 69, 74].forEach((m, i) => bell(m, t + i * 0.18, 0.1, sfxBus)); },
    vote: (t) => { boom(t, 0.6, sfxBus); boom(t + 0.28, 0.75, sfxBus); brass(39, t + 0.28, 1.8, 0.09, sfxBus); },
    death: (t) => { boom(t, 0.9, sfxBus); [38, 39, 44].forEach((m) => brass(m, t + 0.05, 3, 0.1, sfxBus)); bell(50, t + 0.4, 0.14, sfxBus); },
    heart: (t) => { boom(t, 0.5, sfxBus); boom(t + 0.22, 0.32, sfxBus); },
    win: (t) => { boom(t, 0.7, sfxBus); [50, 57, 62, 66].forEach((m) => brass(m, t, 3.2, 0.08, sfxBus)); [74, 78, 81, 86].forEach((m, i) => bell(m, t + 0.3 + i * 0.22, 0.11, sfxBus)); },
  };

  return {
    unlock,
    vol,
    play(name) { if (vol.sfx && ctx && ctx.state === 'running' && effects[name]) effects[name](ctx.currentTime + 0.02); },
    mood(m) { if (m !== mood) { mood = m; step = 0; } },
    duck(value) { ducked = value; if (musicBus) musicBus.gain.value = musicLevel(); },
    set(kind, value) {
      vol[kind] = value;
      if (musicBus) { musicBus.gain.value = musicLevel(); sfxBus.gain.value = vol.sfx; }
      try { localStorage.setItem('volume2', JSON.stringify(vol)); } catch {}
    },
  };
})();
