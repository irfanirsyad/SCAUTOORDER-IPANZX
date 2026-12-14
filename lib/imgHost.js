'use strict';
// ═══════════════════════════════════════════════════════════════════════
//  FOTO UNTUK RICH MESSAGE — tanpa host luar.
//  Rich Message menerima foto lewat  <img src="tg://photo?id=FILE_ID"/>  (dokumentasi Bot API).
//  Jadi foto lokal / buffer diupload SEKALI ke Telegram (chat owner, lalu pesannya dihapus),
//  file_id disimpan (cache), dan yang dikembalikan adalah  tg://photo?id=...
//  Tidak lagi bergantung catbox / 0x0.st / uguu (di log sebelumnya semuanya gagal).
//  Kalau Telegram gagal, baru coba host luar sebagai cadangan terakhir.
// ═══════════════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');

const CACHE_FILE = path.join(__dirname, '..', 'database', 'img_cache.json');
let telegram = null;                 // diisi app.js: imgHost.init(bot.telegram)
const init = (tg) => { telegram = tg; };

// Hanya file_id Telegram yang sah dipakai di Rich Message / sendMediaGroup.
// URL eksternal (catbox dll) memicu RICH_MESSAGE_PHOTO_NO_MEDIA_FOUND & WEBPAGE_CURL_FAILED.
const FILE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function readCache() {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {};
    let changed = false;
    for (const [k, v] of Object.entries(c)) {
      if (!FILE_ID_RE.test(String(v))) { delete c[k]; changed = true; }
    }
    if (changed) writeCache(c);
    return c;
  } catch (_) { return {}; }
}
function writeCache(c) {
  try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(c)); } catch (_) {}
}
const tokenTag = () => crypto.createHash('sha1').update(String(config.botToken || '')).digest('hex').slice(0, 8);
const src = (fileId) => `tg://photo?id=${fileId}`;
const idOf = (s) => { const m = String(s || '').match(/^tg:\/\/photo\?id=(.+)$/); return m ? m[1] : null; };

const inflight = new Map();
const failedAt = new Map();

async function uploadTelegram(buf) {
  if (!telegram) throw new Error('bot belum siap');
  const chatId = config.ownerId;
  const sent = await telegram.sendPhoto(chatId, { source: buf }, { disable_notification: true });
  const photos = sent && sent.photo;
  const fileId = Array.isArray(photos) && photos.length ? photos[photos.length - 1].file_id : null;
  if (sent && sent.message_id) telegram.deleteMessage(chatId, sent.message_id).catch(() => {});
  if (!fileId) throw new Error('file_id tidak ditemukan');
  return fileId;
}

// Catatan: dulu ada fallback host luar (catbox). Dihapus karena URL eksternal tidak
// diterima Rich Message dan membuat sendMediaGroup gagal (WEBPAGE_CURL_FAILED).

// Return "tg://photo?id=..." atau null. Tidak pernah melempar error.
async function hostBuffer(buf) {
  if (!buf || !buf.length) return null;
  const key = tokenTag() + ':' + crypto.createHash('sha1').update(buf).digest('hex');
  const cache = readCache();
  if (cache[key] && FILE_ID_RE.test(String(cache[key]))) return src(cache[key]);
  if (inflight.has(key)) return inflight.get(key);
  if (Date.now() - (failedAt.get(key) || 0) < 60 * 1000) return null;
  const p = (async () => {
    try {
      const id = await uploadTelegram(buf);
      const c = readCache(); c[key] = id; writeCache(c);
      return src(id);
    } catch (e) {
      console.error('[imgHost] upload ke Telegram gagal:', e.message);
    }
    // Jangan jatuh ke host luar: Telegram tidak menerima URL di Rich Message,
    // dan sendMediaGroup gagal dengan WEBPAGE_CURL_FAILED bila URL tidak bisa di-fetch.
    // Lebih baik kirim pesan tanpa foto daripada pesan gagal sama sekali.
    failedAt.set(key, Date.now());
    return null;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function hostFile(file) {
  try { return await hostBuffer(fs.readFileSync(path.resolve(file))); } catch (_) { return null; }
}

// ── Foto di Rich Message HTML/Markdown (sesuai dokumentasi Bot API 10.x) ─────────────
// <img src="tg://photo?id=..."/> hanya boleh memakai id PENDEK (1-64 karakter A-Za-z0-9_-) yang
// dihubungkan ke file_id lewat rich_message.media = [{ id, media: { type: "photo", media: FILE_ID } }].
// file_id Telegram biasanya > 64 karakter, makanya dulu server menjawab RICH_MESSAGE_PHOTO_URL_INVALID.
// Fungsi ini dipanggil otomatis dari pembungkus callApi (lib/richButtons.js) untuk semua Rich Message.
function fixRichMedia(rm) {
  try {
    if (!rm || typeof rm !== 'object') return rm;
    const key = typeof rm.html === 'string' ? 'html' : (typeof rm.markdown === 'string' ? 'markdown' : null);
    if (!key) return rm;
    const original = rm[key];
    // Buang <img src="https://...">: Telegram tidak menerima URL di Rich Message
    // (RICH_MESSAGE_PHOTO_NO_MEDIA_FOUND). Juga buang slideshow yang jadi kosong.
    let text = original
      .replace(/<img\b[^>]*\bsrc\s*=\s*(["'])\s*https?:\/\/[^"']*\1[^>]*\/?>/gi, '')
      .replace(/<tg-slideshow>\s*<\/tg-slideshow>/gi, '');
    const media = Array.isArray(rm.media) ? rm.media.slice() : [];
    const used = new Set(media.map((m) => m && m.id));
    const alias = new Map();
    let n = 0;
    text = text.replace(/tg:\/\/photo\?id=([A-Za-z0-9_-]+)/g, (all, id) => {
      if (used.has(id)) return all;                       // sudah berupa id pendek yang terdaftar
      if (!alias.has(id)) {
        let a; do { a = 'img' + (++n); } while (used.has(a));
        alias.set(id, a);
      }
      return 'tg://photo?id=' + alias.get(id);
    });
    if (text === original && !alias.size) return rm;
    for (const [fileId, a] of alias) media.push({ id: a, media: { type: 'photo', media: fileId } });
    return { ...rm, [key]: text, ...(alias.size ? { media } : {}) };
  } catch (_) { return rm; }
}

module.exports = { init, hostBuffer, hostFile, src, idOf, fixRichMedia };
