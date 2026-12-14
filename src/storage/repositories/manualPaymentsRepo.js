import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

function generateManualPaymentId() {
  return `MP-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function findIndexByIdOrIndex(list, idOrIndex) {
  const target = String(idOrIndex);
  const byId = list.findIndex((p) => p && p.id !== undefined && String(p.id) === target);
  if (byId !== -1) return byId;

  if (/^\d+$/.test(target)) {
    const numIdx = Number(target);
    if (numIdx >= 0 && numIdx < list.length) {
      return numIdx;
    }
  }
  return -1;
}

/**
 * Read all manual payment entries.
 */
export function readManualPayments() {
  const data = readJsonSync(DB_PATHS.manualPayments, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Atomically overwrite manual payment list.
 * @param {Array<Record<string, any>>} list
 */
export function saveManualPayments(list) {
  const next = Array.isArray(list) ? list : [];
  writeJsonAtomicSync(DB_PATHS.manualPayments, next);
  return next;
}

/**
 * Atomically append a manual payment entry with a unique `MP-...` ID.
 * @param {Record<string, any>} entry
 */
export async function addManualPayment(entry) {
  const item = {
    ...(entry && typeof entry === 'object' ? entry : {}),
    id: entry?.id || generateManualPaymentId(),
  };

  await updateJsonLocked(DB_PATHS.manualPayments, [], (list) => {
    const arr = Array.isArray(list) ? list : [];
    arr.push(item);
    return arr;
  });

  return item;
}

/**
 * Find a manual payment by `p.id === String(idOrIndex)` first, falling back to numeric index.
 * @param {string | number} idOrIndex
 * @param {Array<Record<string, any>>} [listOverride]
 */
export function findManualPayment(idOrIndex, listOverride = null) {
  const list = Array.isArray(listOverride) ? listOverride : readManualPayments();
  const idx = findIndexByIdOrIndex(list, idOrIndex);
  return idx !== -1 ? list[idx] : null;
}

/**
 * Atomically update a manual payment entry by ID or legacy numeric index.
 * @param {string | number} idOrIndex
 * @param {Record<string, any> | ((item: Record<string, any>) => Record<string, any> | void)} patchOrUpdater
 */
export async function updateManualPayment(idOrIndex, patchOrUpdater) {
  let updated = null;
  await updateJsonLocked(DB_PATHS.manualPayments, [], (list) => {
    const arr = Array.isArray(list) ? list : [];
    const idx = findIndexByIdOrIndex(arr, idOrIndex);
    if (idx === -1) return arr;

    const current = arr[idx];
    if (typeof patchOrUpdater === 'function') {
      const res = patchOrUpdater(current);
      arr[idx] = res === undefined ? current : res;
    } else if (patchOrUpdater && typeof patchOrUpdater === 'object') {
      arr[idx] = { ...current, ...patchOrUpdater };
    }
    updated = arr[idx];
    return arr;
  });
  return updated;
}

/**
 * Atomically remove a manual payment by ID or legacy numeric index.
 * Returns the removed item, or null if not found.
 * @param {string | number} idOrIndex
 */
export async function removeManualPayment(idOrIndex) {
  let removed = null;
  await updateJsonLocked(DB_PATHS.manualPayments, [], (list) => {
    const arr = Array.isArray(list) ? list : [];
    const idx = findIndexByIdOrIndex(arr, idOrIndex);
    if (idx === -1) return arr;
    removed = arr[idx];
    arr.splice(idx, 1);
    return arr;
  });
  return removed;
}
