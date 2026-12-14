/**
 * QRIS Canvas, Avatar Fetcher, Start Notif Card, & Receipt Canvas Generator
 * Diekstrak dari legacy app.js (L36-85, L109-154, L761-1002) ke modul ES6.
 */
import { createCanvas } from 'canvas';
import QRCode from 'qrcode';
import axios from 'axios';
import config from '../config/index.js';
import { toRupiah } from '../utils/format.js';

function formatWibFull(ts) {
  if (!ts) return '-';
  return (
    new Date(ts)
      .toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      .replace(/\./g, ':') + ' WIB'
  );
}

/**
 * Ambil foto profil user (Buffer) untuk kartu notif start.
 * Mengembalikan `null` jika user menyembunyikan foto profil atau terjadi error.
 * @param {object} botOrTelegram - Telegraf `bot` atau `bot.telegram`
 * @param {number|string} userId
 * @returns {Promise<Buffer|null>}
 */
export async function getUserAvatarBuffer(botOrTelegram, userId) {
  let targetBot = botOrTelegram;
  let uid = userId;
  if ((typeof botOrTelegram === 'number' || typeof botOrTelegram === 'string') && userId && typeof userId === 'object') {
    targetBot = userId;
    uid = botOrTelegram;
  }
  const tg = targetBot?.telegram || targetBot;
  if (!tg || !uid) return null;
  try {
    const res = await tg.getUserProfilePhotos(uid, 0, 1);
    const sizes = res?.photos?.[0];
    if (!sizes || !sizes.length) return null;
    const best = sizes[sizes.length - 1];
    const link = await tg.getFileLink(best.file_id);
    const r = await axios.get(String(link), { responseType: 'arraybuffer', timeout: 15000 });
    return Buffer.from(r.data);
  } catch (_) {
    return null;
  }
}

export const getUserAvatar = getUserAvatarBuffer;

/**
 * Susun payload kartu notif start user (dan opsional render buffer PNG via notifCard).
 * @param {object} user
 * @param {{ isNew?: boolean, status?: string, meta?: object, users?: Array, avatar?: Buffer|null, bot?: object, renderBuffer?: boolean }} [opts]
 */
export async function createStartNotifCard(user = {}, opts = {}) {
  const isNew = Boolean(opts.isNew);
  const status = opts.status || (isNew ? 'User baru terdaftar' : 'Start bot');
  const meta = opts.meta || {};
  const users = Array.isArray(opts.users) ? opts.users : [];
  const username = user.username ? `@${user.username}` : '-';
  const name = `${user.first_name || ''} ${user.last_name || ''}`.trim() || '-';
  const idx = users.findIndex((id) => String(id) === String(user.id));
  const memberNo = Math.max(1, idx >= 0 ? idx + 1 : users.length || 1);
  const avatar =
    opts.avatar !== undefined
      ? opts.avatar
      : opts.bot
        ? await getUserAvatarBuffer(opts.bot, user.id)
        : null;

  const rows = [
    ['User ID', String(user.id ?? '-')],
    ['Username', username],
    ['Bahasa', String(user.language_code || '-').toUpperCase()],
    ['Telegram Premium', user.is_premium ? 'Ya' : 'Tidak'],
    ['Pertama Start', isNew || meta.known ? formatWibFull(meta.first) : 'Sebelum pencatatan'],
    ['Start Terakhir', meta.prevLast ? formatWibFull(meta.prevLast) : 'Baru pertama kali'],
    ['Status', status],
  ];

  const payload = {
    kind: 'user',
    rows,
    botName: config.botName,
    profile: {
      name,
      username,
      avatar,
      memberNo,
      totalUsers: users.length,
      startCount: meta.count || 0,
      isNew,
      status,
    },
  };

  if (opts.renderBuffer) {
    const notifMod = await import('./notifCard.js');
    const createUserBanner = notifMod.createUserBanner || notifMod.default?.createUserBanner;
    const buffer = typeof createUserBanner === 'function' ? await createUserBanner(payload) : null;
    return { ...payload, buffer };
  }

  return payload;
}

/**
 * Kirim kartu profil user ke channel notif admin (`config.notifChannel`).
 */
export async function sendUserStartCard(bot, user, isNew, status, meta = {}) {
  const usersRepo = await import('../storage/repositories/usersRepo.js');
  const notifMod = await import('./notifCard.js');
  const users = usersRepo.loadUsers();
  const payload = await createStartNotifCard(user, {
    bot,
    isNew,
    status,
    meta,
    users,
  });
  const notifAdmin = notifMod.notifAdmin || notifMod.default?.notifAdmin;
  if (typeof notifAdmin === 'function') {
    return notifAdmin(bot, 'user', payload.rows, payload.profile);
  }
  return null;
}

export async function notifyOwnerNewUser(bot, user) {
  try {
    const usersRepo = await import('../storage/repositories/usersRepo.js');
    const meta = usersRepo.touchUserMeta(user.id, false);
    await sendUserStartCard(bot, user, true, 'User baru terdaftar', meta);
  } catch (e) {
    console.error('[qrisCanvas] notifyOwnerNewUser error:', e.message);
  }
}

