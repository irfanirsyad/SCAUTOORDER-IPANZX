import fs from 'node:fs';
import {
  DATABASE_DIR,
  VPS_DIR,
  DB_PATHS,
  ROOT_LEGACY_PATHS,
  MIGRATION_MARKER_PATH,
} from './paths.js';
import { ensureDirSync, readJsonSync, writeJsonAtomicSync } from './jsonStore.js';

/** Default initial contents for every database JSON file */
export const DB_DEFAULTS = Object.freeze({
  database: {
    isPanelOpen: true,
    isPanelLegalOpen: true,
    scripts: [],
    apps: [],
    customProducts: [],
    totalPendapatan: 0,
  },
  users: [],
  manualPayments: [],
  games: [],
  dataVps: [],
  orderPanel: { orders: {}, delivered: {} },
  panelApi: {},
  noktel: [],
  nokosm: [],
  settings: {},
  startMedia: {},
  imgCache: {},
  userMeta: {},
  trxLog: { count: 0, users: {} },
  struk: {},
  saldoOtp: {},
  doKeys: [],
  wallets: {},
  vouchers: {},
  referrals: { users: {} },
});

function isStoreDbDefaultOrEmpty(db) {
  if (!db || typeof db !== 'object' || Array.isArray(db)) return true;
  const scriptsLen = Array.isArray(db.scripts) ? db.scripts.length : 0;
  const appsLen = Array.isArray(db.apps) ? db.apps.length : 0;
  const customLen = Array.isArray(db.customProducts) ? db.customProducts.length : 0;
  const rev = Number(db.totalPendapatan || 0);
  return scriptsLen === 0 && appsLen === 0 && customLen === 0 && rev === 0;
}

function scoreStoreDb(db) {
  if (!db || typeof db !== 'object' || Array.isArray(db)) return 0;
  const scriptsLen = Array.isArray(db.scripts) ? db.scripts.length : 0;
  const appsLen = Array.isArray(db.apps) ? db.apps.length : 0;
  const customLen = Array.isArray(db.customProducts) ? db.customProducts.length : 0;
  const rev = Number(db.totalPendapatan || 0) > 0 ? 1 : 0;
  return scriptsLen + appsLen + customLen + rev;
}

function makeManualPaymentFingerprint(p) {
  if (!p || typeof p !== 'object') return '';
  if (p.id !== undefined && p.id !== null && String(p.id) !== '') {
    return `id:${String(p.id)}`;
  }
  return `fp:${String(p.userId ?? '')}:${String(p.timestamp ?? '')}:${String(p.amount ?? '')}:${String(p.itemName ?? '')}`;
}

function migrateSaldoOtpToWallets() {
  if (!fs.existsSync(DB_PATHS.saldoOtp)) return null;
  const saldoMap = readJsonSync(DB_PATHS.saldoOtp, null);
  if (!saldoMap || typeof saldoMap !== 'object' || Array.isArray(saldoMap)) {
    return null;
  }

  const rawWallets = readJsonSync(DB_PATHS.wallets, {});
  const walletsMap =
    rawWallets && typeof rawWallets === 'object' && !Array.isArray(rawWallets) ? rawWallets : {};

  let migratedUsers = 0;
  let totalAmount = 0;
  const now = Date.now();

  for (const [rawUserId, rawBalance] of Object.entries(saldoMap)) {
    const uid = String(rawUserId || '').trim();
    if (!uid) continue;

    const bal = Number(rawBalance);
    if (!Number.isFinite(bal) || bal <= 0) continue;

    if (Object.prototype.hasOwnProperty.call(walletsMap, uid)) {
      continue;
    }

    walletsMap[uid] = {
      balance: bal,
      updatedAt: now,
      history: [
        {
          id: `MIG-${uid}-${now}`,
          type: 'credit',
          amount: bal,
          balanceAfter: bal,
          note: 'Migrasi saldo OTP ke Wallet',
          ref: 'migrate:saldoOtp',
          at: now,
        },
      ],
    };
    migratedUsers += 1;
    totalAmount += bal;
  }

  if (migratedUsers === 0) {
    return null;
  }

  writeJsonAtomicSync(DB_PATHS.wallets, walletsMap);
  return {
    key: 'wallets',
    action: 'migrated_saldoOtp',
    migratedUsers,
    totalAmount,
  };
}

/**
 * Ensure database directories & default JSON files exist, and safely migrate
 * legacy root JSON files (`database.json`, `users.json`, `manual_payments.json`)
 * into `database/*.json` idempotently without deleting root originals.
 */
