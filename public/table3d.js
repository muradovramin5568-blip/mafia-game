// 3D masa və personajlar (three.js). Oyun məntiqi yoxdur — yalnız görüntü.
import * as THREE from './vendor/three.min.js';

const SKINS = ['#e8b996', '#cf9670', '#9c6745', '#efcbb0'];
const HAIR = ['#1c1210', '#2b1a10', '#15161a', '#3a1f12'];
const TABLE_Y = 1.0;

const mat = (color, roughness = 0.75, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
function mesh(geometry, material, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent?.add(m);
  return m;
}
const ball = (r, material, x, y, z, parent, sx = 1, sy = 1, sz = 1) => {
  const m = mesh(new THREE.SphereGeometry(r, 24, 18), material, x, y, z, parent);
  m.scale.set(sx, sy, sz);
  return m;
};
// İki nöqtə arasında yuvarlaq uclu silindr (qol üçün)
function limb(from, to, radius, material, parent) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const dir = b.clone().sub(a);
  const m = mesh(new THREE.CapsuleGeometry(radius, dir.length(), 6, 12), material, 0, 0, 0, parent);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

// Gövdənin profili: [radius, hündürlük]
const PROFILE = [[0.001, 0.5], [0.25, 0.52], [0.24, 0.72], [0.25, 0.92], [0.31, 1.14], [0.35, 1.3], [0.31, 1.39], [0.17, 1.46], [0.08, 1.49]];
const DEPTH = 0.64;
function radiusAt(y) {
  for (let i = 1; i < PROFILE.length; i++) {
    const [r0, y0] = PROFILE[i - 1];
    const [r1, y1] = PROFILE[i];
    if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0 || 1);
  }
  return 0.08;
}
// Gövdənin ön səthinə yapışan parça (köynək, qalstuk, yaxalıq)
function decal(y0, y1, edges, lift, material, parent) {
  const geometry = new THREE.PlaneGeometry(1, 1, 8, 12);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5;
    const v = pos.getY(i) + 0.5;
    const y = y0 + (y1 - y0) * v;
    const [left, right] = edges(v);
    const x = left + (right - left) * u;
    const r = radiusAt(y);
    const z = Math.sqrt(Math.max(0, r * r - x * x)) * DEPTH + lift;
    pos.setXYZ(i, x, y, z);
  }
  geometry.computeVertexNormals();
  return mesh(geometry, material, 0, 0, 0, parent);
}

function chair(parent) {
  const wood = mat('#2a150b', 0.55);
  const leather = mat('#3d0a10', 0.45);
  mesh(new THREE.BoxGeometry(0.74, 0.1, 0.62), leather, 0, 0.47, -0.04, parent);
  mesh(new THREE.BoxGeometry(0.62, 0.8, 0.08), leather, 0, 1.0, -0.33, parent);
  for (const x of [-0.34, 0.34]) {
    limb([x, 0, -0.33], [x, 1.45, -0.34], 0.035, wood, parent);
    limb([x, 0, 0.23], [x, 0.46, 0.23], 0.035, wood, parent);
    ball(0.055, mat('#b8912f', 0.3, 0.8), x, 1.5, -0.34, parent);
  }
  limb([-0.34, 1.42, -0.34], [0.34, 1.42, -0.34], 0.04, wood, parent);
}

