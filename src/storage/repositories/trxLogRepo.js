import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

const DEFAULT_TRX_LOG = { count: 0, users: {} };

function normalizeTrxLog(data) {
  const base = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    count: Number(base.count || 0),
    users: base.users && typeof base.users === 'object' && !Array.isArray(base.users) ? base.users : {},
  };
}

function applyEntry(db, entry = {}) {
  db.count = (db.count || 0) + 1;
  const id = String(entry.userId || '0');
  const u = db.users[id] || { name: '-', username: '', total: 0, count: 0 };
  u.name = entry.name || u.name;
  u.username = entry.username || u.username;
  u.total += Number(entry.total || 0);
  u.count += 1;
  u.last = Date.now();
  db.users[id] = u;
  return db;
}

/**
 * Load transaction log (`database/trx_log.json`).
 */
export function load() {
  return normalizeTrxLog(readJsonSync(DB_PATHS.trxLog, DEFAULT_TRX_LOG));
}

/**
 * Synchronously record a completed transaction (legacy `lib/trxLog.js` parity).
 * @param {{ userId?: number | string, name?: string, username?: string, total?: number }} entry
 */
export function add(entry) {
  try {
    const db = applyEntry(load(), entry);
    writeJsonAtomicSync(DB_PATHS.trxLog, db, { pretty: false });
    return db;
  } catch (err) {
    console.error('[trxLog]', err.message);
    return null;
  }
}

/**
 * Async locked variant for recording a completed transaction safely under concurrency.
 * @param {{ userId?: number | string, name?: string, username?: string, total?: number }} entry
 */
export async function record(entry) {
  try {
    return await updateJsonLocked(DB_PATHS.trxLog, DEFAULT_TRX_LOG, (current) => {
      return applyEntry(normalizeTrxLog(current), entry);
    });
  } catch (err) {
    console.error('[trxLog]', err.message);
    return null;
  }
}

/**
 * Compute aggregate count and top-buyers leaderboard.
 * @param {number} [limit=10]
 */
export function stats(limit = 10) {
  const db = load();
  const top = Object.entries(db.users || {})
    .map(([id, u]) => ({ id, ...u }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
  return { count: db.count || 0, top };
}

export function getStats(limit = 10) {
  return stats(limit);
}

export function getLeaderboard(limit = 10) {
  return stats(limit).top;
}

export default { load, add, record, stats, getStats, getLeaderboard };
