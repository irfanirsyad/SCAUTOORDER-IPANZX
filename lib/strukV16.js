'use strict';
// ═══════════════════════════════════════════════════════════════════════
//  STRUK TRANSAKSI — kartu foto (gaya struk link/e-receipt, detail lengkap, hiasan anime)
//  + Rich Message tabel dengan emoji premium.
//  Dikirim OTOMATIS ke: OWNER (+ salinan pembeli). Owner memilih: Broadcast / Repost Channel / Bagikan.
//  Tidak ada tulisan versi script di struk.
// ═══════════════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');
const config = require('../config');
const U = require('./ui15');
const { pe } = require('./pe');
const imgHost = require('./imgHost');
const { toRupiah } = require('./payment');

let canvasLib = null;
try { canvasLib = require('canvas'); } catch (_) { canvasLib = null; }

const DB_FILE = path.join(__dirname, '..', 'database', 'struk.json');
const KEEP = 300;

// ── data ──────────────────────────────────────────────────────────────
const clean = (s, max = 60) => String(s ?? '-').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || '-';
function wib(ts) {
  const d = new Date(ts || Date.now());
  const tanggal = d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'numeric', year: 'numeric' });
  const jam = d.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/:/g, '.');
  return { tanggal, jam };
}
function owners() {
  return [...new Set([config.ownerId, ...(Array.isArray(config.ownerIds) ? config.ownerIds : [])].map((x) => String(x || '').trim()).filter(Boolean))];
}
function channels() {
  const list = [config.testimoniChannel, config.channelName ? '@' + String(config.channelName).replace(/^@/, '') : ''];
  return [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))];
}

// Normalisasi data struk. in: { trx, userId, name, username, itemName, tipe, details[], qty, nominal, kodeUnik, total, metode, ts }
function buildData(i = {}) {
  const t = wib(i.ts);
  const nominal = Number(i.nominal || i.total || 0);
  const kode = Number(i.kodeUnik || 0);
  return {
    trx: String(i.trx || 'TRX-' + String(Date.now()).slice(-8)),
    status: 'SELESAI',
    tanggal: i.tanggal || t.tanggal, jam: i.jam || t.jam,
    userId: String(i.userId || '-'),
    name: clean(i.name, 40),
    username: i.username ? (String(i.username).startsWith('@') ? clean(i.username, 40) : clean(i.username, 40)) : '-',
    itemName: clean(i.itemName, 60),
    tipe: clean(i.tipe || 'Produk Digital', 40),
    details: (Array.isArray(i.details) ? i.details : []).filter((x) => x && x.label && x.value != null && String(x.value).trim() !== '')
      .slice(0, 8).map((x) => ({ label: clean(x.label, 24), value: clean(x.value, 44) })),
    qty: Number(i.qty) > 0 ? Number(i.qty) : 1,
    nominal, kodeUnik: kode, total: Number(i.total || nominal + kode),
    metode: clean(i.metode || 'QRIS', 24).toUpperCase(),
    storeName: clean(config.botName || 'AUTO ORDER RARA', 30).toUpperCase(),
    ownerUser: config.ownerUser || '@ispanzxiorzy',
    ts: i.ts || Date.now(),
  };
}

