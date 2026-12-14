'use strict';
// Catatan ringkas transaksi berhasil: total transaksi + leaderboard pembeli.
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'database', 'trx_log.json');
function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return { count: 0, users: {} }; } }
function add(e) {
  try {
    const db = load();
    db.count = (db.count || 0) + 1;
    const id = String(e.userId || '0');
    const u = db.users[id] || { name: '-', username: '', total: 0, count: 0 };
    u.name = e.name || u.name; u.username = e.username || u.username;
    u.total += Number(e.total || 0); u.count += 1; u.last = Date.now();
    db.users[id] = u;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(db));
  } catch (err) { console.error('[trxLog]', err.message); }
}
function stats(limit = 10) {
  const db = load();
  const top = Object.entries(db.users || {}).map(([id, u]) => ({ id, ...u })).sort((a, b) => b.total - a.total).slice(0, limit);
  return { count: db.count || 0, top };
}
module.exports = { add, stats };
