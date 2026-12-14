/**
 * Kartu BIRU / PINK (canvas) 9:16 & Kartu KUNING RESTOK -> dikirim sebagai FOTO biasa
 * sehingga bisa disimpan, diteruskan, dan di-post ke Story Telegram.
 */
import config from '../config/index.js';

let canvasLib = null;
try {
  canvasLib = await import('canvas');
} catch (err) {
  console.warn('[blueCard] modul canvas tidak tersedia:', err.message);
  canvasLib = null;
}

const THEMES = {
  blue: {
    d1: '#061a4a',
    d2: '#0b3d91',
    d3: '#1976f2',
    d4: '#74b4ff',
    d5: '#cfe6ff',
    l1: '#f3f8ff',
    l2: '#e3efff',
    line: '#b9d6ff',
    text: '#0a1f4d',
    sub: '#4a6aa8',
  },
  pink: {
    d1: '#7a0f3f',
    d2: '#be185d',
    d3: '#ec4899',
    d4: '#f9a8d4',
    d5: '#ffe4f0',
    l1: '#fff1f7',
    l2: '#ffe4f0',
    line: '#f9a8d4',
    text: '#4a1030',
    sub: '#9d4a74',
  },
};

const FONT = 'Sans';

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function grad(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
}

function fitText(ctx, text, x, y, maxW, weight, size, color, align = 'left', minSize = 12) {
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

// Font canvas sering tidak punya glyph emoji -> buang emoji untuk teks di gambar
function plain(s, max = 60) {
  return (
    String(s ?? '-')
      .replace(/[\u0000-\u001f<>]/g, ' ')
      .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max) || '-'
  );
}

export const rupiah = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID');

export function wib(ts) {
  const d = new Date(ts || Date.now());
  return {
    tanggal: d.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    }),
    jam: d.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }).replace(/:/g, '.'),
  };
}