// ── kartu foto ────────────────────────────────────────────────────────
const FONT = 'Sans';
const C = { grad: ['#ec4899', '#8b5cf6', '#4f46e5'], accent: '#7c3aed', text: '#1b1530', sub: '#6b7280', ok: '#16a34a', okBg: '#dcfce7', line: '#d9d4ea', bg: '#efeaff' };
const imgCache = new Map();
async function img(file) {
  if (!file) return null;
  const p = path.resolve(file);
  if (imgCache.has(p)) return imgCache.get(p);
  let im = null;
  try { if (fs.existsSync(p)) im = await canvasLib.loadImage(p); } catch (_) { im = null; }
  imgCache.set(p, im);
  return im;
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(ctx, t, x, y, o = {}) {
  const { size = 28, weight = 'bold', style = 'italic', color = C.text, align = 'left', max = 0 } = o;
  let s = size, str = String(t);
  ctx.textAlign = align; ctx.fillStyle = color;
  do { ctx.font = `${style} ${weight} ${s}px ${FONT}`; s -= 1; } while (max && ctx.measureText(str).width > max && s >= 14);
  if (max && ctx.measureText(str).width > max) {
    while (str.length > 1 && ctx.measureText(str + '…').width > max) str = str.slice(0, -1);
    str += '…';
  }
  ctx.fillText(str, x, y);
}
function cover(ctx, im, x, y, w, h) {
  const r = Math.max(w / im.width, h / im.height);
  const sw = w / r, sh = h / r;
  ctx.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, x, y, w, h);
}
function barcode(ctx, str, x, y, w, h) {
  let seed = 7;
  for (const ch of String(str)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  ctx.fillStyle = '#111111';
  let cx = x, bar = true;
  while (cx < x + w) {
    const bw = 2 + Math.floor(rnd() * 5);
    if (bar && cx + bw <= x + w) {
      const tall = rnd() > 0.82;
      ctx.fillRect(cx, y + (tall ? 0 : h * 0.1), bw, tall ? h : h * 0.8);
    }
    cx += bw; bar = !bar;
  }
}

function layout(d) {
  const rowsTop = 4, rowsBuyer = 3, rowsItem = 2, rowsDetail = 1 + d.details.length;
  const rowsTrx = 2 + (d.kodeUnik > 0 ? 1 : 0) + 1;
  const R = 44;
  const secH = (n) => 56 + n * R + 24;
  return { R, secH, H: 330 + 30 + rowsTop * R + secH(rowsBuyer) + secH(rowsItem) + secH(rowsDetail) + secH(rowsTrx) + 150 + 110 + 430 };
}


// Banner struk 16:9 untuk ditempel di ATAS tabel (Rich Message menolak foto struk penuh yang sangat tinggi:
// RICH_MESSAGE_PHOTO_URL_INVALID). Detail lengkapnya ada di tabel di bawah foto ini.
async function renderBanner(d) {
  if (!canvasLib) throw new Error('modul canvas tidak ada');
  const { createCanvas } = canvasLib;
  const W = 1280, H = 720;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, C.grad[0]); g.addColorStop(0.55, C.grad[1]); g.addColorStop(1, C.grad[2]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const strip = await img(config.assets && config.assets.strukStrip);
  if (strip) { ctx.globalAlpha = 0.28; cover(ctx, strip, 0, 0, W, H); ctx.globalAlpha = 1; }
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(480, 0); ctx.lineTo(700, 0); ctx.lineTo(220, H); ctx.closePath(); ctx.fill();
  const cx = W / 2;
  text(ctx, d.storeName, cx, 190, { size: 84, color: '#ffffff', align: 'center', max: 1000 });
  text(ctx, 'STRUK TRANSAKSI ' + String(d.tipe || '').toUpperCase(), cx, 255, { size: 34, color: '#ffffff', align: 'center', max: 1000 });
  rr(ctx, cx - 110, 290, 220, 70, 35);
  ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
  text(ctx, d.status, cx, 338, { size: 36, color: '#ffffff', align: 'center' });
  text(ctx, d.trx, cx, 470, { size: 44, color: '#ffffff', align: 'center', max: 1000 });
  text(ctx, toRupiah(d.total), cx, 560, { size: 78, color: '#ffffff', align: 'center', max: 1000 });
  text(ctx, `${d.tanggal} • ${d.jam} WIB`, cx, 640, { size: 30, color: '#ffffff', align: 'center', weight: 'normal', max: 1000 });
  return canvas.toBuffer('image/jpeg', { quality: 0.9 });
}

async function renderCard(d) {
  if (!canvasLib) throw new Error('modul canvas tidak ada');
  const { createCanvas } = canvasLib;
  const W = 1000, M = 0, CW = W - M * 2, PAD = 56;      // M = 0 -> struk memenuhi seluruh foto (tanpa tepi putih)
  const L = layout(d), H = L.H - 84;                    // -84 = margin atas+bawah (2 x 42) yang dihapus
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // latar
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);

  // header gradient + hiasan anime
  ctx.save();
  ctx.beginPath(); ctx.rect(M, M, CW, 330); ctx.clip();
  const g = ctx.createLinearGradient(M, M, M + CW, M + 330);
  g.addColorStop(0, C.grad[0]); g.addColorStop(0.55, C.grad[1]); g.addColorStop(1, C.grad[2]);
  ctx.fillStyle = g; ctx.fillRect(M, M, CW, 330);
  const strip = await img(config.assets && config.assets.strukStrip);
  if (strip) { ctx.globalAlpha = 0.28; cover(ctx, strip, M, M, CW, 330); ctx.globalAlpha = 1; }
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath(); ctx.moveTo(M, M + 330); ctx.lineTo(M + 380, M); ctx.lineTo(M + 560, M); ctx.lineTo(M + 120, M + 330); ctx.closePath(); ctx.fill();
  ctx.restore();

  // logo + nama toko
  const cx = W / 2;
  const nameW = Math.min(560, d.storeName.length * 34);
  const lx = cx - nameW / 2 - 62;
  ctx.beginPath(); ctx.arc(lx, M + 100, 40, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.stroke();
  text(ctx, d.storeName.charAt(0) || 'R', lx, M + 118, { size: 50, color: '#ffffff', align: 'center' });
  text(ctx, d.storeName, cx + 34, M + 118, { size: 60, color: '#ffffff', align: 'center', max: 600 });
  text(ctx, 'STRUK TRANSAKSI ' + d.tipe.toUpperCase(), cx, M + 178, { size: 26, color: '#ffffff', align: 'center', max: 820 });
  rr(ctx, cx - 82, M + 210, 164, 56, 28);
  ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
  text(ctx, d.status, cx, M + 248, { size: 28, color: '#ffffff', align: 'center' });

  // isi
  const xL = M + PAD, xR = M + CW - PAD;
  let y = M + 330 + 30;
  const R = L.R;
  const dash = () => {
    ctx.save(); ctx.setLineDash([9, 9]); ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(xL, y); ctx.lineTo(xR, y); ctx.stroke(); ctx.restore();
  };
  const row = (label, value, o = {}) => {
    text(ctx, label, xL, y + 30, { size: 25, color: o.labelColor || C.text, max: 330 });
    text(ctx, value, xR, y + 30, { size: 25, color: o.color || C.text, align: 'right', max: 560 });
    y += R;
  };
  const kv = (label, value, o = {}) => {   // label abu di kiri, nilai di kolom tengah (gaya "• Nama   isi")
    text(ctx, '• ' + label, xL, y + 30, { size: 24, color: C.sub, max: 260 });
    text(ctx, value, xL + 290, y + 30, { size: 24, color: o.color || C.text, max: xR - xL - 290 });
    y += R;
  };
  const section = (title) => {
    dash(); y += 38;
    text(ctx, title, xL, y + 8, { size: 27, color: C.accent });
    y += 28;
  };

  row('NO TRX', d.trx);
  row('STATUS', d.status, { color: C.ok });
  row('TANGGAL', d.tanggal);
  row('JAM', d.jam);

  section('INFORMASI PEMBELI');
  kv('Nama', d.name);
  kv('Username', d.username, { color: C.accent });
  kv('User ID', d.userId, { color: C.accent });

  section('ITEM');
  kv('Nama', d.itemName);
  kv('Jumlah', String(d.qty));

  section('DETAIL PRODUK');
  kv('Tipe', d.tipe);
  for (const x of d.details) kv(x.label, x.value);

  section('INFORMASI TRANSAKSI');
  row('• Nominal', toRupiah(d.nominal));
  if (d.kodeUnik > 0) row('• Kode Unik', String(d.kodeUnik));
  row('• Metode', d.metode);
  row('• Status Bayar', 'LUNAS', { color: C.ok });

  // total bayar
  y += 12;
  rr(ctx, xL, y, xR - xL, 92, 22); ctx.fillStyle = C.okBg; ctx.fill();
  text(ctx, 'Total Bayar', xL + 28, y + 58, { size: 30, color: C.text });
  text(ctx, toRupiah(d.total), xR - 28, y + 62, { size: 46, color: C.ok, align: 'right', max: 460 });
  y += 92 + 36;

  // barcode
  dash(); y += 40;
  barcode(ctx, d.trx, xL, y, xR - xL, 110);
  y += 110 + 40;
  text(ctx, d.trx, cx, y, { size: 24, color: C.sub, align: 'center' });
  y += 56;
  text(ctx, `Terima kasih sudah melakukan order - ${d.ownerUser}`, cx, y, { size: 27, color: C.text, align: 'center', max: xR - xL });
  y += 38;
  text(ctx, 'Simpan struk ini sebagai bukti transaksi.', cx, y, { size: 23, color: C.sub, align: 'center' });
  y += 36;

  // hiasan anime bawah
  const bg = await img(config.assets && config.assets.strukBg);
  const bh = Math.max(120, H - y);            // gambar bawah full: dari tepi kiri sampai kanan & mentok bawah
  if (bg) {
    ctx.save();
    ctx.beginPath(); ctx.rect(0, y, W, bh); ctx.clip();
    cover(ctx, bg, 0, y, W, bh);
    const fade = ctx.createLinearGradient(0, y, 0, y + bh);
    fade.addColorStop(0, 'rgba(255,255,255,0.55)'); fade.addColorStop(1, 'rgba(124,58,237,0.25)');
    ctx.fillStyle = fade; ctx.fillRect(0, y, W, bh);
    ctx.restore();
  }
  return canvas.toBuffer('image/png');
}

// ── Rich Message (tabel + emoji premium) ──────────────────────────────
function rows(d) {
  // Ringkas supaya struk tidak kepanjangan: tanggal+jam digabung, pembeli+username digabung, Tipe/Nominal dibuang bila sama.
  const r = [
    [pe('🧾') + ' No. TRX', `<code>${U.esc(d.trx)}</code>`],
    [pe('✅') + ' Status', '<b>SELESAI</b>'],
    [pe('📅') + ' Waktu', `${U.esc(d.tanggal)} • ${U.esc(d.jam)} WIB`],
    [pe('👤') + ' Pembeli', `<b>${U.esc(d.name)}</b> ${U.esc(d.username)}`],
    [pe('🆔') + ' User ID', `<code>${U.esc(d.userId)}</code>`],
    [pe('🛍') + ' Item', `<b>${U.esc(d.itemName)}</b> ×${d.qty}`],
  ];
  for (const x of d.details) r.push([pe('📝') + ' ' + U.esc(x.label), U.esc(x.value)]);
  if (d.kodeUnik > 0) { r.push([pe('💰') + ' Nominal', U.esc(toRupiah(d.nominal))]); r.push([pe('🔐') + ' Kode Unik', String(d.kodeUnik)]); }
  r.push([pe('💸') + ' Total Bayar', `<b>${U.esc(toRupiah(d.total))}</b>`]);
  r.push([pe('💳') + ' Metode', U.esc(d.metode)]);
  return r;
}
function richHtml(d, photoSrc, kind) {
  const img = photoSrc ? `<img src="${U.escAttr(photoSrc)}"/>\n` : '';
  const foot = kind === 'buyer'
    ? `${pe('🌸')} Terima kasih sudah order! Tekan lama foto struk → <b>Bagikan</b> → <b>Cerita</b> untuk posting ke story kamu. ${pe('🎉')}`
    : `${pe('🌸')} Terima kasih sudah order. ${pe('🧾')} Simpan struk ini sebagai bukti transaksi. ${pe('🎉')}`;
  return img + U.rmJudul(pe('🧾'), U.mb('STRUK TRANSAKSI'))
    + '\n' + `<table bordered striped compact><tr><th>Info</th><th>Detail</th></tr>${rows(d).map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table>`
    + '\n' + U.rmCatatan(foot);
}
function caption(d) {
  // Caption foto = SATU lipatan (blockquote expandable) berjudul "STRUK TRANSAKSI SELESAI"; lebar = lebar foto.
  // Karena ada di caption, lebarnya otomatis sama dengan lebar foto. Emoji premium via <tg-emoji>.
  // Batas caption Telegram 1024 karakter -> baris "detail produk" dibuang dulu bila kepanjangan (rincian lengkap tetap ada di foto).
  const strip = (h) => h.replace(/<tg-emoji[^>]*>[^<]*<\/tg-emoji>/g, 'ee').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const foot = `${pe('🌸')} Terima kasih sudah order. ${pe('🎉')}`;
  // Judul lipatan = baris pertama DI DALAM lipatan (ikut terlipat), bukan teks terpisah di atasnya.
  const head = `<b>${pe('✅')} STRUK TRANSAKSI SELESAI</b>`;
  const build = (ls) => `<blockquote expandable>${[head, ...ls, foot].join('\n')}</blockquote>`;
  const ls = rows(d).map(([a, b]) => `${a} : ${b}`);
  while (strip(build(ls)).length > 1000 && ls.length > 6) ls.splice(6, 1);
  return build(ls);
}

function keyboard(bot, d, kind) {
  const botUrl = `https://t.me/${bot.botInfo?.username || ''}`;
  const shareText = `Transaksi ${d.itemName} berhasil di ${d.storeName} ✨`;
  // Bagikan = buka daftar kontak Telegram kita sendiri, lalu kirim ke kontak yang dipilih.
  const share = `https://t.me/share/url?url=${encodeURIComponent(botUrl)}&text=${encodeURIComponent(shareText)}`;
  const rowsKb = [];
  if (kind === 'owner') {
    // Notif untuk OWNER: satu tombol terpisah "Broadcast" -> tekan = kirim struk ke semua user (ada konfirmasi dulu, handler struk_bc_).
    rowsKb.push([U.btn('Broadcast', `struk_bc_${d.trx}`, 'success', 'anno1')]);
  } else {
    if (kind === 'channel' || kind === 'broadcast') rowsKb.push([U.urlBtn('Beli Sekarang', botUrl, 'success', 'product')]);
    rowsKb.push([U.urlBtn('Bagikan', share, 'primary', 'url')]);
  }
  return { inline_keyboard: rowsKb };
}

// ── simpan / kirim ────────────────────────────────────────────────────
function loadDb() { try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (_) { return {}; } }
function saveStruk(d) {
  try {
    const db = loadDb(); db[d.trx] = d;
    const keys = Object.keys(db);
    if (keys.length > KEEP) for (const k of keys.slice(0, keys.length - KEEP)) delete db[k];
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(db));
  } catch (e) { console.error('[struk] gagal simpan:', e.message); }
}
const getStruk = (trx) => loadDb()[trx] || null;


