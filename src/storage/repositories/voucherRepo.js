import { DB_PATHS } from '../paths.js';
import { readJsonSync, updateJsonLocked } from '../jsonStore.js';

function normalizeMap(data) {
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function cloneVoucher(voucher) {
  if (!voucher || typeof voucher !== 'object') return null;
  return {
    code: String(voucher.code || ''),
    type: voucher.type === 'percent' ? 'percent' : 'fixed',
    value: Number(voucher.value || 0),
    minOrder: Number(voucher.minOrder || 0),
    maxUses: Number(voucher.maxUses || 0),
    usedCount: Number(voucher.usedCount || 0),
    usedBy: Array.isArray(voucher.usedBy) ? voucher.usedBy.map((id) => String(id)) : [],
    expiresAt:
      voucher.expiresAt === null || voucher.expiresAt === undefined
        ? null
        : Number(voucher.expiresAt),
    active: voucher.active !== false,
    createdAt: Number(voucher.createdAt || 0),
  };
}

function evaluateVoucher(voucher, userId, subtotal, now = Date.now()) {
  if (!voucher) {
    return { ok: false, valid: false, reason: 'NOT_FOUND' };
  }
  if (!voucher.active) {
    return { ok: false, valid: false, reason: 'INACTIVE' };
  }
  if (voucher.expiresAt && now > Number(voucher.expiresAt)) {
    return { ok: false, valid: false, reason: 'EXPIRED' };
  }
  const maxUses = Number(voucher.maxUses || 0);
  const usedCount = Number(voucher.usedCount || 0);
  if (maxUses > 0 && usedCount >= maxUses) {
    return { ok: false, valid: false, reason: 'MAX_USES_REACHED' };
  }

  const uid = String(userId ?? '').trim();
  if (!uid) {
    return { ok: false, valid: false, reason: 'INVALID_USER' };
  }
  const usedBy = Array.isArray(voucher.usedBy) ? voucher.usedBy.map((id) => String(id)) : [];
  if (usedBy.includes(uid)) {
    return { ok: false, valid: false, reason: 'ALREADY_USED' };
  }

  const sub = Math.max(0, Number(subtotal || 0) || 0);
  const minOrder = Math.max(0, Number(voucher.minOrder || 0) || 0);
  if (sub < minOrder) {
    return { ok: false, valid: false, reason: 'MIN_ORDER_NOT_MET', minOrder };
  }

  const val = Number(voucher.value || 0);
  const rawDiscount = voucher.type === 'percent' ? Math.floor((sub * val) / 100) : val;
  const discount = Math.min(sub, Math.max(0, Math.floor(rawDiscount)));
  const finalPrice = Math.max(0, sub - discount);

  return {
    ok: true,
    valid: true,
    code: voucher.code,
    voucher: cloneVoucher(voucher),
    subtotal: sub,
    discount,
    finalPrice,
  };
}

/**
 * Normalize a voucher code to trimmed uppercase.
 * @param {string} code
 * @returns {string}
 */
export function normalizeCode(code) {
  return String(code || '').trim().toUpperCase();
}

/**
 * List all vouchers sorted by `createdAt` descending.
 */
export function listVouchers() {
  const db = normalizeMap(readJsonSync(DB_PATHS.vouchers, {}));
  return Object.values(db)
    .map((v) => cloneVoucher(v))
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Get a single voucher by code (case-insensitive).
 * @param {string} code
 */
export function getVoucher(code) {
  const normalized = normalizeCode(code);
  if (!normalized) return null;
  const db = normalizeMap(readJsonSync(DB_PATHS.vouchers, {}));
  return db[normalized] ? cloneVoucher(db[normalized]) : null;
}

/**
 * Atomically create a new voucher under per-file lock.
 * @param {{ code: string, type: 'percent' | 'fixed', value: number, minOrder?: number, maxUses?: number, expiresAt?: number | null, active?: boolean }} input
 */
export async function createVoucher(input = {}) {
  const normalized = normalizeCode(input.code);
  if (!normalized || /\s/.test(normalized)) {
    return { ok: false, reason: 'INVALID_CODE' };
  }

  const type = input.type;
  if (type !== 'percent' && type !== 'fixed') {
    return { ok: false, reason: 'INVALID_TYPE' };
  }

  const value = Number(input.value);
  if (!Number.isFinite(value) || value <= 0 || (type === 'percent' && value > 100)) {
    return { ok: false, reason: 'INVALID_VALUE' };
  }

  const minOrderRaw = Number(input.minOrder ?? 0);
  const minOrder = Number.isFinite(minOrderRaw) && minOrderRaw > 0 ? Math.floor(minOrderRaw) : 0;

  const maxUsesRaw = Number(input.maxUses ?? 0);
  const maxUses = Number.isFinite(maxUsesRaw) && maxUsesRaw > 0 ? Math.floor(maxUsesRaw) : 0;

  let expiresAt = null;
  if (input.expiresAt !== null && input.expiresAt !== undefined && input.expiresAt !== '') {
    const exp = Number(input.expiresAt);
    if (!Number.isFinite(exp) || exp <= 0) {
      return { ok: false, reason: 'INVALID_EXPIRES_AT' };
    }
    expiresAt = exp;
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.vouchers, {}, (current) => {
    const db = normalizeMap(current);
    if (db[normalized]) {
      outcome = { ok: false, reason: 'ALREADY_EXISTS', voucher: cloneVoucher(db[normalized]) };
      return db;
    }

    const voucher = {
      code: normalized,
      type,
      value: Math.floor(value),
      minOrder,
      maxUses,
      usedCount: 0,
      usedBy: [],
      expiresAt,
      active: input.active !== false,
      createdAt: Date.now(),
    };

    db[normalized] = voucher;
    outcome = { ok: true, voucher: cloneVoucher(voucher) };
    return db;
  });

  return outcome;
}

/**
 * Atomically delete a voucher by code.
 * @param {string} code
 */
export async function deleteVoucher(code) {
  const normalized = normalizeCode(code);
  if (!normalized) {
    return { ok: false, reason: 'INVALID_CODE' };
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.vouchers, {}, (current) => {
    const db = normalizeMap(current);
    if (!db[normalized]) {
      outcome = { ok: false, reason: 'NOT_FOUND' };
      return db;
    }

    const removed = cloneVoucher(db[normalized]);
    delete db[normalized];
    outcome = { ok: true, voucher: removed };
    return db;
  });

  return outcome;
}

/**
 * Validate a voucher and preview discount & final price without mutating state.
 * @param {string} code
 * @param {number | string} userId
 * @param {number} subtotal
 */
export function previewDiscount(code, userId, subtotal) {
  const voucher = getVoucher(code);
  return evaluateVoucher(voucher, userId, subtotal);
}

/**
 * Atomically validate and redeem a voucher for `userId`.
 * @param {string} code
 * @param {number | string} userId
 * @param {number} subtotal
 */
export async function redeemVoucher(code, userId, subtotal) {
  const normalized = normalizeCode(code);
  if (!normalized) {
    return { ok: false, valid: false, reason: 'NOT_FOUND' };
  }

  const uid = String(userId ?? '').trim();
  let outcome = null;

  await updateJsonLocked(DB_PATHS.vouchers, {}, (current) => {
    const db = normalizeMap(current);
    const voucher = db[normalized] ? cloneVoucher(db[normalized]) : null;
    const evaluation = evaluateVoucher(voucher, uid, subtotal);

    if (!evaluation.ok) {
      outcome = evaluation;
      return db;
    }

    voucher.usedCount += 1;
    voucher.usedBy.push(uid);
    db[normalized] = voucher;

    outcome = {
      ...evaluation,
      voucher: cloneVoucher(voucher),
    };
    return db;
  });

  return outcome;
}

/**
 * Atomically rollback a previously redeemed voucher for `userId`.
 * @param {string} code
 * @param {number | string} userId
 */
export async function rollbackVoucher(code, userId) {
  const normalized = normalizeCode(code);
  const uid = String(userId ?? '').trim();
  if (!normalized || !uid) {
    return { ok: false, reason: 'INVALID_INPUT' };
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.vouchers, {}, (current) => {
    const db = normalizeMap(current);
    if (!db[normalized]) {
      outcome = { ok: false, reason: 'NOT_FOUND' };
      return db;
    }

    const voucher = cloneVoucher(db[normalized]);
    const idx = voucher.usedBy.lastIndexOf(uid);
    if (idx === -1) {
      outcome = { ok: false, reason: 'NOT_REDEEMED', voucher };
      return db;
    }

    voucher.usedBy.splice(idx, 1);
    voucher.usedCount = Math.max(0, voucher.usedCount - 1);
    db[normalized] = voucher;

    outcome = { ok: true, voucher: cloneVoucher(voucher) };
    return db;
  });

  return outcome;
}

export default {
  normalizeCode,
  listVouchers,
  getVoucher,
  createVoucher,
  deleteVoucher,
  previewDiscount,
  redeemVoucher,
  rollbackVoucher,
};
