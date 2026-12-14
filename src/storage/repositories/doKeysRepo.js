import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

/**
 * Read DigitalOcean API keys from `database/do_keys.json`.
 * @returns {string[]}
 */
export function readDoKeys() {
  const data = readJsonSync(DB_PATHS.doKeys, []);
  return Array.isArray(data) ? data.map((k) => String(k ?? '')) : [];
}

/**
 * Atomically overwrite DigitalOcean API keys list.
 * @param {string[]} keys
 * @returns {string[]}
 */
export function saveDoKeys(keys) {
  const next = Array.isArray(keys) ? keys.map((k) => String(k ?? '')) : [];
  writeJsonAtomicSync(DB_PATHS.doKeys, next);
  return next;
}

/**
 * Atomically add (or set at optional slot index) a DigitalOcean API key.
 * @param {string} key
 * @param {number | null} [index=null]
 * @returns {Promise<string[]>}
 */
export async function addDoKey(key, index = null) {
  const trimmed = String(key ?? '').trim();
  return updateJsonLocked(DB_PATHS.doKeys, [], (current) => {
    const arr = Array.isArray(current) ? current.map((k) => String(k ?? '')) : [];
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      while (arr.length <= index) arr.push('');
      arr[index] = trimmed;
      return arr;
    }
    if (trimmed) {
      const emptySlot = arr.findIndex((k) => !k || k.trim() === '' || k.trim() === '-');
      if (emptySlot !== -1) {
        arr[emptySlot] = trimmed;
      } else {
        arr.push(trimmed);
      }
    }
    return arr;
  });
}

/**
 * Atomically remove a DigitalOcean API key at `index`.
 * @param {number} index
 * @returns {Promise<string[]>}
 */
export async function removeDoKey(index) {
  const idx = Number(index);
  return updateJsonLocked(DB_PATHS.doKeys, [], (current) => {
    const arr = Array.isArray(current) ? current.map((k) => String(k ?? '')) : [];
    if (Number.isInteger(idx) && idx >= 0 && idx < arr.length) {
      arr.splice(idx, 1);
    }
    return arr;
  });
}
