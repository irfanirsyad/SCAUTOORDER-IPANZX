// ═══════════════════════════════════════════════════════════════════════
// RICH BUTTONS - SEMUA menu/tombol di bot tampil ala Rich Message
// (tombol pill berwarna <tg-button> di dalam pesan, kayak sc Rara Forever).
//
// install(bot) membungkus bot.telegram.callApi:
//  1. sendMessage / sendPhoto + inline keyboard  -> sendRichMessage
//  2. editMessageText / editMessageCaption / editMessageMedia + inline
//     keyboard -> kirim Rich Message baru lalu hapus pesan lama (karena
//     rich message gak bisa diedit jadi teks biasa). ID pesan lama dipetakan
//     ke pesan baru supaya edit/hapus berikutnya tetap nyambung.
// Tombol URL (Channel dll) juga dibuat <tg-button>. Kalau semua cara gagal,
// otomatis balik ke pengiriman biasa, jadi fitur lain gak bisa rusak.
// ═══════════════════════════════════════════════════════════════════════

const STYLES = new Set(["primary", "success", "danger"]);
const PASS_KEYS = ["chat_id", "message_thread_id", "reply_parameters", "disable_notification", "protect_content"];

// Tombol TRANSPARAN (tanpa style warna) + emoji selalu tampil.
// - style dibuang -> tombol memakai gaya bawaan Telegram: kaca transparan.
// - emoji depan teks tombol diubah jadi icon_custom_emoji_id (emoji premium putih).
//   Emoji kustom pada tombol dari bot tampil untuk SEMUA user (non-premium juga),
//   karena yang mengirim bot, bukan akun user.
// - kalau emoji belum punya ID premium, emoji biasa tetap ditulis di teks tombol.
const { iconIdFor, splitLeadingEmoji, premiumEmoji } = require("../emojiPremium");

function cleanButtonText(value) {
  return String(value ?? "").replace(/\s{2,}/g, " ").trim();
}
function iconMode() {
  try { return require("../config").buttonEmojiMode === "text" ? "text" : "icon"; } catch (e) { return "icon"; }
}
function cleanOneButton(button) {
  const b = { ...button };
  if (!STYLES.has(b.style)) delete b.style;   // warna tombol (hijau/ungu/merah) dipertahankan
  let text = cleanButtonText(b.text);
  if (iconMode() === "text") { delete b.icon_custom_emoji_id; b.text = text; return b; }
  if (!b.icon_custom_emoji_id) {
    const { emoji, rest } = splitLeadingEmoji(text);
    const id = emoji ? iconIdFor(emoji) : null;
    if (id && rest) { b.icon_custom_emoji_id = id; text = rest; }
  } else {
    const { emoji, rest } = splitLeadingEmoji(text);
    if (emoji && rest) text = rest;      // hindari emoji dobel
  }
  b.text = text;
  return b;
}
function cleanButtonMarkup(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const out = { ...payload };
  if (out.reply_markup && Array.isArray(out.reply_markup.inline_keyboard)) {
    out.reply_markup = {
      ...out.reply_markup,
      inline_keyboard: out.reply_markup.inline_keyboard.map((row) => row.map(cleanOneButton)),
    };
  }
  if (out.rich_message && Array.isArray(out.rich_message.blocks)) {
    const cleanBlocks = (blocks) => blocks.map((block) => {
      if (!block || typeof block !== "object") return block;
      const b = { ...block };
      if (Array.isArray(b.buttons)) b.buttons = b.buttons.map(cleanOneButton);
      if (Array.isArray(b.blocks)) b.blocks = cleanBlocks(b.blocks);
      return b;
    });
    out.rich_message = { ...out.rich_message, blocks: cleanBlocks(out.rich_message.blocks) };
  }
  return out;
}


let disabled = false;
// urutan cara nulis tombol URL; yang berhasil duluan jadi default
let urlModes = ["url", "data", "inline"];

