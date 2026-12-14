'use strict';
// Pengaturan yang bisa diubah lewat bot (menu Setting Owner), disimpan ke database/settings.json.
const fs = require('fs');
const path = require('path');
const config = require('../config');

const FILE = path.join(__dirname, '..', 'database', 'settings.json');

function defaults() {
  return {
    paymentMode: config.paymentMode === 'otomatis' ? 'otomatis' : 'manual', // manual | otomatis
    notifStart: true,        // user /start -> channel
    notifTransaksi: true,    // transaksi berhasil -> channel
    notifProduk: true,       // produk / nomor ditambahkan -> channel
    broadcastRestok: true,   // restok -> kirim juga ke semua user bot (broadcast)
    restokMode: false,       // mode restok: pembelian dikunci sementara
    qrisAuto: true,          // QRIS OTOMATIS (KiPay) bisa dipilih pembeli
    qrisManual: true,        // QRIS MANUAL bisa dipilih pembeli
    kipayApiKey: '',         // opsional: timpa apikey KiPay lewat bot (kosong = pakai config.js)
    kipayBaseUrl: '',
  };
}

let cache = null;
function load() {
  if (cache) return cache;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) {}
  cache = { ...defaults(), ...saved };
  return cache;
}
function save(next) {
  cache = { ...load(), ...next };
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(cache, null, 2));
  } catch (e) { console.error('[settings] gagal simpan:', e.message); }
  return cache;
}
const get = (k) => load()[k];
const set = (k, v) => save({ [k]: v });
const toggle = (k) => set(k, !get(k))[k];

module.exports = { load, save, get, set, toggle };
