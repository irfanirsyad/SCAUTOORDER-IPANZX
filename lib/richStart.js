// ═══════════════════════════════════════════════════════════════════════
// RICH START — tampilan menu utama (gaya toko auto-order modern)
//   • foto banner paling atas (assets/foto/top.jpg)
//   • judul + sapaan + tabel info toko
//   • lipatan "Rara Auto Order Productions": ALBUM FOTO SLIDE (geser kiri-kanan)
//   • lipatan "Info Member (tap buat detail)": tabel member & statistik bot
//   • tombol kotak berwarna dengan emoji premium: KATALOG SEMUA LAYANAN + kategori
// Foto dikirim lewat tg://photo?id=FILE_ID (upload sekali ke Telegram, lihat lib/imgHost.js).
// Dipakai bot.start dan tombol "Menu Utama" (back_home). opts.edit = pesan yang sama langsung diganti.
// ═══════════════════════════════════════════════════════════════════════
const path = require("path");
const config = require("../config");
const ui = require("./ui15");
const media = require("./startMedia");
const imgHost = require("./imgHost");
const { pe } = require("./pe");
const { esc, mb, rmJudul, rmTabel, rmLipat, rmCatatan, btn, urlBtn } = ui;

// ── tombol: baris 1 penuh (katalog), lalu berpasangan ──
function buildStartKeyboard(isOwner = false, restok = false) {
  const rows = [
    [btn("Katalog Semua Layanan", "menu_katalog", "success", "product")],
    [btn("Order Nomor", "menu_order_number", "primary", "card"), btn("Role Layanan", "menu_up_role", "success", "crown")],
    [btn("Order Script", "shop_menu", "success", "catatan"), btn("Create VPS D.O", "buyvps_start", "primary", "ram")],
    [btn("Order Panel", "order_panel", "primary", "panel"), btn("Live Chats", "live_chats", "success", "chat")],
    [btn("Leaderboard Pembeli", "menu_leaderboard", "success", "star"), btn("Info Bot", "menu_info_bot", "primary", "light")],
    [btn("Ketentuan Layanan", "menu_ketentuan", "primary", "catatan"),
      urlBtn("Channel Testi", `https://t.me/${String(config.channelName || "").replace(/^@/, "")}`, "danger", "globe")],
    [btn("Kontak Owner", "menu_owner_contact", "danger", "hello")],
  ];
  if (isOwner) {
    rows.push([
      btn("Setting Owner", "menu_owner", "primary", "gear"),
      btn(restok ? "Mode Restok: AKTIF" : "Mode Restok: NONAKTIF", "toggle_restok", "danger", "shield"),
    ]);
  }
  return { inline_keyboard: rows };
}

// ── foto: cache link supaya /start cepat ──
const srcCache = new Map();
async function srcOf(file) {
  if (!file) return null;
  const abs = path.resolve(__dirname, "..", file);
  const hit = srcCache.get(abs);
  if (hit && Date.now() - hit.t < 30 * 60 * 1000) return hit.v;
  const v = await imgHost.hostFile(abs);
  if (v) srcCache.set(abs, { v, t: Date.now() });
  return v;
}
// Hanya file_id Telegram (tg://photo?id=...) yang boleh masuk Rich Message / sendMediaGroup.
// URL eksternal memicu RICH_MESSAGE_PHOTO_NO_MEDIA_FOUND dan WEBPAGE_CURL_FAILED.
const isFileIdSrc = (s) => !!imgHost.idOf(s);
async function getStartImageUrl() {
  const direct = String(config.startImageUrl || "").trim();
  if (isFileIdSrc(direct)) return direct;
  const local = await srcOf((config.assets && config.assets.startTop) || "./assets/foto/top.jpg");
  return isFileIdSrc(local) ? local : null;
}
async function getAlbumSources() {
  const list = (config.assets && Array.isArray(config.assets.album)) ? config.assets.album : [];
  const out = [];
  for (const f of list) { const s = await srcOf(f); if (isFileIdSrc(s)) out.push(s); }
  return out;
}
// siapkan foto lebih awal (setelah bot siap) supaya /start pertama sudah cepat
setTimeout(() => { getStartImageUrl().catch(() => {}); getAlbumSources().catch(() => {}); }, 4000);