export function notifyOwnerStart(bot, user) {
  import('../storage/repositories/usersRepo.js')
    .then((usersRepo) => {
      const meta = usersRepo.touchUserMeta(user.id, true);
      if (meta.count === 1 && meta.known && Date.now() - meta.first < 20000) return;
      const status = !meta.known
        ? 'User lama (mulai dicatat)'
        : meta.count <= 1
          ? 'Start pertama kali'
          : `Start ke-${meta.count} (user lama)`;
      sendUserStartCard(bot, user, meta.known && meta.count <= 1, status, meta).catch((e) =>
        console.error('[qrisCanvas] sendUserStartCard error:', e.message)
      );
    })
    .catch((e) => console.error('[qrisCanvas] notifyOwnerStart error:', e.message));
}

/**
 * Kartu QRIS yang mudah di-scan (matriks modul bulat, quiet zone 4 modul, nominal jelas).
 * @param {string} qrString
 * @param {number} amount
 * @param {string} [label='QRIS PAYMENT']
 * @param {{ sandbox?: boolean }} [opts]
 * @returns {Promise<Buffer>}
 */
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

  // header biru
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

  // kotak putih + QR
  const bx = Math.floor((W - qrPx) / 2);
  const by = 190;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(bx, by, qrPx, qrPx);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (bit(r, c)) ctx.fillRect(bx + (c + quiet) * scale, by + (r + quiet) * scale, scale, scale);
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

/**
 * Generate buffer PNG QR Code standar dari string QRIS.
 * @param {string} qrString
 * @returns {Promise<Buffer|null>}
 */
export async function generateLocalQr(qrString) {
  try {
    return await QRCode.toBuffer(qrString, {
      type: 'png',
      width: 800,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    });
  } catch (err) {
    console.error('QR Generate Error:', err);
    return null;
  }
}

/**
 * Buat gambar struk klasik (PNG Buffer) menggunakan canvas.
 * @param {object} [input]
 * @returns {Buffer}
 */
