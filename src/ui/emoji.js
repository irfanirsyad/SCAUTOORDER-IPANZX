import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, DATABASE_DIR, DB_PATHS } from '../storage/paths.js';

// ============================================================
//  emoji.js – Telegram Custom (Premium) Emoji Helper + pe + rowEmoji
//  Support Bot API 9.4: style + icon_custom_emoji_id on buttons
// ============================================================

const BASE_EMOJI_IDS = {
  '🍂': '5350600494203039686',
  '💻': '5927067268050587417',
  '🚀': '5350490470025816976',
  '🌸': '5352669672007296875',
  '🛍️': '5312361253610475399',
  '⚡': '5224607267797606837',
  '🛍': '5312361253610475399',
  '🛠️': '5350330761666915080',
  '🛠': '5350330761666915080',
  '📊': '5884161133174067365',
  '📱': '5967591100532134862',
  '📁': '5433653135799228968',
  '📡': '4972388075003970512',
  '⌛': '5386367538735104399',
  '👨‍💻': '5418063924933173277',
  '🖥️': '5373330964372004748',
  '🖥': '5373330964372004748',
  '🤝': '5357080225463149588',
  '🤖': '5350635725819768084',
  '🌟': '5458799228719472718',
  '🌐': '5447410659077661506',
  '👤': '5350837894225358832',
  '📅': '5413879192267805083',
  '💰': '6235459831302460476',
  '🔙': '5352759161945867747',
  '🛒': '5352718875152639926',
  '⏰': '5413704112220949842',
  '📦': '5854908544712707500',
  '💾': '5350681793638983859',
  '🕒': '5778605968208170641',
  '🎉': '6242319667168287353',
  '📋': '5197269100878907942',
  '📝': '5334882760735598374',
  '🚫': '5350496629008917458',
  '📨': '5967456680940671207',
  '💳': '5258204546391351475',
  '🧾': '5444856076954520455',
  '💵': '5255981634527704754',
  '⚠️': '5893290369629556374',
  '⚠': '5893290369629556374',
  '💡': '5350734660391432462',
  '🎀': '5400319228895054886',
  '🆔': '5990171882500920057',
  '🔐': '5197288647275071607',
  '🔢': '6073395072953485376',
  '🪪': '5863838791038407008',
  '📜': '5811989245761426317',
  '💎': '5471952986970267163',
  '⚙️': '5350725709679584478',
  '⚙': '5350725709679584478',
  '✅': '5350342542762209455',
  '💸': '5992246772611681940',
  '🛡️': '5350806480834553770',
  '🛡': '5350806480834553770',
  '♻️': '6251145511428950009',
  '♻': '6251145511428950009',
  '🌍': '5224450179368767019',
  '💿': '5215352343419167936',
  '🧩': '5927224403724078814',
  '⏩': '5893168654551355607',
  '❌': '5447644880824181073',
  '🔍': '5197291578305008600',
  '📩': '5361107795811471502',
  '💬': '5253106021545116605',
  '🥚': '5470113903448956707',
};

const PREFER_JSON = new Set([
  '✅', '❌', '💰', '💎', '🧾', '💳', '📦', '🆔', '👤', '🛒', '⏰', '📅',
  '✨', '🎀', '🌸', '🔖', '🏷', '👑', '📝', '🚨', '⚠', '🔥', '⭐', '🎉',
  '🛍', '💻', '📱', '🔗', '🤝', '🚀', '🌐', '💵', '💸', '📊', '⚡', '🔔',
  '🔐', '💗', '🕒', '🔑', '🛡', '🔄', '💬', '📨', '📩', '🏆', '🌟', '💫',
  '💯', '❗', '📢', '🎁', '🗓',
]);

const PREMIUM_EMOJI_PATH = DB_PATHS.premiumEmoji;
const PREMIUM_EMOJI_FALLBACK_PATH = path.join(ROOT_DIR, 'premium_emoji.json');
const WHITE_EMOJI_PATH = path.join(DATABASE_DIR, 'emojiWhite.json');
const WHITE_EMOJI_FALLBACK_PATH = path.join(ROOT_DIR, 'emojiWhite.json');

