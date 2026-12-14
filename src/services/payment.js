import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import QRCode from 'qrcode';
import { createCanvas } from 'canvas';
import config from '../config/index.js';
import { ROOT_DIR } from '../storage/paths.js';
import { getBotInstance, safeReply, editMenuMessage } from '../core/bot.js';
import { isPrivateChat, isOwner } from '../core/auth.js';
import { activeTransactions, userState, checkoutDraft } from '../core/state.js';
import * as settingsRepo from '../storage/repositories/settingsRepo.js';
import * as manualPaymentsRepo from '../storage/repositories/manualPaymentsRepo.js';
import * as walletRepo from '../storage/repositories/walletRepo.js';
import * as voucherRepo from '../storage/repositories/voucherRepo.js';
import { noktelRepo, nokosmRepo } from '../storage/repositories/nokosRepo.js';
import { toRupiah, escapeHtml } from '../utils/format.js';
import { logPaymentEvent } from '../utils/logger.js';
import { sendProductToUser } from './delivery.js';
import {
  sendTestimoniKeChannel,
  buildReceiptDetails,
  notifAdmin,
} from './testimoni.js';

// ─── Premium Emoji & UI15 Helpers ───────────────────────────────────────────

let premiumEmojiMap = null;
function loadPremiumEmojiMap() {
  if (premiumEmojiMap) return premiumEmojiMap;
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'premium_emoji.json'), 'utf8');
    premiumEmojiMap = JSON.parse(raw).map || {};
  } catch (err) {
    console.warn('[payment] premium_emoji.json tidak dapat dibaca:', err.message);
    premiumEmojiMap = {};
  }
  return premiumEmojiMap;
}

function pe(emoji) {
  const m = loadPremiumEmojiMap();
  const stripped = String(emoji).replace(/\uFE0F/g, '');
  const id = m[emoji] || m[stripped];
  return id ? `<tg-emoji emoji-id="${id}">${emoji}</tg-emoji>` : emoji;
}

const CE_ID = Object.freeze({
  done: '5212932275376759608',
  waktu: '6093456762113888541',
  password: '5879895758202735862',
  building: '5208573502046610594',
  card: '6028206863038811654',
  lightning: '6030821243991626781',
  url: '5888584382553265934',
  download: '6339081565200452504',
  refresh: '5127377673596700174',
  duitkarung: '6089104607328342288',
  Qris: '6156788335521040752',
  back: '5875082500023258804',
  dilarang: '5240241223632954241',
});

const CE_FB = Object.freeze({
  done: '✅',
  waktu: '🕐',
  password: '🔐',
  building: '📦',
  card: '🧾',
  lightning: '⚡',
  url: '🔗',
  download: '⬇️',
  refresh: '🔄',
  duitkarung: '💰',
  Qris: '🔳',
  back: '⬅️',
  dilarang: '🚫',
});

function ce(name) {
  const fb = CE_FB[name] || '⭐';
  const id = CE_ID[name];
  return id ? `<tg-emoji emoji-id="${id}">${fb}</tg-emoji>` : fb;
}

function mb(str) {
  return Array.from(String(str ?? ''))
    .map((ch) => {
      const c = ch.codePointAt(0);
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d5d4 + c - 65);
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d5ee + c - 97);
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ec + c - 48);
      return ch;
    })
    .join('');
}

const rmJudul = (iconHtml, title) => `<h2>${iconHtml} ${title}</h2>`;
function rmTabel(rows) {
  const body = (rows || [])
    .filter((r) => Array.isArray(r) && r.length >= 2)
    .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
    .join('');
  return `<table bordered striped compact>${body}</table>`;
}
const rmSorot = (html) => `<blockquote><mark>${String(html || '').replace(/\n/g, '<br/>')}</mark></blockquote>`;
const rmCatatan = (teks) => `<footer>${teks}</footer>`;

function btn(text, data, style, icon) {
  const b = { text: mb(text), callback_data: data };
  if (style) b.style = style;
  if (icon && CE_ID[icon]) b.icon_custom_emoji_id = CE_ID[icon];
  return b;
}

function urlBtn(text, url, style, icon) {
  const b = { text: mb(text), url };
  if (style) b.style = style;
  if (icon && CE_ID[icon]) b.icon_custom_emoji_id = CE_ID[icon];
  return b;
}

const btnHome = () => btn('Menu Utama', 'back_home', 'primary', 'back');

// ─── Terms & Transaction Reference Helpers ───────────────────────────────────

const TYPE_LABEL = Object.freeze({
  script: 'Script',
  app: 'Aplikasi',
  game: 'Game',
  panel_legal: 'Panel Legal',
  panel: 'Panel',
  admin_panel: 'Admin Panel',
  ubot_prem: 'Ubot Premium',
  ubot: 'Ubot Premium',
  up_role: 'Role Layanan',
  custom_link: 'Produk Layanan',
  noktel: 'Nokos Telegram',
  nokosm: 'Nokos',
  reseller_panel_legal: 'Reseller Panel Legal',
  reseller_vps: 'Reseller VPS',
  reseller_panel: 'Reseller Panel',
  vps: 'VPS',
  topup_saldo: 'Deposit Saldo',
  topup_wallet: 'Top-Up Saldo Wallet',
  order_panel: 'Panel Pterodactyl',
});

export function typeLabel(t) {
  return TYPE_LABEL[t] || 'Produk Digital';
}

export function newTrxRef() {
  return 'TRX-' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
}

export function termsFor(type, trx) {
  const t = config.terms || {};
  const base = (Array.isArray(t[type]) && t[type].length ? t[type] : t.default) || [];
  return [
    `No. Reff transaksi kamu <code>${escapeHtml(trx)}</code> — simpan sebagai bukti, wajib disebut saat komplain.`,
    ...base.map((x) => escapeHtml(String(x).replace(/\{trx\}/g, trx))),
    'Bayar sesuai <b>Total Bayar</b> PERSIS (termasuk kode unik) agar terdeteksi.',
  ];
}

export function termsHtml(d) {
  const pd = d.productData || {};
  const rows = [
    [`${pe('🧾')} No. Reff`, `<code>${escapeHtml(d.trx)}</code>`],
    [`${pe('🛍')} Produk`, `<b>${escapeHtml(d.itemName)}</b>`],
    [`${pe('🏷')} Kategori`, escapeHtml(typeLabel(pd.type))],
  ];
  if (Number(pd.qty) > 1) rows.push([`${pe('📦')} Jumlah`, String(pd.qty)]);
  rows.push([`${pe('💰')} Harga`, `<b>${toRupiah(d.nominal)}</b>`]);
  rows.push([`${pe('📦')} Pengiriman`, 'Otomatis • <b>sekali kirim</b>']);
  const nums = ['1⃣', '2⃣', '3⃣', '4⃣', '5⃣', '6⃣'];
  const ket = termsFor(pd.type, d.trx).map((x, i) => [`${pe(nums[i] || '🔹')}`, x]);
  return (
    rmJudul(pe('📜'), mb('KETENTUAN PEMBELI')) +
    '\n' +
    rmTabel(rows) +
    '\n' +
    `<table bordered striped compact><tr><th>No</th><th>Ketentuan</th></tr>${ket.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table>` +
    '\n' +
    rmSorot(`${pe('⚠')} <b>Dengan menekan SETUJU &amp; LANJUT</b>, kamu menyetujui semua ketentuan di atas.`)
  );
}

export function termsKeyboard() {
  return {
    inline_keyboard: [
      [btn('Setuju & Lanjut', 'trx_terms_ok', 'success', 'done')],
      [btn('Batalkan', 'trx_cancel', 'danger', 'dilarang')],
    ],
  };
}