export function createReceipt(input = {}) {
  const sanitize = (v) => String(v ?? '').replace(/[<>]/g, '').trim();

  const dashed = (ctx, x1, x2, y) => {
    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#bdbdbd';
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.restore();
  };

  const wrap = (ctx, text, maxWidth) => {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width <= maxWidth) line = t;
      else {
        if (line) lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    return lines;
  };

  const drawBarcode = (ctx, x, y, w, h) => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#111';
    const bars = 120;
    const gap = w / bars;
    for (let i = 0; i < bars; i++) {
      const tall = i % 9 === 0 || i % 13 === 0 ? 0.92 : 0.62;
      const bw = i % 5 === 0 ? 3 : 2;
      const bh = h * tall;
      ctx.fillRect(x + i * gap, y + (h - bh) / 2, bw, bh);
    }
  };

  const now = new Date();
  const tanggal = sanitize(input.tanggal || now.toLocaleDateString('id-ID'));
  const jam = sanitize(
    input.jam || now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  const nominal = Number(input.nominal || 0);
  const fee = Number(input.fee ?? 0);
  const total = nominal + fee;

  const data = {
    trx: sanitize(input.trx || `TRX-${Date.now().toString().slice(-8)}`),
    status: sanitize(input.status || 'BERHASIL'),
    metode: sanitize(input.metode || 'QRIS OTOMATIS'),
    username: sanitize(input.username || 'User'),
    userId: sanitize(input.userId || '-'),
    item: sanitize(input.item || '-'),
    productLabel: sanitize(input.productLabel || ''),
    nominal,
    fee,
    total,
    tanggal,
    jam,
  };

  const details = Array.isArray(input.details)
    ? input.details.map((d) => ({
        label: sanitize(d.label),
        value: sanitize(d.value),
      }))
    : [];

  const detailSectionH = details.length > 0 ? 60 + 42 + details.length * 36 + 20 : 0;
  const W = 980;
  const H = 1300 + detailSectionH;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, W, H);

  const cardX = 60;
  const cardY = 50;
  const cardW = W - 120;
  const cardH = H - 100;
  const r = 26;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(cardX + r, cardY);
  ctx.lineTo(cardX + cardW - r, cardY);
  ctx.quadraticCurveTo(cardX + cardW, cardY, cardX + cardW, cardY + r);
  ctx.lineTo(cardX + cardW, cardY + cardH - r);
  ctx.quadraticCurveTo(cardX + cardW, cardY + cardH, cardX + cardW - r, cardY + cardH);
  ctx.lineTo(cardX + r, cardY + cardH);
  ctx.quadraticCurveTo(cardX, cardY + cardH, cardX, cardY + cardH - r);
  ctx.lineTo(cardX, cardY + r);
  ctx.quadraticCurveTo(cardX, cardY, cardX + r, cardY);
  ctx.closePath();
  ctx.fill();

  const pad = 54;
  const L = cardX + pad;
  const R = cardX + cardW - pad;
  const colLabel = L;
  const colMid = L + 250;
  const colRight = R;
  let y = cardY + 70;

  const storeTitle = sanitize(input.storeName || config.botName || 'Auto Order Ipanzx').toUpperCase();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#111';
  ctx.font = 'bold 52px serif';
  ctx.fillText(storeTitle, cardX + cardW / 2, y);
  y += 46;

  ctx.font = '700 20px monospace';
  ctx.fillStyle = '#222';
  ctx.fillText(
    `STRUK TRANSAKSI${data.productLabel ? ` ${data.productLabel.toUpperCase()}` : ''}`,
    cardX + cardW / 2,
    y
  );
  y += 34;

  dashed(ctx, L, R, y);
  y += 52;

  ctx.font = '700 18px monospace';
  ctx.fillStyle = '#111';

  const kv = (label, value) => {
    ctx.textAlign = 'left';
    ctx.fillText(label, colLabel, y);
    ctx.textAlign = 'right';
    ctx.fillText(value, colRight, y);
    y += 34;
  };

  kv('NO TRX', data.trx);
  kv('STATUS', data.status);
  kv('TANGGAL', data.tanggal);
  kv('JAM', data.jam);

  y += 10;
  dashed(ctx, L, R, y);
  y += 50;

  ctx.textAlign = 'left';
  ctx.font = 'bold 20px monospace';
  ctx.fillStyle = '#111';
  ctx.fillText('INFORMASI PEMBELI', colLabel, y);
  y += 42;

  ctx.font = '700 18px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('• Username', colLabel, y);
  ctx.fillText(data.username, colMid, y);
  y += 36;

  ctx.fillText('• User ID', colLabel, y);
  ctx.fillText(data.userId, colMid, y);
  y += 42;

  y += 6;
  dashed(ctx, L, R, y);
  y += 50;

  ctx.font = 'bold 20px monospace';
  ctx.fillText('ITEM', colLabel, y);
  y += 42;

  ctx.font = '700 18px monospace';
  ctx.fillText('• Nama', colLabel, y);
  const iLines = wrap(ctx, data.item, colRight - colMid - 10);
  ctx.fillText(iLines[0] || '-', colMid, y);
  y += 36;
  if (iLines[1]) {
    ctx.fillText(iLines[1], colMid, y);
    y += 36;
  }

  y += 10;
  dashed(ctx, L, R, y);
  y += 50;

  if (details.length > 0) {
    ctx.textAlign = 'left';
    ctx.font = 'bold 20px monospace';
    ctx.fillStyle = '#111';
    ctx.fillText('DETAIL PRODUK', colLabel, y);
    y += 42;

    ctx.font = '700 18px monospace';
    for (const d of details) {
      ctx.textAlign = 'left';
      ctx.fillText(`• ${d.label}`, colLabel, y);
      ctx.fillText(d.value, colMid, y);
      y += 36;
    }

    y += 20;
    dashed(ctx, L, R, y);
    y += 50;
  }

  ctx.font = 'bold 20px monospace';
  ctx.fillText('INFORMASI TRANSAKSI', colLabel, y);
  y += 42;

  ctx.font = '700 18px monospace';

  const moneyRow = (left, amt) => {
    ctx.textAlign = 'left';
    ctx.fillText(`• ${left}`, colLabel, y);
    ctx.fillText(amt, colMid, y);
    ctx.textAlign = 'right';
    ctx.fillText(amt, colRight, y);
    y += 36;
  };

  moneyRow('Nominal', toRupiah(data.nominal));
  if (data.fee > 0) moneyRow('Biaya Admin', toRupiah(data.fee));
  moneyRow('Total Bayar', toRupiah(data.total));

  y += 10;
  dashed(ctx, L, R, y);
  y += 46;

  ctx.font = '700 18px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('Metode', colLabel, y);
  ctx.fillText(data.metode, colMid, y);
  ctx.textAlign = 'right';
  ctx.fillText(data.trx, colRight, y);
  y += 36;

  ctx.textAlign = 'left';
  ctx.fillText('Status', colLabel, y);
  ctx.fillText(data.status, colMid, y);
  y += 36;

  y += 14;
  dashed(ctx, L, R, y);
  y += 56;

  const barX = L + 10;
  const barW = R - L - 20;
  const barH = 120;
  drawBarcode(ctx, barX, y, barW, barH);
  y += barH + 60;

  const ownerTag = sanitize(input.watermark || config.watermark || config.ownerUsername || config.botName);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#111';
  ctx.font = '700 22px monospace';
  ctx.fillText(`Terima kasih sudah melakukan order - ${ownerTag}`, cardX + cardW / 2, y);
  y += 36;
  ctx.fillStyle = '#555';
  ctx.font = '600 18px monospace';
  ctx.fillText('Simpan struk ini sebagai bukti transaksi.', cardX + cardW / 2, y);

  return canvas.toBuffer('image/png');
}

export default {
  getUserAvatarBuffer,
  getUserAvatar,
  createStartNotifCard,
  sendUserStartCard,
  notifyOwnerNewUser,
  notifyOwnerStart,
  generateQrisPremium,
  generateLocalQr,
  createReceipt,
};
