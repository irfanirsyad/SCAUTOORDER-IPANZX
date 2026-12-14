import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

/**
 * Read the games list (`database/games.json`).
 */
export function readGamesDB() {
  const data = readJsonSync(DB_PATHS.games, []);
  return Array.isArray(data) ? data : [];
}

/**
 * Atomically save the games list (`database/games.json`).
 * @param {Array<Record<string, any>>} data
 */
export function saveGamesDB(data) {
  const next = Array.isArray(data) ? data : [];
  writeJsonAtomicSync(DB_PATHS.games, next);
  return next;
}

/**
 * Atomically mutate the games list under per-file lock.
 * @param {(games: Array<Record<string, any>>) => Array<Record<string, any>> | void | Promise<Array<Record<string, any>> | void>} mutator
 */
export async function updateGamesDB(mutator) {
  return updateJsonLocked(DB_PATHS.games, [], async (current) => {
    const list = Array.isArray(current) ? current : [];
    const next = await mutator(list);
    const out = next === undefined ? list : next;
    return Array.isArray(out) ? out : [];
  });
}
