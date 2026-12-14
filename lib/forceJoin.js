// ═══════════════════════════════════════════════════════════════════════
// WAJIB JOIN CHANNEL
// - User non-owner/admin wajib join channel (config.forceJoin.channels) dulu.
// - Tampilan: Rich Message dengan TABEL + tombol [Channel 1] [Channel 2] + [Check Status].
//   Kalau server tidak support Rich Message -> fallback ke blockquote biasa.
// - Kalau bot belum jadi admin di channel / channel salah -> channel itu dilewati
//   (fail-open) supaya user tidak terkunci karena salah setting.
// ═══════════════════════════════════════════════════════════════════════
const config = require("../config");

const CACHE_MS = 60 * 1000;
const okCache = new Map();      // userId -> timestamp terakhir lolos
const warned = new Set();       // channel yg sudah dilog error-nya

function esc(t) { return String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function getChannels() {
  const fj = config.forceJoin || {};
  if (fj.enabled === false || !Array.isArray(fj.channels)) return [];
  return fj.channels.map((c, i) => {
    const o = typeof c === "string" ? { username: c } : (c || {});
    const uname = String(o.username || "").replace(/^@/, "").replace(/^https?:\/\/t\.me\//, "").trim();
    const chatId = o.id || (uname ? "@" + uname : null);
    const url = o.url || (uname ? `https://t.me/${uname}` : null);
    if (!chatId || !url) return null;
    return { name: o.name || `Channel ${i + 1}`, chatId, url, label: uname ? "@" + uname : String(o.name || `Channel ${i + 1}`) };
  }).filter(Boolean);
}

function isExempt(id) {
  // Default: semua akun, termasuk owner, wajib melewati join gate.
  // Jika suatu saat owner ingin bypass, set forceJoin.exemptOwner = true di config.
  if (config.forceJoin?.exemptOwner !== true) return false;
  const set = new Set([String(config.ownerId)]);
  if (Array.isArray(config.adminIds)) config.adminIds.forEach((x) => set.add(String(x)));
  return set.has(String(id));
}

// return { ok, status: [{ ch, joined }] }
async function check(telegram, userId, opts = {}) {
  const channels = getChannels();
  if (!channels.length || isExempt(userId)) return { ok: true, status: [] };
  if (!opts.force) {
    const t = okCache.get(userId);
    if (t && Date.now() - t < CACHE_MS) return { ok: true, status: channels.map((ch) => ({ ch, joined: true })) };
  }
  const status = [];
  for (const ch of channels) {
    let joined = true;
    try {
      const m = await telegram.getChatMember(ch.chatId, userId);
      const st = m && m.status;
      joined = st === "member" || st === "administrator" || st === "creator" || (st === "restricted" && m.is_member !== false);
    } catch (e) {
      if (!warned.has(String(ch.chatId))) {
        warned.add(String(ch.chatId));
        console.log(`⛔ [FORCEJOIN] gagal cek ${ch.label}: ${e.message} — bot wajib dijadikan ADMIN di channel tersebut. Akses tetap dikunci.`);
      }
      // Fail-closed: jangan pernah membuka akses jika Telegram gagal memverifikasi.
      joined = false;
      status.push({ ch, joined, error: e.message || "Gagal memverifikasi keanggotaan" });
      continue;
    }
    status.push({ ch, joined, error: null });
  }
  const ok = status.every((x) => x.joined);
  if (ok) okCache.set(userId, Date.now()); else okCache.delete(userId);
  return { ok, status };
}

function cell(text, opts = {}) {
  return { align: opts.align || "left", valign: "middle", ...(opts.header ? { is_header: true } : {}), ...(opts.colspan ? { colspan: opts.colspan } : {}), text };
}

function buildKeyboard(status) {
  const rows = [];
  status.forEach((x, i) => {
    rows.push([{ text: `Channel ${i + 1}`, url: x.ch.url, style: i % 2 === 0 ? "success" : "primary" }]);
  });
  rows.push([{ text: "CHECK STATUS", callback_data: "fj_check", style: "success" }]);
  return { inline_keyboard: rows };
}

function buildBlocks(status) {
  return [
    { type: "paragraph", text: { type: "bold", text: "WAJIB JOIN CHANNEL DULU" } },
    {
      type: "table", is_bordered: true, is_striped: true,
      cells: [
        [cell({ type: "bold", text: "INFORMASI LAYANAN DIGITAL RARA" }, { header: true, align: "center" })],
        [cell("Selamat datang! Untuk membuka seluruh fitur bot, silakan bergabung ke Channel 1 dan Channel 2, lalu tekan tombol Check Verified.", { align: "center" })],
      ],
    },
    {
      type: "table", is_bordered: true, is_striped: true,
      cells: [
        [cell("PANDUAN VERIFIKASI", { header: true, colspan: 2, align: "center" })],
        [cell("Gabung", { header: true }), cell("Tekan tombol Channel 1 dan Channel 2")],
        [cell("Periksa", { header: true }), cell("Pastikan sudah join kedua channel")],
        [cell("Verifikasi", { header: true }), cell("Tekan CHECK STATUS untuk membuka menu bot")],
        ...status.map((x, i) => [cell(`Channel ${i + 1}`), cell(x.error ? "Bot belum bisa memeriksa (jadikan bot admin)" : (x.joined ? "Sudah Join" : "Belum Join"))]),
      ],
    },
    { type: "paragraph", text: { type: "italic", text: "Akses bot akan terbuka otomatis setelah semua channel berhasil diverifikasi." } },
    // Tombol ringkas ditanam langsung di dalam pesan Rich Message, bukan keyboard kotak terpisah.
    ...status.map((x, i) => ({
      type: "buttons",
      buttons: [{ text: `🌐 JOIN CHANNEL ${i + 1}`, url: x.ch.url, style: "primary" }],
    })),
    { type: "buttons", buttons: [{ text: "✅ CHECK STATUS", callback_data: "fj_check", style: "success" }] },
  ];
}

function buildHtml(status) {
  const t1 = `<blockquote><b>INFORMASI LAYANAN DIGITAL RARA</b>\nSelamat datang. Untuk membuka seluruh fitur bot, silakan bergabung ke semua channel, lalu tekan tombol CHECK STATUS.</blockquote>`;
  const rows = status.map((x, i) => `<b>Channel ${i + 1}</b> — ${x.error ? "Bot belum bisa memeriksa; admin bot diperlukan" : (x.joined ? "Sudah Join" : "Belum Join")}`).join("\n");
  const t2 = `<blockquote><b>PANDUAN VERIFIKASI</b>\n1. Tekan tombol JOIN CHANNEL.\n2. Pastikan sudah bergabung.\n3. Tekan CHECK STATUS.\n\n${rows}\n\nMenu terbuka otomatis setelah verifikasi berhasil.</blockquote>`;
  const adminNote = status.some((x) => x.error)
    ? `\n\n<b>Admin bot:</b> bot harus dijadikan ADMIN di semua channel yang tercantum agar Telegram mengizinkan pemeriksaan member. Setelah itu tekan Check Verified lagi.`
    : "";
  return `${t1}\n${t2}${adminNote}`;
}

async function sendJoinScreen(ctx, result) {
  const status = (result && result.status && result.status.length) ? result.status : getChannels().map((ch) => ({ ch, joined: false }));
  const keyboard = buildKeyboard(status);
  try {
    await ctx.telegram.callApi("sendRichMessage", { chat_id: ctx.chat.id, rich_message: { blocks: buildBlocks(status) } });
    return true;
  } catch (e) { /* server belum support Rich Message -> fallback */ }
  try {
    await ctx.telegram.sendMessage(ctx.chat.id, buildHtml(status), { parse_mode: "HTML", reply_markup: keyboard });
    return true;
  } catch (e) {
    console.log("⚠️ [FORCEJOIN] gagal kirim layar join:", e.message);
    return false;
  }
}

function middleware() {
  return async (ctx, next) => {
    try {
      if (!ctx.from || ctx.from.is_bot || !ctx.chat || ctx.chat.type !== "private") return next();
      if (!ctx.message && !ctx.callbackQuery) return next();
      if (ctx.callbackQuery && ctx.callbackQuery.data === "fj_check") return next();
      if (!getChannels().length || isExempt(ctx.from.id)) return next();
      const r = await check(ctx.telegram, ctx.from.id);
      if (r.ok) return next();
      if (ctx.callbackQuery) await ctx.answerCbQuery("🔒 Join channel dulu ya!", { show_alert: false }).catch(() => {});
      await sendJoinScreen(ctx, r);
      return;
    } catch (e) {
      console.log("⛔ [FORCEJOIN] error middleware (akses dikunci):", e.message);
      const status = getChannels().map((ch) => ({ ch, joined: false, error: e.message || "Kesalahan verifikasi" }));
      await sendJoinScreen(ctx, { ok: false, status });
      return;
    }
  };
}

module.exports = { check, sendJoinScreen, middleware, getChannels, isExempt };
