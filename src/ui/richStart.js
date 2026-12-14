import path from 'node:path';
import config from '../config/index.js';
import ui, { esc, mb, rmJudul, rmTabel, btn, urlBtn } from './ui15.js';
import { pe } from './emoji.js';
import imgHost from './imgHost.js';
import media from './startMedia.js';
import richTyping from './richTyping.js';
import { ROOT_DIR } from '../storage/paths.js';
import { readDb } from '../storage/repositories/storeRepo.js';
import { loadUsers } from '../storage/repositories/usersRepo.js';
import { stats as getTrxStats } from '../storage/repositories/trxLogRepo.js';
import { get as getSetting } from '../storage/repositories/settingsRepo.js';
import { nokosmRepo, noktelRepo } from '../storage/repositories/nokosRepo.js';
import * as walletRepo from '../storage/repositories/walletRepo.js';
import { toRupiah, formatUptime } from '../utils/format.js';
import { getUptimeMs } from '../core/state.js';
import { isOwner as isOwnerId } from '../core/auth.js';

// ═══════════════════════════════════════════════════════════════════════
// RICH START — tampilan menu utama (gaya toko auto-order modern)
//   • foto banner paling atas (assets/foto/top.jpg)
//   • judul + sapaan + tabel info toko
//   • lipatan "Info Member (tap buat detail)": tabel member & statistik bot
//   • tombol kotak berwarna dengan emoji premium: KATALOG SEMUA LAYANAN + kategori
// Foto dikirim lewat tg://photo?id=FILE_ID (upload sekali ke Telegram, lihat src/ui/imgHost.js).
// Dipakai bot.start dan tombol "Menu Utama" (back_home). opts.edit = pesan yang sama langsung diganti.
// ═══════════════════════════════════════════════════════════════════════

/**
 * Tombol menu utama: baris 1 penuh (katalog), lalu berpasangan.
 */
export function buildStartKeyboard(isOwner = false, restok = false) {
  const rows = [
    [btn('Katalog Semua Layanan', 'menu_katalog', 'success', 'product')],
    [btn('Order Nomor', 'menu_order_number', 'primary', 'card'), btn('Role Layanan', 'menu_up_role', 'success', 'crown')],
    [btn('Order Script', 'shop_menu', 'success', 'catatan'), btn('Create VPS D.O', 'buyvps_start', 'primary', 'ram')],
    [btn('Order Panel', 'order_panel', 'primary', 'panel'), btn('Live Chats', 'live_chats', 'success', 'chat')],
    [btn('Dompet & Saldo', 'menu_wallet', 'success', 'card'), btn('Referral', 'menu_referral', 'primary', 'crown')],
    [btn('Leaderboard Pembeli', 'menu_leaderboard', 'success', 'star'), btn('Info Bot', 'menu_info_bot', 'primary', 'light')],
    [
      btn('Ketentuan Layanan', 'menu_ketentuan', 'primary', 'catatan'),
      urlBtn('Channel Testi', `https://t.me/${String(config.channelName || '').replace(/^@/, '')}`, 'danger', 'globe'),
    ],
    [btn('Kontak Owner', 'menu_owner_contact', 'danger', 'hello')],
  ];
  if (isOwner) {
    rows.push([
      btn('Setting Owner', 'menu_owner', 'primary', 'gear'),
      btn(restok ? 'Mode Restok: AKTIF' : 'Mode Restok: NONAKTIF', 'toggle_restok', 'danger', 'shield'),
    ]);
  }
  return { inline_keyboard: rows };
}

// ── Foto: cache link supaya /start cepat ──
const srcCache = new Map();
async function srcOf(file) {
  if (!file) return null;
  const abs = path.resolve(ROOT_DIR, file);
  const hit = srcCache.get(abs);
  if (hit && Date.now() - hit.t < 30 * 60 * 1000) return hit.v;
  const v = await imgHost.hostFile(abs);
  if (v) srcCache.set(abs, { v, t: Date.now() });
  return v;
}

const isFileIdSrc = (s) => !!imgHost.idOf(s);

export async function getStartImageUrl() {
  const direct = String(config.startImageUrl || '').trim();
  if (isFileIdSrc(direct)) return direct;
  const local = await srcOf((config.assets && config.assets.startTop) || './assets/foto/top.jpg');
  return isFileIdSrc(local) ? local : null;
}

export async function getAlbumSources() {
  const list = config.assets && Array.isArray(config.assets.album) ? config.assets.album : [];
  const out = [];
  for (const f of list) {
    const s = await srcOf(f);
    if (isFileIdSrc(s)) out.push(s);
  }
  return out;
}

