import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Root project directory */
export const ROOT_DIR = path.resolve(__dirname, '..', '..');

/** Primary JSON database directory */
export const DATABASE_DIR = path.join(ROOT_DIR, 'database');

/** Static assets directory */
export const ASSETS_DIR = path.join(ROOT_DIR, 'assets');

/** Per-user VPS storage directory */
export const VPS_DIR = path.join(DATABASE_DIR, 'vps');

/** Idempotent migration marker file */
export const MIGRATION_MARKER_PATH = path.join(DATABASE_DIR, '.migrated.json');

/** Canonical paths for all database JSON files inside database/ */
export const DB_PATHS = Object.freeze({
  database: path.join(DATABASE_DIR, 'database.json'),
  users: path.join(DATABASE_DIR, 'users.json'),
  manualPayments: path.join(DATABASE_DIR, 'manual_payments.json'),
  games: path.join(DATABASE_DIR, 'games.json'),
  dataVps: path.join(DATABASE_DIR, 'data_vps.json'),
  orderPanel: path.join(DATABASE_DIR, 'order_panel.json'),
  panelApi: path.join(DATABASE_DIR, 'panel_api.json'),
  noktel: path.join(DATABASE_DIR, 'noktel.json'),
  nokosm: path.join(DATABASE_DIR, 'nokosm.json'),
  settings: path.join(DATABASE_DIR, 'settings.json'),
  startMedia: path.join(DATABASE_DIR, 'start_media.json'),
  imgCache: path.join(DATABASE_DIR, 'img_cache.json'),
  userMeta: path.join(DATABASE_DIR, 'user_meta.json'),
  trxLog: path.join(DATABASE_DIR, 'trx_log.json'),
  struk: path.join(DATABASE_DIR, 'struk.json'),
  saldoOtp: path.join(DATABASE_DIR, 'saldoOtp.json'),
  doKeys: path.join(DATABASE_DIR, 'do_keys.json'),
  premiumEmoji: path.join(DATABASE_DIR, 'premium_emoji.json'),
  wallets: path.join(DATABASE_DIR, 'wallets.json'),
  vouchers: path.join(DATABASE_DIR, 'vouchers.json'),
  referrals: path.join(DATABASE_DIR, 'referrals.json'),
  configOverrides: path.join(DATABASE_DIR, 'config_overrides.json'),
});

/** Legacy root JSON file paths used only for one-time safe migration */
export const ROOT_LEGACY_PATHS = Object.freeze({
  database: path.join(ROOT_DIR, 'database.json'),
  users: path.join(ROOT_DIR, 'users.json'),
  manualPayments: path.join(ROOT_DIR, 'manual_payments.json'),
});