function bg(ctx, W, H, C) {
  ctx.fillStyle = grad(ctx, 0, 0, W, H, [
    [0, C.d1],
    [0.55, C.d2],
    [1, C.d3],
  ]);
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = '#ffffff';
  [
    [120, 220, 190],
    [W - 80, 520, 150],
    [180, H - 380, 220],
    [W - 140, H - 160, 120],
  ].forEach(([x, y, r]) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
}

function header(ctx, W, name, sub, C) {
  ctx.beginPath();
  ctx.arc(W / 2, 150, 78, 0, Math.PI * 2);
  ctx.fillStyle = C.d5;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W / 2, 150, 66, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  fitText(ctx, name.charAt(0) || 'R', W / 2, 178, 80, 'bold', 84, C.d3, 'center');
  fitText(ctx, name, W / 2, 290, W - 140, 'bold', 60, '#ffffff', 'center');
  fitText(ctx, sub, W / 2, 336, W - 140, 'normal', 28, C.d5, 'center');
}

/**
 * Render kartu transaksi/info (9:16 story atau tinggi dinamis).
 * @param {{ title?: string, badge?: string, theme?: 'blue'|'pink', hero?: { label: string, value: string }, rows?: Array<[string, string]>, footer?: string, footer2?: string, story?: boolean, botName?: string, tagline?: string }} d
 */
export function renderCard(d = {}) {
  if (!canvasLib) throw new Error('modul canvas tidak terpasang');
  const C = THEMES[d.theme] || THEMES.blue;
  const W = 1080;
  const rows = (d.rows || []).slice(0, 12).map(([a, b]) => [plain(a, 24), plain(b, 44)]);
  const heroH = d.hero ? 250 : 0;
  const top = 400;
  const bodyH = 240 + heroH + rows.length * 96 + 150;
  const H = d.story ? 1920 : Math.max(1100, top + bodyH + 210);
  const cardH = H - top - 210;
  const canvas = canvasLib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const name = plain(d.botName || config.botName, 28).toUpperCase();

  bg(ctx, W, H, C);
  header(ctx, W, name, plain(d.tagline || 'Jasa share premium · aman & terpercaya', 60), C);

  // kartu putih
  rr(ctx, 60, top, W - 120, cardH, 56);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 3;
  ctx.stroke();

  // ikon centang + judul
  const cy = top + 92;
  ctx.beginPath();
  ctx.arc(W / 2, cy, 52, 0, Math.PI * 2);
  ctx.fillStyle = C.d3;
  ctx.fill();
  ctx.lineWidth = 12;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 24, cy);
  ctx.lineTo(W / 2 - 6, cy + 18);
  ctx.lineTo(W / 2 + 28, cy - 18);
  ctx.stroke();
  fitText(ctx, plain(d.title || 'TRANSAKSI BERHASIL', 34), W / 2, top + 218, W - 220, 'bold', 52, C.d2, 'center');

  let y = top + 240;
  if (d.hero) {
    rr(ctx, 100, y + 10, W - 200, 190, 30);
    ctx.fillStyle = grad(ctx, 100, y, W - 100, y + 200, [
      [0, C.d2],
      [1, C.d3],
    ]);
    ctx.fill();
    fitText(ctx, plain(d.hero.label, 30), W / 2, y + 62, W - 300, 'bold', 26, C.d5, 'center');
    fitText(ctx, plain(d.hero.value, 24), W / 2, y + 150, W - 280, 'bold', 78, '#ffffff', 'center', 30);
    y += heroH;
  }

  // baris detail (tinggi baris menyesuaikan supaya semua muat di kartu)
  const rowsEndMax = top + cardH - 120;
  const rowH = rows.length ? Math.max(56, Math.min(96, Math.floor((rowsEndMax - y) / rows.length))) : 96;
  rows.forEach(([a, b], i) => {
    const ry = y + i * rowH;
    const h = rowH - 14;
    rr(ctx, 100, ry, W - 200, h, 18);
    ctx.fillStyle = i % 2 === 0 ? C.l1 : C.l2;
    ctx.fill();
    const fs = Math.min(32, Math.floor(h * 0.45));
    fitText(ctx, a, 130, ry + h / 2 + fs * 0.35, 300, 'bold', Math.max(18, fs - 4), C.sub);
    fitText(ctx, b, W - 130, ry + h / 2 + fs * 0.35, 520, 'bold', fs, C.text, 'right');
  });
  y += rows.length * rowH;

  // stempel status
  if (d.badge) {
    const by = Math.min(y + 24, top + cardH - 96);
    rr(ctx, W / 2 - 170, by, 340, 66, 33);
    ctx.fillStyle = C.d3;
    ctx.fill();
    fitText(ctx, plain(d.badge, 14), W / 2, by + 46, 300, 'bold', 34, '#ffffff', 'center');
  }

  // footer
  fitText(ctx, plain(d.footer || 'Terima kasih sudah order', 60), W / 2, H - 120, W - 140, 'bold', 34, '#ffffff', 'center');
  fitText(
    ctx,
    plain(d.footer2 || 'Simpan kartu ini lalu post ke story kamu', 70),
    W / 2,
    H - 70,
    W - 140,
    'normal',
    26,
    C.d5,
    'center'
  );
  return canvas.toBuffer('image/png');
}

/**
 * Kartu TRANSAKSI BERHASIL (PINK, 1080x1920) -> dikirim sebagai FOTO biasa.
 */
export function trxCard(d = {}) {
  const w = wib(Date.now());
  const rows = [
    ['Pembeli', d.username || '-'],
    ['User ID', d.userId || '-'],
    ['Produk', d.produk || '-'],
    ['Jumlah', String(d.qty || 1)],
    ['Metode', d.metode || 'QRIS'],
    ['No. Order', d.trx || '-'],
    ['Tanggal', d.tanggal || w.tanggal],
    ['Jam', `${d.jam || w.jam} WIB`],
    ['Status', 'BERHASIL'],
  ];
  return renderCard({
    theme: 'pink',
    story: true,
    title: 'TRANSAKSI BERHASIL',
    badge: 'LUNAS',
    botName: d.botName || config.botName,
    tagline: 'Belanja aman, cepat & terpercaya',
    hero: { label: 'TOTAL PEMBAYARAN', value: rupiah(d.total) },
    rows,
    footer: 'Terima kasih sudah order',
    footer2: 'Simpan kartu ini lalu post ke story kamu',
  });
}

