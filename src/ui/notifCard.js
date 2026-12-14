/**
 * Notifikasi AUTO ORDER untuk admin -> masuk ke NOTIF CHANNEL (`config.notifChannel`), BUKAN ke private bot.
 * Mendukung kartu canvas banner biru + kartu profil user (/start) + Rich Message tabel + fallback foto+caption.
 */
import { createCanvas, loadImage } from 'canvas';
import config from '../config/index.js';
import { esc } from './ui15.js';
import { em, pe } from './emoji.js';
import * as imgHost from './imgHost.js';
import settingsRepo from '../storage/repositories/settingsRepo.js';
import { isPermanentChannelError } from '../bot/middlewares/errorHandler.js';

const C = {
  d1: '#061a4a',
  d2: '#0b3d91',
  d3: '#1976f2',
  d4: '#74b4ff',
  l1: '#f3f8ff',
  l2: '#e3efff',
  line: '#b9d6ff',
  text: '#0a1f4d',
  sub: '#4a6aa8',
};
const FONT = 'Sans';

const KINDS = {
  bayar: {
    title: `PEMBAYARAN ${String(config.scriptName || config.botName || 'AUTO ORDER').toUpperCase()} BERHASIL`,
    badge: 'LUNAS',
    sub: 'Pembayaran QRIS masuk, order diproses otomatis',
    icon: '💰',
  },
  selesai: {
    title: `TRANSAKSI ${String(config.scriptName || config.botName || 'AUTO ORDER').toUpperCase()} SELESAI`,
    badge: 'SELESAI',
    sub: 'Produk sudah dikirim / ditambahkan ke user',
    icon: '📦',
  },
  deposit: {
    title: 'DEPOSIT SALDO BERHASIL',
    badge: 'DEPOSIT',
    sub: 'Saldo user bertambah otomatis',
    icon: '💳',
  },
  error: {
    title: `ERROR ${String(config.scriptName || config.botName || 'AUTO ORDER').toUpperCase()}`,
    badge: 'ERROR',
    sub: 'Ada kendala pada proses order, cek segera!',
    icon: '🚨',
  },
  user: {
    title: 'USER BARU TERDETEKSI',
    badge: 'USER',
    sub: 'Ada user baru yang membuka bot',
    icon: '👤',
  },
};

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function grad(ctx, x0, y0, x1, y1, a, b) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  return g;
}

function fitText(ctx, text, x, y, maxW, weight, size, color, align = 'left', minSize = 11) {
  let s = size;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  do {
    ctx.font = `${weight} ${s}px ${FONT}`;
    s -= 1;
  } while (ctx.measureText(text).width > maxW && s >= minSize);
  let t = String(text);
  if (ctx.measureText(t).width > maxW) {
    while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
    t += '…';
  }
  ctx.fillText(t, x, y);
}

function clean(s, max = 80) {
  return (
    String(s ?? '-')
      .replace(/[\u0000-\u001f<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max) || '-'
  );
}

function plain(s, max = 80) {
  return (
    clean(s, max * 2)
      .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max) || '-'
  );
}

function nowWib() {
  const now = new Date();
  return {
    tanggal: now.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' }),
    jam: now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }).replace(/:/g, '.'),
  };
}

function normalize(d = {}) {
  const w = nowWib();
  const kind = KINDS[d.kind] ? d.kind : 'bayar';
  const rows = (Array.isArray(d.rows) ? d.rows : [])
    .filter((r) => r && r[0] != null)
    .slice(0, 10)
    .map(([a, b]) => [clean(a, 30), clean(b, 120)]);
  const tanggal = d.tanggal || w.tanggal;
  const jam = d.jam || w.jam;
  if (!rows.some(([a]) => /^waktu$/i.test(a))) rows.push(['Waktu', `${tanggal} · ${jam} WIB`]);
  return {
    kind,
    meta: KINDS[kind],
    rows,
    tanggal,
    jam,
    botName: clean(d.botName || config.botName || 'Auto Order Ipanzx', 30).toUpperCase(),
  };
}

