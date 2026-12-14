import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { userState } from '../src/core/state.js';
import {
  activityLoggerMiddleware,
  classifyUpdate,
  logPaymentEvent,
} from '../src/utils/logger.js';

describe('structured colored activity logger', () => {
  it('classifies commands, buy callbacks, menu buttons, and media accurately', () => {
    assert.deepEqual(
      classifyUpdate({ from: { id: 1 }, message: { text: '/start ref_123' } }),
      { tag: 'CMD', detail: '/start ref_123' }
    );
    assert.deepEqual(
      classifyUpdate({ from: { id: 1 }, callbackQuery: { data: 'buy_app_0' } }),
      { tag: 'BUY', detail: 'buy_app_0' }
    );
    assert.deepEqual(
      classifyUpdate({ from: { id: 1 }, callbackQuery: { data: 'trx_pay_wallet' } }),
      { tag: 'BUY', detail: 'trx_pay_wallet' }
    );
    assert.deepEqual(
      classifyUpdate({ from: { id: 1 }, callbackQuery: { data: 'menu_setting' } }),
      { tag: 'BTN', detail: 'menu_setting' }
    );
    assert.deepEqual(
      classifyUpdate({ from: { id: 1 }, message: { photo: [{ file_id: 'abc' }] } }),
      { tag: 'MEDIA', detail: 'photo' }
    );
  });

  it('redacts sensitive state inputs like API keys', () => {
    const uid = 999888777;
    userState[uid] = { step: 'SET_KIPAY_KEY' };
    try {
      const res = classifyUpdate({ from: { id: uid }, message: { text: 'sk_live_super_secret_key_123' } });
      assert.equal(res.tag, 'MSG');
      assert.match(res.detail, /REDACTED/);
      assert.doesNotMatch(res.detail, /super_secret/);
    } finally {
      delete userState[uid];
    }
  });

  it('activityLoggerMiddleware runs next() and logs without throwing', async () => {
    let nextCalled = false;
    const mw = activityLoggerMiddleware();
    await mw(
      { from: { id: 12345, first_name: 'Budi', username: 'budi' }, message: { text: '/saldo' } },
      async () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, true);

    assert.doesNotThrow(() => {
      logPaymentEvent({
        stage: 'DELIVERED',
        from: { id: 12345, first_name: 'Budi', username: 'budi' },
        item: 'Panel 4GB',
        amount: 15000,
        method: 'SALDO WALLET',
        ref: 'TRX-001',
      });
    });
  });
});