function buildHead(i, skin, head) {
  const skinMat = mat(skin, 0.58);
  const hairMat = mat(HAIR[i % 4], 0.85);
  const style = i % 4;
  const extra = (i + Math.floor(i / 4)) % 4;
  ball(0.185, skinMat, 0, 0.02, 0, head, 0.93, 1.14, 0.98);
  ball(0.12, skinMat, 0, -0.07, 0.04, head, 1.05, 0.9, 1);            // çənə
  for (const s of [-1, 1]) {
    ball(0.04, skinMat, s * 0.172, 0.01, 0, head, 0.55, 1, 0.8);       // qulaq
    ball(0.033, mat('#f4eee6', 0.3), s * 0.065, 0.045, 0.158, head, 1.15, 0.75, 0.6);
    ball(0.016, mat(['#3b2314', '#1d2b3a', '#1b120c', '#2c3b22'][i % 4], 0.15), s * 0.065, 0.045, 0.181, head);
    const lid = mesh(new THREE.TorusGeometry(0.034, 0.008, 6, 14, Math.PI), skinMat, s * 0.065, 0.048, 0.171, head);
    lid.scale.set(1.15, 0.75, 1);
    limb([s * 0.028, 0.096 - (extra === 0 ? 0.008 : 0), 0.178], [s * 0.105, 0.104, 0.165], 0.009, hairMat, head);
  }
  limb([0, 0.045, 0.178], [0, -0.025, 0.21], 0.018, skinMat, head);    // burun
  ball(0.026, skinMat, 0, -0.03, 0.2, head, 1.2, 0.85, 1);
  const lips = mat(style === 3 ? '#a8323f' : '#8d4a43', 0.4);
  ball(0.04, lips, 0, -0.085, 0.17, head, 1.35, 0.2, 0.4);
  ball(0.036, lips, 0, -0.103, 0.166, head, 1.25, 0.24, 0.4);

  // saç: arxa və yuxarı
  const cap = mesh(new THREE.SphereGeometry(0.197, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.52), hairMat, 0, 0.045, -0.012, head);
  cap.scale.set(0.97, 1.13, 1.02);
  cap.rotation.x = -0.42;
  if (style === 3) {
    ball(0.17, hairMat, 0, -0.02, -0.08, head, 1.15, 1.3, 0.75);
    ball(0.085, hairMat, 0, 0.26, -0.07, head);
    for (const s of [-1, 1]) ball(0.07, hairMat, s * 0.16, -0.08, -0.03, head, 0.7, 1.9, 1);
    ball(0.016, mat('#e8c35a', 0.2, 0.9), 0.176, -0.045, 0.01, head);
    ball(0.016, mat('#e8c35a', 0.2, 0.9), -0.176, -0.045, 0.01, head);
  }
  if (style === 0 || style === 2) {
    const felt = mat(style === 0 ? '#17121a' : '#2a2f3a', 0.9);
    const hat = new THREE.Group();
    head.add(hat);
    hat.position.set(0, 0.175, -0.01);
    hat.rotation.x = -0.1;
    if (style === 0) {
      mesh(new THREE.CylinderGeometry(0.29, 0.3, 0.02, 36), felt, 0, 0, 0, hat);
      mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.17, 36), felt, 0, 0.09, 0, hat);
      mesh(new THREE.CylinderGeometry(0.187, 0.193, 0.045, 36), mat('#c9a035', 0.35, 0.7), 0, 0.035, 0, hat);
    } else {
      ball(0.2, felt, 0, 0.015, 0, hat, 1.03, 0.5, 1.07);
      mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.018, 28, 1, false, -Math.PI / 2, Math.PI), felt, 0, -0.005, 0.12, hat);
    }
  }
  if (extra === 0 && style !== 3) {
    for (const s of [-1, 1]) limb([0, -0.055, 0.192], [s * 0.075, -0.075, 0.172], 0.014, hairMat, head);
  } else if (extra === 1) {
    const glass = mat('#08080a', 0.08, 0.6);
    for (const s of [-1, 1]) {
      mesh(new THREE.BoxGeometry(0.095, 0.055, 0.012), glass, s * 0.067, 0.047, 0.198, head);
      limb([s * 0.112, 0.06, 0.195], [s * 0.178, 0.045, 0.02], 0.006, glass, head);
    }
    limb([-0.02, 0.062, 0.2], [0.02, 0.062, 0.2], 0.006, glass, head);
  } else if (extra === 2) {
    const gold = mat('#d4af37', 0.25, 0.9);
    mesh(new THREE.TorusGeometry(0.048, 0.006, 8, 28), gold, 0.067, 0.045, 0.195, head);
    limb([0.105, 0.015, 0.19], [0.15, -0.2, 0.14], 0.003, gold, head);
  }
}