// ── Kartu KUNING untuk RESTOK / PRODUK BARU ──
const Y = {
  bg: '#fff3b0',
  bg2: '#ffe066',
  gold: '#facc15',
  ink: '#111111',
  red: '#e11d2a',
  blue: '#1d4ed8',
  gray: '#6b7280',
  green: '#16a34a',
};
const YMETA = {
  baru: { title: 'PRODUK BARU', badge: 'NEW', note: 'Produk baru sudah masuk dan siap diorder' },
  restok: { title: 'RESTOK PRODUK', badge: 'RESTOK', note: 'Stok baru sudah masuk dan siap diorder' },
  panel: { title: 'PANEL TERKIRIM', badge: 'DONE', note: 'Pesanan panel selesai dan sudah terkirim' },
};
const YCOL = ['#1d4ed8', '#0891b2', '#16a34a', '#ea580c', '#9333ea', '#db2777', '#ca8a04', '#475569'];

function ycheck(ctx, _h, cx, cy, r) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = Y.green;
  ctx.fill();
  ctx.lineWidth = r * 0.28;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.38);
  ctx.lineTo(cx + r * 0.5, cy - r * 0.34);
  ctx.stroke();
}

export function yellowRestok(d = {}) {
  if (!canvasLib) throw new Error('modul canvas tidak terpasang');
  const m = YMETA[d.kind] || YMETA.baru;
  const all = (Array.isArray(d.rows) ? d.rows : []).filter((r) => r && r[0] != null);
  const nama = all.find(([a]) => /^nama/i.test(String(a).trim()));
  const harga = all.find(([a]) => /^harga$/i.test(String(a).trim()));
  const rest = all.filter((r) => r !== nama && r !== harga);
  const w = wib(Date.now());
  if (!rest.some(([a]) => /^waktu$/i.test(String(a)))) rest.push(['Waktu', `${w.tanggal} · ${w.jam} WIB`]);
  const rows = [nama, harga, ...rest]
    .filter(Boolean)
    .slice(0, 9)
    .map(([a, b]) => [plain(a, 24), plain(b, 52)]);

  const W = 1280;
  const ROW = 92;
  const panelTop = 215;
  const panelH = rows.length * ROW + 50;
  const H = Math.max(760, panelTop + panelH + 170);
  const canvas = canvasLib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const name = plain(d.botName || config.botName, 28);

  // latar kuning + kotak-kotak hitam putih di pinggir
  ctx.fillStyle = grad(ctx, 0, 0, 0, H, [
    [0, Y.bg],
    [1, Y.bg2],
  ]);
  ctx.fillRect(0, 0, W, H);
  const sq = 22;
  for (let x = 0; x < W; x += sq) {
    for (let k = 0; k < 2; k++) {
      ctx.fillStyle = (x / sq + k) % 2 === 0 ? Y.ink : '#ffffff';
      ctx.fillRect(x, k * sq, sq, sq);
      ctx.fillRect(x, H - (k + 1) * sq, sq, sq);
    }
  }
  for (let y = 0; y < H; y += sq) {
    for (let k = 0; k < 2; k++) {
      ctx.fillStyle = (y / sq + k) % 2 === 0 ? Y.ink : '#ffffff';
      ctx.fillRect(k * sq, y, sq, sq);
      ctx.fillRect(W - (k + 1) * sq, y, sq, sq);
    }
  }

  // judul
  ctx.beginPath();
  ctx.arc(120, 112, 46, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = Y.ink;
  ctx.stroke();
  fitText(ctx, (name.charAt(0) || 'R').toUpperCase(), 120, 134, 60, 'bold', 62, Y.blue, 'center');
  fitText(ctx, `CHANNEL NOTIFICATION · ${name.toUpperCase()}`, 200, 82, 640, 'bold', 20, Y.ink);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 9;
  ctx.strokeStyle = Y.ink;
  ctx.font = `bold 66px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.strokeText(m.title, 200, 150);
  ctx.fillStyle = Y.red;
  ctx.fillText(m.title, 200, 150);
  rr(ctx, W - 290, 70, 220, 76, 38);
  ctx.fillStyle = Y.gold;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = Y.ink;
  ctx.stroke();
  fitText(ctx, m.badge, W - 180, 122, 190, 'bold', 38, Y.ink, 'center');

  // panel kiri: ilustrasi produk (HP + stempel)
  const lx = 70;
  rr(ctx, lx + 60, panelTop + 20, 210, 330, 34);
  ctx.fillStyle = '#1e3a8a';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = Y.ink;
  ctx.stroke();
  rr(ctx, lx + 76, panelTop + 52, 178, 262, 18);
  ctx.fillStyle = '#dbeafe';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lx + 165, panelTop + 130, 40, 0, Math.PI * 2);
  ctx.fillStyle = Y.blue;
  ctx.fill();
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(lx + 146, panelTop + 130);
  ctx.lineTo(lx + 160, panelTop + 144);
  ctx.lineTo(lx + 186, panelTop + 116);
  ctx.stroke();
  [0, 1, 2].forEach((i) => {
    rr(ctx, lx + 100, panelTop + 200 + i * 34, 130, 18, 9);
    ctx.fillStyle = i === 0 ? Y.blue : '#93c5fd';
    ctx.fill();
  });
  ctx.save();
  ctx.translate(lx + 150, panelTop + 395);
  ctx.rotate(-0.12);
  rr(ctx, -140, -44, 280, 88, 14);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = Y.red;
  ctx.stroke();
  fitText(ctx, 'READY', 0, 22, 240, 'bold', 56, Y.red, 'center');
  ctx.restore();

  // panel kanan: kartu putih garis putus-putus
  const px = 440;
  const pw = W - px - 70;
  rr(ctx, px, panelTop, pw, panelH, 30);
  ctx.fillStyle = '#fffdf2';
  ctx.fill();
  ctx.setLineDash([14, 10]);
  ctx.lineWidth = 5;
  ctx.strokeStyle = Y.ink;
  ctx.stroke();
  ctx.setLineDash([]);
  rows.forEach(([a, b], i) => {
    const ry = panelTop + 25 + i * ROW;
    ctx.beginPath();
    ctx.arc(px + 58, ry + 42, 28, 0, Math.PI * 2);
    ctx.fillStyle = YCOL[i % YCOL.length];
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = Y.ink;
    ctx.stroke();
    fitText(ctx, String(i + 1), px + 58, ry + 53, 30, 'bold', 30, '#fff', 'center');
    fitText(ctx, a.toUpperCase(), px + 108, ry + 26, pw - 150, 'bold', 18, Y.gray);
    const isPrice = /^harga|^total/i.test(a);
    fitText(ctx, b, px + 108, ry + 68, pw - 150, 'bold', isPrice ? 36 : 31, isPrice ? Y.blue : Y.ink);
    if (i < rows.length - 1) {
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#a3a3a3';
      ctx.beginPath();
      ctx.moveTo(px + 30, ry + ROW - 10);
      ctx.lineTo(px + pw - 30, ry + ROW - 10);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });

  // pita bawah
  const by = H - 150;
  rr(ctx, 140, by, W - 280, 76, 38);
  ctx.fillStyle = Y.gold;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = Y.ink;
  ctx.stroke();
  ycheck(ctx, 0, 196, by + 38, 24);
  fitText(ctx, m.note, 250, by + 50, W - 440, 'bold', 32, Y.ink);
  return canvas.toBuffer('image/png');
}

export function restokCard(d) {
  return yellowRestok(d);
}

export const available = () => !!canvasLib;

export default {
  renderCard,
  trxCard,
  yellowRestok,
  restokCard,
  rupiah,
  wib,
  available,
};