// ── isi (Rich HTML) ──
function startBodyHtml(stats, imgTop, album) {
  const nama = esc(stats.userName || "Kak");
  const user = stats.username ? `@${esc(stats.username)}` : nama;
  const store = String(config.botName || "AUTO ORDER RARA").toUpperCase();

  const tokoRows = [
    [`${pe("👋")} Halo`, `<b>${user}</b> — selamat datang!`],
    [`${pe("✨")} Toko`, `<b>${esc(store)}</b> • Instant 24/7`],
    [`${pe("🛍")} Layanan`, "Nomor, Role, Script, VPS, Panel &amp; Kebutuhan Digital"],
    [`${pe("💳")} Pembayaran`, "QRIS Manual atau QRIS Otomatis"],
    [`${pe("🛡")} Jaminan`, "Diproses instan, legal &amp; bergaransi"],
  ];
  const infoRows = [
    [`${pe("👤")} Member`, `<b>${user}</b>`],
    [`${pe("🆔")} User ID`, `<code>${esc(stats.userId || "-")}</code>`],
    [`${pe("💰")} Total Pendapatan Bot`, `<b>${esc(stats.totalPendapatan || "Rp 0")}</b>`],
    [`${pe("👥")} Total Member Terdaftar`, `<b>${Number(stats.totalUsers || 0)}</b>`],
    [`${pe("🧾")} Total Transaksi`, `<b>${Number(stats.totalTrx || 0)}x</b>`],
    [`${pe("📱")} Stok Nomor WhatsApp`, `<b>${Number(stats.waCount || 0)}</b> tersedia`],
    [`${pe("✈")} Stok Nomor Telegram`, `<b>${Number(stats.tgCount || 0)}</b> tersedia`],
    [`${pe("🛒")} Produk Layanan`, `<b>${Number(stats.produkCount || 0)}</b> produk`],
    [`${pe("⏱")} Runtime`, esc(stats.runtime || "-")],
  ];
  const tbl = (rows) => `<table bordered striped compact><tr><th>${pe("⭐")} Info</th><th>${pe("💎")} Detail</th></tr>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>`;

  // FOTO /start = slide album (2 foto, geser kiri/kanan) di paling atas.
  // 1 foto saja -> gambar biasa; kosong -> pakai foto cadangan (imgTop).
  const slide = album.length > 1
    ? `<tg-slideshow>${album.map((a) => `<img src="${ui.escAttr(a)}"/>`).join("")}</tg-slideshow>`
    : (album.length === 1 ? `<img src="${ui.escAttr(album[0])}"/>` : (imgTop ? `<img src="${ui.escAttr(imgTop)}"/>` : ""));

  return slide
    + rmJudul(pe("⚡"), `${mb(store)} ${pe("⚡")}`)
    + rmTabel(tokoRows)
    // lipatan: info member
    + `<details><summary>${pe("🪪")} <b>Info Member (tap buat detail)</b></summary>${tbl(infoRows)}</details>`
    + `<p>${pe("⏳")} Pilih kategori layanan di bawah untuk mulai berbelanja:</p>`;
}

// versi "blocks" (cadangan; foto lewat file_id)
function startBlocks(stats, photoId) {
  const cell = (text, o = {}) => ({ align: "left", valign: "middle", ...(o.header ? { is_header: true } : {}), text });
  const blocks = [];
  if (photoId) blocks.push({ type: "photo", photo: { type: "photo", media: String(photoId) } });
  blocks.push({ type: "paragraph", text: { type: "bold", text: mb(String(config.botName || "AUTO ORDER RARA").toUpperCase()) } });
  blocks.push({
    type: "table", is_bordered: true, is_striped: true,
    cells: [
      [cell("Info", { header: true }), cell("Detail", { header: true })],
      [cell("👤 Member"), cell(String(stats.userName || "Kak"))],
      [cell("👥 Total Member"), cell(String(Number(stats.totalUsers || 0)))],
      [cell("🧾 Total Transaksi"), cell(`${Number(stats.totalTrx || 0)}x`)],
      [cell("📱 Nomor WhatsApp"), cell(`${Number(stats.waCount || 0)} tersedia`)],
      [cell("✈️ Nomor Telegram"), cell(`${Number(stats.tgCount || 0)} tersedia`)],
    ],
  });
  blocks.push({ type: "paragraph", text: "Pilih kategori layanan di bawah untuk mulai berbelanja:" });
  return blocks;
}

