import crypto from 'node:crypto';
import { DB_PATHS } from '../paths.js';
import { readJsonSync, updateJsonLocked } from '../jsonStore.js';

const MAX_HISTORY = 100;

function normalizeMap(data) {
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function normalizeUserId(userId) {
  return String(userId ?? '').trim();
}

function normalizeWalletRecord(record) {
  const rawBalance = Number(record?.balance ?? 0);
  const balance = Number.isFinite(rawBalance) && rawBalance > 0 ? rawBalance : 0;
  const rawUpdatedAt = Number(record?.updatedAt ?? 0);
  const updatedAt = Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0 ? rawUpdatedAt : 0;
  const history = Array.isArray(record?.history)
    ? record.history.slice(0, MAX_HISTORY).map((item) => ({ ...item }))
    : [];
  return { balance, updatedAt, history };
}

function makeEntryId(prefix) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function buildEntry(prefix, type, amount, balanceAfter, meta = {}, at = Date.now()) {
  return {
    id: makeEntryId(prefix),
    type: String(type || 'credit'),
    amount,
    balanceAfter,
    note: String(meta?.note || ''),
    ref: meta?.ref ?? null,
    at,
  };
}

async function applyCredit(userId, amount, meta = {}, defaultType = 'credit', idPrefix = 'CRD') {
  const key = normalizeUserId(userId);
  const amt = Number(amount);

  if (!key || !Number.isFinite(amt) || amt <= 0) {
    return {
      ok: false,
      reason: 'INVALID_AMOUNT',
      balance: key ? getBalance(key) : 0,
    };
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.wallets, {}, (current) => {
    const db = normalizeMap(current);
    const wallet = normalizeWalletRecord(db[key]);
    const now = Date.now();
    const nextBalance = wallet.balance + amt;
    const entry = buildEntry(
      idPrefix,
      meta?.type || defaultType,
      amt,
      nextBalance,
      meta,
      now
    );

    db[key] = {
      balance: nextBalance,
      updatedAt: now,
      history: [entry, ...wallet.history].slice(0, MAX_HISTORY),
    };

    outcome = { ok: true, balance: nextBalance, entry };
    return db;
  });

  return outcome;
}

/**
 * Get a user's wallet snapshot (`balance`, `updatedAt`, `history`).
 * @param {number | string} userId
 * @returns {{ balance: number, updatedAt: number, history: Array<{ id: string, type: string, amount: number, balanceAfter: number, note: string, ref: string | null, at: number }> }}
 */
export function getWallet(userId) {
  const key = normalizeUserId(userId);
  if (!key) {
    return { balance: 0, updatedAt: 0, history: [] };
  }
  const db = normalizeMap(readJsonSync(DB_PATHS.wallets, {}));
  return normalizeWalletRecord(db[key]);
}

/**
 * Get current wallet balance for a user.
 * @param {number | string} userId
 * @returns {number}
 */
export function getBalance(userId) {
  return getWallet(userId).balance;
}

/**
 * Get latest wallet history entries for a user.
 * @param {number | string} userId
 * @param {number} [limit=15]
 */
export function getHistory(userId, limit = 15) {
  const parsed = Number(limit);
  const safeLimit = Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 15;
  if (safeLimit === 0) return [];
  return getWallet(userId).history.slice(0, safeLimit);
}

/**
 * Atomically credit `amount` to `userId`'s wallet.
 * @param {number | string} userId
 * @param {number} amount
 * @param {{ type?: string, note?: string, ref?: string | null }} [meta={}]
 */
export async function credit(userId, amount, meta = {}) {
  return applyCredit(userId, amount, meta, 'credit', 'CRD');
}

/**
 * Atomically debit `amount` from `userId`'s wallet under per-file lock.
 * Validates `amount > 0` and `balance >= amount`; never allows negative balance.
 * @param {number | string} userId
 * @param {number} amount
 * @param {{ type?: string, note?: string, ref?: string | null }} [meta={}]
 * @returns {Promise<{ ok: true, balance: number, entry: object } | { ok: false, reason: 'INSUFFICIENT_BALANCE' | 'INVALID_AMOUNT', balance: number }>}
 */
export async function debit(userId, amount, meta = {}) {
  const key = normalizeUserId(userId);
  const amt = Number(amount);

  if (!key || !Number.isFinite(amt) || amt <= 0) {
    return {
      ok: false,
      reason: 'INVALID_AMOUNT',
      balance: key ? getBalance(key) : 0,
    };
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.wallets, {}, (current) => {
    const db = normalizeMap(current);
    const wallet = normalizeWalletRecord(db[key]);

    if (wallet.balance < amt) {
      outcome = {
        ok: false,
        reason: 'INSUFFICIENT_BALANCE',
        balance: wallet.balance,
      };
      return db;
    }

    const now = Date.now();
    const nextBalance = wallet.balance - amt;
    const entry = buildEntry(
      'DBT',
      meta?.type || 'debit',
      amt,
      nextBalance,
      meta,
      now
    );

    db[key] = {
      balance: nextBalance,
      updatedAt: now,
      history: [entry, ...wallet.history].slice(0, MAX_HISTORY),
    };

    outcome = { ok: true, balance: nextBalance, entry };
    return db;
  });

  return outcome;
}

/**
 * Atomically refund `amount` back to `userId`'s wallet.
 * @param {number | string} userId
 * @param {number} amount
 * @param {{ type?: string, note?: string, ref?: string | null }} [meta={}]
 */
export async function refund(userId, amount, meta = {}) {
  return applyCredit(userId, amount, meta, 'refund', 'RFD');
}

/**
 * Atomically adjust balance by owner (`delta` positive or negative).
 * Clamps negative adjustments so balance never drops below 0.
 * @param {number | string} userId
 * @param {number} delta
 * @param {string} [note='']
 * @returns {Promise<{ ok: boolean, balance: number, appliedDelta: number, reason?: string }>}
 */
export async function adjustByOwner(userId, delta, note = '') {
  const key = normalizeUserId(userId);
  const d = Number(delta);

  if (!key || !Number.isFinite(d) || d === 0) {
    return {
      ok: false,
      reason: 'INVALID_AMOUNT',
      balance: key ? getBalance(key) : 0,
      appliedDelta: 0,
    };
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.wallets, {}, (current) => {
    const db = normalizeMap(current);
    const wallet = normalizeWalletRecord(db[key]);
    const prev = wallet.balance;
    const nextBalance = Math.max(0, prev + d);
    const appliedDelta = nextBalance - prev;

    if (appliedDelta === 0) {
      outcome = { ok: true, balance: prev, appliedDelta: 0 };
      return db;
    }

    const now = Date.now();
    const entry = buildEntry(
      'ADJ',
      appliedDelta > 0 ? 'owner_credit' : 'owner_debit',
      Math.abs(appliedDelta),
      nextBalance,
      { note: note || 'Penyesuaian saldo oleh owner', ref: 'owner' },
      now
    );

    db[key] = {
      balance: nextBalance,
      updatedAt: now,
      history: [entry, ...wallet.history].slice(0, MAX_HISTORY),
    };

    outcome = { ok: true, balance: nextBalance, appliedDelta };
    return db;
  });

  return outcome;
}

/**
 * List all wallets sorted by balance descending, then updatedAt descending.
 */
export function listWallets() {
  const db = normalizeMap(readJsonSync(DB_PATHS.wallets, {}));
  return Object.entries(db)
    .map(([userId, record]) => ({
      userId,
      ...normalizeWalletRecord(record),
    }))
    .sort((a, b) => b.balance - a.balance || b.updatedAt - a.updatedAt);
}

export default {
  getWallet,
  getBalance,
  getHistory,
  credit,
  debit,
  refund,
  adjustByOwner,
  listWallets,
};
