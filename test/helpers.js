'use strict';
// Testlərin ortaq köməkçiləri
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { createServer } = require('../server');
const { createStore } = require('../src/store');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const times = { nightMin: 30, night: 20000, day: 20000, vote: 20000, result: 40, confirm: 300, turn: 20000, botMin: 10, botMax: 60, defense: 20000, questions: 20000, verdict: 20000, lobbyGrace: 3000, hostGrace: 150, restore: 3000 };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-'));
const sockets = [];

async function boot(dir, extra = {}) {
  const srv = await createServer({ times, store: await createStore({ url: process.env.TEST_DATABASE_URL, dir }), ...extra });
  await new Promise((r) => srv.server.listen(0, r));
  srv.url = `http://localhost:${srv.server.address().port}`;
  return srv;
}
let ipSeq = 0;
async function client(srv) {
  ipSeq += 1;
  const c = { socket: io(srv.url, { transports: ['websocket'], forceNew: true, extraHeaders: { 'x-forwarded-for': `10.0.${ipSeq >> 8}.${ipSeq & 255}` } }), state: null, events: {} };
  sockets.push(c.socket);
  c.socket.on('state', (s) => { c.state = s; });
  c.socket.onAny((ev, data) => { c.events[ev] = data; });
  c.emit = (ev, data) => new Promise((r) => c.socket.emit(ev, data, r));
  c.ok = async (ev, data) => { const res = await c.emit(ev, data); assert.ok(res.ok, `${ev}: ${res.error?.k}`); await sleep(5); return res; };
  c.no = async (ev, data, key) => { const res = await c.emit(ev, data); assert.equal(res.ok, false, `${ev} rədd edilməli idi`); if (key) assert.equal(res.error.k, key); };
  await new Promise((r) => c.socket.on('connect', r));
  return c;
}
// n nəfərlik otaq: profil, qoşulma, hazır
async function makeRoom(srv, n, prefix = 'P') {
  const cs = [];
  let code;
  for (let i = 0; i < n; i++) {
    const c = await client(srv);
    c.name = `${prefix}${i}`;
    c.profile = await c.ok('register', { name: c.name });
    const res = i === 0 ? await c.ok('create', { name: c.name }) : await c.ok('join', { name: c.name, code });
    code ??= res.code;
    c.token = res.token;
    if (i) await c.ok('ready', { value: true });
    cs.push(c);
  }
  await sleep(30);
  return { cs, code, room: srv.rooms.get(code) };
}
const id = (c) => c.state.me.id;
// Rolları testdə sabitləmək üçün
function deal(cs, room, roles) {
  cs.forEach((c, i) => { room.player(id(c)).role = roles[i]; });
}
const by = (cs, room, role) => cs.filter((c) => room.player(id(c)).role === role);

module.exports = { sleep, times, tmp, sockets, boot, client, makeRoom, id, deal, by };
