import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyError,
  errorBoundaryMiddleware,
  isIgnorableTelegramError,
  isPermanentChannelError,
  withErrorHandler,
} from '../src/bot/middlewares/errorHandler.js';

describe('global error handler & channel fail-fast', () => {
  it('detects permanent channel permission errors cleanly', () => {
    const err = {
      response: {
        error_code: 403,
        description: 'Forbidden: bot is not a member of the channel chat',
      },
    };
    assert.equal(isPermanentChannelError(err), true);
    const classified = classifyError(err);
    assert.equal(classified.kind, 'channel_permission');
    assert.match(classified.userReply, /Admin/i);
  });

  it('ignores harmless Telegram errors without replying error message', async () => {
    const err = new Error('400: Bad Request: message is not modified');
    assert.equal(isIgnorableTelegramError(err), true);

    const replies = [];
    let cbAnswered = false;
    const mw = errorBoundaryMiddleware();
    await mw(
      {
        from: { id: 123 },
        callbackQuery: { data: 'menu_setting' },
        async answerCbQuery() {
          cbAnswered = true;
        },
        async reply(msg) {
          replies.push(msg);
        },
      },
      async () => {
        throw err;
      }
    );
    assert.equal(cbAnswered, true);
    assert.equal(replies.length, 0);
  });

  it('catches unexpected command errors, answers callback, and sends safe reply', async () => {
    const replies = [];
    const alerts = [];
    const mw = errorBoundaryMiddleware();

    await mw(
      {
        from: { id: 999 },
        callbackQuery: { data: 'owner_run_testrestok' },
        async answerCbQuery(text) {
          alerts.push(text);
        },
        async reply(msg) {
          replies.push(msg);
        },
      },
      async () => {
        throw new Error('Unexpected database boom');
      }
    );

    assert.equal(alerts.length, 1);
    assert.equal(replies.length, 1);
    assert.doesNotMatch(replies[0], /Unexpected database boom/);
  });

  it('withErrorHandler catches timeout errors and sends timeout hint', async () => {
    const replies = [];
    const wrapped = withErrorHandler('cmd:/tes', async () => {
      const e = new Error('timeout of 10000ms exceeded');
      e.code = 'ECONNABORTED';
      throw e;
    });

    await wrapped({
      from: { id: 555 },
      message: { text: '/tes' },
      async reply(msg) {
        replies.push(msg);
      },
    });

    assert.equal(replies.length, 1);
    assert.match(replies[0], /timeout/i);
  });
});
