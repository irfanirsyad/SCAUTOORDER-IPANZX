import config from '../config/index.js';
import { getBotInstance } from '../core/bot.js';
import { runtimeFlags } from '../core/state.js';
import * as restokCard from '../ui/restokCard.js';
import * as notifCard from '../ui/notifCard.js';
import * as reactions from './reactions.js';
import * as settingsRepo from '../storage/repositories/settingsRepo.js';
import { loadUsers } from '../storage/repositories/usersRepo.js';
import { addRevenue } from '../storage/repositories/storeRepo.js';
import * as trxLogRepo from '../storage/repositories/trxLogRepo.js';
import { toRupiah, maskNumber as formatMaskNumber } from '../utils/format.js';

export const NOKTEL_CATS = Object.freeze({
  scam: { label: 'BERTABEL FAKE/SCAM', icon: '🔴', style: 'danger' },
  sehat: { label: 'SEHAT WALAFIAT', icon: '🟢', style: 'primary' },
  limper: { label: 'LIMPER/LIMBUSE', icon: '🟡', style: 'primary' },
});

export const NOKOSM_CATS = Object.freeze({
  wa: { label: 'WHATSAPP', icon: '🟢', style: 'primary' },
  tg: { label: 'TELEGRAM', icon: '🔵', style: 'primary' },
  lain: { label: 'LAINNYA', icon: '🟡', style: 'danger' },
});

const TYPE_LABELS = Object.freeze({
  script: 'Script',
  app: 'Aplikasi',
  game: 'Game',
  panel_legal: 'Panel Legal',
  panel: 'Panel',
  admin_panel: 'Admin Panel',
  ubot_prem: 'Ubot Premium',
  up_role: 'Role Layanan',
  custom_link: 'Produk Layanan',
  noktel: 'Nokos Telegram',
  nokosm: 'Nokos',
  reseller_panel_legal: 'Reseller Panel Legal',
  reseller_vps: 'Reseller VPS',
  reseller_panel: 'Reseller Panel',
  vps: 'VPS',
  topup_saldo: 'Deposit Saldo',
  order_panel: 'Panel Pterodactyl',
});

let cachedStrukModule = undefined;

async function loadStrukModule() {
  if (cachedStrukModule !== undefined) return cachedStrukModule;
  for (const candidate of ['../ui/strukV16.js', '../ui/struk.js']) {
    try {
      const mod = await import(candidate);
      cachedStrukModule = mod?.default && typeof mod.default.publish === 'function' ? mod.default : mod;
      if (cachedStrukModule && typeof cachedStrukModule.publish === 'function') {
        return cachedStrukModule;
      }
    } catch {
      // Try next candidate
    }
  }
  cachedStrukModule = null;
  return null;
}

export function buildProductLabel(productData) {
  if (!productData) return '';
  return TYPE_LABELS[productData.type] || '';
}

export function buildReceiptDetails(productData) {
  if (!productData) return [];
  const d = productData;
  switch (d.type) {
    case 'noktel':
      return [
        { label: 'Produk', value: 'NOKTEL' },
        { label: 'Kategori', value: (NOKTEL_CATS[d.cat] || {}).label || '-' },
      ];
    case 'nokosm':
      return [
        { label: 'Produk', value: 'NOKOS' },
        { label: 'Kategori', value: (NOKOSM_CATS[d.cat] || {}).label || '-' },
      ];
    case 'script':
      return [{ label: 'Nama', value: d.nama || d.item || '-' }];
    case 'app':
      return [
        { label: 'Produk', value: d.nama || '-' },
        { label: 'Jumlah', value: `${d.qty || 1} akun` },
        { label: 'Deskripsi', value: d.deskripsi || '-' },
      ];
    case 'game':
      return [
        { label: 'Game', value: d.gameName || '-' },
        { label: 'Tipe', value: d.gameType ? String(d.gameType).toUpperCase() : '-' },
        { label: 'Jumlah', value: `${d.qty || 1} akun` },
      ];
    case 'panel_legal':
      return [
        { label: 'Tipe', value: 'Panel Legal' },
        { label: 'RAM', value: d.ram === 0 ? 'Unlimited' : `${d.ram / 1024} GB` },
        { label: 'Username', value: d.username || '-' },
      ];
    case 'panel':
      return [
        { label: 'Tipe', value: 'Panel' },
        { label: 'RAM', value: d.ram === 0 ? 'Unlimited' : `${d.ram / 1024} GB` },
        { label: 'Username', value: d.username || '-' },
      ];
    case 'admin_panel':
      return [
        { label: 'Tipe', value: 'Admin Panel' },
        { label: 'Username', value: d.username || '-' },
      ];
    case 'ubot_prem':
      return [
        { label: 'Tipe', value: 'Ubot Premium' },
        { label: 'Akses', value: 'Grup Eksklusif' },
      ];
    case 'reseller_panel_legal':
      return [
        { label: 'Tipe', value: 'Reseller Panel Legal' },
        { label: 'Akses', value: 'Grup Reseller' },
      ];
    case 'reseller_vps':
      return [
        { label: 'Tipe', value: 'Reseller VPS' },
        { label: 'Akses', value: 'Grup Reseller' },
      ];
    case 'reseller_panel':
      return [
        { label: 'Tipe', value: 'Reseller Panel' },
        { label: 'Akses', value: 'Grup Reseller' },
      ];
    case 'vps':
      return [
        { label: 'Paket', value: d.vpsData?.paket ? String(d.vpsData.paket).toUpperCase() : '-' },
        { label: 'Spesifikasi', value: d.vpsData?.plan || '-' },
        { label: 'Region', value: d.vpsData?.region ? String(d.vpsData.region).toUpperCase() : '-' },
        { label: 'OS', value: d.vpsData?.osFamily || d.vpsData?.os || '-' },
        {
          label: 'Garansi',
          value: d.vpsData?.paket === 'low' ? '1 Hari' : d.vpsData?.paket === 'medium' ? '3 Hari' : '7 Hari',
        },
      ];
    default:
      return [];
  }
}

