import axios from 'axios';
import config from '../config/index.js';
import * as settingsRepo from '../storage/repositories/settingsRepo.js';

/**
 * Resolve active KiPay base URL and API key from runtime settings or config.
 * @returns {{ base: string, key: string }}
 */
export function cfg() {
  let s = {};
  try {
    s = settingsRepo.load() || {};
  } catch (err) {
    console.warn('[kipay] gagal memuat settingsRepo:', err?.message || err);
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

export const isReady = () => !!cfg().key;
export const isConfigured = isReady;

function apiBase() {
  const c = cfg();
  return `${c.base}/api/pay/${encodeURIComponent(c.key)}`;
}

function unwrap(raw) {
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

async function request(method, p, body, extra = {}) {
  if (!isReady()) {
    throw new Error('API key KiPay belum diisi (config.js > kipay.apiKey).');
  }

  let res;
  try {
    res = await axios({
      method,
      url: apiBase() + p,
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

  if (extra.responseType === 'arraybuffer' && res.status < 400) {
    return res;
  }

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

  return unwrap(raw);
}

function norm(d) {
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
  const unique = d.unique_code != null ? Number(d.unique_code) : Math.max(0, amount - requested);
  return {
    trxId: String(d.trx_id || d.id || d.transaction_id || ''),
    status,
    mode: d.mode || null,
    requested: requested || amount,
    uniqueCode: unique,
    amount,
    fee: Number(d.fee_amount || 0),
    qrString: d.qr_string || d.qris_string || d.qr || null,
    paymentUrl: d.payment_url || d.checkout_url || null,
    expiresAt: d.expires_at ? Date.parse(d.expires_at) || null : null,
    raw: d,
  };
}

/**
 * Buat QRIS dinamis. `nominal` = harga (Rupiah, bulat). `note` = No. Reff transaksi.
 * @param {number} nominal
 * @param {string} [note]
 */
export async function createTransaction(nominal, note) {
  const amount = Math.round(Number(nominal));
  if (!Number.isFinite(amount) || amount < 1) {
    throw new Error('Nominal pembayaran tidak valid.');
  }
  const d = await request('POST', '/transactions', {
    amount,
    note: String(note || '').slice(0, 60),
  });
  const t = norm(d);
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

/**
 * Fetch normalized transaction details by KiPay transaction ID.
 * @param {string} trxId
 */
export async function getTransaction(trxId) {
  const d = await request('GET', `/transactions/${encodeURIComponent(trxId)}`);
  return norm(d);
}

/**
 * Return normalized status string (`'paid' | 'pending' | 'expired' | 'unknown'`).
 * @param {string} trxId
 */
export async function checkStatus(trxId) {
  return (await getTransaction(trxId)).status;
}

/**
 * Fetch QR PNG image buffer directly from KiPay, or null if unavailable.
 * @param {string} trxId
 * @returns {Promise<Buffer | null>}
 */
export async function getQrPng(trxId) {
  try {
    const res = await request('GET', `/transactions/${encodeURIComponent(trxId)}/qr.png`, undefined, {
      responseType: 'arraybuffer',
    });
    const buf = Buffer.from(res.data);
    return buf.length > 200 ? buf : null;
  } catch (err) {
    console.warn('[kipay] getQrPng gagal:', err?.message || err);
    return null;
  }
}

/**
 * Sandbox only: simulate payment completion for testing.
 * @param {string} trxId
 * @param {string} [provider='shopeepay']
 */
export async function simulate(trxId, provider = 'shopeepay') {
  return norm(await request('POST', `/transactions/${encodeURIComponent(trxId)}/simulate`, { provider }));
}

export default {
  cfg,
  isReady,
  isConfigured,
  createTransaction,
  getTransaction,
  checkStatus,
  getQrPng,
  simulate,
};