export function methodHtml(d, avail = paymentAvail()) {
  const pd = d?.productData || {};
  const isTopup = pd.type === 'topup_wallet' || pd.type === 'topup_saldo';
  const hasUser = d?.userId !== undefined && d?.userId !== null && String(d.userId) !== '';
  const balance = hasUser ? walletRepo.getBalance(d.userId) : 0;
  const originalPrice = Number(d?.originalPrice ?? d?.nominal ?? d?.price ?? 0);
  const finalPrice = Number(d?.price ?? d?.nominal ?? originalPrice);

  const rows = [
    [`${pe('🧾')} No. Reff`, `<code>${escapeHtml(d.trx)}</code>`],
    [`${pe('🛍')} Produk`, `<b>${escapeHtml(d.itemName)}</b>`],
  ];

  if (d?.voucherCode) {
    rows.push([`${pe('💵')} Subtotal`, toRupiah(originalPrice)]);
    rows.push([
      `${pe('🎟')} Voucher (${escapeHtml(d.voucherCode)})`,
      `-${toRupiah(Number(d.discount || 0))}`,
    ]);
    rows.push([`${pe('💰')} Total Bayar`, `<b>${toRupiah(finalPrice)}</b>`]);
  } else {
    rows.push([`${pe('💰')} Harga`, `<b>${toRupiah(finalPrice)}</b>`]);
  }

  if (!isTopup && hasUser) {
    rows.push([`${pe('💳')} Saldo Wallet`, `<b>${toRupiah(balance)}</b>`]);
  }

  const mt = [];
  if (!isTopup && hasUser) {
    mt.push([
      `${pe('💳')} <b>Saldo Wallet</b>`,
      `Bayar instan pakai saldo dompet (${toRupiah(balance)})`,
    ]);
  }
  if (avail.auto) {
    mt.push([`${pe('⚡')} <b>QRIS Otomatis</b>`, 'Dicek otomatis, produk langsung terkirim begitu lunas']);
  }
  if (avail.manual) {
    mt.push([`${pe('🧾')} <b>QRIS Manual</b>`, 'Kirim foto bukti transfer, dicek &amp; di-ACC owner']);
  }
  return (
    rmJudul(pe('💳'), mb('PILIH METODE PEMBAYARAN')) +
    '\n' +
    rmTabel(rows) +
    '\n' +
    `<table bordered striped compact><tr><th>Metode</th><th>Keterangan</th></tr>${mt.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table>` +
    '\n' +
    rmCatatan('Pilih salah satu metode pembayaran di bawah.')
  );
}

export function methodKeyboard(draftOrAvail, availOrCancelData, maybeCancelData) {
  const isAvailOnly =
    draftOrAvail &&
    typeof draftOrAvail === 'object' &&
    !('trx' in draftOrAvail) &&
    !('productData' in draftOrAvail) &&
    !('userId' in draftOrAvail) &&
    ('auto' in draftOrAvail || 'manual' in draftOrAvail);

  const draft = isAvailOnly ? null : draftOrAvail;
  const avail = isAvailOnly
    ? draftOrAvail
    : availOrCancelData && typeof availOrCancelData === 'object'
      ? availOrCancelData
      : paymentAvail();
  const cancelData = isAvailOnly
    ? typeof availOrCancelData === 'string'
      ? availOrCancelData
      : 'trx_cancel'
    : typeof maybeCancelData === 'string'
      ? maybeCancelData
      : typeof availOrCancelData === 'string'
        ? availOrCancelData
        : 'trx_cancel';

  const pd = draft?.productData || {};
  const isTopup = pd.type === 'topup_wallet' || pd.type === 'topup_saldo';
  const rows = [];

  if (draft && !isTopup) {
    const balance = draft.userId != null ? walletRepo.getBalance(draft.userId) : 0;
    const price = Number(draft.price ?? draft.nominal ?? 0);
    rows.push([
      btn(
        'Saldo Wallet (' + toRupiah(balance) + ')',
        'trx_pay_wallet',
        balance >= price ? 'success' : 'primary',
        'card'
      ),
    ]);
  }

  if (avail.auto) rows.push([btn('QRIS Otomatis', 'trx_pay_auto', 'success', 'lightning')]);
  if (avail.manual) rows.push([btn('QRIS Manual', 'trx_pay_manual', 'primary', 'card')]);

  if (draft && !isTopup) {
    if (!draft.voucherCode) {
      rows.push([btn('Pakai Voucher', 'trx_voucher_prompt', 'primary', 'ticket')]);
    } else {
      rows.push([btn('Hapus Voucher (' + draft.voucherCode + ')', 'trx_voucher_clear', 'danger', 'dilarang')]);
    }
  }

  rows.push([btn('Batalkan', cancelData, 'danger', 'dilarang')]);
  return { inline_keyboard: rows };
}

// ─── KiPay Client (Native ESM) ──────────────────────────────────────────────

function getKipayCfg() {
  let s = {};
  try {
    s = settingsRepo.load();
  } catch (err) {
    console.warn('[kipay] Gagal baca settings:', err.message);
  }
  const k = config.kipay || {};
  const base = String(s.kipayBaseUrl || k.baseUrl || 'https://api.kipay.biz.id')
    .trim()
    .replace(/\/+$/, '');
  let key = String(s.kipayApiKey || k.apiKey || '').trim();
  if (!key) {
    const m = String(k.paymentUrl || '').match(/\/pay\/([^/?#\s]+)/);
    if (m) key = m[1];
  }
  return { base, key };
}

function isKipayReady() {
  return Boolean(getKipayCfg().key);
}

function kipayApiBase() {
  const c = getKipayCfg();
  return `${c.base}/api/pay/${encodeURIComponent(c.key)}`;
}

function unwrapKipay(raw) {
  let d = raw;
  for (let i = 0; i < 3; i += 1) {
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      const inner = d.transaction || d.data || d.result;
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
        d = { ...d, ...inner };
        continue;
      }
    }
    break;
  }
  return d && typeof d === 'object' ? d : {};
}

async function kipayRequest(method, endpoint, body, extra = {}) {
  if (!isKipayReady()) {
    throw new Error('API key KiPay belum diisi (config.js > kipay.apiKey).');
  }
  let res;
  try {
    res = await axios({
      method,
      url: kipayApiBase() + endpoint,
      data: body,
      timeout: 25000,
      validateStatus: () => true,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': config.scriptSlug || 'auto-order',
      },
      ...extra,
    });
  } catch (e) {
    throw new Error(`Tidak bisa terhubung ke KiPay (${e.code || e.message}).`);
  }

  if (extra.responseType === 'arraybuffer' && res.status < 400) return res;

  let raw = res.data;
  if (Buffer.isBuffer(raw)) {
    try {
      raw = JSON.parse(raw.toString('utf8'));
    } catch {
      raw = {};
    }
  }
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = { message: raw.slice(0, 120) };
    }
  }
  raw = raw || {};

  if (res.status >= 400 || raw.success === false || raw.status === false) {
    const msg =
      raw.message ||
      raw.error ||
      (raw.errors && JSON.stringify(raw.errors).slice(0, 150)) ||
      `HTTP ${res.status}`;
    const err = new Error(`KiPay: ${msg}`);
    err.status = res.status;
    throw err;
  }

  return unwrapKipay(raw);
}

function normKipayTx(d) {
  const st = String(d.status || d.transaction_status || d.payment_status || '').toLowerCase();
  const status = ['paid', 'success', 'settlement', 'lunas', 'completed'].includes(st)
    ? 'paid'
    : ['expired', 'expire', 'cancelled', 'canceled', 'failed'].includes(st)
      ? 'expired'
      : st
        ? 'pending'
        : 'unknown';

  const requested = Number(d.requested_amount || 0);
  const amount = Number(d.amount || requested || 0);
  const uniqueCode = d.unique_code != null ? Number(d.unique_code) : Math.max(0, amount - requested);

  return {
    trxId: String(d.trx_id || d.id || d.transaction_id || ''),
    status,
    mode: d.mode || null,
    requested: requested || amount,
    uniqueCode,
    amount,
    fee: Number(d.fee_amount || 0),
    qrString: d.qr_string || d.qris_string || d.qr || null,
    paymentUrl: d.payment_url || d.checkout_url || null,
    expiresAt: d.expires_at ? Date.parse(d.expires_at) || null : null,
    raw: d,
  };
}

