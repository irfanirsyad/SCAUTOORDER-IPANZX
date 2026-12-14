import { DB_PATHS } from '../paths.js';
import { readJsonSync, updateJsonLocked } from '../jsonStore.js';

const DEFAULT_REFERRALS_DB = { users: {} };

function normalizeReferralsDb(data) {
  const base = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const users =
    base.users && typeof base.users === 'object' && !Array.isArray(base.users) ? base.users : {};
  return { users };
}

function normalizeUserRecord(record) {
  return {
    referredBy:
      record?.referredBy !== undefined && record?.referredBy !== null && record?.referredBy !== ''
        ? String(record.referredBy)
        : null,
    boundAt:
      record?.boundAt !== undefined && record?.boundAt !== null ? Number(record.boundAt) : null,
    firstOrderAwarded: Boolean(record?.firstOrderAwarded),
    awardedAmount: Number(record?.awardedAmount || 0) || 0,
    awardedRef:
      record?.awardedRef !== undefined && record?.awardedRef !== null
        ? String(record.awardedRef)
        : null,
    invitedCount: Number(record?.invitedCount || 0) || 0,
    totalEarned: Number(record?.totalEarned || 0) || 0,
  };
}

/**
 * Get referral stats for a single user ID.
 * @param {number | string} userId
 */
export function getReferralStats(userId) {
  const key = String(userId ?? '').trim();
  if (!key) return normalizeUserRecord(null);
  const db = normalizeReferralsDb(readJsonSync(DB_PATHS.referrals, DEFAULT_REFERRALS_DB));
  return normalizeUserRecord(db.users[key]);
}

/**
 * Atomically bind a referrer to `userId`.
 * Rejects self-referral or users already bound to a referrer; increments referrer's `invitedCount`.
 * @param {number | string} userId
 * @param {number | string} referrerId
 */
export async function bindReferrer(userId, referrerId) {
  const uid = String(userId ?? '').trim();
  const refId = String(referrerId ?? '').trim();

  if (!uid || !refId) {
    return { ok: false, reason: 'INVALID_USER' };
  }
  if (uid === refId) {
    return { ok: false, reason: 'SELF_REFERRAL' };
  }

  let outcome = null;

  await updateJsonLocked(DB_PATHS.referrals, DEFAULT_REFERRALS_DB, (current) => {
    const db = normalizeReferralsDb(current);
    const buyer = normalizeUserRecord(db.users[uid]);

    if (buyer.referredBy) {
      outcome = { ok: false, reason: 'ALREADY_BOUND', referredBy: buyer.referredBy };
      return db;
    }

    const referrer = normalizeUserRecord(db.users[refId]);
    const now = Date.now();

    buyer.referredBy = refId;
    buyer.boundAt = now;
    referrer.invitedCount += 1;

    db.users[uid] = buyer;
    db.users[refId] = referrer;

    outcome = { ok: true, userId: uid, referrerId: refId, boundAt: now };
    return db;
  });

  return outcome;
}

/**
 * Atomically & idempotently award first-purchase referral commission.
 * @param {number | string} buyerId
 * @param {number} orderAmount
 * @param {string | null} [ref=null]
 * @param {{ enabled?: boolean, minOrder?: number, percent?: number }} [opts={}]
 */
export async function awardFirstPurchaseCommission(buyerId, orderAmount, ref = null, opts = {}) {
  if (opts?.enabled === false) {
    return { awarded: false, reason: 'DISABLED' };
  }

  const uid = String(buyerId ?? '').trim();
  if (!uid) {
    return { awarded: false, reason: 'INVALID_USER' };
  }

  const amount = Number(orderAmount || 0);
  const minOrder = Number(opts?.minOrder ?? 1000);
  const percent = Number(opts?.percent ?? 5);

  let outcome = null;

  await updateJsonLocked(DB_PATHS.referrals, DEFAULT_REFERRALS_DB, (current) => {
    const db = normalizeReferralsDb(current);
    const buyer = normalizeUserRecord(db.users[uid]);

    if (!buyer.referredBy) {
      outcome = { awarded: false, reason: 'NO_REFERRER' };
      return db;
    }
    if (buyer.firstOrderAwarded) {
      outcome = { awarded: false, reason: 'ALREADY_AWARDED' };
      return db;
    }
    if (!Number.isFinite(amount) || amount < minOrder) {
      outcome = { awarded: false, reason: 'BELOW_MIN_ORDER', minOrder };
      return db;
    }

    const commission = Math.floor((amount * percent) / 100);
    if (!Number.isFinite(commission) || commission <= 0) {
      outcome = { awarded: false, reason: 'ZERO_COMMISSION' };
      return db;
    }

    const referrerId = buyer.referredBy;
    const referrer = normalizeUserRecord(db.users[referrerId]);

    buyer.firstOrderAwarded = true;
    buyer.awardedAmount = commission;
    buyer.awardedRef = ref !== undefined && ref !== null ? String(ref) : null;
    referrer.totalEarned += commission;

    db.users[uid] = buyer;
    db.users[referrerId] = referrer;

    outcome = { awarded: true, referrerId, commission };
    return db;
  });

  return outcome;
}

export default {
  getReferralStats,
  bindReferrer,
  awardFirstPurchaseCommission,
};
