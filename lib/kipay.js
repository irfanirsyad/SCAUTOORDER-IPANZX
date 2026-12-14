'use strict';
// ═══════════════════════════════════════════════════════════════════════
//  PAYMENT OTOMATIS — KiPay QRIS (https://kipay.id/docs)
//  Endpoint (API key ada di path, BUKAN header):
//    POST {base}/api/pay/{apiKey}/transactions               body { amount, note }
//    GET  {base}/api/pay/{apiKey}/transactions/{trx_id}      status: pending | paid | expired
//    GET  {base}/api/pay/{apiKey}/transactions/{trx_id}/qr.png
//  Penting: Transaction.amount = nominal + kode unik. Pembeli HARUS bayar persis `amount`.
//  Status "paid" dari GET transaksi = sumber kebenaran sebelum produk dikirim.
// ═══════════════════════════════════════════════════════════════════════
const axios = require('axios');
const config = require('../config');

function cfg() {
  let s = {};
  try { s = require('./settings15').load(); } catch (_) {}
  const k = config.kipay || {};
  const base = String(s.kipayBaseUrl || k.baseUrl || 'https://api.kipay.biz.id').trim().replace(/\/+$/, '');
  let key = String(s.kipayApiKey || k.apiKey || '').trim();
  if (!key) {
    const m = String(k.paymentUrl || '').match(/\/pay\/([^/?#\s]+)/);
    if (m) key = m[1];
  }
  return { base, key };
}
const isReady = () => !!cfg().key;
const apiBase = () => { const c = cfg(); return `${c.base}/api/pay/${encodeURIComponent(c.key)}`; };

function unwrap(raw) {
  let d = raw;
  for (let i = 0; i < 3; i++) {
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      const inner = d.transaction || d.data || d.result;
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) { d = { ...d, ...inner }; continue; }
    }
    break;
  }
  return d && typeof d === 'object' ? d : {};
}

async function request(method, p, body, extra = {}) {
  if (!isReady()) throw new Error('API key KiPay belum diisi (config.js > kipay.apiKey).');
  let res;
  try {
    res = await axios({
      method, url: apiBase() + p, data: body, timeout: 25000, validateStatus: () => true,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'rara-auto-order' },
      ...extra,
    });
  } catch (e) {
    throw new Error(`Tidak bisa terhubung ke KiPay (${e.code || e.message}).`);
  }
  if (extra.responseType === 'arraybuffer' && res.status < 400) return res;
  let raw = res.data;
  if (Buffer.isBuffer(raw)) { try { raw = JSON.parse(raw.toString('utf8')); } catch (_) { raw = {}; } }
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (_) { raw = { message: raw.slice(0, 120) }; } }
  raw = raw || {};
  if (res.status >= 400 || raw.success === false || raw.status === false) {
    const msg = raw.message || raw.error || (raw.errors && JSON.stringify(raw.errors).slice(0, 150)) || `HTTP ${res.status}`;
    const err = new Error(`KiPay: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return unwrap(raw);
}

function norm(d) {
  const st = String(d.status || d.transaction_status || d.payment_status || '').toLowerCase();
  const status = ['paid', 'success', 'settlement', 'lunas', 'completed'].includes(st) ? 'paid'
    : ['expired', 'expire', 'cancelled', 'canceled', 'failed'].includes(st) ? 'expired'
      : st ? 'pending' : 'unknown';
  const requested = Number(d.requested_amount || 0);
  const amount = Number(d.amount || requested || 0);
  const unique = d.unique_code != null ? Number(d.unique_code) : Math.max(0, amount - requested);
  return {
    trxId: String(d.trx_id || d.id || d.transaction_id || ''),
    status, mode: d.mode || null,
    requested: requested || amount, uniqueCode: unique, amount,
    fee: Number(d.fee_amount || 0),
    qrString: d.qr_string || d.qris_string || d.qr || null,
    paymentUrl: d.payment_url || d.checkout_url || null,
    expiresAt: d.expires_at ? Date.parse(d.expires_at) || null : null,
    raw: d,
  };
}

// Buat QRIS dinamis. nominal = harga (Rupiah, bulat). note = No. Reff transaksi kita.
async function createTransaction(nominal, note) {
  const amount = Math.round(Number(nominal));
  if (!Number.isFinite(amount) || amount < 1) throw new Error('Nominal pembayaran tidak valid.');
  const d = await request('POST', '/transactions', { amount, note: String(note || '').slice(0, 60) });
  const t = norm(d);
  if (!t.trxId) throw new Error('KiPay tidak mengembalikan trx_id. Cek API key / project KiPay.');
  if (t.mode === 'sandbox') console.error('[kipay] ⚠️ API key ini mode SANDBOX — pembayaran nyata tidak akan terdeteksi. Pakai API key project production.');
  return t;
}

async function getTransaction(trxId) {
  const d = await request('GET', `/transactions/${encodeURIComponent(trxId)}`);
  return norm(d);
}
const checkStatus = async (trxId) => (await getTransaction(trxId)).status;

// Gambar QR (PNG) dari KiPay langsung. Return Buffer atau null.
async function getQrPng(trxId) {
  try {
    const res = await request('GET', `/transactions/${encodeURIComponent(trxId)}/qr.png`, undefined, { responseType: 'arraybuffer' });
    const buf = Buffer.from(res.data);
    return buf.length > 200 ? buf : null;
  } catch (_) { return null; }
}

// Sandbox saja: tandai lunas (untuk tes). Ditolak di project production.
async function simulate(trxId, provider = 'shopeepay') {
  return norm(await request('POST', `/transactions/${encodeURIComponent(trxId)}/simulate`, { provider }));
}

module.exports = { isReady, createTransaction, getTransaction, checkStatus, getQrPng, simulate, cfg };
