import config from '../../config/index.js';
import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync } from '../jsonStore.js';

export function defaults() {
  const initialMode = config?.paymentMode || process.env.PAYMENT_MODE || 'manual';
  return {
    paymentMode: initialMode === 'otomatis' ? 'otomatis' : 'manual', // manual | otomatis
    notifStart: true,        // user /start -> channel
    notifTransaksi: true,    // transaksi berhasil -> channel
    notifProduk: true,       // produk / nomor ditambahkan -> channel
    broadcastRestok: true,   // restok -> kirim juga ke semua user bot (broadcast)
    restokMode: false,       // mode restok: pembelian dikunci sementara
    qrisAuto: true,          // QRIS OTOMATIS (KiPay) bisa dipilih pembeli
    qrisManual: true,        // QRIS MANUAL bisa dipilih pembeli
    kipayApiKey: '',         // opsional: timpa apikey KiPay lewat bot (kosong = pakai config)
    kipayBaseUrl: '',
    referralEnabled: true,
    referralPercent: 5,
    referralMinOrder: 1000,
  };
}

let cache = null;

/**
 * Clear in-memory settings cache (forces re-read on next access).
 */
export function resetCache() {
  cache = null;
}

/**
 * Load settings merged with defaults (cached in memory).
 */
export function load() {
  if (cache) return cache;
  const saved = readJsonSync(DB_PATHS.settings, {});
  const safeSaved = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  cache = { ...defaults(), ...safeSaved };
  return cache;
}

/**
 * Merge and atomically persist settings to `database/settings.json`.
 * @param {Record<string, any>} next
 */
export function save(next) {
  cache = { ...load(), ...(next && typeof next === 'object' ? next : {}) };
  try {
    writeJsonAtomicSync(DB_PATHS.settings, cache);
  } catch (err) {
    console.error('[settings] gagal simpan:', err.message);
  }
  return cache;
}

export function get(key) {
  return load()[key];
}

export function getSync(key) {
  return get(key);
}

export function set(key, value) {
  return save({ [key]: value });
}

export function toggle(key) {
  return set(key, !get(key))[key];
}

export function all() {
  return { ...load() };
}

export function reset() {
  cache = defaults();
  try {
    writeJsonAtomicSync(DB_PATHS.settings, cache);
  } catch (err) {
    console.error('[settings] gagal reset:', err.message);
  }
  return { ...cache };
}

export default {
  defaults,
  load,
  save,
  get,
  getSync,
  set,
  toggle,
  all,
  reset,
  resetCache,
};