// Bendera "rusak" kedaluwarsa otomatis (10 menit) -> satu kegagalan sesaat tidak mematikan slide album sampai bot restart.
const BROKEN_TTL = 10 * 60 * 1000;
const flag = { html: 0, img: 0 };
const isBroken = (k) => Date.now() - flag[k] < BROKEN_TTL;
const markBroken = (k) => { flag[k] = Date.now(); };
async function sendRichStart(ctx, stats, opts = {}) {
  const chat_id = ctx.chat.id;
  const send = (m, p) => ctx.telegram.callApi(m, p);
  const keyboard = buildStartKeyboard(!!stats.isOwner, !!stats.restok);
  const editId = opts.edit || null;

  const push = async (rich) => {
    if (editId) {
      try {
        await send("editMessageText", { chat_id, message_id: editId, rich_message: rich, reply_markup: keyboard });
        return true;
      } catch (e) {
        if (/not modified/i.test(String(e?.message || e))) return true;
        await send("sendRichMessage", { chat_id, rich_message: rich, reply_markup: keyboard });
        send("deleteMessage", { chat_id, message_id: editId }).catch(() => {});
        return true;
      }
    }
    await send("sendRichMessage", { chat_id, rich_message: rich, reply_markup: keyboard });
    return true;
  };

  let imgTop = null, album = [];
  try { imgTop = await getStartImageUrl(); } catch (e) { imgTop = null; }
  try { album = await getAlbumSources(); } catch (e) { album = []; }

  // 1) Rich HTML: <tg-slideshow> berisi foto album (geser kiri/kanan) + tabel + lipatan, SATU pesan.
  //    Foto dirujuk lewat id pendek + rich_message.media (otomatis oleh imgHost.fixRichMedia via callApi).
  //    Kalau foto tetap ditolak, dicatat 10 menit dan dipakai cara 1b (album Telegram + tabel).
  if (!isBroken("html") && !isBroken("img")) {
    const html = startBodyHtml(stats, imgTop, album);
    try {
      if (!editId) {
        try {
          const typing = require("./richTyping");
          if (typing.enabled(ctx.chat.type)) {
            const plain = html.replace(/<tg-slideshow>[\s\S]*?<\/tg-slideshow>/g, "").replace(/<img[^>]*>/g, "");
            await typing.typeDraftHtml(ctx.telegram, chat_id, plain);
          }
        } catch (e) { /* animasi ketik gagal tidak boleh membatalkan menu */ }
      }
      await push({ html });
      ctx.state && (ctx.state.startAudioEmbedded = false);
      return true;
    } catch (e) {
      console.error("⚠️ Rich /start (HTML) gagal:", e.message);
      if (/not found|unknown method|not implemented|404/i.test(String(e?.message || ""))) markBroken("html");
      if (/PHOTO_URL_INVALID|MEDIA/i.test(String(e?.message || ""))) markBroken("img");
    }
    if (!isBroken("html") && !isBroken("img")) {
      try {
        await push({ html: startBodyHtml(stats, imgTop, album.slice(0, 1)) });
        return true;
      } catch (e) {
        console.error("⚠️ Rich /start (tanpa album) gagal:", e.message);
        if (/PHOTO_URL_INVALID|MEDIA/i.test(String(e?.message || ""))) markBroken("img");
      }
    }
  }

  // 1b) Foto tidak bisa ditanam di HTML -> album foto asli Telegram (2 foto, bisa digeser) lalu TABEL beremoji premium + tombol.
  if (!isBroken("html") && isBroken("img")) {
    try {
      if (!editId && album.length) {
        const ids = album.slice(0, 10).map((a) => imgHost.idOf(a)).filter(Boolean);
        if (ids.length > 1) await send("sendMediaGroup", { chat_id, media: ids.map((id) => ({ type: "photo", media: id })) });
        else if (ids.length === 1) await send("sendPhoto", { chat_id, photo: ids[0] });
      }
      await push({ html: startBodyHtml(stats, null, []) });
      return true;
    } catch (e) { console.error("⚠️ Rich /start (album + tabel) gagal:", e.message); }
  }

  // 2) Rich blocks + file_id foto
  try {
    await media.prepareStartAssets(ctx.telegram).catch(() => {});
    const pid = imgHost.idOf(imgTop) || media.getStartPhotoId();
    await push({ blocks: startBlocks(stats, pid) });
    return true;
  } catch (e) {
    console.error("⚠️ Rich /start (blocks) gagal:", e.message);
  }
  return false;
}

// Teks fallback (kalau Rich Message tidak didukung server)
function buildFallbackWelcome(stats) {
  return `<blockquote><b>${esc(String(config.botName || "AUTO ORDER RARA").toUpperCase())}</b></blockquote>
<blockquote>👋 Halo : <b>${esc(stats.userName || "Kak")}</b>
📱 Nomor WhatsApp : <b>${Number(stats.waCount || 0)}</b> tersedia
✈️ Nomor Telegram : <b>${Number(stats.tgCount || 0)}</b> tersedia
🛍️ Produk Layanan : <b>${Number(stats.produkCount || 0)}</b> produk
👑 Total Member : <b>${Number(stats.totalUsers || 0)}</b> orang</blockquote>
<i>Pilih kategori layanan di bawah untuk mulai berbelanja.</i>`;
}

module.exports = { sendRichStart, buildStartKeyboard, buildFallbackWelcome, getStartImageUrl, startBodyHtml };