export async function createKipayTransaction(nominal, note) {
  const amount = Math.round(Number(nominal));
  if (!Number.isFinite(amount) || amount < 1) {
    throw new Error('Nominal pembayaran tidak valid.');
  }
  const d = await kipayRequest('POST', '/transactions', {
    amount,
    note: String(note || '').slice(0, 60),
  });
  const t = normKipayTx(d);
  if (!t.trxId) {
    throw new Error('KiPay tidak mengembalikan trx_id. Cek API key / project KiPay.');
  }
  if (t.mode === 'sandbox') {
    console.error(
      '[kipay] ⚠️ API key ini mode SANDBOX — pembayaran nyata tidak akan terdeteksi. Pakai API key project production.'
    );
  }
  return t;
}

export async function getKipayTransaction(trxId) {
  const d = await kipayRequest('GET', `/transactions/${encodeURIComponent(trxId)}`);
  return normKipayTx(d);
}

export async function checkKipayStatus(trxId) {
  return (await getKipayTransaction(trxId)).status;
}

export async function getKipayQrPng(trxId) {
  try {
    const res = await kipayRequest(
      'GET',
      `/transactions/${encodeURIComponent(trxId)}/qr.png`,
      undefined,
      { responseType: 'arraybuffer' }
    );
    const buf = Buffer.from(res.data);
    return buf.length > 200 ? buf : null;
  } catch (err) {
    console.warn('[kipay] getQrPng fallback null:', err.message);
    return null;
  }
}

export async function simulateKipay(trxId, provider = 'shopeepay') {
  return normKipayTx(
    await kipayRequest('POST', `/transactions/${encodeURIComponent(trxId)}/simulate`, { provider })
  );
}

// ─── QRIS Canvas Generator ──────────────────────────────────────────────────