function resolveEmojiPath(primaryPath, fallbackPath) {
  return fs.existsSync(primaryPath) ? primaryPath : fallbackPath;
}

export const emojiIds = { ...BASE_EMOJI_IDS };
export const namedEmoji = {
  phone_order: '5967591100532134862',
  phone_apps: '5407025283456835913',
};

let peMap = null;
let whiteIds = {};

function readOptionalJson(filePath, label) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      console.warn(`[emoji] Gagal membaca ${label} (${filePath}): ${err.message}`);
    }
    return null;
  }
}

/**
 * Muat ulang peta emoji premium dari `premium_emoji.json` dan `emojiWhite.json` di ROOT_DIR.
 */
export function reloadEmojiMap() {
  for (const key of Object.keys(emojiIds)) {
    delete emojiIds[key];
  }
  Object.assign(emojiIds, BASE_EMOJI_IDS);

  const pj = readOptionalJson(resolveEmojiPath(PREMIUM_EMOJI_PATH, PREMIUM_EMOJI_FALLBACK_PATH), 'premium_emoji.json');
  peMap = pj && pj.map && typeof pj.map === 'object' ? pj.map : {};

  if (pj && pj.enabled !== false && pj.map && typeof pj.map === 'object') {
    for (const [k, v] of Object.entries(pj.map)) {
      if (!v) continue;
      const noVs = k.replace(/\uFE0F/g, '');
      const prefer = PREFER_JSON.has(noVs);
      if (prefer || !emojiIds[k]) emojiIds[k] = String(v);
      if (!emojiIds[noVs]) emojiIds[noVs] = String(v);
      if (!emojiIds[`${noVs}\uFE0F`]) emojiIds[`${noVs}\uFE0F`] = String(v);
    }
  }

  const wj = readOptionalJson(resolveEmojiPath(WHITE_EMOJI_PATH, WHITE_EMOJI_FALLBACK_PATH), 'emojiWhite.json');
  whiteIds = wj && typeof wj === 'object' && !Array.isArray(wj) ? wj : {};
  return emojiIds;
}

reloadEmojiMap();

export function wrapEmoji(emoji) {
  const id = emojiIds[emoji];
  if (!id) return emoji;
  return `<tg-emoji emoji-id="${id}">${emoji}</tg-emoji>`;
}

/**
 * Ganti semua emoji dalam teks dengan versi premium.
 * IDEMPOTENT - aman dipanggil berkali-kali.
 */
export function premiumEmoji(text) {
  if (!text || typeof text !== 'string') return text;
  const saved = [];
  let safe = text.replace(/<tg-emoji[^>]*>[\s\S]*?<\/tg-emoji>/g, (match) => {
    saved.push(match);
    return `TGEMOJI_PLACEHOLDER_${saved.length - 1}_END`;
  });
  const emojiRegex = /\p{Emoji_Presentation}(?:\uFE0F)?(?:\u200D\p{Emoji_Presentation}(?:\uFE0F)?)*|\p{Emoji}\uFE0F/gu;
  safe = safe.replace(emojiRegex, (match) => wrapEmoji(match));
  return safe.replace(/TGEMOJI_PLACEHOLDER_(\d+)_END/g, (_, i) => saved[parseInt(i, 10)]);
}

/**
 * Buat tg-emoji tag dari ID langsung.
 */
export function tgEmoji(emojiId, fallback = '⭐') {
  const fb = fallback || '⭐';
  return `<tg-emoji emoji-id="${emojiId}">${fb}</tg-emoji>`;
}

/**
 * Ambil emoji pertama dari teks tombol.
 * Digunakan untuk icon_custom_emoji_id.
 */
export function getFirstEmoji(text) {
  const emojiRegex = /\p{Emoji_Presentation}(?:\uFE0F)?(?:\u200D\p{Emoji_Presentation}(?:\uFE0F)?)*|\p{Emoji}\uFE0F/gu;
  const match = String(text || '').match(emojiRegex);
  return match ? match[0] : null;
}

