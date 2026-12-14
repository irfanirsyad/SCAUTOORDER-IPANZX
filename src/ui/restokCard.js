/**
 * Notifikasi PRODUK BARU / RESTOK -> otomatis masuk ke channel testimoni + broadcast ke user bot.
 * Mendukung kartu kuning (`blueCard.restokCard`), kartu pink banner, Rich Message, dan fallback foto+caption.
 */
import { createCanvas } from 'canvas';
import axios from 'axios';
import FormData from 'form-data';
import config from '../config/index.js';
import * as blueCard from './blueCard.js';
import { esc } from './ui15.js';
import { em } from './emoji.js';
import * as imgHost from './imgHost.js';
import settingsRepo from '../storage/repositories/settingsRepo.js';
import { loadUsers } from '../storage/repositories/usersRepo.js';
import { isPermanentChannelError } from '../bot/middlewares/errorHandler.js';

const C = {
  d1: '#9d174d',
  d2: '#db2777',
  d3: '#f472b6',
  d4: '#f9a8d4',
  l1: '#fff1f7',
  l2: '#ffe4f0',
  line: '#f9a8d4',
  text: '#4a1030',
  sub: '#9d4a74',
};
const FONT = 'Sans';
const TITLES = {
  baru: 'PRODUK BARU TELAH DITAMBAHKAN',
  restok: 'RESTOK TELAH DITAMBAHKAN',
  panel: 'PANEL BERHASIL DIKIRIM',
};
const BADGES = { baru: 'NEW', restok: 'RESTOK', panel: 'TERKIRIM' };
const ICONS = { baru: '🎀', restok: '🍓', panel: '💻' };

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
  const kind = d.kind === 'restok' || d.kind === 'panel' ? d.kind : 'baru';
  const rows = (Array.isArray(d.rows) ? d.rows : [])
    .filter((r) => r && r[0] != null)
    .slice(0, 10)
    .map(([a, b]) => [clean(a, 30), clean(b, 120)]);
  const tanggal = d.tanggal || w.tanggal;
  const jam = d.jam || w.jam;
  if (!rows.some(([a]) => /^waktu$/i.test(a))) rows.push(['Waktu', `${tanggal} · ${jam} WIB`]);
  return {
    kind,
    rows,
    tanggal,
    jam,
    botName: clean(d.botName || config.botName || 'Auto Order Ipanzx', 30).toUpperCase(),
  };
}

