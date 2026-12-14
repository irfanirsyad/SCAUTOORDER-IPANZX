import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

const DEFAULT_ORDER_PANEL_DB = { orders: {}, delivered: {} };

function normalizeOrderPanelDb(data) {
  const base = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    ...base,
    orders: base.orders && typeof base.orders === 'object' && !Array.isArray(base.orders) ? base.orders : {},
    delivered:
      base.delivered && typeof base.delivered === 'object' && !Array.isArray(base.delivered) ? base.delivered : {},
  };
}

/**
 * Read auto-order panel database (`database/order_panel.json`).
 */
export function readOrderPanelDB() {
  return normalizeOrderPanelDb(readJsonSync(DB_PATHS.orderPanel, DEFAULT_ORDER_PANEL_DB));
}

/**
 * Atomically save auto-order panel database.
 * @param {Record<string, any>} data
 */
export function saveOrderPanelDB(data) {
  const normalized = normalizeOrderPanelDb(data);
  writeJsonAtomicSync(DB_PATHS.orderPanel, normalized);
  return normalized;
}

/**
 * Atomically mutate auto-order panel database under per-file lock.
 * @param {(db: Record<string, any>) => Record<string, any> | void | Promise<Record<string, any> | void>} mutator
 */
export async function updateOrderPanelDB(mutator) {
  return updateJsonLocked(DB_PATHS.orderPanel, DEFAULT_ORDER_PANEL_DB, async (current) => {
    const normalized = normalizeOrderPanelDb(current);
    const next = await mutator(normalized);
    return normalizeOrderPanelDb(next === undefined ? normalized : next);
  });
}

/**
 * Read Pterodactyl panel API override config (`database/panel_api.json`).
 */
export function readPanelApi() {
  const data = readJsonSync(DB_PATHS.panelApi, {});
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

/**
 * Atomically save Pterodactyl panel API override config.
 * @param {Record<string, any>} data
 */
export function savePanelApi(data) {
  const next = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  writeJsonAtomicSync(DB_PATHS.panelApi, next);
  return next;
}

/**
 * Clear Pterodactyl panel API override config (`{}`).
 */
export function clearPanelApi() {
  writeJsonAtomicSync(DB_PATHS.panelApi, {});
  return {};
}
