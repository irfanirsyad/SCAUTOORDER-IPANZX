'use strict';
// Catatan kecil per user: kapan pertama start, start terakhir, berapa kali start.
// Dipakai untuk kartu notif start (profil user, member ke-berapa, status, dll).
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'database', 'user_meta.json');
let cache = null;
function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { cache = {}; }
  return cache;
}
function save() {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(cache, null, 2)); }
  catch (e) { console.error('[userMeta] gagal simpan:', e.message); }
}
// register: catat user baru (tanpa menambah hitungan start)
// start:    catat /start (hitungan +1). Balikan = data SEBELUM start ini + data terbaru.
function touch(id, isStart) {
  const m = load(), k = String(id), now = Date.now();
  const had = !!m[k];
  const prev = had ? { ...m[k] } : null;
  if (!had) m[k] = { first: now, last: null, count: 0 };
  if (isStart) { m[k].last = now; m[k].count = (m[k].count || 0) + 1; }
  save();
  return { known: had, prev, first: m[k].first, last: m[k].last, count: m[k].count, prevLast: prev?.last || null };
}
function wibFull(ts) {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/\./g, ':') + ' WIB';
}
module.exports = { touch, wibFull };
