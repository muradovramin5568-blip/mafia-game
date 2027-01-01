'use strict';
// Rol emblemləri, yağış/şimşək və kinematoqrafik səhnələr (xarici fayl tələb olunmur)
const EMBLEM = {
  mafia: '<path d="M14 46c2-12 10-16 18-16s16 4 18 16M20 30c0-14 4-20 12-20s12 6 12 20M12 30h40"/><path d="M28 38l4 4 4-4-4 14z" fill="currentColor"/>',
  don: '<path d="M10 28h44M18 28l3-16q11 5 22 0l3 16M20 24h24"/><path d="M16 46q8-10 16-2 8-8 16 2-8 6-16-1-8 7-16 1z" fill="currentColor"/>',
  komissar: '<circle cx="27" cy="27" r="15"/><path d="M38 38l15 15" stroke-width="6"/><path d="M27 18l3 6 6 1-4.5 4 1 6-5.5-3-5.500 3 1-6-4.500-4 6-1z" fill="currentColor"/>',
  hekim: '<path d="M25 10h14v15h15v14H39v15H25V39H10V25h15z"/><path d="M14 32h10l4-8 7 16 4-8h11"/>',
  sakin: '<path d="M8 30L32 10l24 20M14 27v27h36V27"/><path d="M27 54V39h10v15"/>',
  maniak: '<path d="M20 54L38 20"/><path d="M30 14q14-10 24 8-10 2-12 12-10-4-16-12z" fill="currentColor"/>',
  muhafize: '<path d="M32 8l20 8v14q-2 18-20 26-18-8-20-26V16z"/><path d="M23 32l7 7 12-14"/>',
  jurnalist: '<path d="M10 14h36v36H14q-4 0-4-4zM46 22h8v24q0 4-4 4h-4"/><path d="M17 22h22M17 31h9v10h-9zM31 31h9M31 38h9"/>',
};
const emblem = (role) => `<svg viewBox="0 0 64 64" class="emblem" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EMBLEM[role] || ''}</svg>`;

const Weather = (() => {
  const canvas = document.getElementById('weather');
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let drops = [];
  let night = true;
  let flashAt = performance.now() + 9000;
  let onThunder = () => {};
  function resize() {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    drops = Array.from({ length: Math.min(220, Math.round(innerWidth / 6)) }, () => ({
      x: Math.random() * innerWidth, y: Math.random() * innerHeight, v: 9 + Math.random() * 9, l: 10 + Math.random() * 18,
    }));
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!night) return;
    ctx.strokeStyle = 'rgba(180,195,235,.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of drops) {
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.l * 0.18, d.y + d.l);
      d.y += d.v;
      d.x -= d.v * 0.18;
      if (d.y > canvas.height) { d.y = -d.l; d.x = Math.random() * (canvas.width + 100); }
    }
    ctx.stroke();
    if (now > flashAt) {
      const age = now - flashAt;
      // Yumşaq, tək parıltı (gözü yormasın)
      ctx.fillStyle = `rgba(200,210,255,${0.16 * Math.max(0, 1 - age / 500)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (age > 500) { flashAt = now + 14000 + Math.random() * 20000; onThunder(); }
    }
  }
  if (!still) { resize(); addEventListener('resize', resize); requestAnimationFrame(frame); }
  return { set(isNight) { night = isNight; }, thunder(fn) { onThunder = fn; } };
})();

// Gecə / səhər səhnəsi üçün fon
const SCENE = {
  night: '<svg viewBox="0 0 200 120"><circle cx="100" cy="42" r="26" fill="#e9e6da"/><circle cx="112" cy="36" r="24" fill="#08060c"/><path d="M0 120V84h18V66h16v30h14V50h8l4-12 4 12h8v40h16V72h22v24h14V58h20v34h16V76h18V88h22v32z" fill="#000"/><g fill="#ffd56a"><path d="M56 62h4v5h-4zM26 74h4v4h-4zM142 68h4v5h-4zM98 82h4v4h-4zM176 86h4v4h-4z"/></g></svg>',
  day: '<svg viewBox="0 0 200 120"><circle cx="100" cy="72" r="30" fill="#ffc44d"/><g stroke="#ffc44d" stroke-width="3" stroke-linecap="round"><path d="M100 26V12M58 40l-10-9M142 40l10-9M42 72H26M158 72h16"/></g><path d="M0 120V92h18V78h16v18h14V70h16v24h16V84h22v12h14V74h20v20h16V82h18v12h22v26z" fill="#120806"/></svg>',
};