// Versi "blocks" (foto lewat file_id mentah, diterima server): foto struk + tabel dalam SATU pesan.
//   premium=true : tabel 3 kolom, kolom pertama = emoji premium (node custom_emoji)
//   premium=false: tabel 2 kolom, emoji biasa di depan label
function structRows(d) {
  return [
    ['🧾', 'No. TRX', d.trx], ['✅', 'Status', 'SELESAI'], ['📅', 'Waktu', `${d.tanggal} • ${d.jam} WIB`],
    ['👤', 'Pembeli', `${d.name} ${d.username}`], ['🆔', 'User ID', d.userId], ['🛍', 'Item', `${d.itemName} ×${d.qty}`],
    ...d.details.map((x) => ['📝', x.label, x.value]),
    ...(d.kodeUnik > 0 ? [['💰', 'Nominal', toRupiah(d.nominal)], ['🔐', 'Kode Unik', String(d.kodeUnik)]] : []),
    ['💸', 'Total Bayar', toRupiah(d.total)], ['💳', 'Metode', d.metode],
  ];
}
const emojiId = (e) => { const m = String(pe(e)).match(/emoji-id="(\d+)"/); return m ? m[1] : null; };
// Node RichText emoji premium (dokumentasi Bot API 10.x): { type:'custom_emoji', custom_emoji_id, alternative_text }.
// Kalau emoji tidak ada di premium_emoji.json -> teks emoji biasa.
const emojiNode = (e) => { const id = emojiId(e); return id ? { type: 'custom_emoji', custom_emoji_id: id, alternative_text: e } : e; };
const E = (e, premium) => (premium ? emojiNode(e) : e);

