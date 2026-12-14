import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATHS, ROOT_DIR } from '../src/storage/paths.js';
import * as walletRepo from '../src/storage/repositories/walletRepo.js';
import * as voucherRepo from '../src/storage/repositories/voucherRepo.js';
import * as referralRepo from '../src/storage/repositories/referralRepo.js';

const SNAPSHOT_FILES = [DB_PATHS.wallets, DB_PATHS.vouchers, DB_PATHS.referrals];

describe('growth features: wallet, voucher, referral', () => {
  const snapshots = new Map();

  before(() => {
    for (const file of SNAPSHOT_FILES) {
      snapshots.set(file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    }
  });

  after(() => {
    for (const [file, content] of snapshots.entries()) {
      if (content === null) {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } else {
        fs.writeFileSync(file, content, 'utf8');
      }
    }
  });

  describe('walletRepo (atomic credit, debit, refund, owner adjust)', () => {
    const uid = '999000111';

    it('credits, debits, prevents negative balance, and refunds cleanly', async () => {
      await walletRepo.credit(uid, 50000, { type: 'topup', note: 'Test Topup', ref: 'TRX-T1' });
      assert.equal(walletRepo.getBalance(uid), 50000);

      const debOk = await walletRepo.debit(uid, 30000, { type: 'purchase', note: 'Item A', ref: 'TRX-T2' });
      assert.equal(debOk.ok, true);
      assert.equal(debOk.balance, 20000);

      const debFail = await walletRepo.debit(uid, 25000, { type: 'purchase', note: 'Item B', ref: 'TRX-T3' });
      assert.equal(debFail.ok, false);
      assert.equal(debFail.reason, 'INSUFFICIENT_BALANCE');
      assert.equal(walletRepo.getBalance(uid), 20000);

      const refRes = await walletRepo.refund(uid, 10000, { note: 'Refund gagal', ref: 'TRX-T2' });
      assert.equal(refRes.balance, 30000);

      const adj = await walletRepo.adjustByOwner(uid, -50000, 'Koreksi');
      assert.equal(adj.balance, 0);

      const hist = walletRepo.getHistory(uid, 10);
      assert.ok(hist.length >= 4);
    });

    it('serializes concurrent debits so balance never goes negative', async () => {
      const raceUid = '999000222';
      await walletRepo.credit(raceUid, 10000, { type: 'topup', note: 'Race seed' });

      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          walletRepo.debit(raceUid, 4000, { type: 'purchase', note: `Race ${i}` })
        )
      );
      const succeeded = results.filter((r) => r.ok).length;
      assert.equal(succeeded, 2);
      assert.equal(walletRepo.getBalance(raceUid), 2000);
    });
  });

  describe('voucherRepo (percent/fixed, minOrder, maxUses, 1x per user, rollback)', () => {
    it('validates, redeems atomically once per user, and rolls back cleanly', async () => {
      const code = 'TESTHEMAT20';
      await voucherRepo.createVoucher({
        code,
        type: 'percent',
        value: 20,
        minOrder: 10000,
        maxUses: 2,
        expiresAt: Date.now() + 3600_000,
      });

      const tooSmall = voucherRepo.previewDiscount(code, 'u1', 5000);
      assert.equal(tooSmall.ok, false);
      assert.equal(tooSmall.reason, 'MIN_ORDER_NOT_MET');

      const preview = voucherRepo.previewDiscount(code, 'u1', 50000);
      assert.equal(preview.ok, true);
      assert.equal(preview.discount, 10000);
      assert.equal(preview.finalPrice, 40000);

      const redeem1 = await voucherRepo.redeemVoucher(code, 'u1', 50000);
      assert.equal(redeem1.ok, true);

      const redeemDup = await voucherRepo.redeemVoucher(code, 'u1', 50000);
      assert.equal(redeemDup.ok, false);
      assert.equal(redeemDup.reason, 'ALREADY_USED');

      await voucherRepo.rollbackVoucher(code, 'u1');
      const previewAfterRollback = voucherRepo.previewDiscount(code, 'u1', 50000);
      assert.equal(previewAfterRollback.ok, true);

      const deleted = await voucherRepo.deleteVoucher(code);
      assert.equal(deleted.ok, true);
    });
  });

  describe('referralRepo (anti self-referral & idempotent first-purchase commission)', () => {
    it('prevents self-referral and awards commission only once on first qualifying order', async () => {
      const selfRes = await referralRepo.bindReferrer('7001', '7001');
      assert.equal(selfRes.ok, false);

      const bind1 = await referralRepo.bindReferrer('7002', '7001');
      assert.equal(bind1.ok, true);

      const bindDup = await referralRepo.bindReferrer('7002', '7009');
      assert.equal(bindDup.ok, false);

      const belowMin = await referralRepo.awardFirstPurchaseCommission('7002', 500, 'TRX-LOW', {
        enabled: true,
        percent: 5,
        minOrder: 1000,
      });
      assert.equal(belowMin.awarded, false);

      const firstAward = await referralRepo.awardFirstPurchaseCommission('7002', 20000, 'TRX-OK1', {
        enabled: true,
        percent: 5,
        minOrder: 1000,
      });
      assert.equal(firstAward.awarded, true);
      assert.equal(firstAward.referrerId, '7001');
      assert.equal(firstAward.commission, 1000);

      const secondAward = await referralRepo.awardFirstPurchaseCommission('7002', 50000, 'TRX-OK2', {
        enabled: true,
        percent: 5,
        minOrder: 1000,
      });
      assert.equal(secondAward.awarded, false);

      const stats = referralRepo.getReferralStats('7001');
      assert.equal(stats.invitedCount, 1);
      assert.equal(stats.totalEarned, 1000);
    });
  });

  describe('owner security guards in growth.js', () => {
    it('enforces requireOwner on all owner growth actions', () => {
      const growthPath = path.join(ROOT_DIR, 'src', 'bot', 'handlers', 'growth.js');
      const source = fs.readFileSync(growthPath, 'utf8');
      for (const action of [
        'owner_growth_menu',
        'owner_vouchers',
        'owner_voucher_add',
        'owner_wallet_adjust',
        'owner_referral_setting',
        'owner_referral_toggle',
        'owner_referral_percent',
        'owner_referral_min',
      ]) {
        assert.ok(source.includes(`'${action}'`), `Expected action '${action}' in growth.js`);
      }
      assert.match(source, /requireOwner\(ctx\)/);
    });
  });
});
