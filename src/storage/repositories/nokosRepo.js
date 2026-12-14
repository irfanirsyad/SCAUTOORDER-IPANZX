import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

export const HOLD_MS = 15 * 60 * 1000;

/**
 * Create a repository for a Nokos inventory file (`'noktel'` or `'nokosm'`).
 * @param {'noktel' | 'nokosm'} kind
 */
export function createNokosRepo(kind) {
  if (kind !== 'noktel' && kind !== 'nokosm') {
    throw new Error(`Invalid nokos repo kind: "${kind}". Expected "noktel" or "nokosm".`);
  }

  const filePath = DB_PATHS[kind];

  function read() {
    const data = readJsonSync(filePath, []);
    return Array.isArray(data) ? data : [];
  }

  function save(list) {
    const next = Array.isArray(list) ? list : [];
    writeJsonAtomicSync(filePath, next);
    return next;
  }

  /**
   * Check whether a nokos item is available for purchase/reservation.
   * Supports both `isFree(item, userId, now)` and `isFree(item, now)` (when 2nd arg is a timestamp > 1e12).
   * @param {Record<string, any> | null | undefined} item
   * @param {number | string | null} [userIdOrNow=null]
   * @param {number} [now=Date.now()]
   */
  function isFree(item, userIdOrNow = null, now = Date.now()) {
    if (!item || item.status !== 'available') return false;

    let userId = userIdOrNow;
    let checkTime = now;
    if (typeof userIdOrNow === 'number' && userIdOrNow > 1e12 && arguments.length < 3) {
      checkTime = userIdOrNow;
      userId = null;
    }

    if (item.reservedUntil && item.reservedUntil > checkTime) {
      if (userId === null || userId === undefined || String(item.reservedBy) !== String(userId)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Atomically reserve an available item for `userId` for `HOLD_MS` (releasing any prior holds by `userId`).
   * @param {string} id
   * @param {number | string} userId
   */
  async function hold(id, userId) {
    let result = { ok: false, reason: 'unavailable', item: null };
    const now = Date.now();

    await updateJsonLocked(filePath, [], (list) => {
      const arr = Array.isArray(list) ? list : [];
      const target = arr.find((x) => x && String(x.id) === String(id));

      if (!target || !isFree(target, userId, now)) {
        result = { ok: false, reason: target ? 'unavailable' : 'not_found', item: null };
        return arr;
      }

      // Release any previous reservations held by this user
      for (const item of arr) {
        if (
          item &&
          item.status === 'available' &&
          item.reservedBy !== undefined &&
          String(item.reservedBy) === String(userId)
        ) {
          delete item.reservedBy;
          delete item.reservedUntil;
        }
      }

      target.reservedBy = userId;
      target.reservedUntil = now + HOLD_MS;
      result = { ok: true, reason: null, item: { ...target } };
      return arr;
    });

    return result;
  }

  /**
   * Atomically release any active holds owned by `userId`.
   * @param {number | string} userId
   */
  async function release(userId) {
    let releasedCount = 0;
    await updateJsonLocked(filePath, [], (list) => {
      const arr = Array.isArray(list) ? list : [];
      for (const item of arr) {
        if (
          item &&
          item.status === 'available' &&
          item.reservedBy !== undefined &&
          String(item.reservedBy) === String(userId)
        ) {
          delete item.reservedBy;
          delete item.reservedUntil;
          releasedCount += 1;
        }
      }
      return arr;
    });
    return releasedCount;
  }

  /**
   * Atomically claim an item for delivery, preventing double-sell race conditions.
   * Allows idempotent delivery if already sold to the same `userId`.
   * @param {string} id
   * @param {number | string} userId
   * @param {{ soldName?: string, soldUsername?: string }} [meta]
   */
  async function claimForDelivery(id, userId, meta = {}) {
    let result = { ok: false, reason: 'not_found', item: null };
    const now = Date.now();

    await updateJsonLocked(filePath, [], (list) => {
      const arr = Array.isArray(list) ? list : [];
      const target = arr.find((x) => x && String(x.id) === String(id));

      if (!target) {
        result = { ok: false, reason: 'not_found', item: null };
        return arr;
      }

      if (target.status === 'sold' && String(target.soldTo) !== String(userId)) {
        result = { ok: false, reason: 'already_sold', item: { ...target } };
        return arr;
      }

      if (
        target.status !== 'sold' &&
        target.reservedUntil &&
        target.reservedUntil > now &&
        String(target.reservedBy) !== String(userId)
      ) {
        result = { ok: false, reason: 'reserved_by_other', item: { ...target } };
        return arr;
      }

      target.status = 'sold';
      target.soldTo = userId;
      target.soldAt = target.soldAt || now;
      if (meta.soldName !== undefined) target.soldName = meta.soldName;
      if (meta.soldUsername !== undefined) target.soldUsername = meta.soldUsername;
      delete target.reservedBy;
      delete target.reservedUntil;

      result = { ok: true, reason: null, item: { ...target } };
      return arr;
    });

    return result;
  }

  /**
   * Atomically mutate the nokos list under per-file lock.
   * @param {(list: Array<Record<string, any>>) => Array<Record<string, any>> | void | Promise<Array<Record<string, any>> | void>} mutator
   */
  async function update(mutator) {
    return updateJsonLocked(filePath, [], async (current) => {
      const arr = Array.isArray(current) ? current : [];
      const next = await mutator(arr);
      const out = next === undefined ? arr : next;
      return Array.isArray(out) ? out : [];
    });
  }

  return {
    kind,
    filePath,
    HOLD_MS,
    read,
    save,
    isFree,
    hold,
    release,
    claimForDelivery,
    update,
  };
}

export const noktelRepo = createNokosRepo('noktel');
export const nokosmRepo = createNokosRepo('nokosm');