function richBlocks(d, fileId, premium = true) {
  const cell = (text, o = {}) => ({ align: 'left', valign: 'middle', ...(o.header ? { is_header: true } : {}), text });
  const r = structRows(d);
  const blocks = [];
  if (fileId) blocks.push({ type: 'photo', photo: { type: 'photo', media: String(fileId) } });
  blocks.push({ type: 'paragraph', text: { type: 'bold', text: [E('🧾', premium), ' STRUK TRANSAKSI'] } });
  // emoji premium SATU sel dengan labelnya (RichText = array: [node emoji, ' teks'])
  blocks.push({
    type: 'table', is_bordered: true, is_striped: true,
    cells: [[cell('Info', { header: true }), cell('Detail', { header: true })], ...r.map(([e, a, b]) => [cell([E(e, premium), ' ' + a]), cell(b)])],
  });
  blocks.push({ type: 'paragraph', text: ['Terima kasih sudah order. Simpan struk ini sebagai bukti transaksi.'] });
  return blocks;
}

// Bagian bawah struk: garis panjang + lipatan "STRUK DETAILS" berisi tabel beremoji premium + teks penutup beremoji premium.
function lipatHtml(d) {
  const body = rows(d).map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('');
  return '<hr/>\n'
    + `<details><summary>${pe('🧾')} <b>STRUK DETAILS</b></summary>`
    + `<table bordered striped compact><tr><th>${pe('⭐')} Info</th><th>${pe('💎')} Detail</th></tr>${body}</table></details>\n`
    + U.rmCatatan(`${pe('🌸')} Terima kasih sudah order. ${pe('🧾')} Simpan struk ini sebagai bukti transaksi. ${pe('🎉')}`);
}
// SATU pesan: foto + teks atas (beremoji premium) + garis + lipatan. photoSrc = "tg://photo?id=..." (dipendekkan otomatis oleh imgHost.fixRichMedia).
function lipatHtmlFull(d, photoSrc) {
  return (photoSrc ? `<img src="${U.escAttr(photoSrc)}"/>\n` : '') + caption(d) + '\n' + lipatHtml(d);
}
// Versi blocks (cadangan): foto + teks atas + divider + details, semua emoji pakai node custom_emoji yang benar.
function lipatBlocks(d, fileId, premium = true) {
  const table = richBlocks(d, null, premium).find((b) => b.type === 'table');
  return [
    ...(fileId ? [{ type: 'photo', photo: { type: 'photo', media: String(fileId) } }] : []),
    { type: 'paragraph', text: { type: 'bold', text: [E('🧾', premium), ' STRUK TRANSAKSI'] } },
    { type: 'divider' },
    { type: 'details', summary: [E('🧾', premium), ' ', { type: 'bold', text: 'STRUK DETAILS' }], blocks: [table] },
    { type: 'footer', text: [E('🌸', premium), ' Terima kasih sudah order. ', E('🧾', premium), ' Simpan struk ini sebagai bukti transaksi. ', E('🎉', premium)] },
  ];
}

