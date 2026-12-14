import fs from 'node:fs';
import path from 'node:path';
import { DB_PATHS, VPS_DIR } from '../paths.js';
import { ensureDirSync, readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

function getUserVpsPath(userId) {
  const safeId = String(userId ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) {
    throw new Error('Invalid userId for VPS file path');
  }
  return path.join(VPS_DIR, `${safeId}.json`);
}

/**
 * Read global VPS orders log (`database/data_vps.json`).
 */
export function readVpsOrders() {
  const data = readJsonSync(DB_PATHS.dataVps, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Atomically overwrite global VPS orders log (`database/data_vps.json`).
 * @param {Array<Record<string, any>>} data
 */
export function saveVpsOrders(data) {
  const next = Array.isArray(data) ? data : [];
  writeJsonAtomicSync(DB_PATHS.dataVps, next);
  return next;
}

/**
 * Atomically append a VPS order entry to `database/data_vps.json`.
 * @param {Record<string, any>} order
 */
export async function addVpsOrder(order) {
  return updateJsonLocked(DB_PATHS.dataVps, [], (current) => {
    const arr = Array.isArray(current) ? current : [];
    arr.push(order);
    return arr;
  });
}

/**
 * Read a single user's VPS list from `database/vps/<userId>.json`.
 * @param {number | string} userId
 */
export function readUserVps(userId) {
  const filePath = getUserVpsPath(userId);
  const data = readJsonSync(filePath, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Atomically save a single user's VPS list to `database/vps/<userId>.json`.
 * @param {number | string} userId
 * @param {Array<Record<string, any>>} list
 */
export function saveUserVps(userId, list) {
  const filePath = getUserVpsPath(userId);
  const next = Array.isArray(list) ? list : [];
  writeJsonAtomicSync(filePath, next);
  return next;
}

/**
 * Atomically mutate a user's VPS list under per-file lock.
 * @param {number | string} userId
 * @param {(list: Array<Record<string, any>>) => Array<Record<string, any>> | void | Promise<Array<Record<string, any>> | void>} mutator
 */
export async function updateUserVps(userId, mutator) {
  const filePath = getUserVpsPath(userId);
  return updateJsonLocked(filePath, [], async (current) => {
    const arr = Array.isArray(current) ? current : [];
    const next = await mutator(arr);
    const out = next === undefined ? arr : next;
    return Array.isArray(out) ? out : [];
  });
}

/**
 * List all per-user VPS records in `database/vps/*.json`.
 * @returns {Array<{ userId: string, items: Array<Record<string, any>> }>}
 */
export function listAllUserVps() {
  ensureDirSync(VPS_DIR);
  const entries = fs.readdirSync(VPS_DIR, { withFileTypes: true });
  const results = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const userId = entry.name.slice(0, -5);
    const items = readJsonSync(path.join(VPS_DIR, entry.name), []);
    results.push({
      userId,
      items: Array.isArray(items) ? items : [],
    });
  }

  results.sort((a, b) => a.userId.localeCompare(b.userId));
  return results;
}