export async function generateQrisPremium(qrString, amount, label = 'QRIS PAYMENT', opts = {}) {
  const qr = QRCode.create(String(qrString), { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const bit = (r, c) =>
    typeof qr.modules.get === 'function' ? qr.modules.get(r, c) : qr.modules.data[r * n + c];
  const quiet = 4;
  const scale = Math.max(4, Math.floor(640 / (n + quiet * 2)));
  const qrPx = (n + quiet * 2) * scale;
  const W = Math.max(900, qrPx + 140);
  const H = 190 + qrPx + 330 + (opts.sandbox ? 90 : 0);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const store = String(config.botName || 'Auto Order Ipanzx').toUpperCase();

  ctx.fillStyle = '#eaf2ff';
  ctx.fillRect(0, 0, W, H);

  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#0b3d91');
  g.addColorStop(1, '#1976f2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 150);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 46px Sans';
  ctx.fillText(store, W / 2, 70);
  ctx.fillStyle = '#cfe6ff';
  ctx.font = 'bold 28px Sans';
  ctx.fillText(label, W / 2, 116);

  const bx = Math.floor((W - qrPx) / 2);
  const by = 190;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(bx, by, qrPx, qrPx);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (bit(r, c)) {
        ctx.fillRect(bx + (c + quiet) * scale, by + (r + quiet) * scale, scale, scale);
      }
    }
  }

  let y = by + qrPx + 70;
  ctx.fillStyle = '#4a6aa8';
  ctx.font = 'bold 28px Sans';
  ctx.fillText('TOTAL BAYAR', W / 2, y);
  y += 78;
  ctx.fillStyle = '#0a1f4d';
  ctx.font = 'bold 76px Sans';
  ctx.fillText(toRupiah(amount), W / 2, y);
  y += 56;
  ctx.fillStyle = '#4a6aa8';
  ctx.font = '26px Sans';
  ctx.fillText('Bayar PERSIS sesuai nominal di atas (sudah termasuk kode unik)', W / 2, y);
  y += 40;
  ctx.fillText('Scan dengan DANA / OVO / GoPay / ShopeePay / m-banking', W / 2, y);

  if (opts.sandbox) {
    y += 40;
    ctx.fillStyle = '#d62839';
    ctx.fillRect(40, y, W - 80, 64);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px Sans';
    ctx.fillText('MODE SANDBOX - TIDAK BISA DIBAYAR NYATA', W / 2, y + 42);
  }

  return canvas.toBuffer('image/png');
}

// ─── Payment Mode & Screen Helpers ──────────────────────────────────────────

export function getActivePaymentMethod() {
  return settingsRepo.get('paymentMode') === 'otomatis' ? 'otomatis' : 'manual';
}

export function setActivePaymentMethod(mode) {
  settingsRepo.set('paymentMode', mode === 'otomatis' ? 'otomatis' : 'manual');
}

function getManualQrisPath() {
  return path.resolve(ROOT_DIR, config.manualQrisPhoto || './assets/qris-manual.jpg');
}

export function paymentAvail() {
  let manualFile = false;
  try {
    manualFile = Boolean(config.manualQrisPhoto) && fs.existsSync(getManualQrisPath());
  } catch {
    manualFile = false;
  }
  return {
    manual: settingsRepo.get('qrisManual') !== false && manualFile,
    auto: settingsRepo.get('qrisAuto') !== false && isKipayReady(),
  };
}

export async function showScreen(ctx, html, kb) {
  if (ctx?.callbackQuery) {
    return editMenuMessage(ctx, html, { parse_mode: 'HTML', reply_markup: kb, noTyping: true });
  }
  return safeReply(ctx, html, { parse_mode: 'HTML', reply_markup: kb });
}

export async function releaseReserved(userId) {
  try {
    await noktelRepo.release(userId);
  } catch (err) {
    console.warn('[payment] noktelRepo.release warning:', err.message);
  }
  try {
    await nokosmRepo.release(userId);
  } catch (err) {
    console.warn('[payment] nokosmRepo.release warning:', err.message);
  }
}

export function getDraft(ctx) {
  const userId = ctx?.from?.id;
  if (!userId) return null;
  const d = checkoutDraft[userId];
  return d && Date.now() - d.at < 30 * 60 * 1000 ? d : null;
}

function wibStamp(ts) {
  return (
    new Date(ts || Date.now())
      .toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      .replace(',', '') + ' WIB'
  );
}

export function paymentConfirmCaption({ username, harga, produkId, ts }) {
  return (
    `<blockquote><b>🔔 PEMBAYARAN CONFIRM</b>\n\n` +
    `<b>👤 Username:</b> ${escapeHtml(username ?? '-')}\n` +
    `<b>💰 Harga:</b> ${toRupiah(harga)}\n` +
    `<b>🆔 ID Produk:</b> <code>${escapeHtml(produkId ?? '-')}</code>\n` +
    `<b>📅 Tanggal:</b> ${wibStamp(ts)}</blockquote>`
  );
}

export function manualProductId(pd, itemName) {
  if (!pd) return String(itemName || '-');
  const t = String(pd.type || 'PRODUK').toUpperCase();
  if (pd.type === 'topup_wallet') return 'TOPUP-WALLET';
  if (pd.type === 'topup_saldo') return 'TOPUP-SALDO';
  const id = pd.productId ?? pd.itemId ?? pd.gameId ?? pd.id;
  if (id != null && id !== '') return `${t}-${id}`;
  if (pd.index != null) return `${t}-${pd.index}`;
  if (pd.ram != null) return `${t}-${pd.ram === 0 ? 'UNLI' : `${pd.ram / 1024}GB`}`;
  return t;
}

// ─── QRIS Card & KiPay Polling ──────────────────────────────────────────────

export async function sendQrisCard(
  ctx,
  { itemName, nominal, kode, total, imgBuf, mode, info, keyboard }
) {
  const judul = mode === 'otomatis' ? 'PEMBAYARAN QRIS OTOMATIS' : 'PEMBAYARAN QRIS';
  const lines = [
    `${ce('building')} <b>Item</b> : ${escapeHtml(itemName || '-')}`,
    `${ce('duitkarung')} <b>Harga</b> : ${toRupiah(nominal)}`,
    `${ce('password')} <b>Kode Unik</b> : ${kode ? escapeHtml(String(kode)) : '-'}`,
    `${ce('duitkarung')} <b>Total Bayar</b> : <b>${toRupiah(total)}</b>`,
  ];
  if (info) lines.push(`${ce('waktu')} <b>Berlaku</b> : ${escapeHtml(info)}`);

  const note =
    mode === 'otomatis'
      ? `${ce('refresh')} <i>Pembayaran dicek otomatis. Barang dikirim begitu pembayaran masuk.</i>`
      : `${ce('download')} <i>Kirim foto bukti transfer setelah bayar. Nominal harus PERSIS sesuai total bayar.</i>`;

  const cap = `${ce('Qris')} <b>${judul}</b>\n<blockquote>${lines.join('\n')}</blockquote>\n${note}`;
  const manualFile = getManualQrisPath();
  const photo = imgBuf
    ? { source: imgBuf }
    : mode === 'otomatis'
      ? null
      : fs.existsSync(manualFile)
        ? { source: manualFile }
        : null;

  if (!photo) {
    return ctx.reply(cap, { parse_mode: 'HTML', reply_markup: keyboard });
  }

  try {
    return await ctx.replyWithPhoto(photo, {
      caption: cap,
      parse_mode: 'HTML',
      reply_markup: keyboard,
      keep_caption: true,
    });
  } catch (e) {
    console.error('[payment] kirim foto QRIS gagal:', e.message);
    return ctx.reply(cap, { parse_mode: 'HTML', reply_markup: keyboard });
  }
}

export async function startKipayCharge(ctx, o) {
  const userId = ctx.from.id;
  let loading = null;
  try {
    loading = await safeReply(ctx, '<blockquote>🔄 <b>Membuat QRIS...</b></blockquote>', {
      parse_mode: 'HTML',
    });
  } catch {
    // Ignore loading notice failure
  }

  let q;
  try {
    q = await createKipayTransaction(o.nominal, o.trx);
  } catch (e) {
    console.error('[payment] KiPay gagal membuat QRIS:', e.message);
    notifAdmin('error', [
      ['Jenis', 'QRIS otomatis (KiPay) gagal dibuat'],
      ['User', String(userId)],
      ['Item', o.itemName],
      ['Error', String(e.message)],
    ]);
    try {
      if (loading) await ctx.deleteMessage(loading.message_id);
    } catch {
      // Ignore delete error
    }
    return { ok: false, error: e.message };
  }

  try {
    if (loading) await ctx.deleteMessage(loading.message_id);
  } catch {
    // Ignore delete error
  }

  const sandbox = q.mode === 'sandbox';
  if (sandbox) {
    notifAdmin('error', [
      ['Jenis', 'KiPay masih mode SANDBOX'],
      ['User', String(userId)],
      ['Item', o.itemName],
      [
        'Catatan',
        'QRIS sandbox tidak bisa dibayar nyata. Ganti kipay.apiKey (config / Setting Owner) dengan API key project PRODUCTION.',
      ],
    ]);
    if (!isOwner(userId)) {
      return { ok: false, error: 'KiPay masih mode sandbox (bukan production)' };
    }
  }

  let imgBuf = null;
  if (q.qrString) {
    try {
      imgBuf = await generateQrisPremium(q.qrString, q.amount, 'PEMBAYARAN QRIS', { sandbox });
    } catch (e) {
      console.error('[payment] gagal membuat gambar QR:', e.message);
      imgBuf = null;
    }
  }
  if (!imgBuf) {
    imgBuf = await getKipayQrPng(q.trxId);
  }

  const maxMin = Number(config.kipay?.maxMinutes) || 15;
  const deadline = q.expiresAt || Date.now() + maxMin * 60000;
  const mins = Math.max(1, Math.round((deadline - Date.now()) / 60000));
  const rows = [[btn('Batalkan', o.cancelData || 'cancel_trx', 'danger', 'dilarang')]];
  if (q.paymentUrl) {
    rows.unshift([urlBtn('Buka Halaman Bayar', q.paymentUrl, 'primary', 'url')]);
  }
  rows.push([btnHome()]);

  const msg = await sendQrisCard(ctx, {
    itemName: o.itemName,
    nominal: o.nominal,
    kode: q.uniqueCode,
    total: q.amount,
    imgUrl: null,
    imgBuf,
    mode: 'otomatis',
    info: `${mins} menit • Ref ${o.trx}${sandbox ? ` • ⚠️ SANDBOX (tes bayar: /simqris ${q.trxId})` : ''}`,
    keyboard: { inline_keyboard: rows },
  });

  const rec = {
    id: q.trxId,
    amount: q.amount,
    status: 'pending',
    messageId: msg && msg.message_id,
    paymentMethod: 'otomatis',
    voucherCode: o.voucherCode || null,
    voucherRedeemed: Boolean(o.voucherRedeemed),
    stop: null,
  };
  activeTransactions[userId] = rec;

  const pollMs = Math.max(3, Number(config.kipay?.pollSeconds) || 5) * 1000;
  let busy = false;
  let done = false;
  let errs = 0;

  const finish = async (text) => {
    done = true;
    clearInterval(iv);
    if (activeTransactions[userId] === rec) {
      delete activeTransactions[userId];
    }
    try {
      if (rec.messageId) await ctx.deleteMessage(rec.messageId);
    } catch {
      // Ignore stale QR message delete error
    }
    if (text) {
      safeReply(ctx, text, { parse_mode: 'HTML' }).catch(() => {});
    }
  };

  const iv = setInterval(async () => {
    if (busy || done) return;
    busy = true;
    try {
      if (activeTransactions[userId] !== rec || (o.stillValid && !o.stillValid())) {
        done = true;
        clearInterval(iv);
        return;
      }

      const st = await checkKipayStatus(q.trxId);
      errs = 0;

      if (st === 'paid') {
        await finish(null);
        try {
          await o.onPaid(q);
        } catch (e) {
          console.error('[payment] onPaid gagal:', e);
          notifAdmin('error', [
            ['Jenis', 'Error proses transaksi (sudah dibayar)'],
            ['User', String(userId)],
            ['Item', o.itemName],
            ['Ref', o.trx],
            ['Error', String(e.message)],
            ['Catatan', 'Pembayaran SUDAH masuk. Kirim produk manual!'],
          ]);
          safeReply(
            ctx,
            `<blockquote>⚠️ <b>Pembayaran diterima, tapi ada kendala saat mengirim produk.</b> Hubungi owner dengan No. Reff <code>${o.trx}</code>.</blockquote>`,
            { parse_mode: 'HTML' }
          ).catch(() => {});
        }
        return;
      }

      if (st === 'expired' || Date.now() > deadline + 60000) {
        await finish('<blockquote>❌ <b>QRIS kedaluwarsa.</b> Silakan ulangi transaksi.</blockquote>');
        await releaseReserved(userId);
        if (rec.voucherCode && rec.voucherRedeemed) {
          await voucherRepo.rollbackVoucher(rec.voucherCode, userId);
          rec.voucherRedeemed = false;
        }
        if (o.onExpire) o.onExpire();
      }
    } catch (e) {
      errs += 1;
      console.error('[payment] cek status KiPay:', e.message);
      if (errs > 15) {
        await finish('<blockquote>⚠️ <b>Gangguan sistem pembayaran.</b> Hubungi owner.</blockquote>');
        await releaseReserved(userId);
        if (rec.voucherCode && rec.voucherRedeemed) {
          await voucherRepo.rollbackVoucher(rec.voucherCode, userId);
          rec.voucherRedeemed = false;
        }
      }
    } finally {
      busy = false;
    }
  }, pollMs);

  rec.stop = () => {
    done = true;
    clearInterval(iv);
  };

  return { ok: true };
}

// ─── Checkout Entry & Payment Execution ─────────────────────────────────────

export async function handlePayment(ctx, nominalOrProduct, itemName, productData = {}) {
  if (!isPrivateChat(ctx)) {
    await ctx.answerCbQuery?.().catch(() => {});
    const botUsername = ctx?.botInfo?.username || getBotInstance()?.botInfo?.username || '';
    return safeReply(
      ctx,
      `❌ <b>Pembayaran hanya bisa dilakukan di Private Chat!</b>\n\n💬 Silakan chat saya di private: https://t.me/${botUsername}`,
      { parse_mode: 'HTML' }
    );
  }

  const userId = ctx.from.id;
  if (activeTransactions[userId]) {
    return safeReply(ctx, '<blockquote>⚠️ <b>Ada transaksi pending.</b> Ketik /cancel.</blockquote>', {
      parse_mode: 'HTML',
    });
  }

  let resolvedNominal = nominalOrProduct;
  let resolvedItemName = itemName;
  let resolvedProductData = productData || {};
  if (nominalOrProduct && typeof nominalOrProduct === 'object') {
    const obj = nominalOrProduct;
    resolvedNominal = Number(obj.price ?? obj.topupAmount ?? obj.amount ?? 0);
    resolvedItemName = obj.name || obj.itemName || 'Produk';
    resolvedProductData = obj;
  }

  const price = Number(resolvedNominal);
  if (!Number.isFinite(price) || price < 1) {
    return safeReply(ctx, '<blockquote>❌ <b>Nominal pembayaran tidak valid.</b></blockquote>', {
      parse_mode: 'HTML',
    });
  }

  const draft = {
    userId,
    nominal: price,
    price,
    originalPrice: price,
    voucherCode: null,
    discount: 0,
    itemName: resolvedItemName,
    productData: resolvedProductData,
    trx: newTrxRef(),
    at: Date.now(),
  };
  checkoutDraft[userId] = draft;
  logPaymentEvent({
    stage: 'CHECKOUT',
    from: ctx?.from,
    userId,
    item: resolvedItemName,
    amount: price,
    ref: draft.trx,
  });

  try {
    await ctx.answerCbQuery?.();
  } catch {
    // Ignore callback answer error
  }

  return showScreen(ctx, termsHtml(draft), termsKeyboard());
}

const VOUCHER_ERROR_MESSAGES = Object.freeze({
  NOT_FOUND: 'Kode voucher tidak ditemukan.',
  INACTIVE: 'Voucher tersebut sedang tidak aktif.',
  EXPIRED: 'Voucher tersebut sudah kedaluwarsa.',
  MAX_USES_REACHED: 'Kuota penggunaan voucher sudah habis.',
  ALREADY_USED: 'Kamu sudah pernah menggunakan voucher ini.',
});

export async function applyVoucherToDraft(ctx, rawCode) {
  const userId = ctx?.from?.id;
  if (!userId) return;

  const draft = getDraft(ctx);
  if (!draft) {
    delete checkoutDraft[userId];
    return safeReply(
      ctx,
      '<blockquote>⚠️ <b>Sesi checkout sudah kedaluwarsa.</b> Silakan ulangi pesanan.</blockquote>',
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[btnHome()]] } }
    );
  }

  const isTopup =
    draft.productData?.type === 'topup_wallet' || draft.productData?.type === 'topup_saldo';
  if (isTopup) {
    await safeReply(
      ctx,
      '<blockquote>❌ <b>Voucher tidak dapat digunakan untuk top-up saldo.</b></blockquote>',
      { parse_mode: 'HTML' }
    );
    return showScreen(ctx, methodHtml(draft), methodKeyboard(draft));
  }

  const originalPrice = Number(draft.originalPrice ?? draft.nominal ?? draft.price ?? 0);
  const res = voucherRepo.previewDiscount(rawCode, userId, originalPrice);

  if (!res.ok) {
    const reasonText =
      res.reason === 'MIN_ORDER_NOT_MET'
        ? `Minimal belanja untuk voucher ini adalah <b>${toRupiah(res.minOrder || 0)}</b>.`
        : VOUCHER_ERROR_MESSAGES[res.reason] ||
          `Voucher tidak dapat digunakan (${escapeHtml(res.reason || 'INVALID')}).`;

    await safeReply(ctx, `<blockquote>❌ ${reasonText}</blockquote>`, { parse_mode: 'HTML' });
    return showScreen(ctx, methodHtml(draft), methodKeyboard(draft));
  }

  draft.voucherCode = res.code;
  draft.discount = res.discount;
  draft.price = res.finalPrice;
  draft.nominal = res.finalPrice;

  await safeReply(
    ctx,
    `<blockquote>✅ <b>Voucher <code>${escapeHtml(res.code)}</code> berhasil diterapkan!</b>\nPotongan: <b>-${toRupiah(res.discount)}</b>\nTotal Bayar: <b>${toRupiah(res.finalPrice)}</b></blockquote>`,
    { parse_mode: 'HTML' }
  );
  return showScreen(ctx, methodHtml(draft), methodKeyboard(draft));
}