// Jalur yang gagal "diistirahatkan" 10 menit supaya struk berikutnya tidak buang waktu mencoba jalur yang sama.
const BROKEN_TTL = 10 * 60 * 1000;
const brokenAt = { html: 0, blocks: 0 };
const isBroken = (k) => Date.now() - brokenAt[k] < BROKEN_TTL;

async function sendOne(bot, target, d, photo, hosted) {
  const mode = String(config.strukMode || 'lipat');
  const kb = keyboard(bot, d, target.kind);
  const idOf = (u) => require('./imgHost').idOf(u);
  const rich = (payload, markup) => bot.telegram.callApi('sendRichMessage', { chat_id: target.id, rich_message: payload, ...(markup ? { reply_markup: markup } : {}) });
  const photoSrc = () => (Buffer.isBuffer(photo) ? { source: photo } : photo);
  const done = (sent) => ({ ok: true, id: target.id, kind: target.kind, messageId: sent && sent.message_id });
  const fail = (e) => { const m = e?.response?.description || e.message; console.error(`[struk] kirim ke ${target.id} gagal:`, m); return { ok: false, id: target.id, kind: target.kind, error: m }; };
  const dead = (m) => /chat not found|forbidden|blocked|deactivated/i.test(String(m));
  const errs = [];

  const srcB = hosted && (hosted.card || hosted.banner);              // foto struk ASLI (kartu penuh) dulu, tidak diubah
  const fidB = hosted && (idOf(hosted.card) || idOf(hosted.banner));
  const report = (label) => { if (errs.length && target.kind === 'owner') bot.telegram.sendMessage(target.id, `ℹ️ Struk lewat mode: ${label}\nMode sebelumnya gagal: ${errs.join(' | ').slice(0, 700)}`).catch(() => {}); };
  const tryRich = async (key, label, payload) => {
    try { const sent = await rich(payload, kb); report(label); return { sent }; }
    catch (e) {
      const m = e?.response?.description || e.message;
      console.error(`[struk] ${label} ke ${target.id} gagal:`, m);
      errs.push(`${label}: ${m}`);
      if (dead(m)) return { dead: m };
      if (key) brokenAt[key] = Date.now();
      return {};
    }
  };

  // ── mode "lipat" (default): SATU pesan = foto struk + lipatan beremoji premium di caption (lebar sama dengan foto) ──
  //    Owner: tombol "Share ke semua user" dikirim sebagai pesan TERPISAH. Channel / user: tombol menempel di pesan foto.
  if (mode === 'lipat') {
    const isOwner = target.kind === 'owner';
    try {
      const sent = photo
        ? await bot.telegram.sendPhoto(target.id, photoSrc(), { caption: caption(d), parse_mode: 'HTML', keep_caption: true, ...(isOwner ? {} : { reply_markup: kb }) })
        : await bot.telegram.sendMessage(target.id, caption(d), { parse_mode: 'HTML', ...(isOwner ? {} : { reply_markup: kb }) });
      if (isOwner) await bot.telegram.sendMessage(target.id, 'Tekan Broadcast untuk kirim struk ini ke semua user.', { reply_markup: kb }).catch(() => {});
      return done(sent);
    } catch (e) {
      const m = e?.response?.description || e.message;
      console.error(`[struk] foto + lipatan ke ${target.id} gagal:`, m);
      errs.push(`foto+lipatan: ${m}`);
      if (dead(m)) return { ok: false, id: target.id, kind: target.kind, error: m };
    }
    // Cadangan: foto polos, lalu lipatan Rich Message (emoji premium) + tombol
    try { if (photo) await bot.telegram.sendPhoto(target.id, photoSrc(), { keep_caption: true }); } catch (e) { return fail(e); }
    try { return done(await rich({ html: lipatHtml(d) }, kb)); }
    catch (e) { const m = e?.response?.description || e.message; console.error('[struk] lipat html gagal:', m); errs.push(`html: ${m}`); }
    report('teks biasa');
    try { return done(await bot.telegram.sendMessage(target.id, `${pe('🌸')} Terima kasih sudah order. ${pe('🧾')} Simpan struk ini sebagai bukti transaksi.`, { parse_mode: 'HTML', reply_markup: kb })); } catch (e) { return fail(e); }
  }

  // ── mode "tabel": Rich Message foto + tabel ──
  if (mode === 'tabel') {
    const attempts = [];
    if (srcB) attempts.push(['html+foto', { html: richHtml(d, srcB, target.kind) }]);
    if (fidB) attempts.push(['blocks premium', { blocks: richBlocks(d, fidB, true) }]);
    attempts.push(['tabel saja', { html: richHtml(d, null, target.kind) }]);
    for (const [label, payload] of attempts) {
      if (label === 'tabel saja' && photo) { try { await bot.telegram.sendPhoto(target.id, photoSrc(), { disable_notification: true }); } catch (_) {} }
      const r = await tryRich(null, label, payload);
      if (r.sent) return done(r.sent);
      if (r.dead) return { ok: false, id: target.id, kind: target.kind, error: r.dead };
    }
  }

  // ── mode "foto" / cadangan terakhir: foto + caption (satu pesan) ──
  try {
    const sent = photo
      ? await bot.telegram.sendPhoto(target.id, photoSrc(), { caption: caption(d), parse_mode: 'HTML', reply_markup: kb, keep_caption: true })
      : await bot.telegram.sendMessage(target.id, caption(d), { parse_mode: 'HTML', reply_markup: kb });
    return done(sent);
  } catch (e) { return fail(e); }
}