function character(i, palette) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const suit = mat(new THREE.Color(palette).multiplyScalar(0.55), 0.82);
  const lapel = mat(new THREE.Color(palette).multiplyScalar(0.3), 0.6);
  const skin = SKINS[(i * 3) % 4];
  const torso = mesh(new THREE.LatheGeometry(PROFILE.map(([r, y]) => new THREE.Vector2(r, y)), 36), suit, 0, 0, 0, body);
  torso.scale.z = DEPTH;
  decal(1.0, 1.46, (v) => [-0.015 - 0.1 * v, 0.015 + 0.1 * v], 0.008, mat('#eee8dc', 0.6), body);
  decal(1.04, 1.41, (v) => { const w = 0.016 + 0.022 * Math.sin(Math.PI * Math.min(1, v * 1.1)); return [-w, w]; }, 0.017, mat('#a3121b', 0.35), body);
  for (const s of [-1, 1]) decal(0.98, 1.45, (v) => [s * (0.012 + 0.09 * v), s * (0.04 + 0.16 * v)].sort((a, b) => a - b), 0.014, lapel, body);
  ball(0.012, mat('#d4af37', 0.3, 0.8), 0, 0.92, radiusAt(0.92) * DEPTH + 0.01, body);
  mesh(new THREE.CylinderGeometry(0.068, 0.08, 0.14, 20), mat(skin, 0.6), 0, 1.51, 0, body);
  const collar = mesh(new THREE.TorusGeometry(0.083, 0.018, 8, 28), mat('#f2ede2', 0.55), 0, 1.47, 0, body);
  collar.rotation.x = Math.PI / 2;
  // Qollar çiyindən fırlanan qruplardır ki, jest göstərə bilsinlər
  const arms = [];
  for (const s of [-1, 1]) {
    ball(0.105, suit, s * 0.27, 1.32, 0, body, 1, 0.9, 0.85);
    const arm = new THREE.Group();
    const at = (x, y, z) => [x - s * 0.31, y - 1.31, z];
    arm.position.set(s * 0.31, 1.31, 0);
    body.add(arm);
    arms.push(arm);
    limb(at(s * 0.31, 1.31, 0), at(s * 0.4, 1.02, 0.16), 0.078, suit, arm);
    limb(at(s * 0.4, 1.02, 0.16), at(s * 0.2, 1.07, 0.46), 0.064, suit, arm);
    limb(at(s * 0.215, 1.066, 0.435), at(s * 0.2, 1.07, 0.47), 0.056, mat('#f2ede2', 0.6), arm);
    ball(0.062, mat(skin, 0.6), ...at(s * 0.18, 1.072, 0.53), arm, 0.95, 0.62, 1.25);
    limb(at(s * 0.125, 1.068, 0.53), at(s * 0.1, 1.062, 0.58), 0.018, mat(skin, 0.6), arm);
    limb([s * 0.14, 0.56, 0], [s * 0.16, 0.55, 0.45], 0.1, lapel, root);
  }
  // Göstərən qol: düz uzanmış, yalnız jest zamanı görünür
  const pointer = new THREE.Group();
  pointer.position.set(0.31, 1.31, 0);
  pointer.visible = false;
  body.add(pointer);
  limb([0, 0, 0], [0, 0, 0.5], 0.07, suit, pointer);
  limb([0, 0, 0.47], [0, 0, 0.53], 0.056, mat('#f2ede2', 0.6), pointer);
  ball(0.058, mat(skin, 0.6), 0, 0, 0.6, pointer, 0.9, 0.8, 1.15);
  limb([0, 0.01, 0.64], [0, 0.01, 0.76], 0.018, mat(skin, 0.6), pointer);
  const head = new THREE.Group();
  head.position.set(0, 1.72, 0.01);
  body.add(head);
  buildHead(i, skin, head);
  const mouth = ball(0.034, mat('#2a0b0d', 0.6), 0, -0.095, 0.172, head, 1.2, 0.1, 0.5);
  mouth.visible = false;
  const colors = [];
  body.traverse((o) => { if (o.isMesh) colors.push([o.material, o.material.color.clone()]); });
  return { root, body, head, arms, pointer, mouth, colors, dead: false, gesture: null };
}