export function createNotifBanner(raw) {
  const d = normalize(raw);
  const W = 1200;
  const ROW = 66;
  const H = 330 + d.rows.length * ROW + 110;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = grad(ctx, 0, 0, 0, H, C.l1, C.l2);
  ctx.fillRect(0, 0, W, H);

  // header biru
  ctx.fillStyle = grad(ctx, 0, 0, W, 0, C.d1, C.d2);
  ctx.fillRect(0, 0, W, 170);
  ctx.fillStyle = C.d3;
  ctx.fillRect(0, 170, W, 6);

  ctx.beginPath();
  ctx.arc(90, 85, 52, 0, Math.PI * 2);
  ctx.fillStyle = C.d4;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(90, 85, 44, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  fitText(ctx, d.botName.charAt(0) || 'R', 90, 104, 60, 'bold', 56, C.d2, 'center');

  fitText(ctx, `NOTIF ADMIN · ${d.botName}`, 165, 56, 700, 'bold', 24, '#cfe6ff');
  fitText(ctx, d.meta.title, 165, 112, W - 400, 'bold', 46, '#ffffff');
  fitText(ctx, d.meta.sub, 165, 148, W - 400, 'normal', 21, '#cfe6ff');

  rr(ctx, W - 210, 40, 170, 90, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fill();
  ctx.strokeStyle = C.d4;
  ctx.lineWidth = 2;
  ctx.stroke();
  fitText(ctx, d.meta.badge, W - 125, 98, 150, 'bold', 36, '#ffffff', 'center');

  // tabel detail
  const top = 206;
  rr(ctx, 40, top, W - 80, 52, 14);
  ctx.fillStyle = grad(ctx, 40, 0, W - 40, 0, C.d1, C.d2);
  ctx.fill();
  fitText(ctx, 'INFO', 70, top + 35, 300, 'bold', 20, '#ffffff');
  fitText(ctx, 'DETAIL', 430, top + 35, 700, 'bold', 20, '#ffffff');

  let y = top + 60;
  d.rows.forEach(([a, b], i) => {
    rr(ctx, 40, y, W - 80, ROW - 8, 12);
    ctx.fillStyle = i % 2 ? C.l2 : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    fitText(ctx, plain(a, 30).toUpperCase(), 70, y + 38, 330, 'bold', 21, C.sub);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(410, y + 10);
    ctx.lineTo(410, y + ROW - 18);
    ctx.stroke();
    fitText(
      ctx,
      plain(b, 90),
      430,
      y + 39,
      710,
      'bold',
      26,
      /^harga|^total|^amount|^jumlah/i.test(a) ? C.d2 : C.text
    );
    y += ROW;
  });

  // footer
  ctx.fillStyle = grad(ctx, 0, 0, W, 0, C.d1, C.d2);
  ctx.fillRect(0, H - 80, W, 80);
  const foot = [
    [String(config.scriptName || config.botName || 'AUTO ORDER').toUpperCase(), 'Dipantau otomatis'],
    ['NOTIF REALTIME', 'Langsung ke channel'],
    ['ADMIN ONLY', 'Khusus catatan admin'],
  ];
  foot.forEach((f, i) => {
    const cx = 200 + i * 400;
    fitText(ctx, f[0], cx, H - 44, 330, 'bold', 22, '#ffffff', 'center');
    fitText(ctx, f[1], cx, H - 20, 330, 'normal', 16, '#cfe6ff', 'center');
    if (i > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(i * 400, H - 66);
      ctx.lineTo(i * 400, H - 14);
      ctx.stroke();
    }
  });

  return canvas.toBuffer('image/png');
}

/**
 * Kartu profil user (notif start): foto profil + nama + @username + member ke-N + status + detail.
 */
export async function createUserBanner(raw) {
  const d = normalize(raw);
  const p = raw.profile || {};
  const W = 1200;
  const ROW = 62;
  const rows = d.rows.slice(0, 8);
  const H = 700 + rows.length * ROW + 120;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = grad(ctx, 0, 0, 0, H, C.l1, C.l2);
  ctx.fillRect(0, 0, W, H);

  // header
  ctx.fillStyle = grad(ctx, 0, 0, W, 0, C.d1, C.d2);
  ctx.fillRect(0, 0, W, 150);
  ctx.fillStyle = C.d3;
  ctx.fillRect(0, 150, W, 6);
  fitText(ctx, `NOTIF ADMIN · ${d.botName}`, 50, 58, 700, 'bold', 24, '#cfe6ff');
  fitText(ctx, p.isNew ? 'USER BARU TERDETEKSI' : 'USER START BOT', 50, 112, W - 330, 'bold', 50, '#ffffff');
  rr(ctx, W - 270, 36, 230, 80, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fill();
  ctx.strokeStyle = C.d4;
  ctx.lineWidth = 2;
  ctx.stroke();
  fitText(ctx, p.isNew ? 'BARU' : 'START', W - 155, 90, 200, 'bold', 40, '#ffffff', 'center');

  // blok profil
  rr(ctx, 40, 180, W - 80, 250, 24);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  const cx = 170;
  const cy = 305;
  const R = 92;
  ctx.beginPath();
  ctx.arc(cx, cy, R + 10, 0, Math.PI * 2);
  ctx.fillStyle = grad(ctx, cx - R, cy - R, cx + R, cy + R, C.d2, C.d4);
  ctx.fill();
  let drawn = false;
  if (p.avatar) {
    try {
      const img = await loadImage(p.avatar);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      const s = Math.max((R * 2) / img.width, (R * 2) / img.height);
      ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s);
      ctx.restore();
      drawn = true;
    } catch (_) {
      drawn = false;
    }
  }
  if (!drawn) {
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = C.d2;
    ctx.fill();
    fitText(
      ctx,
      (plain(p.name || 'U', 2).charAt(0) || 'U').toUpperCase(),
      cx,
      cy + 34,
      120,
      'bold',
      100,
      '#ffffff',
      'center'
    );
  }
  fitText(ctx, plain(p.name || '-', 40), 310, 275, W - 380, 'bold', 54, C.text);
  fitText(ctx, plain(p.username || '-', 40), 310, 325, W - 380, 'normal', 34, C.sub);
  rr(ctx, 310, 354, 420, 50, 25);
  ctx.fillStyle = C.d2;
  ctx.fill();
  fitText(ctx, plain(p.status || '-', 30).toUpperCase(), 520, 389, 390, 'bold', 24, '#ffffff', 'center');

  // tiga kotak statistik
  const tiles = [
    ['MEMBER KE', `#${Number(p.memberNo || 0)}`],
    ['TOTAL MEMBER', String(Number(p.totalUsers || 0))],
    ['TOTAL START', `${Number(p.startCount || 0)}x`],
  ];
  tiles.forEach(([a, b], i) => {
    const x = 40 + i * 394;
    const w = 372;
    rr(ctx, x, 455, w, 150, 22);
    ctx.fillStyle = grad(ctx, x, 455, x + w, 605, C.d1, C.d2);
    ctx.fill();
    fitText(ctx, a, x + w / 2, 500, w - 40, 'bold', 22, '#cfe6ff', 'center');
    fitText(ctx, b, x + w / 2, 570, w - 40, 'bold', 64, '#ffffff', 'center', 28);
  });

  // tabel detail
  const top = 630;
  rr(ctx, 40, top, W - 80, 52, 14);
  ctx.fillStyle = grad(ctx, 40, 0, W - 40, 0, C.d1, C.d2);
  ctx.fill();
  fitText(ctx, 'INFO', 70, top + 35, 300, 'bold', 20, '#ffffff');
  fitText(ctx, 'DETAIL', 430, top + 35, 700, 'bold', 20, '#ffffff');
  let y = top + 60;
  rows.forEach(([a, b], i) => {
    rr(ctx, 40, y, W - 80, ROW - 8, 12);
    ctx.fillStyle = i % 2 ? C.l2 : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    fitText(ctx, plain(a, 30).toUpperCase(), 70, y + 36, 330, 'bold', 21, C.sub);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(410, y + 10);
    ctx.lineTo(410, y + ROW - 18);
    ctx.stroke();
    fitText(ctx, plain(b, 90), 430, y + 37, 710, 'bold', 25, C.text);
    y += ROW;
  });

  // footer
  ctx.fillStyle = grad(ctx, 0, 0, W, 0, C.d1, C.d2);
  ctx.fillRect(0, H - 80, W, 80);
  const foot = [
    [String(config.scriptName || config.botName || 'AUTO ORDER').toUpperCase(), 'Dipantau otomatis'],
    ['NOTIF REALTIME', 'Langsung ke channel'],
    ['ADMIN ONLY', 'Khusus catatan admin'],
  ];
  foot.forEach((f, i) => {
    const fx = 200 + i * 400;
    fitText(ctx, f[0], fx, H - 44, 330, 'bold', 22, '#ffffff', 'center');
    fitText(ctx, f[1], fx, H - 20, 330, 'normal', 16, '#cfe6ff', 'center');
  });
  return canvas.toBuffer('image/png');
}

export function buildNotifHtml(raw, photoId) {
  const d = normalize(raw);
  const img = photoId ? `<img src="${esc(photoId)}"/>\n` : '';
  const rows = d.rows.map(([a, b]) => `<tr><td><b>${em(a)} ${esc(a)}</b></td><td>${esc(b)}</td></tr>`).join('');
  return `${img}<h2><b>${d.meta.icon} ${d.meta.title}</b></h2>\n<table bordered striped compact><tr><th>Info</th><th>Detail</th></tr>${rows}</table>`;
}

const USER_EMOJI = [
  [/^nama/i, '👤'],
  [/user id|^id$/i, '🆔'],
  [/username/i, '🔖'],
  [/bahasa/i, '🌐'],
  [/premium/i, '💎'],
  [/pertama/i, '📅'],
  [/terakhir/i, '🕒'],
  [/status/i, '✅'],
  [/waktu/i, '🕒'],
  [/member ke/i, '🏆'],
  [/total member/i, '👥'],
  [/total start/i, '🔎'],
];

function userEmoji(label) {
  for (const [re, e] of USER_EMOJI) if (re.test(label)) return pe(e);
  return pe('⭐');
}

export function buildUserRichHtml(raw, imgSrc) {
  const d = normalize(raw);
  const p = raw.profile || {};
  const rows = [];
  if (p.name) rows.push(['Nama', p.name]);
  d.rows.forEach(([a, b]) => rows.push([a, b]));
  if (p.memberNo) rows.push(['Member Ke', `#${Number(p.memberNo)}`]);
  if (p.totalUsers) rows.push(['Total Member', String(Number(p.totalUsers))]);
  if (p.startCount) rows.push(['Total Start', `${Number(p.startCount)}x`]);
  const body = rows.map(([a, b]) => `<tr><td>${userEmoji(a)} <b>${esc(a)}</b></td><td>${esc(b)}</td></tr>`).join('');
  const title = p.isNew ? 'USER BARU TERDETEKSI' : 'USER START BOT';
  return (
    (imgSrc ? `<img src="${esc(imgSrc)}"/>\n` : '') +
    `<h2>${pe(p.isNew ? '🎉' : '👋')} <b>${title}</b></h2>\n` +
    `<table bordered striped compact><tr><th>Info</th><th>Detail</th></tr>${body}</table>`
  );
}

export function buildNotifBlocks(raw, photoId) {
  const d = normalize(raw);
  const cell = (text, header) => ({ align: 'left', valign: 'middle', ...(header ? { is_header: true } : {}), text });
  const bold = (t) => ({ type: 'bold', text: String(t) });
  const blocks = [];
  if (photoId) blocks.push({ type: 'photo', photo: { type: 'photo', media: String(photoId) } });
  blocks.push({ type: 'paragraph', text: bold(`${d.meta.icon} ${d.meta.title}`) });
  blocks.push({
    type: 'table',
    is_bordered: true,
    is_striped: true,
    cells: [
      [cell(bold('Info'), true), cell(bold('Detail'), true)],
      ...d.rows.map(([a, b]) => [cell(bold(`${em(a)} ${a}`)), cell(b)]),
    ],
  });
  return blocks;
}

export function buildNotifCaption(raw) {
  const d = normalize(raw);
  const lines = d.rows.map(([a, b]) => `${em(a)} <b>${esc(a)}</b> : ${esc(b)}`);
  return `<blockquote><b>${d.meta.icon} ${d.meta.title}</b>\n\n${lines.join('\n')}</blockquote>`;
}

async function getSendRichWithKeyboard() {
  try {
    const rb = await import('./richButtons.js');
    return rb.sendRichWithKeyboard || rb.default?.sendRichWithKeyboard || null;
  } catch (_) {
    return null;
  }
}

/**
 * Kirim ke notif channel (daftar channel dicoba berurutan). Tidak pernah melempar error.
 */
export async function postNotifToChannel(bot, channels, raw) {
  const list = (Array.isArray(channels) ? channels : [channels]).filter(Boolean);
  if (!list.length) return { ok: false, error: 'notifChannel di config belum disetel' };
  let lastErr = '';
  try {
    let buf = null;
    try {
      buf = raw.kind === 'user' && raw.profile ? await createUserBanner(raw) : createNotifBanner(raw);
    } catch (e) {
      console.error('[WARN] Gagal membuat kartu notif, kirim teks saja:', e.message);
    }

    const sendRichWithKeyboard = await getSendRichWithKeyboard();
    const send = (m, p) => bot.telegram.callApi(m, p);

    for (const channel of list) {
      if (raw.kind === 'user') {
        let src = null;
        try {
          src = buf ? await imgHost.hostBuffer(buf) : null;
        } catch (_) {
          src = null;
        }
        try {
          await send('sendRichMessage', {
            chat_id: channel,
            rich_message: { html: buildUserRichHtml(raw, src) },
          });
          return { ok: true, channel };
        } catch (e) {
          lastErr = e?.response?.description || e.message;
          if (isPermanentChannelError(e)) {
            console.error(`[WARN] Channel ${channel} tidak dapat diakses (${lastErr}) — lewati fallback format.`);
            continue;
          }
          console.error(`[WARN] Rich tabel notif start ke ${channel} gagal (1 pesan):`, lastErr);
        }
        try {
          if (buf) await bot.telegram.sendPhoto(channel, { source: buf }, { disable_notification: true });
          await send('sendRichMessage', {
            chat_id: channel,
            rich_message: { html: buildUserRichHtml(raw, null) },
          });
          return { ok: true, channel };
        } catch (e) {
          lastErr = e?.response?.description || e.message;
          if (isPermanentChannelError(e)) {
            console.error(`[WARN] Channel ${channel} tidak dapat diakses (${lastErr}) — lewati fallback format.`);
            continue;
          }
          console.error(`[WARN] Rich tabel notif start ke ${channel} gagal (foto + tabel):`, lastErr);
        }
      }

      try {
        if (buf) {
          await bot.telegram.sendPhoto(channel, { source: buf }, { caption: buildNotifCaption(raw), parse_mode: 'HTML' });
        } else {
          await bot.telegram.sendMessage(channel, buildNotifCaption(raw), { parse_mode: 'HTML' });
        }
        return { ok: true, channel };
      } catch (e) {
        lastErr = e?.response?.description || e.message;
        if (isPermanentChannelError(e)) {
          console.error(`[WARN] Channel ${channel} tidak dapat diakses (${lastErr}) — pastikan bot adalah admin channel.`);
          continue;
        }
        console.error(`[WARN] Foto+caption notif ke ${channel} gagal, coba rich:`, lastErr);
      }

      try {
        if (sendRichWithKeyboard) {
          await sendRichWithKeyboard(send, { chat_id: channel }, buildNotifHtml(raw, null), null);
        } else {
          await send('sendRichMessage', { chat_id: channel, rich_message: { html: buildNotifHtml(raw, null) } });
        }
        return { ok: true, channel };
      } catch (e) {
        lastErr = e?.response?.description || e.message;
        console.error(`[WARN] Rich HTML notif ke ${channel} gagal:`, lastErr);
      }
    }
  } catch (e) {
    lastErr = e.message;
    console.error('[ERROR] Gagal membuat/kirim notif:', e.message);
  }
  return { ok: false, error: lastErr || 'tidak diketahui' };
}

/**
 * Helper terpadu untuk mengirim notif admin ke `config.notifChannel` dengan cek setting `notifStart`.
 */
export async function notifAdmin(bot, kind, rows, profile) {
  try {
    if (kind === 'user' && !settingsRepo.get('notifStart')) return { ok: false, skipped: true };
    const ch = String(config.notifChannel || '').trim();
    if (!ch) {
      console.warn('[WARN] config.notifChannel kosong, notif admin tidak dikirim');
      return { ok: false, error: 'config.notifChannel kosong' };
    }
    const res = await postNotifToChannel(bot, [ch], { kind, rows, botName: config.botName, profile });
    if (res.ok) console.log(`[SUCCESS] Notif admin (${kind}) dikirim ke ${res.channel}`);
    else console.error(`[ERROR] Notif admin gagal ke ${ch}: ${res.error}`);
    return res;
  } catch (e) {
    console.error('[ERROR] notifAdmin:', e.message);
    return { ok: false, error: e.message };
  }
}

export default {
  buildUserRichHtml,
  createUserBanner,
  createNotifBanner,
  buildNotifHtml,
  buildNotifBlocks,
  buildNotifCaption,
  postNotifToChannel,
  notifAdmin,
};
