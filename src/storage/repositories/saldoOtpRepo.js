import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

function normalizeSaldoMap(data) {
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

/**
 * Read OTP balance map (`database/saldoOtp.json`).
 * @returns {Record<string, number>}
 */
export function readSaldoOtp() {
  return normalizeSaldoMap(readJsonSync(DB_PATHS.saldoOtp, {}));
}

/**
 * Atomically overwrite OTP balance map.
 * @param {Record<string, number>} data
 */
export function saveSaldoOtp(data) {
  const next = normalizeSaldoMap(data);
  writeJsonAtomicSync(DB_PATHS.saldoOtp, next);
  return next;
}

/**
 * Get current OTP balance for a single user ID.
 * @param {number | string} userId
 */
export function getSaldoOtp(userId) {
  const data = readSaldoOtp();
  return Number(data[String(userId)] || 0);
}

/**
 * Atomically credit `amount` to `userId`'s OTP balance under per-file lock.
 * Returns the updated balance for that user.
 * @param {number | string} userId
 * @param {number} amount
 * @returns {Promise<number>}
 */
export async function creditSaldoOtp(userId, amount) {
  const key = String(userId);
  const delta = Number(amount || 0);
  let nextBalance = 0;

  await updateJsonLocked(DB_PATHS.saldoOtp, {}, (current) => {
    const db = normalizeSaldoMap(current);
    nextBalance = Number(db[key] || 0) + delta;
    db[key] = nextBalance;
    return db;
  });

  return nextBalance;
}