export function buildTestimoniCaption(userName, userId, productName, amount, waktuWIB, status) {
  const statusLine =
    status === 'SELESAI'
      ? '╰⌑ 📦 𝗦𝘁𝗮𝘁𝘂𝘀 : ✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜'
      : '╰⌑ 📦 𝗦𝘁𝗮𝘁𝘂𝘀 : ⏳ 𝗣𝗥𝗢𝗦𝗘𝗦';
  return `📜 𝗦𝗧𝗥𝗨𝗞 𝗣𝗘𝗠𝗕𝗘𝗟𝗜𝗔𝗡 𝗣𝗥𝗢𝗗𝗨𝗞
━━━━━━━━━━━━━━━━━━━━━
🪪 𝗜𝗗𝗘𝗡𝗧𝗜𝗧𝗔𝗦 𝗣𝗘𝗠𝗕𝗘𝗟𝗜
├⌑ 👤 𝗡𝗮𝗺𝗮 : ${userName}
╰⌑ 🆔 𝗜𝗗 : ${userId}

🎀 𝗗𝗔𝗧𝗔 𝗣𝗥𝗢𝗗𝗨𝗞
├⌑ 🛒 𝗣𝗿𝗼𝗱𝘂𝗸 : ${productName}
├⌑ 💰 𝗛𝗮𝗿𝗴𝗮 : ${toRupiah(amount)}
├⌑ ⏰ 𝗪𝗮𝗸𝘁𝘂 : ${waktuWIB} WIB
${statusLine}

📨 𝗧𝗲𝗿𝗶𝗺𝗮𝗸𝗮𝘀𝗶𝗵 𝗦𝘂𝗱𝗮𝗵 𝗕𝗲𝗹𝗮𝗻𝗷𝗮 𝗗𝗶 :
 ➥ ${config.botName} 𝗕𝗼𝘁`;
}

/**
 * Resolve target testimoni channels (`testimoniChannel` first, then `@channelName` fallback).
 */
export function testimoniTargets() {
  const list = [
    config.testimoniChannel,
    config.channelName ? `@${String(config.channelName).replace(/^@/, '')}` : '',
  ];
  return [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))];
}

/**
 * Throttle and send owner alert when channel posting fails.
 * @param {string | Error} err
 * @param {import('telegraf').Telegraf} [bot]
 */