/**
 * Buat objek button Telegram dengan support Bot API 9.4:
 * - style  : "primary" (biru) | "success" (hijau) | "danger" (merah)
 * - icon_custom_emoji_id: otomatis dari emoji pertama di teks tombol
 */
export function buildButton(text, callbackData, extra = {}) {
  const opts = extra || {};
  const btn = { text };

  if (callbackData) btn.callback_data = callbackData;
  if (opts.url) btn.url = opts.url;
  if (opts.style) btn.style = opts.style;

  if (opts.icon_custom_emoji_id) {
    btn.icon_custom_emoji_id = opts.icon_custom_emoji_id;
  } else {
    const firstEmoji = getFirstEmoji(text);
    if (firstEmoji && emojiIds[firstEmoji]) {
      btn.icon_custom_emoji_id = emojiIds[firstEmoji];
    }
  }

  return btn;
}

export function setWhiteIds(map) {
  whiteIds = { ...whiteIds, ...(map || {}) };
}

function normEmoji(e) {
  return String(e || '').replace(/\uFE0F/g, '');
}

export function iconIdFor(emoji) {
  const k = normEmoji(emoji);
  for (const src of [whiteIds, emojiIds]) {
    if (src[emoji]) return src[emoji];
    for (const key of Object.keys(src)) {
      if (normEmoji(key) === k) return src[key];
    }
  }
  return null;
}

const LEAD_RE = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*/u;

export function splitLeadingEmoji(text) {
  const m = String(text || '').match(LEAD_RE);
  if (!m) return { emoji: null, rest: String(text || '') };
  return { emoji: m[1], rest: String(text).slice(m[0].length) };
}

// ── lib/pe.js: Emoji premium untuk teks Rich HTML ─────────────────────────
function loadPeMap() {
  if (peMap) return peMap;
  const pj = readOptionalJson(resolveEmojiPath(PREMIUM_EMOJI_PATH, PREMIUM_EMOJI_FALLBACK_PATH), 'premium_emoji.json');
  peMap = pj && pj.map && typeof pj.map === 'object' ? pj.map : {};
  return peMap;
}

export function pe(emoji) {
  const m = loadPeMap();
  const id = m[emoji] || m[normEmoji(emoji)];
  return id ? `<tg-emoji emoji-id="${id}">${emoji}</tg-emoji>` : emoji;
}

// ── lib/rowEmoji.js: Emoji otomatis di depan label baris tabel ────────────
const ROW_EMOJI_MAP = [
  [/pembeli|nama user|^nama$|^user$/i, '👤'],
  [/produk|item|paket|layanan/i, '🛍️'],
  [/harga|total|nominal|amount/i, '💰'],
  [/waktu|tanggal|jam/i, '⏰'],
  [/status/i, '✅'],
  [/id transaksi|no\.? ?trx|trx|no\.? order|order id/i, '🧾'],
  [/metode|payment|bayar/i, '💳'],
  [/user id|^id|id produk/i, '🆔'],
  [/username/i, '🔖'],
  [/bahasa/i, '🌐'],
  [/premium/i, '👑'],
  [/pertama/i, '🌸'],
  [/terakhir/i, '🕒'],
  [/stok|jumlah|qty/i, '📦'],
  [/deskripsi|catatan|keterangan/i, '📝'],
  [/jenis|kategori|tipe/i, '🏷️'],
  [/member/i, '💗'],
  [/nomor|number/i, '📱'],
  [/panel/i, '💻'],
  [/alasan|error/i, '🚨'],
];
const ROW_EMOJI_DEFAULT = '🌸';

export const TITLE = '🎀';

export function em(label) {
  const t = String(label || '');
  for (const [re, e] of ROW_EMOJI_MAP) {
    if (re.test(t)) return e;
  }
  return ROW_EMOJI_DEFAULT;
}

export default {
  premiumEmoji,
  wrapEmoji,
  tgEmoji,
  buildButton,
  getFirstEmoji,
  emojiIds,
  namedEmoji,
  iconIdFor,
  splitLeadingEmoji,
  setWhiteIds,
  reloadEmojiMap,
  pe,
  em,
  TITLE,
};