function noiseTexture(base, spread, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * size * 0.35; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * spread})`;
    g.fillRect(Math.random() * size, Math.random() * size, 1.5, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function buildTable(rx, rz) {
  const g = new THREE.Group();
  const wood = mat('#3a1c0c', 0.32, 0.1);
  wood.map = noiseTexture('#a5734a', 0.25);
  wood.map.repeat.set(6, 1);
  const felt = new THREE.MeshStandardMaterial({ map: noiseTexture('#570c15', 0.16), roughness: 0.96 });
  felt.map.repeat.set(3, 3);
  const disc = (r, h, material, y) => {
    const m = mesh(new THREE.CylinderGeometry(1, 1, h, 72), material, 0, y, 0, g);
    m.scale.set(rx * r, 1, rz * r);
    return m;
  };
  disc(1, 0.13, wood, TABLE_Y - 0.085);
  disc(0.86, 0.02, felt, TABLE_Y - 0.012);
  const ring = (r, tube, material, y) => {
    const points = [];
    for (let i = 0; i < 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(a) * rx * r, y, Math.sin(a) * rz * r));
    }
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 160, tube, 12, true), material, 0, 0, 0, g);
  };
  ring(0.965, 0.07, mat('#1a0b09', 0.35), TABLE_Y - 0.02);           // dəri kənar
  ring(0.875, 0.012, mat('#d4af37', 0.25, 0.9), TABLE_Y);            // qızılı xətt
  ring(0.99, 0.016, mat('#b8912f', 0.3, 0.85), TABLE_Y - 0.11);
  mesh(new THREE.CylinderGeometry(0.32, 0.45, 0.85, 32), wood, 0, 0.43, 0, g);
  mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.08, 40), wood, 0, 0.04, 0, g);
  return g;
}

function create() {
  const canvas = document.createElement('canvas');
  canvas.className = 'stage3d';
  canvas.setAttribute('aria-hidden', 'true');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);

  const hemi = new THREE.HemisphereLight('#8f9cc4', '#2a140c', 1.1);
  const lamp = new THREE.SpotLight('#ffd9a0', 90, 0, 0.85, 0.6, 1.6);
  lamp.position.set(0, 6.2, 0.8);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.bias = -0.0004;
  const front = new THREE.DirectionalLight('#ffe6cf', 1.15);
  front.position.set(2, 5, 7);
  const rim = new THREE.DirectionalLight('#5f7cff', 1.4);
  rim.position.set(-4, 4, -6);
  const accusedLight = new THREE.PointLight('#ff2a30', 0, 4, 1.5);
  const voiceLight = new THREE.PointLight('#ffd27a', 0, 3.5, 1.5);
  scene.add(hemi, lamp, front, rim, accusedLight, voiceLight);
  let speakerSpot = null; // söz növbəsində kamera bu tərəfə meyl edir

  scene.background = new THREE.Color('#07060a');
  scene.fog = new THREE.Fog('#07060a', 12, 30);

  // Taxta döşəmə
  const planks = noiseTexture('#3b2416', 0.2, 512);
  const pg = planks.image.getContext('2d');
  pg.fillStyle = 'rgba(0,0,0,.55)';
  for (let x = 0; x < 512; x += 64) {
    pg.fillRect(x, 0, 3, 512);
    pg.fillRect(x, (x * 5) % 512, 64, 3);
  }
  planks.repeat.set(5, 5);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 64), new THREE.MeshStandardMaterial({ map: planks, roughness: 0.55, metalness: 0.1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Otaq: divar, ay işığı düşən pəncərələr, pərdələr, divar çıraqları
  const room = new THREE.Group();
  scene.add(room);
  mesh(new THREE.BoxGeometry(22, 9, 0.2), mat('#1a0f14', 0.95), 0, 4.5, -0.2, room);
  mesh(new THREE.BoxGeometry(22, 1.3, 0.1), mat('#2a150b', 0.5), 0, 0.65, -0.05, room);
  const moon = new THREE.MeshBasicMaterial({ color: '#31497c' });
  const velvet = mat('#4a0b12', 0.8);
  for (const x of [-4.2, 0, 4.2]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.4), moon);
    pane.position.set(x, 3.1, -0.08);
    room.add(pane);
    for (const dx of [-0.75, 0, 0.75]) mesh(new THREE.BoxGeometry(0.07, 3.5, 0.08), velvet, x + dx, 3.1, -0.04, room);
    for (const y of [1.4, 2.55, 3.7, 4.8]) mesh(new THREE.BoxGeometry(1.57, 0.07, 0.08), velvet, x, y, -0.04, room);
    for (const s of [-1, 1]) {
      for (let f = 0; f < 3; f++) mesh(new THREE.CylinderGeometry(0.13, 0.17, 4.4, 12), velvet, x + s * (0.98 + f * 0.19), 2.6, 0.06, room);
    }
  }
  const glowMap = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,.4)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const glows = [-2.1, 2.1, -6.3, 6.3].map((x) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap, color: '#ff9a3c', blending: THREE.AdditiveBlending, depthWrite: false }));
    sprite.position.set(x, 2.9, 0.25);
    sprite.scale.set(1.5, 1.5, 1);
    room.add(sprite);
    return sprite;
  });

  // Lampadan masaya düşən işıq konusu
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 2.5, 4.6, 48, 1, true),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { color: { value: new THREE.Color('#ffcf8a') } },
      vertexShader: 'varying float h; varying vec3 n; varying vec3 v; void main(){ h = uv.y; vec4 p = modelViewMatrix * vec4(position,1.0); n = normalize(normalMatrix * normal); v = normalize(-p.xyz); gl_Position = projectionMatrix * p; }',
      fragmentShader: 'uniform vec3 color; varying float h; varying vec3 n; varying vec3 v; void main(){ float edge = pow(abs(dot(normalize(n), normalize(v))), 2.2); gl_FragColor = vec4(color, 0.085 * edge * smoothstep(0.0, 0.35, h) * (0.35 + h)); }',
    }),
  );
  beam.position.set(0, TABLE_Y + 2.35, 0);
  scene.add(beam);

  // İşıqda uçuşan toz
  const dustAt = new Float32Array(260 * 3);
  for (let i = 0; i < 260; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 2.4;
    dustAt.set([Math.cos(a) * r, TABLE_Y + 0.2 + Math.random() * 3, Math.sin(a) * r], i * 3);
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustAt, 3));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
    map: glowMap, color: '#ffd9a0', size: 0.05, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  scene.add(dust);

  // Kino kamerası: giriş uçuşu, yavaş hərəkət, dramatik yaxınlaşma
  const base = { target: new THREE.Vector3(0, 0.95, 0), dir: new THREE.Vector3(0, 0.7, 1), distance: 9 };
  const look = new THREE.Vector3(0, 0.95, 0);
  let introAt = 0;
  let sceneKey = '';
  let closeUp = null; // { x, z, until }
  let view = { cards: [], places: [], width: 600, height: 600, tall: false };

  let table = null;
  let shape = '';
  let chairs = [];
  const people = new Map(); // açar → personaj
  let data = null;
  let last = 0;
  let lastRoom = null;
  let knownDead = new Set();

  function release(object) {
    object.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      o.material.map?.dispose();
      o.material.dispose();
    });
    scene.remove(object);
  }

  function seatPosition(k, n, mine, rx, rz) {
    const angle = Math.PI / 2 + (2 * Math.PI * (k - mine)) / n; // siz həmişə öndəsiniz
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // ellipsin normalı boyunca masadan kənara
    const nx = c / rx;
    const nz = s / rz;
    const len = Math.hypot(nx, nz);
    const x = c * rx + (nx / len) * 0.42;
    const z = s * rz + (nz / len) * 0.42;
    return { x, z, turn: Math.atan2(-nx, -nz), front: s };
  }

  // Bütün oturacaqlar kadra sığan əsas kamera mövqeyi
  function frame(points, aspect, tall) {
    camera.aspect = aspect;
    base.dir.set(0, tall ? 1.12 : 0.64, 1).normalize();
    let distance = 5;
    for (let i = 0; i < 60; i++) {
      camera.position.copy(base.target).addScaledVector(base.dir, distance);
      camera.lookAt(base.target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const outside = points.some((p) => {
        const v = p.clone().project(camera);
        return Math.abs(v.x) > (tall ? 0.86 : 0.88) || v.y > (data?.height ? 0.64 : 0.72) || v.y < -0.82;
      });
      if (!outside) break;
      distance *= 1.04;
    }
    base.distance = distance;
  }

  function moveCamera(now) {
    const t = now / 1000;
    const calm = data?.steady; // səsvermə və gecə seçimi zamanı düymələr tərpənməsin
    const intro = Math.max(0, 1 - (now - introAt) / 3200) ** 3;
    const near = closeUp && now < closeUp.until ? closeUp : null;
    const swing = (calm ? 0 : Math.sin(t * 0.13) * (view.tall ? 0.035 : 0.09)) + intro * 0.9;
    const spot = near ? null : speakerSpot;
    const distance = base.distance * (1 + intro * 0.55) * (near ? 0.74 : spot ? 0.9 : 1) * (calm ? 1 : 1 + Math.sin(t * 0.21) * 0.012);
    const want = near ? new THREE.Vector3(near.x * 0.55, 1.25, near.z * 0.55)
      : spot ? new THREE.Vector3(spot.x * 0.28, 1.1, spot.z * 0.28) : base.target;
    look.lerp(want, 0.06);
    const dir = base.dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), swing);
    const position = look.clone().addScaledVector(dir, distance);
    if (intro > 0 || !camera.userData.ready) camera.position.copy(position);
    else camera.position.lerp(position, 0.07);
    camera.userData.ready = true;
    camera.lookAt(look);
    camera.updateMatrixWorld();
  }

  // Lövhələr kamera ilə birlikdə hərəkət edir
  function placeCards() {
    const { cards, places, width, height, tall } = view;
    const spots = cards.map((card, k) => {
      const p = places[k];
      const below = p.front > 0.45;
      const v = new THREE.Vector3(p.x, below ? 1.05 : 2.08, p.z).project(camera);
      const half = tall ? 40 : 60;
      const h = card.offsetHeight;
      const min = below ? 0 : data?.height ? 44 + h : 60;
      const x = Math.min(width - half, Math.max(half, (v.x + 1) * 0.5 * width));
      const y = Math.min(height - (below ? 70 : 0), Math.max(min, (1 - v.y) * 0.5 * height));
      card.classList.toggle('below', below);
      return { card, x, w: card.offsetWidth, h, below, top: below ? y : y - h };
    });
    // Sıx otaqda lövhələr üst-üstə düşməsin: sonrakı aşağı sürüşür
    const placed = [];
    for (const a of spots.sort((m, n) => m.top - n.top)) {
      for (const b of placed) {
        if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && a.top < b.top + b.h && a.top + a.h > b.top) a.top = b.top + b.h + 2;
      }
      a.top = Math.min(a.top, height - a.h - 2);
      placed.push(a);
      placed.sort((m, n) => m.top - n.top);
      a.card.style.left = `${a.x}px`;
      a.card.style.top = `${a.below ? a.top : a.top + a.h}px`;
    }
  }

  // Səhnə başlığı: "Gecə 1", "Səsvermə" və s.
  let pending = 0;
  // Eyni yeniləmədə açılan kartı görmək üçün bir an gözləyirik
  function caption(box, text) {
    clearTimeout(pending);
    pending = setTimeout(() => showCaption(box, text), 120);
  }
  function showCaption(box, text) {
    // Rol kartı və ya ölüm səhnəsi açıqdırsa, başlıq onlar bağlanandan sonra göstərilir
    if (document.querySelector('#reveal:not(.hidden), #verdict:not(.hidden)')) {
      pending = setTimeout(() => showCaption(box, text), 300);
      return;
    }
    box.querySelector('.cine')?.remove();
    const node = document.createElement('div');
    node.className = 'cine';
    const title = document.createElement('span');
    title.textContent = text;
    node.append(title);
    node.addEventListener('animationend', (e) => { if (e.target === node) node.remove(); });
    box.append(node);
  }

  // box: konteyner; cards: oyunçu lövhələri (seats ilə eyni sıra)
  function layout(box, cards, seats, info) {
    data = info;
    const width = box.clientWidth || 600;
    const tall = width < 640;
    const height = info.height || (tall ? 620 : 600);
    box.style.height = `${height}px`;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);

    const n = seats.length;
    const grow = n > 8 ? 1.12 : 1;
    const rx = (tall ? 1.35 : 2.9) * grow;
    const rz = (tall ? 2.35 : 1.75) * grow;
    if (shape !== `${rx}:${rz}`) {
      shape = `${rx}:${rz}`;
      if (table) release(table);
      table = buildTable(rx, rz);
      scene.add(table);
    }
    const mine = Math.max(0, seats.findIndex((s) => s.me));
    const places = seats.map((_, k) => seatPosition(k, n, mine, rx, rz));

    chairs.forEach(release);
    chairs = places.map((p) => {
      const g = new THREE.Group();
      chair(g);
      g.position.set(p.x, 0, p.z);
      g.rotation.y = p.turn;
      scene.add(g);
      return g;
    });

    const used = new Set();
    seats.forEach((seat, k) => {
      if (seat.empty || seat.left) return;
      const key = `${seat.id}:${seat.avatar}`;
      used.add(key);
      let person = people.get(key);
      if (!person) {
        person = character(seat.avatar, seat.color);
        person.phase = Math.random() * 7;
        people.set(key, person);
        scene.add(person.root);
      }
      const p = places[k];
      person.seat = seat;
      person.turn = p.turn;
      person.root.position.set(p.x, 0, p.z);
      person.root.rotation.y = p.turn;
      if (person.dead !== seat.dead) {
        person.dead = seat.dead;
        for (const [material, color] of person.colors) {
          const grey = color.r * 0.3 + color.g * 0.59 + color.b * 0.11;
          material.color.copy(color);
          if (seat.dead) material.color.setRGB(grey * 0.4, grey * 0.4, grey * 0.45);
        }
      }
    });
    for (const [key, person] of people) {
      if (!used.has(key)) { release(person.root); people.delete(key); }
    }

    const accused = seats.findIndex((s) => s.accused);
    accusedLight.intensity = accused >= 0 ? 14 : 0;
    if (accused >= 0) accusedLight.position.set(places[accused].x * 0.85, 2.7, places[accused].z * 0.85);

    const day = info.day;
    hemi.color.set(day ? '#ffe2c0' : '#8f9cc4');
    hemi.intensity = day ? 1.5 : 0.9;
    rim.color.set(day ? '#ff9a55' : '#5f7cff');
    lamp.intensity = day ? 70 : 95;

    const speaking = seats.findIndex((s) => s.speaker);
    // Öz növbənizdə kamera tərpənmir
    speakerSpot = speaking >= 0 && !seats[speaking].me ? places[speaking] : null;

    frame(places.flatMap((p) => [new THREE.Vector3(p.x, 2.25, p.z), new THREE.Vector3(p.x, 0.45, p.z)]), width / height, tall);
    view = { cards, places, width, height, tall };
    room.position.z = -(rz + 4.2);

    const now = performance.now();
    // Yeni otaqda giriş uçuşu; yeni ölümdə yaxın plan
    if (info.room !== lastRoom) { lastRoom = info.room; introAt = now; camera.userData.ready = false; knownDead = new Set(); }
    const dead = seats.map((s, k) => (s.dead ? k : -1)).filter((k) => k >= 0);
    const fresh = dead.find((k) => !knownDead.has(seats[k].id));
    knownDead = new Set(dead.map((k) => seats[k].id));
    const focusSeat = accused >= 0 && info.scene !== sceneKey ? accused : fresh;
    if (focusSeat !== undefined && focusSeat >= 0) closeUp = { x: places[focusSeat].x, z: places[focusSeat].z, until: now + 3500 };
    if (info.scene !== sceneKey) {
      sceneKey = info.scene;
      if (info.title) caption(box, info.title);
    }
    draw(now);
  }

  function draw(now) {
    const t = now / 1000;
    const focus = data?.focus != null ? [...people.values()].find((p) => p.seat.id === data.focus) : null;
    let lit = null;
    for (const p of people.values()) {
      let yaw = Math.sin(t * 0.35 + p.phase) * 0.22;
      let pitch = Math.sin(t * 0.5 + p.phase * 2) * 0.04;
      if (p.dead) { yaw = 0.18; pitch = 0.62; }
      else if (focus && focus !== p) {
        const want = Math.atan2(focus.root.position.x - p.root.position.x, focus.root.position.z - p.root.position.z) - p.turn;
        yaw = Math.max(-1.1, Math.min(1.1, Math.atan2(Math.sin(want), Math.cos(want))));
      }
      // Danışan: ağız açılıb-yumulur, baş tərpənir, qollar azca canlanır
      const talking = !p.dead && !!window.isTalking?.(p.seat.id);
      if (talking) {
        pitch += Math.sin(t * 6.5 + p.phase) * 0.07;
        yaw += Math.sin(t * 1.9 + p.phase) * 0.18;
        lit = p;
      }
      p.mouth.visible = talking;
      if (talking) p.mouth.scale.y = 0.18 + Math.abs(Math.sin(t * 11 + p.phase) * Math.sin(t * 7)) * 0.55;

      let lift = 0;
      let bounce = 0;
      let spread = 0;
      let sway = talking ? -Math.max(0, Math.sin(t * 2.3 + p.phase)) * 0.16 : 0;
      let point = null;
      const g = p.gesture;
      if (g && (p.dead || now > g.until)) p.gesture = null;
      else if (g) {
        const age = (now - g.from) / 1000;
        if (g.type === 'knock') { lift = -Math.abs(Math.sin(age * 10)) * 0.5; pitch += 0.1; }
        else if (g.type === 'laugh') { pitch = -0.28 + Math.sin(age * 20) * 0.07; bounce = Math.abs(Math.sin(age * 20)) * 0.022; p.mouth.visible = true; p.mouth.scale.y = 0.75; }
        else if (g.type === 'shrug') { spread = Math.min(1, age * 5); yaw = Math.sin(age * 3) * 0.15; }
        else if (g.type === 'point') point = [...people.values()].find((x) => x.seat.id === g.to);
      }
      p.pointer.visible = !!point;
      p.arms[1].visible = !point;
      if (point) {
        // Hədəfin sinəsinə tuşlanır (bədənin yerli koordinatlarında)
        const aim = point.root.position.clone().setY(1.4);
        p.root.updateMatrixWorld(true);
        p.body.worldToLocal(aim);
        p.pointer.lookAt(p.body.localToWorld(aim.clone()));
        yaw = Math.max(-1.2, Math.min(1.2, Math.atan2(aim.x, aim.z)));
      }
      p.arms.forEach((arm, side) => {
        const s = side ? 1 : -1;
        arm.rotation.x += (lift + (side ? sway : 0) - spread * 0.35 - arm.rotation.x) * 0.5;
        arm.rotation.z += (s * spread * 0.4 - arm.rotation.z) * 0.4;
        arm.position.y = 1.31 + spread * 0.05;
      });
      p.root.position.y = bounce;

      p.head.rotation.y += (yaw - p.head.rotation.y) * 0.12;
      p.head.rotation.x += (pitch - p.head.rotation.x) * 0.12;
      p.body.rotation.x = p.dead ? 0.1 : 0;
      p.body.scale.z = p.dead ? 1 : 1 + Math.sin(t * 1.7 + p.phase) * 0.012;
    }
    voiceLight.intensity = lit ? 5 : 0;
    if (lit) voiceLight.position.set(lit.root.position.x * 0.8, 2.3, lit.root.position.z * 0.8);
    glows.forEach((g, i) => g.scale.setScalar(1.5 + Math.sin(t * 9 + i * 2) * 0.07 + Math.sin(t * 23 + i) * 0.05));
    dust.rotation.y = t * 0.03;
    dust.position.y = Math.sin(t * 0.4) * 0.08;
    moveCamera(now);
    placeCards();
    renderer.render(scene, camera);
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  renderer.setAnimationLoop((now) => {
    // Gizli tabda və ekrandan kənarda çəkilmir; saniyədə ~30 kadr
    if (now - last < 33 || document.hidden || !canvas.isConnected || !canvas.clientWidth || still.matches) return;
    const r = canvas.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;
    last = now;
    draw(now);
  });

  function gesture(from, type, to) {
    const person = [...people.values()].find((p) => p.seat.id === from);
    const now = performance.now();
    if (person && !person.dead) person.gesture = { type, to, from: now, until: now + (type === 'point' ? 3000 : 2200) };
  }

  return { canvas, layout, gesture };
}

let stage = null;
try {
  stage = create();
} catch (e) {
  console.info('3D əlçatan deyil:', e.message);
}
window.Table3D = stage;
window.dispatchEvent(new Event('table3d'));