export function ensureAndMigrateDatabases() {
  ensureDirSync(DATABASE_DIR);
  ensureDirSync(VPS_DIR);

  const seeded = [];
  for (const [key, filePath] of Object.entries(DB_PATHS)) {
    if (!fs.existsSync(filePath)) {
      const defaultData = Object.prototype.hasOwnProperty.call(DB_DEFAULTS, key)
        ? DB_DEFAULTS[key]
        : {};
      writeJsonAtomicSync(filePath, structuredClone(defaultData));
      seeded.push(key);
    }
  }

  const saldoMigration = migrateSaldoOtpToWallets();

  const existingMarker = readJsonSync(MIGRATION_MARKER_PATH, null);
  if (existingMarker && existingMarker.completed === true) {
    return {
      skipped: true,
      seeded,
      migrated: saldoMigration ? [saldoMigration] : [],
      marker: existingMarker,
      markerPath: MIGRATION_MARKER_PATH,
    };
  }

  const migrated = [];
  if (saldoMigration) {
    migrated.push(saldoMigration);
  }

  // 1. Migrate legacy root users.json -> database/users.json (unique merge)
  if (fs.existsSync(ROOT_LEGACY_PATHS.users)) {
    const legacyUsers = readJsonSync(ROOT_LEGACY_PATHS.users, null);
    if (Array.isArray(legacyUsers) && legacyUsers.length > 0) {
      const targetUsers = readJsonSync(DB_PATHS.users, []);
      const targetArr = Array.isArray(targetUsers) ? targetUsers : [];
      const seen = new Set(targetArr.map((id) => String(id)));
      let addedCount = 0;

      for (const id of legacyUsers) {
        if (id === undefined || id === null || id === '') continue;
        const k = String(id);
        if (!seen.has(k)) {
          seen.add(k);
          targetArr.push(id);
          addedCount += 1;
        }
      }

      if (addedCount > 0) {
        writeJsonAtomicSync(DB_PATHS.users, targetArr);
        migrated.push({ key: 'users', action: 'merged', added: addedCount, total: targetArr.length });
      }
    }
  }

  // 2. Migrate legacy root database.json -> database/database.json if richer
  if (fs.existsSync(ROOT_LEGACY_PATHS.database)) {
    const legacyDb = readJsonSync(ROOT_LEGACY_PATHS.database, null);
    if (legacyDb && typeof legacyDb === 'object' && !Array.isArray(legacyDb)) {
      const targetDb = readJsonSync(DB_PATHS.database, structuredClone(DB_DEFAULTS.database));
      const legacyScore = scoreStoreDb(legacyDb);
      const targetScore = scoreStoreDb(targetDb);

      if ((isStoreDbDefaultOrEmpty(targetDb) && legacyScore > 0) || legacyScore > targetScore) {
        const mergedDb = {
          ...structuredClone(DB_DEFAULTS.database),
          ...targetDb,
          ...legacyDb,
          scripts: Array.isArray(legacyDb.scripts) ? legacyDb.scripts : targetDb.scripts || [],
          apps: Array.isArray(legacyDb.apps) ? legacyDb.apps : targetDb.apps || [],
          customProducts: Array.isArray(legacyDb.customProducts)
            ? legacyDb.customProducts
            : targetDb.customProducts || [],
          totalPendapatan: Math.max(
            Number(legacyDb.totalPendapatan || 0),
            Number(targetDb.totalPendapatan || 0)
          ),
        };
        writeJsonAtomicSync(DB_PATHS.database, mergedDb);
        migrated.push({ key: 'database', action: 'migrated', legacyScore, targetScore });
      }
    }
  }

  // 3. Migrate legacy root manual_payments.json -> database/manual_payments.json
  if (fs.existsSync(ROOT_LEGACY_PATHS.manualPayments)) {
    const legacyPayments = readJsonSync(ROOT_LEGACY_PATHS.manualPayments, null);
    if (Array.isArray(legacyPayments) && legacyPayments.length > 0) {
      const targetPayments = readJsonSync(DB_PATHS.manualPayments, []);
      const targetArr = Array.isArray(targetPayments) ? targetPayments : [];
      const seen = new Set(targetArr.map(makeManualPaymentFingerprint).filter(Boolean));
      let addedCount = 0;

      for (const entry of legacyPayments) {
        if (!entry || typeof entry !== 'object') continue;
        const fp = makeManualPaymentFingerprint(entry);
        if (!fp || !seen.has(fp)) {
          if (fp) seen.add(fp);
          targetArr.push(entry);
          addedCount += 1;
        }
      }

      if (addedCount > 0) {
        writeJsonAtomicSync(DB_PATHS.manualPayments, targetArr);
        migrated.push({ key: 'manualPayments', action: 'merged', added: addedCount, total: targetArr.length });
      }
    }
  }

  const marker = {
    completed: true,
    migratedAt: new Date().toISOString(),
    seeded,
    migrated,
  };
  writeJsonAtomicSync(MIGRATION_MARKER_PATH, marker);

  return {
    skipped: false,
    seeded,
    migrated,
    marker,
    markerPath: MIGRATION_MARKER_PATH,
  };
}