export function notifyOwnerChannelFail(err, bot = getBotInstance()) {
  try {
    if (Date.now() - runtimeFlags.lastChannelFailNotice < 10 * 60 * 1000) return;
    runtimeFlags.lastChannelFailNotice = Date.now();
    if (!bot?.telegram?.sendMessage || !config.ownerId) return;

    const cleanErr = String(err?.message || err || 'tidak diketahui').replace(/[<>&]/g, '');
    bot.telegram
      .sendMessage(
        config.ownerId,
        `⚠️ <b>Notif transaksi GAGAL masuk ke channel</b>\n\n<b>Penyebab:</b> <code>${cleanErr}</code>\n\n` +
          `Cek: bot harus jadi <b>ADMIN</b> di channel (izin kirim pesan), dan <code>testimoniChannel</code> di config benar (contoh <code>@namachannel</code> atau ID <code>-100…</code>).\nTes dengan perintah /testnotif`,
        { parse_mode: 'HTML' }
      )
      .catch(() => {});
  } catch (e) {
    console.warn('[testimoni] notifyOwnerChannelFail error:', e?.message || e);
  }
}

/**
 * Prepare transaction receipt payload; sent automatically once transaction completes via `updateTestimoniSelesai`.
 */
export async function sendTestimoniKeChannel(
  userName,
  userId,
  productName,
  amount,
  userTgUsername,
  details = [],
  productData = null
) {
  try {
    const now = new Date();
    const waktuWIB = now.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const tanggal = now.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const jam = now
      .toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
      .replace(/:/g, '.');
    const qty = Number(productData?.qty) > 0 ? Number(productData.qty) : 1;
    const trx =
      (productData && productData.__trx) ||
      `TRX-${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

    return {
      messageId: null,
      waktuWIB,
      posted: false,
      trxData: {
        botName: config.botName,
        username: userTgUsername || userName,
        userName,
        userId: String(userId),
        produk: productName,
        metode: productData && productData.__method === 'otomatis' ? 'QRIS OTOMATIS' : 'QRIS MANUAL',
        trx,
        qty,
        total: Number(amount || 0),
        kodeUnik: Number((productData && productData.__kode) || 0),
        totalBayar: Number((productData && productData.__total) || 0),
        productData: productData ? { type: productData.type } : {},
        details: Array.isArray(details) ? details : [],
        waktu: `${waktuWIB} WIB`,
        tanggal,
        jam,
      },
    };
  } catch (error) {
    console.error('[ERROR] Gagal menyiapkan testimoni:', error.message);
    return null;
  }
}

/**
 * Mark transaction completed, increment store revenue, log transaction, and publish receipt.
 */
export async function updateTestimoniSelesai(
  testimoniResult,
  userName,
  userId,
  productName,
  amount,
  opts = {}
) {
  try {
    if (productName !== 'Deposit Saldo') {
      await addRevenue(amount);
    }
    if (!testimoniResult || testimoniResult.posted) return;
    if (!settingsRepo.get('notifTransaksi')) return;

    testimoniResult.posted = true;
    const bot = opts.bot || getBotInstance();
    const t = testimoniResult.trxData || {};
    const kode = Number(t.kodeUnik || 0);
    const total = Number(t.totalBayar || 0) || Number(amount || 0) + kode;
    const tipe = buildProductLabel(t.productData) || 'Produk Digital';
    const buyerName = userName || t.userName;

    trxLogRepo.add({
      userId,
      name: buyerName,
      username: t.username,
      total: Number(amount || 0),
    });

    if (!bot) {
      console.warn('[testimoni] Bot instance belum tersedia untuk mengirim struk.');
      return;
    }

    const strukV = await loadStrukModule();
    if (strukV && typeof strukV.publish === 'function') {
      const data = strukV.buildData({
        trx: t.trx,
        userId,
        name: buyerName,
        username: t.username,
        itemName: productName,
        tipe,
        details: t.details,
        qty: t.qty,
        nominal: Number(amount || 0),
        kodeUnik: kode,
        total,
        metode: t.metode,
      });
      const res = await strukV.publish(bot, data, {
        onChannelFail: (err) => notifyOwnerChannelFail(err, bot),
      });
      const okN = (res?.results || []).filter((r) => r.ok).length;
      console.log(`[SUCCESS] Struk ${data.trx} terkirim ke ${okN}/${(res?.results || []).length} tujuan (owner, pembeli)`);
      return;
    }

    // Fallback when struk renderer module is unavailable
    const caption = buildTestimoniCaption(buyerName, userId, productName, amount, testimoniResult.waktuWIB, 'SELESAI');
    if (config.ownerId) {
      await bot.telegram.sendMessage(config.ownerId, caption).catch(() => {});
    }
    for (const ch of testimoniTargets()) {
      try {
        const sent = await bot.telegram.sendMessage(ch, caption);
        if (sent?.message_id) {
          testimoniResult.messageId = sent.message_id;
          reactions.fire(bot, ch, sent.message_id);
        }
        break;
      } catch (err) {
        notifyOwnerChannelFail(err?.response?.description || err.message, bot);
      }
    }
  } catch (error) {
    console.error('[ERROR] Gagal kirim struk transaksi:', error.message);
  }
}

/**
 * Delete previously posted testimoni message from the configured testimoni channel.
 */
export async function deleteTestimoniMessage(testimoniResult, bot = getBotInstance()) {
  try {
    const channel = config.testimoniChannel;
    if (!channel || !testimoniResult?.messageId || !bot?.telegram) return false;
    await bot.telegram.deleteMessage(channel, testimoniResult.messageId);
    console.log('[SUCCESS] Pesan testimoni lama berhasil dihapus');
    return true;
  } catch (error) {
    console.error('[ERROR] Gagal hapus pesan testimoni lama:', error.message);
    return false;
  }
}

/**
 * Send product/restock notification to testimoni channel and optionally broadcast to all users.
 * Never throws.
 * @param {'baru' | 'restok' | 'panel'} kind
 * @param {Array<[string, string]>} rows
 * @param {import('telegraf').Telegraf} [bot]
 */
export function notifRestok(kind, rows, bot = getBotInstance()) {
  try {
    if (!settingsRepo.get('notifProduk')) return;
    if (!bot) return;

    const raw = { kind, rows, botName: config.botName };
    const targets = testimoniTargets();

    if (targets.length && typeof restokCard.postRestokToChannel === 'function') {
      restokCard
        .postRestokToChannel(bot, targets, raw, config.ownerId)
        .then((res) => {
          if (res?.ok) {
            console.log(`[SUCCESS] Notif ${kind} dikirim ke channel ${res.channel}`);
            if (res.messageId) {
              reactions.fire(bot, res.channel, res.messageId);
            }
          } else {
            notifyOwnerChannelFail(res?.error, bot);
          }
        })
        .catch((err) => {
          console.error('[ERROR] postRestokToChannel:', err?.message || err);
        });
    }

    if (settingsRepo.get('broadcastRestok') !== false && typeof restokCard.broadcastRestok === 'function') {
      restokCard.broadcastRestok(bot, loadUsers(), raw).catch((err) => {
        console.error('[ERROR] broadcastRestok:', err?.message || err);
      });
    }
  } catch (e) {
    console.error('[ERROR] notifRestok:', e.message);
  }
}

/**
 * Send admin notification card to `config.notifChannel`. Never throws.
 * @param {'bayar' | 'selesai' | 'deposit' | 'error' | 'user'} kind
 * @param {Array<[string, string]>} rows
 * @param {Record<string, any>} [profile]
 * @param {import('telegraf').Telegraf} [bot]
 */
export function notifAdmin(kind, rows, profile, bot = getBotInstance()) {
  try {
    if (kind === 'user' && !settingsRepo.get('notifStart')) return;
    const ch = String(config.notifChannel || '').trim();
    if (!ch) {
      console.error('[WARN] config.notifChannel kosong, notif admin tidak dikirim');
      return;
    }
    if (!bot) return;

    if (typeof notifCard.postNotifToChannel === 'function') {
      notifCard
        .postNotifToChannel(bot, [ch], { kind, rows, botName: config.botName, profile })
        .then((res) => {
          if (res?.ok) console.log(`[SUCCESS] Notif admin (${kind}) dikirim ke ${res.channel}`);
          else console.error(`[ERROR] Notif admin gagal ke ${ch}: ${res?.error}`);
        })
        .catch((err) => {
          console.error('[ERROR] postNotifToChannel:', err?.message || err);
        });
    }
  } catch (e) {
    console.error('[ERROR] notifAdmin:', e.message);
  }
}

export const maskNumber = formatMaskNumber;

export function priceRange(items) {
  const ps = (items || []).map((x) => Number(x.price || 0)).filter(Boolean);
  if (!ps.length) return '-';
  const a = Math.min(...ps);
  const b = Math.max(...ps);
  return a === b ? toRupiah(a) : `${toRupiah(a)} - ${toRupiah(b)}`;
}

export default {
  NOKTEL_CATS,
  NOKOSM_CATS,
  buildProductLabel,
  buildReceiptDetails,
  buildTestimoniCaption,
  sendTestimoniKeChannel,
  updateTestimoniSelesai,
  deleteTestimoniMessage,
  testimoniTargets,
  notifRestok,
  notifAdmin,
  notifyOwnerChannelFail,
  maskNumber,
  priceRange,
};
