import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync } from '../jsonStore.js';

let userListCache = null;
let userSetCache = null;
let userMetaCache = null;

function ensureUsersCache() {
  if (userListCache !== null && userSetCache !== null) {
    return { list: userListCache, set: userSetCache };
  }
  const raw = readJsonSync(DB_PATHS.users, []);
  const arr = Array.isArray(raw) ? raw : [];
  const deduped = [];
  const seen = new Set();

  for (const item of arr) {
    if (item === undefined || item === null || item === '') continue;
    const key = String(item);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }

  userListCache = deduped;
  userSetCache = seen;
  return { list: userListCache, set: userSetCache };
}

/**
 * Reset in-memory user & userMeta caches (useful after migration or in tests).
 */
export function resetUsersCache() {
  userListCache = null;
  userSetCache = null;
  userMetaCache = null;
}

/**
 * Return a shallow copy of all registered user IDs.
 */
export function loadUsers() {
  return [...ensureUsersCache().list];
}

/**
 * Persist user list atomically and refresh in-memory Set cache.
 * @param {Array<number | string>} list
 */
export function saveUsers(list) {
  const arr = Array.isArray(list) ? list : [];
  const deduped = [];
  const seen = new Set();

  for (const item of arr) {
    if (item === undefined || item === null || item === '') continue;
    const key = String(item);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }

  writeJsonAtomicSync(DB_PATHS.users, deduped);
  userListCache = deduped;
  userSetCache = seen;
  return [...deduped];
}

/**
 * O(1) check against in-memory Set; writes to disk only when a genuinely new user joins.
 * Accepts either a raw userId or a Telegram user object `{ id }`.
 * @param {number | string | { id: number | string }} userOrId
 * @returns {boolean} true if the user was newly added, false otherwise
 */
export function checkAndAddUser(userOrId) {
  const id = typeof userOrId === 'object' && userOrId !== null ? userOrId.id : userOrId;
  if (id === undefined || id === null || id === '') return false;

  const key = String(id);
  const cache = ensureUsersCache();
  if (cache.set.has(key)) {
    return false;
  }

  cache.set.add(key);
  cache.list.push(id);
  writeJsonAtomicSync(DB_PATHS.users, cache.list);
  return true;
}

// ── User Meta (ported from lib/userMeta.js) ──────────────────────────────

function loadMetaCache() {
  if (userMetaCache !== null) return userMetaCache;
  const raw = readJsonSync(DB_PATHS.userMeta, {});
  userMetaCache = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return userMetaCache;
}

function saveMetaCache() {
  try {
    writeJsonAtomicSync(DB_PATHS.userMeta, loadMetaCache());
  } catch (err) {
    console.error('[userMeta] gagal simpan:', err.message);
  }
}

/**
 * Record user metadata (first seen, last /start, total /start count).
 * Returns snapshot before & after this touch.
 * @param {number | string} id
 * @param {boolean} [isStart=false]
 */
export function touchUserMeta(id, isStart = false) {
  const m = loadMetaCache();
  const k = String(id);
  const now = Date.now();
  const had = Boolean(m[k]);
  const prev = had ? { ...m[k] } : null;

  if (!had) {
    m[k] = { first: now, last: null, count: 0 };
  }
  if (isStart) {
    m[k].last = now;
    m[k].count = (m[k].count || 0) + 1;
  }

  saveMetaCache();
  return {
    known: had,
    prev,
    first: m[k].first,
    last: m[k].last,
    count: m[k].count,
    prevLast: prev?.last || null,
  };
}

/**
 * Get metadata entry for a single user ID (or null).
 * @param {number | string} id
 */
export function getUserMeta(id) {
  const m = loadMetaCache();
  const entry = m[String(id)];
  return entry ? { ...entry } : null;
}

/**
 * Return a shallow copy of all user metadata keyed by userId string.
 */
export function readAllUserMeta() {
  return structuredClone(loadMetaCache());
}

/**
 * Format timestamp in WIB (Asia/Jakarta), matching legacy lib/userMeta.js `wibFull`.
 * @param {number | null | undefined} ts
 */
export function wibFull(ts) {
  if (!ts) return '-';
  return (
    new Date(ts)
      .toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      .replace(/\./g, ':') + ' WIB'
  );
}