const idMap = new Map(); // "chat:oldId" -> newId
function mapKey(chat, id) { return `${chat}:${id}`; }
function remember(chat, oldId, newId) {
  idMap.set(mapKey(chat, oldId), newId);
  if (idMap.size > 5000) idMap.delete(idMap.keys().next().value);
}
function resolveId(chat, id) {
  let cur = id, guard = 0;
  while (idMap.has(mapKey(chat, cur)) && guard++ < 20) cur = idMap.get(mapKey(chat, cur));
  return cur;
}


// ── Konversi teks biasa -> rich (judul + tabel "Info/Detail") ──────────
const richIds = new Set(); // "chat:messageId" pesan yang dikirim sebagai rich message
function markRich(chat, res) {
  try {
    if (res && res.message_id !== undefined && chat !== undefined) {
      richIds.add(mapKey(chat, res.message_id));
      if (richIds.size > 8000) richIds.delete(richIds.values().next().value);
    }
  } catch (e) {}
}

const FMT_TAGS = /<(\/?)(b|i|u|s|strong|em|ins|del|strike|code|a|tg-spoiler|tg-emoji|span)(\s[^>]*)?>/gi;
const stripTags = (h) => String(h).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

function firstColonOutsideTags(h) {
  let inTag = false;
  for (let i = 0; i < h.length; i++) {
    const c = h[i];
    if (c === "<") inTag = true;
    else if (c === ">") inTag = false;
    else if (c === ":" && !inTag) return i;
  }
  return -1;
}

const GLYPHS = /[├└│╰╭┃⌑┝┕┌┐┘┤]+/g;
const cleanGlyph = (h) => String(h).replace(GLYPHS, "").replace(/^\s+/, "");
const HR_RE = /^[\s─━—\-_=═•·*~✦⋆.|⁠⁎✧]{5,}$/;

// URL polos -> <a href> supaya bisa diklik di dalam sel tabel
function dropEmptyTags(h) {
  let prev;
  do { prev = h; h = h.replace(/<(b|i|u|s|strong|em|code)(\s[^>]*)?>\s*<\/\1>/gi, ""); } while (h !== prev);
  return h.trim();
}