// Host banner (utama) + kartu penuh (cadangan) ke Telegram untuk dipakai di Rich Message.
async function hostImages(d, card) {
  const out = { banner: null, card: null };
  if (String(config.strukMode || 'lipat') === 'foto') return out;   // mode foto tidak perlu host gambar
  const host = require('./imgHost');
  try { const b = await renderBanner(d); out.banner = await host.hostBuffer(b); } catch (e) { console.error('[struk] banner gagal:', e.message); }
  if (card) { try { out.card = await host.hostBuffer(card); } catch (_) {} }
  return out;
}

// Kirim struk transaksi. Tidak pernah melempar error.
//   default            : OWNER (tombol Broadcast / Repost Channel / Bagikan) + salinan pembeli (config.strukKePembeli)
//   opts.only='channel': repost ke channel testimoni (dipicu tombol Repost Channel milik owner)
async function publish(bot, input, opts = {}) {
  const d = input && input.trx && input.status ? input : buildData(input);
  const out = { d, results: [] };
  try {
    let buf = null;
    try { buf = await renderCard(d); } catch (e) { console.error('[struk] gagal membuat gambar kartu, kirim teks saja:', e.message); }
    const targets = [];
    const seen = new Set();
    const add = (kind, id) => { const k = String(id); if (!k || seen.has(k)) return; seen.add(k); targets.push({ kind, id }); };
    if (opts.only === 'channel') {
      for (const c of channels()) add('channel', c);
    } else {
      for (const o of owners()) add('owner', o);
      if (config.strukKePembeli !== false && d.userId && d.userId !== '-' && String(d.userId) !== '0') add('buyer', d.userId);   // ID 0 = struk tes, bukan pembeli asli
    }
    const hosted = await hostImages(d, buf);
    out.results = await Promise.all(targets.map((t) => sendOne(bot, t, d, buf, hosted)));
    for (const r of out.results) {
      if (r.ok && r.kind === 'channel') { try { require('./reactions').fire(bot, r.id, r.messageId); } catch (_) {} }
    }
    saveStruk(d);
    const failCh = out.results.find((r) => !r.ok && r.kind === 'channel');
    if (failCh && typeof opts.onChannelFail === 'function') opts.onChannelFail(failCh.error);
  } catch (e) { console.error('[struk] publish error:', e.message); }
  return out;
}

