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

const Sound = (() => {
  let ctx = null;
  let musicGain = null;
  let mood = 'night';
  let timer = null;
  const vol = { sfx: 1, music: 0.3 };
  try { Object.assign(vol, JSON.parse(localStorage.getItem('volume')) || {}); } catch {}

  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) {
      ctx = new AC();
      musicGain = ctx.createGain();
      musicGain.gain.value = vol.music;
      musicGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (!timer) { timer = setInterval(bar, 4000); bar(); }
  }
  function tone(freq, start, dur, type = 'sine', level = 0.15, out = null) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t = ctx.currentTime + start;
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level * (out ? 1 : vol.sfx)), t + (out ? 0.8 : 0.03));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out || ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  // Sintez edilən fon musiqisi: gecə tutqun, gündüz daha işıqlı akkordlar
  const CHORDS = {
    night: [[110, 130.8, 164.8], [87.3, 110, 130.8], [98, 116.5, 146.8], [82.4, 103.8, 123.5]],
    day: [[130.8, 164.8, 196], [146.8, 174.6, 220], [110, 138.6, 164.8], [98, 123.5, 146.8]],
  };
  let step = 0;
  // Yağış: süzgəcdən keçirilmiş küy
  let rainGain = null;
  function noise(seconds) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }
  function burst(seconds, freq, level, delay = 0, type = 'lowpass') {
    const src = noise(seconds);
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    g.gain.setValueAtTime(Math.max(0.0002, level * vol.sfx), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(t);
  }
  function rain() {
    if (!rainGain) {
      const src = noise(3);
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1800;
      filter.Q.value = 0.4;
      rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      src.connect(filter).connect(rainGain).connect(ctx.destination);
      src.start();
    }
    rainGain.gain.setTargetAtTime(mood === 'night' ? vol.music * 0.12 : 0, ctx.currentTime, 1);
  }
  function bar() {
    if (!ctx || ctx.state !== 'running') return;
    rain();
    if (!vol.music || document.hidden) return;
    const chord = CHORDS[mood][step++ % 4];
    chord.forEach((f) => tone(f, 0, 4.5, 'sine', 0.09, musicGain));
    tone(chord[2] * 2, 2, 1.8, 'triangle', 0.03, musicGain);
  }
  const effects = {
    join: () => { tone(520, 0, 0.15); tone(780, 0.1, 0.2); },
    click: () => tone(300, 0, 0.08, 'triangle', 0.1),
    night: () => [196, 155, 130].forEach((f, i) => tone(f, i * 0.35, 1.2, 'sine', 0.2)),
    day: () => [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.12, 0.5, 'triangle')),
    vote: () => { tone(220, 0, 0.2, 'square', 0.08); tone(220, 0.25, 0.2, 'square', 0.08); },
    death: () => { burst(0.5, 900, 0.7); tone(90, 0.1, 1.1, 'sawtooth', 0.2); tone(65, 0.3, 1.4, 'sawtooth', 0.18); },
    thunder: () => { burst(2.5, 180, 0.6); burst(1.6, 90, 0.5, 0.4); },
    heart: () => { tone(60, 0, 0.16, 'sine', 0.4); tone(52, 0.22, 0.2, 'sine', 0.3); },
    card: () => { burst(0.18, 3500, 0.25, 0, 'highpass'); burst(0.12, 2500, 0.2, 0.12, 'highpass'); },
    win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.16, 0.45, 'triangle', 0.18)),
    message: () => tone(900, 0, 0.07, 'sine', 0.05),
  };
  return {
    unlock,
    vol,
    play(name) { if (vol.sfx && ctx && ctx.state === 'running') effects[name]?.(); },
    mood(m) { mood = m; if (ctx && ctx.state === 'running') rain(); },
    set(kind, value) {
      vol[kind] = value;
      if (kind === 'music' && musicGain) { musicGain.gain.value = value; rain(); }
      try { localStorage.setItem('volume', JSON.stringify(vol)); } catch {}
    },
  };
})();