export function createRestokBanner(raw) {
  const d = normalize(raw);
  const W = 1200;
  const ROW = 66;
  const H = 330 + d.rows.length * ROW + 110;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = grad(ctx, 0, 0, 0, H, C.l1, C.l2);
  ctx.fillRect(0, 0, W, H);

  // header pink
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

  fitText(ctx, `TOKO ${d.botName}`, 165, 56, 700, 'bold', 24, '#ffe4f0');
  fitText(ctx, TITLES[d.kind], 165, 112, W - 400, 'bold', 50, '#ffffff');
  fitText(
    ctx,
    d.kind === 'panel'
      ? 'Pesanan panel sudah selesai & dikirim ke pembeli'
      : 'Stok baru sudah masuk, yuk order sekarang!',
    165,
    148,
    W - 400,
    'normal',
    21,
    '#ffe4f0'
  );

  rr(ctx, W - 210, 40, 170, 90, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fill();
  ctx.strokeStyle = C.d4;
  ctx.lineWidth = 2;
  ctx.stroke();
  fitText(ctx, BADGES[d.kind], W - 125, 98, 150, 'bold', 40, '#ffffff', 'center');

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
    fitText(ctx, plain(b, 90), 430, y + 39, 710, 'bold', 26, /^harga|^total/i.test(a) ? C.d2 : C.text);
    y += ROW;
  });

  // footer
  ctx.fillStyle = grad(ctx, 0, 0, W, 0, C.d1, C.d2);
  ctx.fillRect(0, H - 80, W, 80);
  const foot = [
    [d.kind === 'panel' ? 'PANEL AKTIF' : 'READY STOCK', d.kind === 'panel' ? 'Siap dipakai' : 'Produk siap dibeli'],
    ['PROSES CEPAT', 'Langsung otomatis'],
    ['AMAN & TRUSTED', 'Transaksi terjamin'],
  ];
  foot.forEach((f, i) => {
    const cx = 200 + i * 400;
    fitText(ctx, f[0], cx, H - 44, 330, 'bold', 22, '#ffffff', 'center');
    fitText(ctx, f[1], cx, H - 20, 330, 'normal', 16, '#ffe4f0', 'center');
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

export function buildRestokHtml(raw, photoId) {
  const d = normalize(raw);
  const img = photoId ? `<img src="${esc(photoId)}"/>\n` : '';
  const rows = d.rows.map(([a, b]) => `<tr><td><b>${em(a)} ${esc(a)}</b></td><td>${esc(b)}</td></tr>`).join('');
  return `${img}<h2><b>${ICONS[d.kind]} ${TITLES[d.kind]}</b></h2>\n<table bordered striped compact><tr><th>Info</th><th>Detail</th></tr>${rows}</table>`;
}

export function buildRestokBlocks(raw, photoId) {
  const d = normalize(raw);
  const cell = (text, header) => ({ align: 'left', valign: 'middle', ...(header ? { is_header: true } : {}), text });
  const bold = (t) => ({ type: 'bold', text: String(t) });
  const blocks = [];
  if (photoId) blocks.push({ type: 'photo', photo: { type: 'photo', media: String(photoId) } });
  blocks.push({ type: 'paragraph', text: bold(`${ICONS[d.kind]} ${TITLES[d.kind]}`) });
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

export function buildRestokCaption(raw) {
  const d = normalize(raw);
  const lines = d.rows.map(([a, b]) => `${em(a)} <b>${esc(a)}</b> : ${esc(b)}`);
  return `<b>${ICONS[d.kind]} ${TITLES[d.kind]}</b>\n\n<blockquote>${lines.join('\n')}</blockquote>`;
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
 * Kirim ke channel (daftar channel dicoba berurutan). Tidak pernah melempar error.
 */
export async function postRestokToChannel(bot, channels, raw, ownerId) {
  const list = (Array.isArray(channels) ? channels : [channels]).filter(Boolean);
  if (!list.length) return { ok: false, error: 'testimoniChannel di config masih kosong' };
  let lastErr = '';
  try {
    let buf = null;
    try {
      buf = createRestokBanner(raw);
    } catch (e) {
      console.error('[WARN] Gagal membuat kartu restok, kirim teks saja:', e.message);
    }
    const url = `https://t.me/${bot.botInfo?.username || ''}`;
    const keyboard = { inline_keyboard: [[{ text: '🛒 BELI SEKARANG', url }]] };

    const blockedChannels = new Set();

    // ── KARTU KUNING sebagai FOTO biasa: bisa disimpan / diteruskan / di-post ulang ke story.
    try {
      if (blueCard.available()) {
        const nd = normalize(raw);
        const blueBuf = blueCard.restokCard({ kind: nd.kind, rows: nd.rows, botName: nd.botName });
        for (const channel of list) {
          try {
            const sent = await bot.telegram.sendPhoto(
              channel,
              { source: blueBuf },
              {
                caption: buildRestokCaption(raw),
                parse_mode: 'HTML',
                reply_markup: keyboard,
              }
            );
            return { ok: true, channel, messageId: sent?.message_id };
          } catch (e) {
            lastErr = e?.response?.description || e.message;
            if (isPermanentChannelError(e)) {
              blockedChannels.add(channel);
              console.error(`[WARN] Channel ${channel} tidak dapat diakses (${lastErr}) — pastikan bot adalah admin channel.`);
              continue;
            }
            console.error(`[WARN] Kartu biru restok ke ${channel} gagal:`, lastErr);
          }
        }
      }
    } catch (e) {
      console.error('[WARN] Kartu biru restok gagal dibuat, pakai kartu lama:', e.message);
    }

    const activeChannels = list.filter((ch) => !blockedChannels.has(ch));
    if (!activeChannels.length) {
      return { ok: false, error: lastErr || 'channel tidak dapat diakses' };
    }

    let hostedSrc = null;
    let photoId = null;
    if (buf) {
      if (!ownerId || String(ownerId) === String(config.ownerId)) {
        hostedSrc = await imgHost.hostBuffer(buf).catch(() => null);
        photoId = hostedSrc ? imgHost.idOf(hostedSrc) : null;
      }
      if (!photoId && ownerId) {
        try {
          const tmp = await bot.telegram.sendPhoto(ownerId, { source: buf }, { disable_notification: true });
          photoId = tmp?.photo?.[tmp.photo.length - 1]?.file_id || null;
          if (tmp?.message_id) bot.telegram.deleteMessage(ownerId, tmp.message_id).catch(() => {});
          if (photoId) hostedSrc = imgHost.src ? imgHost.src(photoId) : `tg://photo?id=${photoId}`;
        } catch (_) {
          photoId = null;
        }
      }
    }

    const sendRichWithKeyboard = await getSendRichWithKeyboard();
    const send = (m, p) => bot.telegram.callApi(m, p);

    for (const channel of activeChannels) {
      try {
        const html = buildRestokHtml(raw, hostedSrc || photoId);
        if (sendRichWithKeyboard) {
          await sendRichWithKeyboard(send, { chat_id: channel }, html, keyboard);
        } else {
          await send('sendRichMessage', {
            chat_id: channel,
            rich_message: { html },
            reply_markup: keyboard,
          });
        }
        return { ok: true, channel };
      } catch (e) {
        lastErr = e?.response?.description || e.message;
        if (isPermanentChannelError(e)) {
          console.error(`[WARN] Channel ${channel} tidak dapat diakses (${lastErr}) — lewati fallback format.`);
          continue;
        }
        console.error(`[WARN] Rich HTML restok ke ${channel} gagal, coba blocks:`, lastErr);
      }
      if (photoId) {
        try {
          await bot.telegram.callApi('sendRichMessage', {
            chat_id: channel,
            rich_message: { blocks: buildRestokBlocks(raw, photoId) },
            reply_markup: keyboard,
          });
          return { ok: true, channel };
        } catch (e) {
          lastErr = e?.response?.description || e.message;
          if (isPermanentChannelError(e)) {
            console.error(`[WARN] Channel ${channel} tidak dapat diakses (${lastErr}) — lewati fallback format.`);
            continue;
          }
          console.error(`[WARN] Rich restok ke ${channel} gagal, coba foto+caption:`, lastErr);
        }
      }
      try {
        if (buf || photoId) {
          await bot.telegram.sendPhoto(channel, photoId || { source: buf }, {
            caption: buildRestokCaption(raw),
            parse_mode: 'HTML',
            reply_markup: keyboard,
          });
        } else {
          await bot.telegram.sendMessage(channel, buildRestokCaption(raw), {
            parse_mode: 'HTML',
            reply_markup: keyboard,
          });
        }
        return { ok: true, channel };
      } catch (e) {
        lastErr = e?.response?.description || e.message;
        console.error(`[ERROR] Kirim notif restok ke ${channel} gagal:`, lastErr);
      }
    }
  } catch (e) {
    lastErr = e.message;
    console.error('[ERROR] Gagal membuat/kirim notif restok:', e.message);
  }
  return { ok: false, error: lastErr || 'tidak diketahui' };
}

// ── BROADCAST restok ke SEMUA user bot ──
let bcQueue = Promise.resolve();

export function broadcastRestok(bot, userIds, raw) {
  const job = () =>
    doBroadcast(bot, userIds, raw).catch((e) => {
      console.error('[ERROR] broadcast restok:', e.message);
      return { sent: 0, failed: 0, blocked: 0 };
    });
  bcQueue = bcQueue.then(job, job);
  return bcQueue;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function doBroadcast(bot, userIds, raw) {
  const out = { sent: 0, failed: 0, blocked: 0 };
  const rawList = userIds ?? loadUsers();
  const ids = [...new Set((rawList || []).map(String))].filter((x) => /^-?\d+$/.test(x));
  if (!ids.length) return out;
  const nd = normalize(raw);
  const caption = buildRestokCaption(raw);
  const markup = { inline_keyboard: [[{ text: '🛒 ORDER SEKARANG', callback_data: 'back_home' }]] };
  const token = bot.telegram?.token || config.botToken;
  const api = (m) => `https://api.telegram.org/bot${token}/${m}`;
  let fileId = null;
  let buf = null;
  if (blueCard.available()) {
    try {
      buf = blueCard.restokCard({ kind: nd.kind, rows: nd.rows, botName: nd.botName });
    } catch (_) {
      buf = null;
    }
  }

  for (const id of ids) {
    let tries = 0;
    while (tries++ < 3) {
      try {
        let res;
        if (buf || fileId) {
          if (fileId) {
            res = await axios.post(
              api('sendPhoto'),
              { chat_id: id, photo: fileId, caption, parse_mode: 'HTML', reply_markup: markup },
              { timeout: 20000 }
            );
          } else {
            const f = new FormData();
            f.append('chat_id', id);
            f.append('caption', caption);
            f.append('parse_mode', 'HTML');
            f.append('reply_markup', JSON.stringify(markup));
            f.append('photo', buf, { filename: 'restok.png', contentType: 'image/png' });
            res = await axios.post(api('sendPhoto'), f, { headers: f.getHeaders(), timeout: 30000 });
            const ph = res.data?.result?.photo;
            if (ph?.length) fileId = ph[ph.length - 1].file_id;
          }
        } else {
          res = await axios.post(
            api('sendMessage'),
            { chat_id: id, text: caption, parse_mode: 'HTML', reply_markup: markup },
            { timeout: 20000 }
          );
        }
        out.sent++;
        break;
      } catch (e) {
        const code = e?.response?.status;
        const desc = e?.response?.data?.description || e.message;
        if (code === 429) {
          await sleep((e.response.data?.parameters?.retry_after || 5) * 1000 + 500);
          continue;
        }
        if (code === 403 || /blocked|deactivated|chat not found|user is deactivated/i.test(desc)) {
          out.blocked++;
          break;
        }
        out.failed++;
        break;
      }
    }
    await sleep(60);
  }
  console.log(
    `[BROADCAST] Restok ${nd.kind}: terkirim ${out.sent}, diblokir ${out.blocked}, gagal ${out.failed} dari ${ids.length} user`
  );
  return out;
}

/**
 * Helper terpadu untuk notifikasi produk baru / restok sesuai setting `notifProduk` & `broadcastRestok`.
 */
export async function notifRestok(bot, kind, rows, opts = {}) {
  try {
    if (!settingsRepo.get('notifProduk')) return { ok: false, skipped: true };
    const raw = { kind, rows, botName: config.botName };
    const targets = [
      ...new Set(
        [config.testimoniChannel, config.channelName ? `@${String(config.channelName).replace(/^@/, '')}` : '']
          .map((x) => String(x || '').trim())
          .filter(Boolean)
      ),
    ];
    let channelRes = null;
    if (targets.length) {
      channelRes = await postRestokToChannel(bot, targets, raw, config.ownerId);
      if (!channelRes.ok && typeof opts.onChannelFail === 'function') {
        opts.onChannelFail(channelRes.error);
      }
    }
    if (settingsRepo.get('broadcastRestok') !== false) {
      broadcastRestok(bot, loadUsers(), raw).catch((err) =>
        console.error('[ERROR] broadcastRestok:', err.message)
      );
    }
    return channelRes || { ok: true };
  } catch (e) {
    console.error('[ERROR] notifRestok:', e.message);
    return { ok: false, error: e.message };
  }
}

export default {
  broadcastRestok,
  createRestokBanner,
  buildRestokHtml,
  buildRestokBlocks,
  buildRestokCaption,
  postRestokToChannel,
  notifRestok,
};