export async function clearVoucherFromDraft(ctx) {
  const draft = getDraft(ctx);
  if (!draft) {
    if (ctx?.from?.id) delete checkoutDraft[ctx.from.id];
    if (ctx?.callbackQuery) {
      return ctx
        .answerCbQuery('Sesi pembayaran habis. Ulangi pesanan.', { show_alert: true })
        .catch(() => {});
    }
    return safeReply(
      ctx,
      '<blockquote>⚠️ <b>Sesi pembayaran habis.</b> Ulangi pesanan.</blockquote>',
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[btnHome()]] } }
    );
  }

  draft.voucherCode = null;
  draft.discount = 0;
  draft.price = Number(draft.originalPrice ?? draft.nominal ?? 0);
  draft.nominal = draft.price;

  if (ctx?.callbackQuery) {
    await ctx.answerCbQuery('Voucher dihapus').catch(() => {});
  }
  return showScreen(ctx, methodHtml(draft), methodKeyboard(draft));
}

export async function payWithWallet(ctx) {
  const userId = ctx?.from?.id;
  if (!userId) return;

  if (userState[userId]?.step === 'WAITING_VOUCHER_INPUT') {
    delete userState[userId];
  }

  const draft = getDraft(ctx);
  if (!draft) {
    delete checkoutDraft[userId];
    if (ctx?.callbackQuery) {
      return ctx
        .answerCbQuery('Sesi pembayaran habis. Ulangi pesanan.', { show_alert: true })
        .catch(() => {});
    }
    return safeReply(
      ctx,
      '<blockquote>⚠️ <b>Sesi pembayaran habis.</b> Ulangi pesanan.</blockquote>',
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[btnHome()]] } }
    );
  }

  if (activeTransactions[userId]) {
    if (ctx?.callbackQuery) {
      await ctx.answerCbQuery('Ada transaksi pending. Ketik /cancel.', { show_alert: true }).catch(() => {});
    }
    return safeReply(ctx, '<blockquote>⚠️ <b>Ada transaksi pending.</b> Ketik /cancel.</blockquote>', {
      parse_mode: 'HTML',
    });
  }

  const isTopup =
    draft.productData?.type === 'topup_wallet' || draft.productData?.type === 'topup_saldo';
  if (isTopup) {
    if (ctx?.callbackQuery) {
      return ctx
        .answerCbQuery('Top-up saldo tidak dapat dibayar menggunakan Saldo Wallet.', { show_alert: true })
        .catch(() => {});
    }
    return safeReply(
      ctx,
      '<blockquote>❌ <b>Top-up saldo tidak dapat dibayar menggunakan Saldo Wallet.</b></blockquote>',
      { parse_mode: 'HTML' }
    );
  }

  const originalPrice = Number(draft.originalPrice ?? draft.nominal ?? draft.price ?? 0);
  let payAmount = Number(draft.price ?? draft.nominal ?? originalPrice);
  let redeemedCode = null;
  let discount = Number(draft.discount || 0);

  if (draft.voucherCode) {
    const redeem = await voucherRepo.redeemVoucher(draft.voucherCode, userId, originalPrice);
    if (!redeem.ok) {
      draft.voucherCode = null;
      draft.discount = 0;
      draft.price = originalPrice;
      draft.nominal = originalPrice;
      const msg =
        VOUCHER_ERROR_MESSAGES[redeem.reason] || 'Voucher sudah tidak valid dan telah dihapus.';
      if (ctx?.callbackQuery) {
        await ctx.answerCbQuery(msg, { show_alert: true }).catch(() => {});
      } else {
        await safeReply(ctx, `<blockquote>⚠️ ${msg}</blockquote>`, { parse_mode: 'HTML' });
      }
      return showScreen(ctx, methodHtml(draft), methodKeyboard(draft));
    }
    redeemedCode = redeem.code;
    discount = redeem.discount;
    payAmount = Number(redeem.finalPrice);
  }

  if (payAmount > 0) {
    const deb = await walletRepo.debit(userId, payAmount, {
      type: 'purchase',
      note: draft.productData?.name || draft.itemName || 'Pembelian',
      ref: draft.trx,
    });
    if (!deb.ok) {
      if (redeemedCode) {
        await voucherRepo.rollbackVoucher(redeemedCode, userId);
      }
      if (ctx?.callbackQuery) {
        await ctx.answerCbQuery('Saldo wallet tidak mencukupi!', { show_alert: true }).catch(() => {});
      }
      return showScreen(
        ctx,
        `<blockquote>❌ <b>Saldo Wallet Tidak Mencukupi!</b>\n\n` +
          `💰 Saldo Kamu: <b>${toRupiah(deb.balance)}</b>\n` +
          `🧾 Total Bayar: <b>${toRupiah(payAmount)}</b>\n` +
          `📉 Kurang: <b>${toRupiah(Math.max(0, payAmount - deb.balance))}</b></blockquote>`,
        {
          inline_keyboard: [
            [btn('➕ Top-Up Saldo', 'wallet_topup', 'success')],
            [btn('Kembali', 'trx_terms_ok', 'primary', 'back')],
          ],
        }
      );
    }
  }

  delete checkoutDraft[userId];
  if (ctx?.callbackQuery) {
    await ctx.answerCbQuery('Pembayaran diproses!').catch(() => {});
  }
  try {
    await ctx.deleteMessage?.();
  } catch {
    // Ignore delete failure
  }

  const pd = {
    ...(draft.productData || {}),
    __trx: draft.trx,
    __method: 'wallet',
    __kode: 0,
    __total: payAmount,
    __paidAmount: payAmount,
    __voucherCode: redeemedCode,
    __discount: discount,
    __originalPrice: originalPrice,
  };

  const userName = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();
  const tgUser = ctx.from.username ? `@${ctx.from.username}` : userName;
  const testimoniResult = await sendTestimoniKeChannel(
    userName,
    userId,
    draft.itemName,
    payAmount,
    tgUser,
    buildReceiptDetails(pd),
    pd
  );
  if (testimoniResult?.trxData) {
    testimoniResult.trxData.metode = 'SALDO WALLET';
  }

  const tx = {
    trx: draft.trx,
    userId,
    itemName: draft.itemName,
    productData: pd,
    testimoniResult,
    rethrowOnError: true,
  };

  try {
    await sendProductToUser(ctx, userId, {
      ...tx,
      paymentMethod: 'SALDO WALLET',
      price: payAmount,
      originalPrice,
      voucherCode: redeemedCode,
      discount,
    });
  } catch (err) {
    console.error('[payment] payWithWallet delivery failed, rolling back:', err);
    if (payAmount > 0) {
      await walletRepo.refund(userId, payAmount, {
        type: 'refund',
        note: `Refund otomatis (pengiriman gagal: ${draft.itemName || draft.trx})`,
        ref: draft.trx,
      });
    }
    if (redeemedCode) {
      await voucherRepo.rollbackVoucher(redeemedCode, userId);
    }
    notifAdmin('error', [
      ['Jenis', 'Gagal kirim produk via Saldo Wallet (auto-refund)'],
      ['User', String(userId)],
      ['Item', String(draft.itemName || '-')],
      ['Ref', String(draft.trx)],
      ['Error', String(err?.message || err)],
    ]);
    await safeReply(
      ctx,
      `<blockquote>❌ <b>Gagal memproses pengiriman produk.</b>\n` +
        (payAmount > 0
          ? `💰 Saldo sebesar <b>${toRupiah(payAmount)}</b> telah dikembalikan otomatis ke Wallet kamu.`
          : '🎟 Voucher kamu telah dikembalikan otomatis.') +
        `</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[btnHome()]] } }
    ).catch(() => {});
  }
}

export async function startPayment(ctx, draft, method) {
  const userId = ctx.from.id;
  try {
    await ctx.answerCbQuery?.();
  } catch {
    // Ignore callback answer error
  }

  if (activeTransactions[userId]) {
    return safeReply(ctx, '<blockquote>⚠️ <b>Ada transaksi pending.</b> Ketik /cancel.</blockquote>', {
      parse_mode: 'HTML',
    });
  }

  const pd = draft.productData || {};
  const isTopup = pd.type === 'topup_wallet' || pd.type === 'topup_saldo';
  const originalPrice = Number(draft.originalPrice ?? draft.nominal ?? draft.price ?? 0);
  let payAmount = Number(draft.price ?? draft.nominal ?? originalPrice);

  // 100% discount voucher (Rp 0) should never hit QRIS APIs
  if (!isTopup && payAmount <= 0) {
    return payWithWallet(ctx);
  }

  let voucherCode = null;
  let voucherRedeemed = false;
  let discount = Number(draft.discount || 0);

  if (draft.voucherCode && !isTopup) {
    const redeem = await voucherRepo.redeemVoucher(draft.voucherCode, userId, originalPrice);
    if (!redeem.ok) {
      draft.voucherCode = null;
      draft.discount = 0;
      draft.price = originalPrice;
      draft.nominal = originalPrice;
      const msg =
        VOUCHER_ERROR_MESSAGES[redeem.reason] || 'Voucher sudah tidak valid dan telah dihapus.';
      await safeReply(ctx, `<blockquote>⚠️ ${msg}</blockquote>`, { parse_mode: 'HTML' });
      return showScreen(ctx, methodHtml(draft), methodKeyboard(draft));
    }
    voucherCode = redeem.code;
    voucherRedeemed = true;
    discount = redeem.discount;
    payAmount = Number(redeem.finalPrice);

    if (payAmount <= 0) {
      // Redeemed to Rp 0 right at checkout; deliver without QRIS
      delete checkoutDraft[userId];
      try {
        await ctx.deleteMessage?.();
      } catch {
        // Ignore delete failure
      }
      pd.__trx = draft.trx;
      pd.__method = 'wallet';
      pd.__kode = 0;
      pd.__total = 0;
      pd.__paidAmount = 0;
      pd.__voucherCode = voucherCode;
      pd.__discount = discount;
      pd.__originalPrice = originalPrice;
      const userName = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();
      const tgUser = ctx.from.username ? `@${ctx.from.username}` : userName;
      const testimoni = await sendTestimoniKeChannel(
        userName,
        userId,
        draft.itemName,
        0,
        tgUser,
        buildReceiptDetails(pd),
        pd
      );
      if (testimoni?.trxData) testimoni.trxData.metode = 'VOUCHER 100%';
      try {
        await sendProductToUser(ctx, userId, {
          trx: draft.trx,
          userId,
          itemName: draft.itemName,
          productData: pd,
          testimoniResult: testimoni,
          paymentMethod: 'SALDO WALLET',
          price: 0,
          originalPrice,
          voucherCode,
          discount,
          rethrowOnError: true,
        });
      } catch (err) {
        await voucherRepo.rollbackVoucher(voucherCode, userId);
        await safeReply(
          ctx,
          '<blockquote>❌ <b>Gagal mengirim produk.</b> Voucher kamu dikembalikan otomatis.</blockquote>',
          { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[btnHome()]] } }
        ).catch(() => {});
      }
      return;
    }
  }

  delete checkoutDraft[userId];
  pd.__trx = draft.trx;
  pd.__paidAmount = payAmount;
  pd.__voucherCode = voucherCode;
  pd.__voucherRedeemed = voucherRedeemed;
  pd.__discount = discount;
  pd.__originalPrice = originalPrice;

  try {
    await ctx.deleteMessage?.();
  } catch {
    // Ignore if previous screen cannot be deleted
  }

  if (method === 'auto') {
    pd.__method = 'otomatis';
    const r = await startKipayCharge(ctx, {
      nominal: payAmount,
      itemName: draft.itemName,
      trx: draft.trx,
      voucherCode,
      voucherRedeemed,
      cancelData: 'cancel_trx',
      onPaid: async (q) => {
        pd.__kode = q.uniqueCode;
        pd.__total = q.amount;
        const userName = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();
        const tgUser = ctx.from.username ? `@${ctx.from.username}` : userName;
        const testimoni = await sendTestimoniKeChannel(
          userName,
          userId,
          draft.itemName,
          payAmount,
          tgUser,
          buildReceiptDetails(pd),
          pd
        );
        await sendProductToUser(ctx, pd, testimoni);
      },
    });

    if (r.ok) return;

    if (!paymentAvail().manual) {
      await releaseReserved(userId);
      if (voucherCode && voucherRedeemed) {
        await voucherRepo.rollbackVoucher(voucherCode, userId);
      }
      return safeReply(
        ctx,
        '<blockquote>❌ <b>QRIS otomatis gagal dibuat.</b> Coba lagi sebentar atau hubungi owner.</blockquote>',
        { parse_mode: 'HTML' }
      );
    }

    await safeReply(
      ctx,
      '<blockquote>⚠️ <b>QRIS otomatis sedang gangguan.</b> Dialihkan ke QRIS manual.</blockquote>',
      { parse_mode: 'HTML' }
    );
  }

  // Manual QRIS flow
  pd.__method = 'manual';
  const manualPath = getManualQrisPath();
  if (!fs.existsSync(manualPath)) {
    await releaseReserved(userId);
    if (voucherCode && voucherRedeemed) {
      await voucherRepo.rollbackVoucher(voucherCode, userId);
    }
    return safeReply(
      ctx,
      '<blockquote>❌ <b>QRIS manual belum diatur oleh owner.</b> Silakan hubungi owner.</blockquote>',
      { parse_mode: 'HTML' }
    );
  }

  const fee = 1 + Math.floor(Math.random() * 99);
  const totalBayar = payAmount + fee;
  pd.__kode = fee;
  pd.__total = totalBayar;

  const direct = String(config.manualQrisUrl || '').trim();
  const imgUrl = /^https?:\/\//i.test(direct) ? direct : null;
  const keyboard = {
    inline_keyboard: [[btn('Batalkan', 'cancel_trx', 'danger', 'dilarang')], [btnHome()]],
  };

  await sendQrisCard(ctx, {
    itemName: draft.itemName,
    nominal: payAmount,
    kode: fee,
    total: totalBayar,
    imgUrl,
    mode: 'manual',
    info: `Ref ${draft.trx}`,
    keyboard,
  });

  userState[userId] = {
    step: 'PAYMENT_MANUAL_PENDING',
    itemName: draft.itemName,
    amount: totalBayar,
    productData: pd,
    nominal: payAmount,
    originalPrice,
    voucherCode,
    voucherRedeemed,
    discount,
  };
}

// ─── Manual Payment Submission, Approval & Rejection (ID-based) ─────────────

/**
 * Persist manual payment with a unique `MP-...` ID via `manualPaymentsRepo.addManualPayment()`
 * and forward proof photo to owner with `approve_payment_<id>` / `reject_payment_<id>` buttons.
 */
export async function submitManualPayment(ctx, userId, state) {
  const tg = ctx?.telegram || getBotInstance()?.telegram;
  if (!tg) {
    throw new Error('Telegram instance is not initialized');
  }

  const paymentEntry = {
    userId,
    userName: `${ctx.from?.first_name || ''} ${ctx.from?.last_name || ''}`.trim(),
    userUsername: ctx.from?.username ? `@${ctx.from.username}` : '-',
    itemName: state.itemName,
    amount: state.amount,
    nominal: state.nominal,
    proofPhotoId: state.proofPhotoId,
    produkId: manualProductId(state.productData, state.itemName),
    timestamp: Date.now(),
    status: 'pending',
    productData: state.productData,
    voucherCode: state.voucherCode || state.productData?.__voucherCode || null,
    voucherRedeemed: Boolean(state.voucherRedeemed || state.productData?.__voucherRedeemed),
    discount: Number(state.discount || state.productData?.__discount || 0),
    originalPrice: Number(state.originalPrice || state.productData?.__originalPrice || state.nominal || 0),
  };

  const savedPayment = await manualPaymentsRepo.addManualPayment(paymentEntry);

  try {
    await tg.sendPhoto(config.ownerId, savedPayment.proofPhotoId, {
      caption: paymentConfirmCaption({
        username:
          savedPayment.userUsername !== '-'
            ? savedPayment.userUsername
            : savedPayment.userName || String(userId),
        harga: savedPayment.amount,
        produkId: savedPayment.produkId,
        ts: savedPayment.timestamp,
      }),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text:
                savedPayment.productData?.type === 'topup_saldo' ||
                savedPayment.productData?.type === 'topup_wallet'
                  ? '✅ Terima & Tambah Saldo'
                  : '✅ Terima & Kirim Produk',
              callback_data: `approve_payment_${savedPayment.id}`,
              style: 'success',
            },
            {
              text: '❌ Batalkan Transferan',
              callback_data: `reject_payment_${savedPayment.id}`,
              style: 'danger',
            },
          ],
        ],
      },
    });

    delete userState[userId];
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('Bukti transfer dikirim ke admin').catch(() => {});
    }
    await ctx.reply(
      '<blockquote>✅ <b>Bukti pembayaran telah dikirim ke admin!</b>\nProduk dikirim otomatis setelah pembayaran diterima.</blockquote>',
      { parse_mode: 'HTML' }
    );
  } catch (ownerError) {
    console.error('[ERROR] Error sending to owner:', ownerError);
    try {
      await manualPaymentsRepo.removeManualPayment(savedPayment.id);
    } catch (rollbackErr) {
      console.error('[ERROR] Rollback manual payment failed:', rollbackErr.message);
    }

    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('Gagal mengirim bukti ke admin, coba lagi', { show_alert: true }).catch(() => {});
    } else {
      await ctx
        .reply(
          '<blockquote>❌ <b>Gagal mengirim bukti ke admin.</b> Silakan kirim ulang foto bukti transfer.</blockquote>',
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
  }
}

function normalizeManualActionArgs(botOrCtx, ctxOrId, maybeIdOrIndex) {
  if (maybeIdOrIndex !== undefined) {
    return {
      bot: botOrCtx || getBotInstance(),
      ctx: ctxOrId,
      idOrIndex: maybeIdOrIndex,
    };
  }
  return {
    bot: getBotInstance(),
    ctx: botOrCtx,
    idOrIndex: ctxOrId,
  };
}

/**
 * Approve a manual payment by unique ID (`MP-...`) or legacy numeric index.
 * Supports both `approveManualPayment(bot, ctx, idOrIndex)` and `approveManualPayment(ctx, idOrIndex)`.
 */
export async function approveManualPayment(botOrCtx, ctxOrId, maybeIdOrIndex) {
  const { bot, ctx, idOrIndex } = normalizeManualActionArgs(botOrCtx, ctxOrId, maybeIdOrIndex);

  if (!isOwner(ctx?.from?.id)) {
    await ctx?.answerCbQuery?.('❌ Hanya owner yang boleh verifikasi!', { show_alert: true }).catch(() => {});
    return;
  }

  let found = false;
  let priorStatus = null;
  const approvedAt = Date.now();

  const payment = await manualPaymentsRepo.updateManualPayment(idOrIndex, (current) => {
    found = true;
    priorStatus = current.status;
    if (current.status !== 'pending') return current;
    return {
      ...current,
      status: 'approved',
      approvedBy: ctx.from.id,
      approvedAt,
    };
  });

  if (!found || !payment) {
    await ctx.answerCbQuery('❌ Pembayaran tidak ditemukan/terhapus!', { show_alert: true }).catch(() => {});
    return;
  }

  if (priorStatus !== 'pending') {
    await ctx.answerCbQuery('❌ Pembayaran ini sudah diproses sebelumnya!', { show_alert: true }).catch(() => {});
    return;
  }

  const rejectVoucherCode = payment.voucherCode || payment.productData?.__voucherCode || null;
  const rejectVoucherRedeemed = Boolean(
    payment.voucherRedeemed || payment.productData?.__voucherRedeemed
  );
  if (rejectVoucherCode && rejectVoucherRedeemed) {
    await voucherRepo.rollbackVoucher(rejectVoucherCode, payment.userId);
  }

  try {
    await ctx.editMessageCaption(
      `<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n` +
        `<b>👤 User:</b> ${payment.userName}\n` +
        `<b>🛒 Item:</b> ${payment.itemName}\n` +
        `<b>💰 Amount:</b> ${toRupiah(payment.amount)}\n` +
        `<b>⏰ Approved:</b> ${new Date(payment.approvedAt).toLocaleString()}</blockquote>`,
      { parse_mode: 'HTML' }
    );
  } catch (e) {
    console.error('[ERROR] Failed to edit message caption:', e.message);
  }

  const tg = bot?.telegram || ctx?.telegram || getBotInstance()?.telegram;
  try {
    const cleanName = String(payment.userName || '').trim();
    const fakeCtx = {
      from: {
        id: payment.userId,
        first_name: cleanName.split(' ')[0] || cleanName,
        last_name: cleanName.split(' ').slice(1).join(' ') || '',
        username:
          payment.userUsername && payment.userUsername !== '-'
            ? String(payment.userUsername).replace(/^@/, '')
            : undefined,
      },
      chat: { id: payment.userId, type: 'private' },
      reply: (text, extra) => tg.sendMessage(payment.userId, text, extra),
      replyWithDocument: (fileId, extra) => tg.sendDocument(payment.userId, fileId, extra),
      replyWithPhoto: (photo, extra) => tg.sendPhoto(payment.userId, photo, extra),
      telegram: tg,
    };

    if (payment.productData) {
      if (payment.productData.type === 'topup_saldo' || payment.productData.type === 'topup_wallet') {
        const saldoMasuk = Number(
          payment.productData.topupAmount ||
            payment.productData.amount ||
            payment.nominal ||
            payment.amount
        );
        const testiDeposit = await sendTestimoniKeChannel(
          payment.userName,
          payment.userId,
          'Deposit Saldo',
          saldoMasuk,
          payment.userUsername || payment.userName,
          [
            { label: 'Jenis', value: 'Deposit Saldo' },
            { label: 'Jumlah', value: 'Rp ' + saldoMasuk.toLocaleString('id-ID') },
          ],
          { type: payment.productData.type, __trx: payment.productData.__trx, __method: 'manual' }
        );
        await sendProductToUser(fakeCtx, payment.productData, testiDeposit);
      } else {
        const testiManual = await sendTestimoniKeChannel(
          payment.userName,
          payment.userId,
          payment.itemName,
          payment.amount,
          payment.userUsername || payment.userName,
          buildReceiptDetails(payment.productData),
          payment.productData
        );
        await sendProductToUser(fakeCtx, payment.productData, testiManual);
      }
    }

    await ctx.answerCbQuery('✅ Pembayaran diterima & diproses!').catch(() => {});
  } catch (error) {
    console.error('[ERROR] Error in payment approval:', error);
    notifAdmin('error', [
      ['Jenis', 'Error proses transaksi'],
      ['User', `${payment.userName} (${payment.userId})`],
      ['Error', String(error.message)],
      ['Catatan', 'Saldo/Produk mungkin belum masuk. Cek manual!'],
    ]);
  }
}

/**
 * Reject a manual payment by unique ID (`MP-...`) or legacy numeric index.
 * Supports both `rejectManualPayment(bot, ctx, idOrIndex)` and `rejectManualPayment(ctx, idOrIndex)`.
 */
export async function rejectManualPayment(botOrCtx, ctxOrId, maybeIdOrIndex) {
  const { bot, ctx, idOrIndex } = normalizeManualActionArgs(botOrCtx, ctxOrId, maybeIdOrIndex);

  if (!isOwner(ctx?.from?.id)) {
    await ctx?.answerCbQuery?.('❌ Hanya owner yang boleh verifikasi!', { show_alert: true }).catch(() => {});
    return;
  }

  let found = false;
  let priorStatus = null;
  const rejectedAt = Date.now();

  const payment = await manualPaymentsRepo.updateManualPayment(idOrIndex, (current) => {
    found = true;
    priorStatus = current.status;
    if (current.status !== 'pending') return current;
    return {
      ...current,
      status: 'rejected',
      rejectedBy: ctx.from.id,
      rejectedAt,
    };
  });

  if (!found || !payment) {
    await ctx.answerCbQuery('❌ Pembayaran tidak ditemukan!', { show_alert: true }).catch(() => {});
    return;
  }

  if (priorStatus !== 'pending') {
    await ctx.answerCbQuery('❌ Pembayaran sudah diverifikasi!', { show_alert: true }).catch(() => {});
    return;
  }

  const rejectVoucherCode = payment.voucherCode || payment.productData?.__voucherCode || null;
  const rejectVoucherRedeemed = Boolean(
    payment.voucherRedeemed || payment.productData?.__voucherRedeemed
  );
  if (rejectVoucherCode && rejectVoucherRedeemed) {
    await voucherRepo.rollbackVoucher(rejectVoucherCode, payment.userId);
  }

  try {
    await ctx.editMessageCaption(
      `<blockquote><b>❌ TRANSFERAN DIBATALKAN</b>\n\n<b>👤 User:</b> ${payment.userName}\n<b>🛒 Item:</b> ${payment.itemName}\n<b>💰 Amount:</b> ${toRupiah(payment.amount)}\n<b>⏰ Rejected:</b> ${new Date(payment.rejectedAt).toLocaleString()}</blockquote>`,
      { parse_mode: 'HTML' }
    );
  } catch (e) {
    console.error('[ERROR] Failed to edit message caption:', e);
  }

  const tg = bot?.telegram || ctx?.telegram || getBotInstance()?.telegram;
  try {
    if (tg) {
      await tg.sendMessage(
        payment.userId,
        `<blockquote><b>❌ Transferan Anda dibatalkan oleh admin!</b>\n\n<b>Alasan:</b> Bukti transfer tidak valid / nominal tidak sesuai.\n<i>Silakan hubungi owner untuk informasi lebih lanjut.</i></blockquote>`,
        { parse_mode: 'HTML' }
      );
    }
  } catch (e) {
    console.error('[ERROR] Failed to send rejection message to user:', e);
  }

  await ctx.answerCbQuery('❌ Transferan dibatalkan!').catch(() => {});
}

// ─── Cancel Transaction ─────────────────────────────────────────────────────

export async function cancelTransaction(ctx) {
  const userId = ctx.from.id;

  if (activeTransactions[userId]) {
    const active = activeTransactions[userId];
    if (typeof active.stop === 'function') {
      active.stop();
    }
    try {
      if (active.messageId) {
        await ctx.deleteMessage(active.messageId).catch(() => {});
      }
    } catch {
      // Ignore delete failure
    }

    delete activeTransactions[userId];
    await releaseReserved(userId);
    if (active.voucherCode && active.voucherRedeemed) {
      await voucherRepo.rollbackVoucher(active.voucherCode, userId);
    }
    if (userState[userId]) delete userState[userId];
    delete checkoutDraft[userId];

    await safeReply(ctx, '<blockquote>✅ <b>Transaksi dibatalkan.</b></blockquote>', {
      parse_mode: 'HTML',
    });
  } else if (userState[userId] && userState[userId].step === 'PAYMENT_MANUAL_PENDING') {
    const pendingState = userState[userId];
    delete userState[userId];
    delete checkoutDraft[userId];
    await releaseReserved(userId);
    const pendingCode = pendingState.voucherCode || pendingState.productData?.__voucherCode || null;
    const pendingRedeemed = Boolean(
      pendingState.voucherRedeemed || pendingState.productData?.__voucherRedeemed
    );
    if (pendingCode && pendingRedeemed) {
      await voucherRepo.rollbackVoucher(pendingCode, userId);
    }

    await safeReply(ctx, '<blockquote>✅ <b>Transaksi dibatalkan.</b></blockquote>', {
      parse_mode: 'HTML',
    });
  } else {
    await safeReply(ctx, '<blockquote>⚠️ <b>Tidak ada transaksi aktif.</b></blockquote>', {
      parse_mode: 'HTML',
    });
  }

  if (ctx.updateType === 'callback_query' || ctx.callbackQuery) {
    try {
      await ctx.answerCbQuery();
    } catch {
      // Ignore stale callback answer error
    }
  }
}
