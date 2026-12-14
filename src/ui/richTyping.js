import config from '../config/index.js';

// ═══════════════════════════════════════════════════════════════════════
// RICH TYPING - efek "mengetik bertahap" untuk SC Auto Order
//  1. typeDraft  : /start (rich message) -> teks muncul sedikit demi sedikit lewat
//                  sendRichMessageDraft, blok demi blok, lalu pesan final + tombol biasa.
//  2. htmlStages : semua menu lain (teks HTML) -> pesan diedit bertahap (kata demi kata),
//                  tombol muncul paling akhir bersama teks lengkap.
// Atur di config:
//   typing: { enabled: true, delayMs: 350, maxStages: 12 }
// ═══════════════════════════════════════════════════════════════════════

export const cfg = () => ({
  enabled: true,
  delayMs: 350,
  maxStages: 12,
  ...(config.typing || {}),
});

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isPlain = (v) =>
  v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

export function enabled(chatType) {
  if (cfg().enabled === false) return false;
  return !chatType || chatType === 'private';
}

// ───────────────────────── teks rich (string | {text} | [..]) ─────────────────────────
function richWordCount(t) {
  if (typeof t === 'string') return t.split(/\s+/).filter(Boolean).length;
  if (Array.isArray(t)) return t.reduce((a, x) => a + richWordCount(x), 0);
  if (isPlain(t)) return richWordCount(t.text);
  return 0;
}

// Potong teks rich sampai `budget` kata; kembalikan { value, used }
function cutRich(t, budget) {
  if (budget <= 0) return { value: null, used: 0 };
  if (typeof t === 'string') {
    const parts = t.split(/(\s+)/);
    let used = 0;
    let out = '';
    for (const p of parts) {
      if (/\S/.test(p)) {
        if (used >= budget) break;
        used += 1;
      }
      out += p;
    }
    return { value: out.trimEnd(), used };
  }
  if (Array.isArray(t)) {
    const out = [];
    let used = 0;
    for (const x of t) {
      const r = cutRich(x, budget - used);
      if (r.value === null || r.value === '') break;
      out.push(r.value);
      used += r.used;
      if (used >= budget) break;
    }
    return { value: out.length ? out : null, used };
  }
  if (isPlain(t)) {
    const r = cutRich(t.text, budget);
    return { value: r.value === null ? null : { ...t, text: r.value }, used: r.used };
  }
  return { value: t, used: 0 };
}

const isButtons = (b) => isPlain(b) && (b.type === 'buttons' || b.type === 'audio');
const isTextual = (b) => isPlain(b) && (b.type === 'heading' || b.type === 'paragraph') && b.text !== undefined;

export function buildStages(rich) {
  const all = rich && Array.isArray(rich.blocks) ? rich.blocks : [];
  const content = all.filter((b) => !isButtons(b));
  const stages = [];
  const done = [];
  for (const b of content) {
    if (isTextual(b) && richWordCount(b.text) > 2) {
      const total = richWordCount(b.text);
      for (const f of [0.34, 0.68]) {
        const r = cutRich(b.text, Math.max(1, Math.ceil(total * f)));
        if (r.value) stages.push({ blocks: [...done, { ...b, text: r.value }] });
      }
    } else if (isPlain(b) && b.type === 'table' && Array.isArray(b.cells) && b.cells.length > 2) {
      const step = Math.max(1, Math.ceil(b.cells.length / 4));
      for (let n = step; n < b.cells.length; n += step) {
        stages.push({ blocks: [...done, { ...b, cells: b.cells.slice(0, n) }] });
      }
    } else if (isPlain(b) && b.type === 'details' && Array.isArray(b.blocks) && b.blocks.length) {
      stages.push({ blocks: [...done, { ...b, blocks: [] }] });
    }
    done.push(b);
    stages.push({ blocks: [...done] });
  }
  const max = Math.max(4, Number(cfg().maxStages) || 12);
  if (stages.length > max) {
    const picked = [];
    for (let i = 0; i < max; i += 1) {
      picked.push(stages[Math.round((i * (stages.length - 1)) / (max - 1))]);
    }
    return picked.filter((s, i) => i === 0 || s !== picked[i - 1]);
  }
  return stages;
}

let draftBrokenUntil = 0; // kalau server tidak mendukung draft, jangan dicoba terus-terusan

/**
 * Jalankan animasi draft. Tidak pernah melempar error - kalau gagal, pesan final tetap dikirim pemanggil.
 */
