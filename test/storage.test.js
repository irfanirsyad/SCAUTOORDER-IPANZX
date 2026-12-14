import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ensureDirSync,
  readJsonSync,
  writeJsonAtomicSync,
  withFileLock,
  updateJsonLocked,
} from '../src/storage/jsonStore.js';
import { findManualPayment } from '../src/storage/repositories/manualPaymentsRepo.js';
import { noktelRepo } from '../src/storage/repositories/nokosRepo.js';

describe('storage: jsonStore & repository ID lookup', () => {
  let tmpRoot;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rara-test-storage-'));
  });

  after(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  describe('readJsonSync', () => {
    it('returns a deep-cloned fallback on missing file (ENOENT)', () => {
      const missingPath = path.join(tmpRoot, 'does-not-exist.json');
      const fallback = { nested: { items: [1, 2] }, count: 0 };

      const result = readJsonSync(missingPath, fallback);
      assert.deepEqual(result, fallback);
      assert.notEqual(result, fallback);
      assert.notEqual(result.nested, fallback.nested);

      result.nested.items.push(99);
      result.count = 42;
      assert.deepEqual(fallback, { nested: { items: [1, 2] }, count: 0 });
    });

    it('recovers from corrupt JSON and returns a deep-cloned fallback', () => {
      const corruptPath = path.join(tmpRoot, 'corrupt.json');
      fs.writeFileSync(corruptPath, '{"broken": [1, 2,', 'utf8');

      const fallback = [{ id: 'a', tags: ['x'] }];
      const origErr = console.error;
      const logged = [];
      console.error = (...args) => logged.push(args.join(' '));

      let result;
      try {
        result = readJsonSync(corruptPath, fallback);
      } finally {
        console.error = origErr;
      }

      assert.deepEqual(result, fallback);
      assert.notEqual(result, fallback);
      assert.notEqual(result[0], fallback[0]);
      assert.ok(logged.some((msg) => msg.includes('jsonStore')));

      result[0].tags.push('mutated');
      assert.deepEqual(fallback, [{ id: 'a', tags: ['x'] }]);
    });

    it('reads and parses valid JSON cleanly', () => {
      const validPath = path.join(tmpRoot, 'valid.json');
      const payload = { ok: true, items: ['a', 'b'] };
      fs.writeFileSync(validPath, JSON.stringify(payload), 'utf8');

      assert.deepEqual(readJsonSync(validPath, {}), payload);
    });
  });

  describe('writeJsonAtomicSync', () => {
    it('writes valid JSON and leaves no .tmp files behind', () => {
      const dir = path.join(tmpRoot, 'atomic-sub');
      const targetPath = path.join(dir, 'data.json');
      const payload = { users: [1, 2, 3], meta: { active: true } };

      writeJsonAtomicSync(targetPath, payload);

      const files = fs.readdirSync(dir);
      assert.deepEqual(files, ['data.json']);
      assert.equal(files.some((f) => f.endsWith('.tmp')), false);
      assert.deepEqual(JSON.parse(fs.readFileSync(targetPath, 'utf8')), payload);

      const updated = { users: [1, 2, 3, 4], meta: { active: false } };
      writeJsonAtomicSync(targetPath, updated);

      const filesAfter = fs.readdirSync(dir);
      assert.deepEqual(filesAfter, ['data.json']);
      assert.deepEqual(readJsonSync(targetPath, {}), updated);
    });
  });

  describe('withFileLock & updateJsonLocked concurrency', () => {
    it('serializes 25 concurrent async increments so final count equals 25', async () => {
      const lockDir = path.join(tmpRoot, 'concurrency');
      ensureDirSync(lockDir);
      const counterPath = path.join(lockDir, 'counter.json');
      writeJsonAtomicSync(counterPath, { count: 0 });

      const tasks = Array.from({ length: 25 }, (_, i) =>
        updateJsonLocked(counterPath, { count: 0 }, async (current) => {
          const prev = Number(current.count || 0);
          // Yield to event loop so unlocked read-modify-write would lose updates
          await new Promise((resolve) => setTimeout(resolve, (i % 3) + 1));
          return { count: prev + 1 };
        })
      );

      await Promise.all(tasks);

      const finalData = readJsonSync(counterPath, { count: -1 });
      assert.equal(finalData.count, 25);
      assert.deepEqual(fs.readdirSync(lockDir), ['counter.json']);
    });

    it('withFileLock serializes 25 concurrent callbacks targeting the same path', async () => {
      const target = path.join(tmpRoot, 'shared-lock.json');
      let sharedCount = 0;

      await Promise.all(
        Array.from({ length: 25 }, () =>
          withFileLock(target, async () => {
            const snapshot = sharedCount;
            await new Promise((resolve) => setTimeout(resolve, 1));
            sharedCount = snapshot + 1;
          })
        )
      );

      assert.equal(sharedCount, 25);
    });
  });

  describe('unique ID lookup stability (manualPaymentsRepo & nokosRepo)', () => {
    it('findManualPayment matches by unique ID without shifting when earlier entries are removed', async () => {
      const mpPath = path.join(tmpRoot, 'manual_payments.json');
      const initial = [
        { id: 'MP-001', userId: 101, amount: 10000 },
        { id: 'MP-002', userId: 202, amount: 25000 },
        { id: 'MP-003', userId: 303, amount: 50000 },
      ];
      writeJsonAtomicSync(mpPath, initial);

      assert.equal(findManualPayment('MP-002', readJsonSync(mpPath, []))?.userId, 202);

      // Atomically remove the first item (MP-001); MP-002 shifts from index 1 -> 0
      const remaining = await updateJsonLocked(mpPath, [], (list) =>
        list.filter((entry) => entry.id !== 'MP-001')
      );

      assert.equal(remaining.length, 2);
      assert.equal(findManualPayment('MP-001', remaining), null);

      const foundSecond = findManualPayment('MP-002', remaining);
      assert.ok(foundSecond);
      assert.equal(foundSecond.id, 'MP-002');
      assert.equal(foundSecond.userId, 202);
      assert.equal(foundSecond.amount, 25000);

      const foundThird = findManualPayment('MP-003', remaining);
      assert.ok(foundThird);
      assert.equal(foundThird.id, 'MP-003');
      assert.equal(foundThird.userId, 303);
    });

    it('nokosRepo.isFree evaluates availability, holds, and expiry accurately', () => {
      const now = 1_750_000_000_000;
      const available = { id: 'NK-1', status: 'available' };
      const sold = { id: 'NK-2', status: 'sold' };
      const heldBy100 = {
        id: 'NK-3',
        status: 'available',
        reservedBy: 100,
        reservedUntil: now + 60_000,
      };
      const expiredHold = {
        id: 'NK-4',
        status: 'available',
        reservedBy: 100,
        reservedUntil: now - 1,
      };

      assert.equal(noktelRepo.isFree(available, 200, now), true);
      assert.equal(noktelRepo.isFree(sold, 200, now), false);
      assert.equal(noktelRepo.isFree(heldBy100, 100, now), true);
      assert.equal(noktelRepo.isFree(heldBy100, '100', now), true);
      assert.equal(noktelRepo.isFree(heldBy100, 200, now), false);
      assert.equal(noktelRepo.isFree(expiredHold, 200, now), true);
    });
  });
});
