'use strict';
// Sadə sənəd anbarı. DATABASE_URL varsa Postgres, yoxdursa data/db.json faylı.
const fs = require('fs');
const path = require('path');

async function createStore({ url = process.env.DATABASE_URL, dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data') } = {}) {
  const mem = new Map(); // "kolleksiya" → Map(id → sənəd)
  const col = (c) => { if (!mem.has(c)) mem.set(c, new Map()); return mem.get(c); };
  const dirty = new Map(); // "c\u0000id" → [c, id]
  let timer = null;
  let writing = Promise.resolve();
  let pool = null;
  const file = path.join(dir, 'db.json');

  if (url) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: url, max: 4 });
    pool.on('error', (e) => console.error('Baza bağlantısı:', e.message));
    await pool.query('CREATE TABLE IF NOT EXISTS mafia_kv (c text, id text, v jsonb NOT NULL, PRIMARY KEY (c, id))');
    const { rows } = await pool.query('SELECT c, id, v FROM mafia_kv');
    for (const r of rows) col(r.c).set(r.id, r.v);
  } else {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [c, docs] of Object.entries(data)) for (const [id, v] of Object.entries(docs)) col(c).set(id, v);
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('Məlumat faylı oxunmadı:', e.message);
    }
  }

  async function write() {
    const batch = [...dirty.values()];
    dirty.clear();
    if (!batch.length) return;
    try {
      if (pool) {
        for (const [c, id] of batch) {
          const v = col(c).get(id);
          if (v === undefined) await pool.query('DELETE FROM mafia_kv WHERE c=$1 AND id=$2', [c, id]);
          else await pool.query('INSERT INTO mafia_kv (c,id,v) VALUES ($1,$2,$3) ON CONFLICT (c,id) DO UPDATE SET v=$3', [c, id, JSON.stringify(v)]);
        }
      } else {
        fs.mkdirSync(dir, { recursive: true });
        const out = Object.fromEntries([...mem].map(([c, m]) => [c, Object.fromEntries(m)]));
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(out));
        fs.renameSync(`${file}.tmp`, file);
      }
    } catch (e) {
      console.error('Saxlama xətası:', e.message);
      for (const [c, id] of batch) dirty.set(`${c}\u0000${id}`, [c, id]);
    }
  }
  const flush = () => { clearTimeout(timer); timer = null; writing = writing.then(write); return writing; };
  const mark = (c, id) => {
    dirty.set(`${c}\u0000${id}`, [c, id]);
    if (!timer) { timer = setTimeout(flush, 1000); timer.unref(); }
  };

  return {
    persistent: !!pool,
    get: (c, id) => col(c).get(id),
    all: (c) => [...col(c).values()],
    put(c, id, v) { col(c).set(id, v); mark(c, id); },
    del(c, id) { if (col(c).delete(id)) mark(c, id); },
    flush,
    async close() { await flush(); await pool?.end(); },
  };
}

module.exports = { createStore };