export async function typeDraft(telegram, chatId, rich) {
  if (Date.now() < draftBrokenUntil) return false;
  try {
    const stages = buildStages(rich);
    if (!stages.length) return false;
    const draftId = (Date.now() % 2147483000) + 1;
    const delay = Math.max(150, Number(cfg().delayMs) || 350);
    for (const st of stages) {
      await telegram.callApi('sendRichMessageDraft', {
        chat_id: chatId,
        draft_id: draftId,
        rich_message: st,
      });
      await wait(delay);
    }
    return true;
  } catch (err) {
    draftBrokenUntil = Date.now() + 10 * 60 * 1000;
    console.error('◬ [typing] animasi ketik /start gagal (pesan final tetap dikirim):', err.message);
    return false;
  }
}

// ───────────────────────── HTML (menu biasa) ─────────────────────────
/**
 * Potong HTML Telegram sampai `frac` dari jumlah kata, tag yang terbuka ditutup lagi.
 */
export function cutHtml(html, frac) {
  const tokens = String(html).split(/(<[^>]+>)/g).filter((t) => t !== '');
  let total = 0;
  for (const t of tokens) {
    if (!t.startsWith('<')) total += (t.match(/\S+/g) || []).length;
  }
  if (total < 6) return null;
  const want = Math.max(1, Math.ceil(total * frac));
  let seen = 0;
  let out = '';
  const stack = [];
  let stop = false;
  for (const t of tokens) {
    if (stop) break;
    if (t.startsWith('<')) {
      const m = t.match(/^<\/?([a-zA-Z0-9-]+)/);
      const name = m ? m[1].toLowerCase() : '';
      if (t.startsWith('</')) {
        const i = stack.lastIndexOf(name);
        if (i >= 0) stack.splice(i, 1);
        out += t;
      } else if (/\/>$/.test(t) || name === 'br') {
        out += t;
      } else {
        stack.push(name);
        out += t;
      }
    } else {
      for (const p of t.split(/(\s+)/)) {
        if (/\S/.test(p)) {
          if (seen >= want) {
            stop = true;
            break;
          }
          seen += 1;
        }
        out += p;
      }
    }
  }
  // Buang tag pembuka kosong di ujung (mis. <tg-emoji> tanpa isi)
  let m;
  while ((m = out.match(/<([a-zA-Z0-9-]+)(?:\s[^>]*)?>\s*$/))) {
    out = out.slice(0, m.index);
    const i = stack.lastIndexOf(m[1].toLowerCase());
    if (i >= 0) stack.splice(i, 1);
  }
  out = out.replace(/\s+$/, '') + ' …';
  return out + stack.slice().reverse().map((n) => `</${n}>`).join('');
}

export function htmlStages(html) {
  const out = [];
  for (const f of [0.35, 0.7]) {
    const s = cutHtml(html, f);
    if (s && s !== html && s !== out[out.length - 1]) out.push(s);
  }
  return out;
}

/**
 * Animasi mengetik untuk Rich Message berbentuk HTML (dipakai /start): teks muncul bertahap lewat draft.
 */
export async function typeDraftHtml(telegram, chatId, html) {
  if (Date.now() < draftBrokenUntil) return false;
  try {
    const stages = [0.25, 0.5, 0.75]
      .map((f) => cutHtml(html, f))
      .filter((x, i, a) => x && x !== html && a.indexOf(x) === i);
    if (!stages.length) return false;
    const draftId = (Date.now() % 2147483000) + 1;
    const delay = Math.max(150, Number(cfg().delayMs) || 350);
    for (const st of stages) {
      await telegram.callApi('sendRichMessageDraft', {
        chat_id: chatId,
        draft_id: draftId,
        rich_message: { html: st },
      });
      await wait(delay);
    }
    return true;
  } catch (err) {
    draftBrokenUntil = Date.now() + 10 * 60 * 1000;
    console.error('◬ [typing] animasi ketik /start gagal (pesan final tetap dikirim):', err.message);
    return false;
  }
}

export const isNotModified = (e) => /not modified/i.test(String((e && e.message) || e));

/**
 * Edit pesan teks yang sudah ada secara bertahap, lalu versi final (dengan tombol).
 */
export async function editTyped(telegram, chatId, messageId, finalText, extra) {
  const stages = htmlStages(finalText);
  const { reply_markup: _rm, ...plain } = extra || {};
  const delay = Math.max(250, Number(cfg().delayMs) || 350);
  for (const s of stages) {
    try {
      await telegram.editMessageText(chatId, messageId, undefined, s, plain);
    } catch (e) {
      if (!isNotModified(e)) break;
    }
    await wait(delay);
  }
  return telegram.editMessageText(chatId, messageId, undefined, finalText, extra);
}

export default {
  enabled,
  buildStages,
  typeDraft,
  typeDraftHtml,
  cutHtml,
  htmlStages,
  editTyped,
  isNotModified,
  wait,
  cfg,
};
