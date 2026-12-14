import config from '../config/index.js';
import U from './ui15.js';
import { pe } from './emoji.js';
import { toRupiah } from '../utils/format.js';

// ═══════════════════════════════════════════════════════════════════════
//  KETENTUAN PEMBELI + PILIH METODE PEMBAYARAN (muncul sebelum pembayaran)
//  Alur: pilih produk → pilih harga → KETENTUAN (No. Reff, sekali kirim, dll) → pilih QRIS manual / otomatis → bayar.
//  Isi ketentuan per tipe produk diatur di config > terms.
// ═══════════════════════════════════════════════════════════════════════

export const TYPE_LABEL = {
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
};

export const typeLabel = (t) => TYPE_LABEL[t] || 'Produk Digital';

/**
 * No. Reff transaksi: TRX-12345678 (dipakai juga di struk).
 */
export function newTrxRef() {
  return `TRX-${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

export const genRef = newTrxRef;

export function termsFor(type, trx) {
  const t = config.terms || {};
  const base = (Array.isArray(t[type]) && t[type].length ? t[type] : t.default) || [];
  return [
    `No. Reff transaksi kamu <code>${U.esc(trx)}</code> — simpan sebagai bukti, wajib disebut saat komplain.`,
    ...base.map((x) => U.esc(String(x).replace(/\{trx\}/g, trx))),
    'Bayar sesuai <b>Total Bayar</b> PERSIS (termasuk kode unik) agar terdeteksi.',
  ];
}

export function termsHtml(d) {
  const pd = d.productData || {};
  const rows = [
    [`${pe('🧾')} No. Reff`, `<code>${U.esc(d.trx)}</code>`],
    [`${pe('🛍')} Produk`, `<b>${U.esc(d.itemName)}</b>`],
    [`${pe('🏷')} Kategori`, U.esc(typeLabel(pd.type))],
  ];
  if (Number(pd.qty) > 1) rows.push([`${pe('📦')} Jumlah`, String(pd.qty)]);
  rows.push([`${pe('💰')} Harga`, `<b>${toRupiah(d.nominal)}</b>`]);
  rows.push([`${pe('📦')} Pengiriman`, 'Otomatis • <b>sekali kirim</b>']);
  const ket = termsFor(pd.type, d.trx).map((x, i) => [
    `${pe(['1⃣', '2⃣', '3⃣', '4⃣', '5⃣', '6⃣'][i] || '🔹')}`,
    x,
  ]);
  return (
    `${U.rmJudul(pe('📜'), U.mb('KETENTUAN PEMBELI'))}\n` +
    `${U.rmTabel(rows)}\n` +
    `<table bordered striped compact><tr><th>No</th><th>Ketentuan</th></tr>${ket
      .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
      .join('')}</table>\n` +
    U.rmSorot(`${pe('⚠')} <b>Dengan menekan SETUJU &amp; LANJUT</b>, kamu menyetujui semua ketentuan di atas.`)
  );
}

export function termsKeyboard() {
  return {
    inline_keyboard: [
      [U.btn('Setuju & Lanjut', 'trx_terms_ok', 'success', 'done')],
      [U.btn('Batalkan', 'trx_cancel', 'danger', 'dilarang')],
    ],
  };
}

export function methodHtml(d, avail) {
  const rows = [
    [`${pe('🧾')} No. Reff`, `<code>${U.esc(d.trx)}</code>`],
    [`${pe('🛍')} Produk`, `<b>${U.esc(d.itemName)}</b>`],
    [`${pe('💰')} Harga`, `<b>${toRupiah(d.nominal)}</b>`],
  ];
  const mt = [];
  if (avail.auto) mt.push([`${pe('⚡')} <b>QRIS Otomatis</b>`, 'Dicek otomatis, produk langsung terkirim begitu lunas']);
  if (avail.manual) mt.push([`${pe('💳')} <b>QRIS Manual</b>`, 'Kirim foto bukti transfer, dicek &amp; di-ACC owner']);
  return (
    `${U.rmJudul(pe('💳'), U.mb('PILIH METODE PEMBAYARAN'))}\n` +
    `${U.rmTabel(rows)}\n` +
    `<table bordered striped compact><tr><th>Metode</th><th>Keterangan</th></tr>${mt
      .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
      .join('')}</table>\n` +
    U.rmCatatan('Pilih salah satu metode di bawah untuk menampilkan QRIS.')
  );
}

export function methodKeyboard(avail, cancelData = 'trx_cancel') {
  const rows = [];
  if (avail.auto) rows.push([U.btn('QRIS Otomatis', 'trx_pay_auto', 'success', 'lightning')]);
  if (avail.manual) rows.push([U.btn('QRIS Manual', 'trx_pay_manual', 'primary', 'card')]);
  rows.push([U.btn('Batalkan', cancelData, 'danger', 'dilarang')]);
  return { inline_keyboard: rows };
}

export default {
  TYPE_LABEL,
  typeLabel,
  newTrxRef,
  genRef,
  termsHtml,
  termsKeyboard,
  methodHtml,
  methodKeyboard,
  termsFor,
};
