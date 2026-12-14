import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

export const DEFAULT_STORE_DB = Object.freeze({
  isPanelOpen: true,
  isPanelLegalOpen: true,
  scripts: [],
  apps: [],
  customProducts: [],
  totalPendapatan: 0,
});

function normalizeStoreDb(data) {
  const base = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    ...base,
    isPanelOpen: base.isPanelOpen !== undefined ? Boolean(base.isPanelOpen) : true,
    isPanelLegalOpen: base.isPanelLegalOpen !== undefined ? Boolean(base.isPanelLegalOpen) : true,
    scripts: Array.isArray(base.scripts) ? base.scripts : [],
    apps: Array.isArray(base.apps) ? base.apps : [],
    customProducts: Array.isArray(base.customProducts) ? base.customProducts : [],
    totalPendapatan: Number(base.totalPendapatan || 0),
  };
}

/**
 * Read the store database (`database/database.json`) with normalized fields.
 */
export function readDb() {
  return normalizeStoreDb(readJsonSync(DB_PATHS.database, DEFAULT_STORE_DB));
}

/**
 * Atomically persist the store database.
 * @param {Record<string, any>} db
 */
export function saveDb(db) {
  const normalized = normalizeStoreDb(db);
  writeJsonAtomicSync(DB_PATHS.database, normalized);
  return normalized;
}

/**
 * Atomically mutate the store database under per-file lock.
 * @param {(db: Record<string, any>) => Record<string, any> | void | Promise<Record<string, any> | void>} mutator
 */
export async function updateDb(mutator) {
  return updateJsonLocked(DB_PATHS.database, DEFAULT_STORE_DB, async (current) => {
    const normalized = normalizeStoreDb(current);
    const next = await mutator(normalized);
    return normalizeStoreDb(next === undefined ? normalized : next);
  });
}

/**
 * Atomically increment QRIS / store `totalPendapatan`.
 * @param {number} amount
 */
export async function addRevenue(amount) {
  const delta = Number(amount || 0);
  if (!Number.isFinite(delta) || delta === 0) {
    return readDb();
  }
  return updateDb((db) => {
    db.totalPendapatan = Number(db.totalPendapatan || 0) + delta;
    return db;
  });
}