// Broadcast struk ke semua user bot yang pernah /start. Foto diupload sekali, selanjutnya pakai file_id.
// userIds = array id; opts.onProgress(done,total) opsional. Mengembalikan { total, ok, fail }.
async function broadcast(bot, d, userIds, opts = {}) {
  const ids = [...new Set((userIds || []).map(String))].filter((id) => id && !owners().includes(id));
  let ok = 0, fail = 0, done = 0, photo = null, hosted = null;
  try { photo = await renderCard(d); } catch (e) { console.error('[struk] broadcast: gagal membuat kartu:', e.message); }
  hosted = await hostImages(d, photo);
  for (const id of ids) {
    const r = await sendOne(bot, { kind: 'broadcast', id }, d, photo, hosted);
    if (r.ok) ok++; else fail++;
    done++;
    if (typeof opts.onProgress === 'function' && done % 25 === 0) { try { opts.onProgress(done, ids.length); } catch (_) {} }
    await new Promise((res) => setTimeout(res, 60));   // aman dari limit 30 pesan/detik
  }
  return { total: ids.length, ok, fail };
}

module.exports = { buildData, renderCard, renderBanner, richHtml, caption, keyboard, publish, broadcast, getStruk, owners, channels, rows, lipatHtmlFull, lipatBlocks, richBlocks };
