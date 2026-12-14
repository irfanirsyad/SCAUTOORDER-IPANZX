import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from '../config/index.js';
import { DB_PATHS } from '../storage/paths.js';
import { readJsonSync, writeJsonAtomicSync } from '../storage/jsonStore.js';

// ═══════════════════════════════════════════════════════════════════════
//  FOTO UNTUK RICH MESSAGE — tanpa host luar.
//  Rich Message menerima foto lewat  <img src="tg://photo?id=FILE_ID"/>  (dokumentasi Bot API).
//  Jadi foto lokal / buffer diupload SEKALI ke Telegram (chat owner, lalu pesannya dihapus),
//  file_id disimpan (cache), dan yang dikembalikan adalah  tg://photo?id=...
// ═══════════════════════════════════════════════════════════════════════

const CACHE_FILE = DB_PATHS.imgCache;
let telegram = null;

export const init = (tg) => {
  telegram = tg && tg.telegram ? tg.telegram : tg;
};

export function install(botOrTg) {
  init(botOrTg);
  return botOrTg;
}

// Hanya file_id Telegram yang sah dipakai di Rich Message / sendMediaGroup.
// URL eksternal (catbox dll) memicu RICH_MESSAGE_PHOTO_NO_MEDIA_FOUND & WEBPAGE_CURL_FAILED.
const FILE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function readCache() {
  const raw = readJsonSync(CACHE_FILE, {});
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let changed = false;
  for (const [k, v] of Object.entries(c)) {
    if (!FILE_ID_RE.test(String(v))) {
      delete c[k];
      changed = true;
    }
  }
  if (changed) writeCache(c);
  return c;
}

function writeCache(c) {
  try {
    writeJsonAtomicSync(CACHE_FILE, c, { pretty: false });
  } catch (err) {
    console.error('[imgHost] gagal simpan cache:', err.message);
  }
}

const tokenTag = () =>
  crypto.createHash('sha1').update(String(config.botToken || '')).digest('hex').slice(0, 8);

export const src = (fileId) => `tg://photo?id=${fileId}`;

export const idOf = (s) => {
  const m = String(s || '').match(/^tg:\/\/photo\?id=(.+)$/);
  return m ? m[1] : null;
};

const inflight = new Map();
const failedAt = new Map();

async function uploadTelegram(buf) {
  if (!telegram) throw new Error('bot belum siap');
  const chatId = config.ownerId;
  const sent = await telegram.sendPhoto(chatId, { source: buf }, { disable_notification: true });
  const photos = sent && sent.photo;
  const fileId = Array.isArray(photos) && photos.length ? photos[photos.length - 1].file_id : null;
  if (sent && sent.message_id) {
    telegram.deleteMessage(chatId, sent.message_id).catch(() => {});
  }
  if (!fileId) throw new Error('file_id tidak ditemukan');
  return fileId;
}

/**
 * Return "tg://photo?id=..." atau null. Tidak pernah melempar error.
 */
export async function hostBuffer(buf) {
  if (!buf || !buf.length) return null;
  const key = `${tokenTag()}:${crypto.createHash('sha1').update(buf).digest('hex')}`;
  const cache = readCache();
  if (cache[key] && FILE_ID_RE.test(String(cache[key]))) return src(cache[key]);
  if (inflight.has(key)) return inflight.get(key);
  if (Date.now() - (failedAt.get(key) || 0) < 60 * 1000) return null;

  const p = (async () => {
    try {
      const id = await uploadTelegram(buf);
      const c = readCache();
      c[key] = id;
      writeCache(c);
      return src(id);
    } catch (e) {
      console.error('[imgHost] upload ke Telegram gagal:', e.message);
    }
    failedAt.set(key, Date.now());
    return null;
  })().finally(() => inflight.delete(key));

  inflight.set(key, p);
  return p;
}

export async function hostFile(file) {
  try {
    return await hostBuffer(fs.readFileSync(path.resolve(file)));
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      console.error('[imgHost] baca file gagal:', err.message);
    }
    return null;
  }
}

// ── Foto di Rich Message HTML/Markdown (sesuai dokumentasi Bot API 10.x) ─────────────
// <img src="tg://photo?id=..."/> hanya boleh memakai id PENDEK (1-64 karakter A-Za-z0-9_-) yang
// dihubungkan ke file_id lewat rich_message.media = [{ id, media: { type: "photo", media: FILE_ID } }].
export function fixRichMedia(rm) {
  try {
    if (!rm || typeof rm !== 'object') return rm;
    const key = typeof rm.html === 'string' ? 'html' : typeof rm.markdown === 'string' ? 'markdown' : null;
    if (!key) return rm;
    const original = rm[key];
    // Buang <img src="https://...">: Telegram tidak menerima URL di Rich Message
    let text = original
      .replace(/<img\b[^>]*\bsrc\s*=\s*(["'])\s*https?:\/\/[^"']*\1[^>]*\/?>/gi, '')
      .replace(/<tg-slideshow>\s*<\/tg-slideshow>/gi, '');
    const media = Array.isArray(rm.media) ? rm.media.slice() : [];
    const used = new Set(media.map((m) => m && m.id));
    const alias = new Map();
    let n = 0;
    text = text.replace(/tg:\/\/photo\?id=([A-Za-z0-9_-]+)/g, (all, id) => {
      if (used.has(id)) return all;
      if (!alias.has(id)) {
        let a;
        do {
          a = `img${++n}`;
        } while (used.has(a));
        alias.set(id, a);
      }
      return `tg://photo?id=${alias.get(id)}`;
    });
    if (text === original && !alias.size) return rm;
    for (const [fileId, a] of alias) {
      media.push({ id: a, media: { type: 'photo', media: fileId } });
    }
    return { ...rm, [key]: text, ...(alias.size ? { media } : {}) };
  } catch (err) {
    console.error('[imgHost] fixRichMedia error:', err.message);
    return rm;
  }
}

export default {
  init,
  install,
  hostBuffer,
  hostFile,
  src,
  idOf,
  fixRichMedia,
};
