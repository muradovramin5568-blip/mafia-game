'use strict';
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

async function api(path, body = {}) {
  const res = await fetch(`/admin/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, key: $('key').value }),
  });
  return res.json().catch(() => ({ error: 'Xəta baş verdi.' }));
}

function line(text, label, onClick) {
  const row = el('div', 'line');
  const b = el('button', 'small ghost', label);
  b.onclick = onClick;
  row.append(el('span', 'grow', text), b);
  return row;
}

async function load() {
  const d = await api('overview', { search: $('search').value });
  if (d.error) { $('summary').textContent = d.error; return; }
  $('summary').textContent = `Onlayn: ${d.online} · Profil: ${d.profiles} · Oyun: ${d.matches} · Baza: ${d.persistent ? 'Postgres (daimi)' : 'fayl (müvəqqəti)'}`;
  $('rooms').replaceChildren(...d.rooms.map((r) => line(`${r.code} · ${r.phase} · ${r.players} oyunçu, ${r.bots} bot, ${r.spectators} izləyici`, 'Bağla',
    async () => { if (confirm(`${r.code} bağlansın?`)) { await api('close', { code: r.code }); load(); } })));
  $('users').replaceChildren(...d.users.map((u) => line(`${u.name} (${u.code}) · ${u.games} oyun, ${u.points} xal${u.banned ? ' · BLOKDA' : ''}`, u.banned ? 'Blokdan çıxar' : 'Blokla',
    async () => { await api('ban', { id: u.id, banned: !u.banned }); load(); })));
}

$('load').onclick = load;
$('make').onclick = async () => {
  const d = await api('code', { days: Number($('days').value) });
  $('out').value = d.code || d.error;
  $('out').select();
};