// Siapkan foto lebih awal (setelah bot siap) supaya /start pertama sudah cepat
const warmupTimer = setTimeout(() => {
  getStartImageUrl().catch(() => {});
  getAlbumSources().catch(() => {});
}, 4000);
if (typeof warmupTimer.unref === 'function') warmupTimer.unref();

/**
 * Bangun statistik default menu /start dari repositories jika pemanggil tidak mengirim stats lengkap.
 */
export function buildStartStats(ctx, overrides = {}) {
  const db = readDb();
  const users = loadUsers();
  const trx = getTrxStats(1);
  let wa = 0;
  let tg = 0;
  try {
    wa = nokosmRepo.read().filter((x) => x.cat === 'wa' && x.status === 'available').length;
  } catch (err) {
    console.warn('[richStart] baca stok nokosm gagal:', err?.message || err);
  }
  try {
    tg = noktelRepo.read().filter((x) => x.status === 'available').length;
  } catch (err) {
    console.warn('[richStart] baca stok noktel gagal:', err?.message || err);
  }
  const produk = (db.scripts || []).length + (db.customProducts || []).length;
  const u = ctx && ctx.from ? ctx.from : {};
  let walletBalance = 0;
  try {
    if (u.id !== undefined && u.id !== null && String(u.id).trim() !== '') {
      walletBalance = walletRepo.getBalance(u.id);
    }
  } catch (err) {
    console.warn('[richStart] baca saldo wallet gagal:', err?.message || err);
  }

  return {
    totalUsers: users.length,
    totalPendapatan: toRupiah(db.totalPendapatan || 0),
    botName: String(config.botName || 'Auto Order Ipanzx').toUpperCase(),
    ownerName: config.ownerName || 'Owner',
    backupCount: 'Auto',
    totalTrx: trx.count || 0,
    username: u.username || '',
    userId: u.id || '',
    walletBalance,
    runtime: formatUptime(getUptimeMs()),
    userName: `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || 'Kak',
    waCount: wa,
    tgCount: tg,
    produkCount: produk,
    isOwner: isOwnerId(u.id),
    restok: !!getSetting('restokMode'),
    ...overrides,
  };
}

/**
 * Isi (Rich HTML) menu utama /start.
 */
export function startBodyHtml(stats, imgTop, album = []) {
  const nama = esc(stats.userName || 'Kak');
  const user = stats.username ? `@${esc(stats.username)}` : nama;
  const store = String(config.botName || 'Auto Order Ipanzx').toUpperCase();

  const tokoRows = [
    [`${pe('👋')} Halo`, `<b>${user}</b> — selamat datang!`],
    [`${pe('✨')} Toko`, `<b>${esc(store)}</b> • Instant 24/7`],
    [`${pe('🛍')} Layanan`, 'Nomor, Role, Script, VPS, Panel &amp; Kebutuhan Digital'],
    [`${pe('💳')} Pembayaran`, 'QRIS Manual atau QRIS Otomatis'],
    [`${pe('🛡')} Jaminan`, 'Diproses instan, legal &amp; bergaransi'],
  ];
  let walletBalance = Number(stats.walletBalance);
  if (!Number.isFinite(walletBalance)) {
    try {
      walletBalance = stats.userId ? walletRepo.getBalance(stats.userId) : 0;
    } catch (err) {
      console.warn('[richStart] baca saldo wallet gagal:', err?.message || err);
      walletBalance = 0;
    }
  }

  const infoRows = [
    [`${pe('👤')} Member`, `<b>${user}</b>`],
    [`${pe('🆔')} User ID`, `<code>${esc(stats.userId || '-')}</code>`],
    [`${pe('💳')} Saldo Wallet`, `<b>${esc(toRupiah(walletBalance))}</b>`],
    [`${pe('💰')} Total Pendapatan Bot`, `<b>${esc(stats.totalPendapatan || 'Rp 0')}</b>`],
    [`${pe('👥')} Total Member Terdaftar`, `<b>${Number(stats.totalUsers || 0)}</b>`],
    [`${pe('🧾')} Total Transaksi`, `<b>${Number(stats.totalTrx || 0)}x</b>`],
    [`${pe('📱')} Stok Nomor WhatsApp`, `<b>${Number(stats.waCount || 0)}</b> tersedia`],
    [`${pe('✈')} Stok Nomor Telegram`, `<b>${Number(stats.tgCount || 0)}</b> tersedia`],
    [`${pe('🛒')} Produk Layanan`, `<b>${Number(stats.produkCount || 0)}</b> produk`],
    [`${pe('⏱')} Runtime`, esc(stats.runtime || '-')],
  ];
  const tbl = (rows) =>
    `<table bordered striped compact><tr><th>${pe('⭐')} Info</th><th>${pe('💎')} Detail</th></tr>${rows
      .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
      .join('')}</table>`;

  const slide =
    album.length > 1
      ? `<tg-slideshow>${album.map((a) => `<img src="${ui.escAttr(a)}"/>`).join('')}</tg-slideshow>`
      : album.length === 1
        ? `<img src="${ui.escAttr(album[0])}"/>`
        : imgTop
          ? `<img src="${ui.escAttr(imgTop)}"/>`
          : '';

  return (
    slide +
    rmJudul(pe('⚡'), `${mb(store)} ${pe('⚡')}`) +
    rmTabel(tokoRows) +
    `<details><summary>${pe('🪪')} <b>Info Member (tap buat detail)</b></summary>${tbl(infoRows)}</details>` +
    `<p>${pe('⏳')} Pilih kategori layanan di bawah untuk mulai berbelanja:</p>`
  );
}

/**
 * Versi "blocks" (cadangan; foto lewat file_id).
 */
export function startBlocks(stats, photoId) {
  const cell = (text, o = {}) => ({
    align: 'left',
    valign: 'middle',
    ...(o.header ? { is_header: true } : {}),
    text,
  });
  const blocks = [];
  if (photoId) blocks.push({ type: 'photo', photo: { type: 'photo', media: String(photoId) } });
  blocks.push({
    type: 'paragraph',
    text: { type: 'bold', text: mb(String(config.botName || 'Auto Order Ipanzx').toUpperCase()) },
  });
  blocks.push({
    type: 'table',
    is_bordered: true,
    is_striped: true,
    cells: [
      [cell('Info', { header: true }), cell('Detail', { header: true })],
      [cell('👤 Member'), cell(String(stats.userName || 'Kak'))],
      [cell('👥 Total Member'), cell(String(Number(stats.totalUsers || 0)))],
      [cell('🧾 Total Transaksi'), cell(`${Number(stats.totalTrx || 0)}x`)],
      [cell('📱 Nomor WhatsApp'), cell(`${Number(stats.waCount || 0)} tersedia`)],
      [cell('✈️ Nomor Telegram'), cell(`${Number(stats.tgCount || 0)} tersedia`)],
    ],
  });
  blocks.push({ type: 'paragraph', text: 'Pilih kategori layanan di bawah untuk mulai berbelanja:' });
  return blocks;
}

/**
 * Bangun payload lengkap menu /start (HTML, keyboard, fallbackText, dan media sumber).
 */
export async function buildStartPayload(ctx, statsOverride = null) {
  const stats = statsOverride || buildStartStats(ctx);
  let imgTop = null;
  let album = [];
  try {
    imgTop = await getStartImageUrl();
  } catch {
    imgTop = null;
  }
  try {
    album = await getAlbumSources();
  } catch {
    album = [];
  }
  const keyboard = buildStartKeyboard(!!stats.isOwner, !!stats.restok);
  const html = startBodyHtml(stats, imgTop, album);
  const fallbackText = buildFallbackWelcome(stats);
  return { stats, keyboard, html, fallbackText, imgTop, album };
}

// Bendera "rusak" kedaluwarsa otomatis (10 menit)
const BROKEN_TTL = 10 * 60 * 1000;
const flag = { html: 0, img: 0 };
const isBroken = (k) => Date.now() - flag[k] < BROKEN_TTL;
const markBroken = (k) => {
  flag[k] = Date.now();
};

export async function sendRichStart(ctx, stats, opts = {}) {
  const chat_id = ctx.chat.id;
  const callApi = (m, p) => ctx.telegram.callApi(m, p);
  const resolvedStats = stats || buildStartStats(ctx);
  const keyboard = buildStartKeyboard(!!resolvedStats.isOwner, !!resolvedStats.restok);
  const editId = opts.edit || null;

  const push = async (rich) => {
    if (editId) {
      try {
        await callApi('editMessageText', { chat_id, message_id: editId, rich_message: rich, reply_markup: keyboard });
        return true;
      } catch (e) {
        if (/not modified/i.test(String(e?.message || e))) return true;
        await callApi('sendRichMessage', { chat_id, rich_message: rich, reply_markup: keyboard });
        callApi('deleteMessage', { chat_id, message_id: editId }).catch(() => {});
        return true;
      }
    }
    await callApi('sendRichMessage', { chat_id, rich_message: rich, reply_markup: keyboard });
    return true;
  };

  let imgTop = null;
  let album = [];
  try {
    imgTop = await getStartImageUrl();
  } catch {
    imgTop = null;
  }
  try {
    album = await getAlbumSources();
  } catch {
    album = [];
  }

  if (!isBroken('html') && !isBroken('img')) {
    const html = startBodyHtml(resolvedStats, imgTop, album);
    try {
      if (!editId) {
        try {
          if (richTyping.enabled(ctx.chat.type)) {
            const plain = html.replace(/<tg-slideshow>[\s\S]*?<\/tg-slideshow>/g, '').replace(/<img[^>]*>/g, '');
            await richTyping.typeDraftHtml(ctx.telegram, chat_id, plain);
          }
        } catch {
          // Animasi ketik gagal tidak boleh membatalkan menu
        }
      }
      await push({ html });
      if (ctx.state) ctx.state.startAudioEmbedded = false;
      return true;
    } catch (e) {
      console.error('⚠️ Rich /start (HTML) gagal:', e.message);
      if (/not found|unknown method|not implemented|404/i.test(String(e?.message || ''))) markBroken('html');
      if (/PHOTO_URL_INVALID|MEDIA/i.test(String(e?.message || ''))) markBroken('img');
    }
    if (!isBroken('html') && !isBroken('img')) {
      try {
        await push({ html: startBodyHtml(resolvedStats, imgTop, album.slice(0, 1)) });
        return true;
      } catch (e) {
        console.error('⚠️ Rich /start (tanpa album) gagal:', e.message);
        if (/PHOTO_URL_INVALID|MEDIA/i.test(String(e?.message || ''))) markBroken('img');
      }
    }
  }

  if (!isBroken('html') && isBroken('img')) {
    try {
      if (!editId && album.length) {
        const ids = album.slice(0, 10).map((a) => imgHost.idOf(a)).filter(Boolean);
        if (ids.length > 1) {
          await callApi('sendMediaGroup', { chat_id, media: ids.map((id) => ({ type: 'photo', media: id })) });
        } else if (ids.length === 1) {
          await callApi('sendPhoto', { chat_id, photo: ids[0] });
        }
      }
      await push({ html: startBodyHtml(resolvedStats, null, []) });
      return true;
    } catch (e) {
      console.error('⚠️ Rich /start (album + tabel) gagal:', e.message);
    }
  }

  try {
    await media.prepareStartAssets(ctx.telegram).catch(() => {});
    const pid = imgHost.idOf(imgTop) || media.getStartPhotoId();
    await push({ blocks: startBlocks(resolvedStats, pid) });
    return true;
  } catch (e) {
    console.error('⚠️ Rich /start (blocks) gagal:', e.message);
  }
  return false;
}

/**
 * Alias fleksibel untuk sendRichStart: mendukung `send(ctx, stats, opts)` maupun `send(ctx, opts)`.
 */
export async function send(ctx, statsOrOpts = {}, maybeOpts = {}) {
  let stats = statsOrOpts;
  let opts = maybeOpts;
  const looksLikeOpts =
    !statsOrOpts ||
    (typeof statsOrOpts === 'object' &&
      'edit' in statsOrOpts &&
      !('totalUsers' in statsOrOpts) &&
      !('userName' in statsOrOpts));
  if (looksLikeOpts) {
    opts = statsOrOpts || {};
    stats = buildStartStats(ctx);
  }
  return sendRichStart(ctx, stats, opts);
}

/**
 * Teks fallback (kalau Rich Message tidak didukung server).
 */
export function buildFallbackWelcome(stats) {
  return `<blockquote><b>${esc(String(config.botName || 'Auto Order Ipanzx').toUpperCase())}</b></blockquote>
<blockquote>👋 Halo : <b>${esc(stats.userName || 'Kak')}</b>
📱 Nomor WhatsApp : <b>${Number(stats.waCount || 0)}</b> tersedia
✈️ Nomor Telegram : <b>${Number(stats.tgCount || 0)}</b> tersedia
🛍️ Produk Layanan : <b>${Number(stats.produkCount || 0)}</b> produk
👑 Total Member : <b>${Number(stats.totalUsers || 0)}</b> orang</blockquote>
<i>Pilih kategori layanan di bawah untuk mulai berbelanja.</i>`;
}

export default {
  send,
  sendRichStart,
  buildStartPayload,
  buildStartStats,
  buildStartKeyboard,
  buildFallbackWelcome,
  getStartImageUrl,
  getAlbumSources,
  startBodyHtml,
  startBlocks,
};