function linkify(h) {
  return String(h).replace(/(^|[\s(])(https?:\/\/[^\s<>"')]+)/g, (m, pre, url) => `${pre}<a href="${url}">${url}</a>`);
}

// "Kunci: nilai" -> { key, val }. val boleh kosong (nilainya ada di baris berikutnya).
function parseKv(line) {
  const i = firstColonOutsideTags(line);
  if (i <= 0) return null;
  const key = line.slice(0, i).trim();
  const val = line.slice(i + 1).trim();
  const kp = stripTags(cleanGlyph(key)).trim();
  if (!kp || kp.length > 45 || /https?|\/\//i.test(kp) || !/[A-Za-z\u00C0-\uFFFF]/.test(kp)) return null;
  if (kp.split(/\s+/).length > 6 || /[?!]/.test(kp)) return null;
  return { key, val };
}

// Seimbangkan tag format per baris (tag yang kebuka di satu baris ditutup & dibuka lagi di baris berikutnya)
function balanceLines(lines) {
  let stack = [];
  return lines.map((ln) => {
    let line = stack.map((t) => t.open).join("") + ln;
    const local = stack.slice();
    FMT_TAGS.lastIndex = 0;
    let m;
    const probe = ln;
    while ((m = FMT_TAGS.exec(probe))) {
      if (m[1]) { const idx = local.map((t) => t.name).lastIndexOf(m[2].toLowerCase()); if (idx >= 0) local.splice(idx, 1); }
      else local.push({ name: m[2].toLowerCase(), open: m[0] });
    }
    stack = local;
    line += local.slice().reverse().map((t) => `</${t.name}>`).join("");
    return line;
  });
}

// Ubah teks HTML Telegram apa pun jadi: judul + TABEL (Info | Detail).
// Baris "Kunci: nilai" jadi baris tabel, baris bebas jadi baris "Catatan",
// pesan 1 baris jadi tabel "Status"/"Pesan". Garis pemisah dibuang.
function textToRichHtml(html) {
  const h = String(html).replace(/<\/?blockquote[^>]*>/gi, "\n");
  if (/<pre[\s>]/i.test(h)) return null;
  const lines = balanceLines(h.split(/\r?\n/));
  const rows = [];
  let title = null, free = [], kvCount = 0;
  const flushFree = () => { if (free.length) { rows.push(["Catatan", free.join("<br/>")]); free = []; } };
  const isStop = (raw) => {
    const pl = stripTags(raw).trim();
    return !pl || HR_RE.test(pl) || /^(<[^>]+>)*\s*[└╰┕]/.test(raw.trim()) || !!parseKv(raw.trim());
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    const plain = stripTags(raw).trim();
    if (!plain) { flushFree(); continue; }
    if (HR_RE.test(plain)) { flushFree(); continue; }
    const kv = parseKv(raw);
    if (kv) {
      flushFree();
      const valPlain = stripTags(kv.val).trim();
      let k, v;
      if (valPlain) {
        [k, v] = balanceLines([cleanGlyph(kv.key), kv.val]);
      } else {
        k = balanceLines([cleanGlyph(kv.key)])[0];
        const vs = [];
        while (i + 1 < lines.length && !isStop(lines[i + 1])) { vs.push(cleanGlyph(lines[i + 1].trim())); i++; }
        if (!vs.length) { free.push(cleanGlyph(raw)); continue; }   // "Verifikasi pembayaran ini:" tanpa nilai
        v = vs.join("<br/>");
      }
      rows.push([dropEmptyTags(k), linkify(dropEmptyTags(v))]); kvCount++;
      continue;
    }
    if (title === null && !rows.length && !free.length && plain.length <= 90) { title = cleanGlyph(raw); continue; }
    free.push(linkify(cleanGlyph(raw)));
  }
  flushFree();
  if (!rows.length && title !== null) {
    const label = /^[✅❌⏳⚠🔔🕐]/u.test(stripTags(title).trim()) ? "Status" : "Pesan";
    rows.push([label, linkify(title)]); title = null;
  }
  if (!rows.length) return null;
  const head = title !== null ? `<h3>${title}</h3>\n` : "";
  const table = `<table bordered striped compact><tr><th>Info</th><th>Detail</th></tr>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>\n`;
  return { html: head + table, kvCount };
}

// Teks yang terlalu panjang / berisi <pre> dibiarkan seperti semula.
function convertible(src) {
  const plain = stripTags(src);
  return plain.length <= 3000 && plain.split(/\n/).length <= 45 && !/<pre[\s>]/i.test(src);
}

// Channel (testimoni dll) dibiarkan: strukturnya foto struk + caption biasa.
function isChannelChat(id) {
  const s = String(id ?? "");
  return s.startsWith("@") || s.startsWith("-100");
}

function escAttr(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function escText(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Pisah keyboard jadi <tg-button> + sisa inline keyboard.
// urlMode: "url" | "data" | "inline"
function splitKeyboard(markup, urlMode = "inline") {
  const rows = markup && Array.isArray(markup.inline_keyboard) ? markup.inline_keyboard : null;
  if (!rows) return null;
  let htmlRows = "";
  const restRows = [];
  let count = 0;
  for (const row of rows) {
    const cells = [];
    const rest = [];
    for (const b of row || []) {
      if (!b || !b.text) continue;
            if (typeof b.callback_data === "string") {
        cells.push(`<tg-button type="callback_data" data="${escAttr(b.callback_data)}">${escText(b.text)}</tg-button>`);
      } else if (typeof b.url === "string" && urlMode === "url") {
        cells.push(`<tg-button type="url" url="${escAttr(b.url)}">${escText(b.text)}</tg-button>`);
      } else if (typeof b.url === "string" && urlMode === "data") {
        cells.push(`<tg-button type="url" data="${escAttr(b.url)}">${escText(b.text)}</tg-button>`);
      } else {
        rest.push(b);
      }
    }
    if (cells.length) { count += cells.length; htmlRows += "<tg-button-row>" + cells.join("") + "</tg-button-row>"; }
    if (rest.length) restRows.push(rest);
  }
  if (!count) return null;
  return { htmlRows, restRows };
}

function hasUrlButtons(markup) {
  return (markup?.inline_keyboard || []).some((r) => (r || []).some((b) => b && typeof b.url === "string"));
}

function toHtml(text, parseMode) {
  const isHtml = String(parseMode || "").toLowerCase() === "html";
  return isHtml ? String(text) : escText(text).replace(/\n/g, "<br/>");
}

// Varian HTML: server rich message bisa menolak tag tertentu (tg-emoji premium,
// blockquote expandable, dll). Dicoba berurutan, yang berhasil diingat.
let variantStart = 0;
let failStreak = 0;
let pausedUntil = 0;

function sanitize1(html) {
  return String(html)
    .replace(/<tg-emoji[^>]*>([\s\S]*?)<\/tg-emoji>/g, "$1")
    .replace(/<blockquote\s+expandable[^>]*>/gi, "<blockquote>");
}
function sanitize2(html) {
  return sanitize1(html)
    .replace(/<blockquote[^>]*>/gi, "<p>")
    .replace(/<\/blockquote>/gi, "</p>");
}
function htmlVariants(html) {
  // SEMUA emoji di isi rich message dijadikan emoji premium (idempotent, aman dipanggil berulang).
  let src = String(html);
  try { src = premiumEmoji(src); } catch (e) {}
  const noExp = src.replace(/<blockquote\s+expandable[^>]*>/gi, "<blockquote>");
  const noBq = noExp.replace(/<blockquote[^>]*>/gi, "<p>").replace(/<\/blockquote>/gi, "</p>");
  // urutan: emoji premium dipertahankan selama mungkin; emoji baru dibuang paling akhir.
  // TIDAK diingat permanen (dulu sekali gagal = emoji premium hilang selamanya).
  const all = [src, noExp, noBq, sanitize1(src), sanitize2(src)];
  const uniq = all.filter((v, i) => all.indexOf(v) === i);
  return uniq.map((v) => [v, all.indexOf(v)]);
}

// Kirim sendRichMessage dengan mencoba beberapa mode tombol URL dan varian HTML.
// send(method, payload) = fungsi callApi asli. Lempar error kalau semua gagal.
async function sendRichWithKeyboard(send, base, html, markup) {
  if (Date.now() < pausedUntil) throw new Error("rich paused");
  const hasButtons = !!(markup && splitKeyboard(markup, "url"));
  const withUrl = hasButtons && hasUrlButtons(markup);
  const modes = withUrl ? urlModes.slice() : ["inline"];
  const variants = htmlVariants(html);
  let lastErr;
  for (const mode of modes) {
    const split = hasButtons ? splitKeyboard(markup, mode) : { htmlRows: "", restRows: [] };
    if (!split) throw new Error("no rich buttons");
    for (const [v, vi] of variants) {
      const payload = { ...base, rich_message: { html: v + "\n" + split.htmlRows } };
      if (split.restRows.length) payload.reply_markup = { inline_keyboard: split.restRows };
      try {
        const res = await send("sendRichMessage", payload);
        if (withUrl && urlModes[0] !== mode) urlModes = [mode, ...urlModes.filter((m) => m !== mode)];
        
        failStreak = 0;
        return res;
      } catch (e) {
        lastErr = e;
        const m = String(e?.response?.description || e?.description || e?.message || "");
        if (/not found|unknown method|not implemented|404/i.test(m)) throw e;
        if (/too many requests|forbidden|blocked|chat not found|429|403/i.test(m)) throw e;
      }
    }
  }
  if (++failStreak >= 6) { pausedUntil = Date.now() + 5 * 60 * 1000; failStreak = 0; console.error("⚠️ Rich message gagal terus, dijeda 5 menit"); }
  throw lastErr;
}

function passKeys(payload) {
  const out = {};
  for (const k of PASS_KEYS) if (payload[k] !== undefined) out[k] = payload[k];
  return out;
}

// Ubah payload send*/edit* jadi { base, html, markup } atau null kalau gak perlu.
function buildRich(method, payload) {
  if (!payload || payload.inline_message_id) return null;
  if (isChannelChat(payload.chat_id)) return null;
  const markup = payload.reply_markup || null;
  if (markup && !Array.isArray(markup.inline_keyboard)) return null; // reply keyboard / force_reply: biarin
  const hasButtons = !!(markup && splitKeyboard(markup, "url"));
  const wasRich = (method === "editMessageText" || method === "editMessageCaption") &&
    richIds.has(mapKey(payload.chat_id, payload.message_id));

  if (method === "sendMessage" || method === "editMessageText") {
    if (typeof payload.rich_html === "string" && payload.rich_html) {
      return { base: passKeys(payload), html: payload.rich_html, markup };
    }
    if ((payload.entities && payload.entities.length) || !payload.text) return null;
    // HTML Rich siap pakai (dibuat lib/ui15: <h2>, <table>, <details>) dikirim apa adanya, tidak diubah lagi.
    if (/<(table|h2|details)[\s>]/i.test(payload.text)) return { base: passKeys(payload), html: payload.text, markup };
    const src = toHtml(payload.text, payload.parse_mode);
    if (!convertible(src)) return (hasButtons || wasRich) ? { base: passKeys(payload), html: src, markup } : null;
    const conv = textToRichHtml(src);
    if (!conv) return (hasButtons || wasRich) ? { base: passKeys(payload), html: src, markup } : null;
    return { base: passKeys(payload), html: conv.html, markup };
  }
  if (method === "editMessageCaption") {
    if ((payload.caption_entities && payload.caption_entities.length) || !payload.caption) return null;
    if (!hasButtons && !wasRich) return null;
    const cap = toHtml(payload.caption, payload.parse_mode);
    const conv = convertible(cap) ? textToRichHtml(cap) : null;
    return { base: passKeys(payload), html: conv ? conv.html : cap, markup };
  }
  if (method === "sendPhoto") {
    if (typeof payload.photo !== "string" || !/^https?:\/\//i.test(payload.photo) || (payload.caption_entities && payload.caption_entities.length)) return null;
    if (!hasButtons && !payload.caption) return null;
    const cap = payload.caption ? toHtml(payload.caption, payload.parse_mode) : "";
    const conv = cap && convertible(cap) ? textToRichHtml(cap) : null;
    return { base: passKeys(payload), html: `<img src="${escAttr(payload.photo)}"/>\n` + (conv ? conv.html : cap), markup };
  }
  if (!hasButtons) return null;
  if (method === "editMessageMedia") {
    const m = payload.media;
    if (!m || m.type !== "photo" || typeof m.media !== "string" || !/^https?:\/\//i.test(m.media) || (m.caption_entities && m.caption_entities.length)) return null;
    const cap = m.caption ? toHtml(m.caption, m.parse_mode) : "";
    const conv = cap && convertible(cap) ? textToRichHtml(cap) : null;
    return { base: passKeys(payload), html: `<img src="${escAttr(m.media)}"/>\n` + (conv ? conv.html : cap), markup };
  }
  return null;
}

// ── Media + caption (foto QR, file script, bukti manual, dll) ──────────
// Rich message gak bisa bawa file upload / file_id dokumen, jadi:
//   1. media dikirim polos (tanpa caption & tombol)
//   2. caption dikirim sebagai Rich Message TABEL (+ tombol) tepat di bawahnya
//   3. kalau tabel gagal, caption dikirim sebagai teks biasa (isi gak hilang)
// Pesan tabel & media dipasangkan (companion): hapus pesan tabel -> media ikut terhapus.
const MEDIA_FIELD = { sendPhoto: "photo", sendDocument: "document", sendVideo: "video", sendAudio: "audio", sendAnimation: "animation" };
const companion = new Map(); // "chat:tableId" -> mediaMessageId
function setCompanion(chat, tableId, mediaId) {
  companion.set(mapKey(chat, tableId), mediaId);
  if (companion.size > 5000) companion.delete(companion.keys().next().value);
}

async function tryMediaTable(method, payload, orig) {
  const field = MEDIA_FIELD[method];
  if (!field || !payload || payload.inline_message_id || !payload.caption) return null;
  if (payload.caption_entities && payload.caption_entities.length) return null;
  if (isChannelChat(payload.chat_id)) return null;
  const markup = payload.reply_markup || null;
  if (markup && !Array.isArray(markup.inline_keyboard)) return null;
  const media = payload[field];
  if (method === "sendPhoto" && typeof media === "string" && /^https?:\/\//i.test(media)) return null; // diurus buildRich (<img>)
  try {
    const cfg = require("../config");
    if (method === "sendAudio" && media && media === cfg.startAudio) return null; // caption sambutan /start biarin
  } catch (e) {}
  const cap = toHtml(payload.caption, payload.parse_mode);
  if (!convertible(cap)) return null;
  const conv = textToRichHtml(cap);
  if (!conv) return null;

  const { caption, parse_mode, caption_entities, reply_markup, show_caption_above_media, ...mediaPayload } = payload;
  const mres = await orig(method, mediaPayload);          // gagal kirim media -> error asli diteruskan
  let tres = null;
  try {
    tres = await sendRichWithKeyboard(orig, passKeys(payload), conv.html, markup);
    markRich(payload.chat_id, tres);
    if (tres && tres.message_id !== undefined && mres && mres.message_id !== undefined) setCompanion(payload.chat_id, tres.message_id, mres.message_id);
  } catch (e) {
    try {
      tres = await orig("sendMessage", { ...passKeys(payload), text: payload.caption, ...(parse_mode ? { parse_mode } : {}), ...(markup ? { reply_markup: markup } : {}) });
    } catch (e2) { tres = null; }
  }
  return tres || mres;
}

const SEND_METHODS = new Set(["sendMessage", "sendPhoto"]);
const EDIT_METHODS = new Set(["editMessageText", "editMessageCaption", "editMessageMedia"]);

function stripExtra(payload) {
  if (payload && typeof payload === "object" && ("rich_html" in payload || "rich_keyboard" in payload)) {
    const { rich_html, rich_keyboard, ...clean } = payload;
    return clean;
  }
  return payload;
}

// Warna tombol dimatikan: semua tombol transparan (lihat cleanOneButton).
function autoStyle(payload) { return payload; }

// Emoji premium untuk SEMUA pesan/caption HTML (termasuk ctx.telegram.*, editMessageCaption, sendDocument, dll)
const TEXT_FIELDS = { sendMessage: "text", editMessageText: "text", sendPhoto: "caption", sendDocument: "caption", sendVideo: "caption", sendAudio: "caption", sendAnimation: "caption", editMessageCaption: "caption" };
function premiumPayload(method, payload) {
  try {
    if (!payload || typeof payload !== "object") return payload;
    const f = TEXT_FIELDS[method];
    if (!f || typeof payload[f] !== "string" || !payload[f]) return payload;
    if (String(payload.parse_mode || "").toLowerCase() !== "html") return payload;
    if (payload[f + "_entities"] && payload[f + "_entities"].length) return payload;
    return { ...payload, [f]: premiumEmoji(payload[f]) };
  } catch (e) { return payload; }
}

function install(bot) {
  // Telegraf bikin instance Telegram BARU untuk tiap update (ctx.telegram),
  // jadi yang dibungkus harus prototype-nya, bukan cuma bot.telegram.
  const proto = Object.getPrototypeOf(bot.telegram);
  if (proto.__richButtonsInstalled) return bot;
  const original = proto.callApi;

  proto.callApi = async function (method, payload, ...rest) {
    const self = this;
    const orig = (m, p) => original.call(self, m, p, ...rest);

    // remap ID pesan yang sudah diganti jadi rich message baru
    if (payload && payload.chat_id !== undefined && payload.message_id !== undefined &&
        (EDIT_METHODS.has(method) || method === "deleteMessage" || method === "editMessageReplyMarkup")) {
      const nid = resolveId(payload.chat_id, payload.message_id);
      if (nid !== payload.message_id) payload = { ...payload, message_id: nid };
    }

    // Rich Message dengan <img src="tg://photo?id=FILE_ID"> -> id dipendekkan + array media (lihat imgHost.fixRichMedia)
    if (payload && typeof payload === "object" && payload.rich_message) {
      payload = { ...payload, rich_message: require("./imgHost").fixRichMedia(payload.rich_message) };
    }

    // keep_caption: true -> foto + caption tetap SATU pesan (jangan dipecah jadi foto + tabel rich terpisah).
    let keepCaption = false;
    if (payload && typeof payload === "object" && "keep_caption" in payload) {
      const { keep_caption, ...restPayload } = payload;
      keepCaption = !!keep_caption;
      payload = restPayload;
    }
    payload = cleanButtonMarkup(payload);
    payload = autoStyle(payload);
    payload = premiumPayload(method, payload);

    if (method === "sendRichMessage") {
      const r = await original.call(self, method, payload, ...rest);
      markRich(payload && payload.chat_id, r);
      return r;
    }

    if (!disabled && !keepCaption && MEDIA_FIELD[method]) {
      const handled = await tryMediaTable(method, payload, orig);
      if (handled) return handled;
    }

    if (method === "deleteMessage" && payload && payload.chat_id !== undefined) {
      const ck = mapKey(payload.chat_id, payload.message_id);
      if (companion.has(ck)) {
        const mid = companion.get(ck);
        companion.delete(ck);
        try { await original.call(self, "deleteMessage", { chat_id: payload.chat_id, message_id: mid }, ...rest); } catch (e) {}
      }
    }

    const isSend = SEND_METHODS.has(method);
    const isEdit = EDIT_METHODS.has(method);
    if (!disabled && (isSend || isEdit)) {
      let rich = null;
      try { rich = buildRich(method, payload); } catch (e) { rich = null; }
      if (rich) {
        // rich_keyboard: tombol dikirim sebagai tombol kotak asli di bawah pesan (kayak menu /start),
        // bukan baris tombol di dalam pesan.
        if (rich.markup && Array.isArray(rich.markup.inline_keyboard)) {
          rich = { ...rich, base: { ...rich.base, reply_markup: rich.markup }, markup: null };
        }
        // EDIT DI TEMPAT: pindah menu = pesan yang sama langsung berganti isi (tanpa kirim pesan baru).
        if (method !== "editMessageMedia" && isEdit && payload.chat_id !== undefined && payload.message_id !== undefined) {
          let notModified = false;
          for (const [variant] of htmlVariants(rich.html)) {
            try {
              const inPlace = { chat_id: payload.chat_id, message_id: payload.message_id, rich_message: { html: variant } };
              if (rich.base && rich.base.reply_markup) inPlace.reply_markup = rich.base.reply_markup;
              const res = await orig("editMessageText", inPlace);
              markRich(payload.chat_id, { message_id: payload.message_id });
              return res;
            } catch (e) {
              const m = String(e?.response?.description || e?.description || e?.message || "");
              if (/message is not modified/i.test(m)) { notModified = true; break; }
              if (/message to edit not found|message can't be edited|chat not found|forbidden|blocked/i.test(m)) break;
            }
          }
          if (notModified) return true;
        }
        try {
          const res = await sendRichWithKeyboard(orig, rich.base, rich.html, rich.markup);
          markRich(payload.chat_id, res);
          if (isEdit && payload.chat_id !== undefined && payload.message_id !== undefined) {
            const newId = res && res.message_id;
            try { await orig("deleteMessage", { chat_id: payload.chat_id, message_id: payload.message_id }); } catch (e) {}
            if (newId) {
              remember(payload.chat_id, payload.message_id, newId);
              const ok = mapKey(payload.chat_id, payload.message_id);
              if (companion.has(ok)) { setCompanion(payload.chat_id, newId, companion.get(ok)); companion.delete(ok); }
            }
          }
          return res;
        } catch (e) {
          const m = String(e?.response?.description || e?.description || e?.message || "");
          if (/not found|unknown method|not implemented|404/i.test(m)) {
            disabled = true;
            console.error("⚠️ sendRichMessage tidak didukung server, tombol rich dimatikan:", m);
          } else {
            console.error("⚠️ Rich button gagal, pakai cara biasa:", m);
          }
        }
      }
    }
    return original.call(self, method, stripExtra(payload), ...rest);
  };
  proto.__richButtonsInstalled = true;
  return bot;
}

module.exports = { install, buildRich, splitKeyboard, sendRichWithKeyboard, toHtml };