import axios from 'axios';
import config from '../config/index.js';

export const DEFAULT_EMOJIS = ['🤩', '⚡', '❤', '👍', '🔥', '🥰', '👏', '😁', '🎉', '💯'];

function cfg() {
  const r = config.reactions || {};
  return {
    enabled: r.enabled !== false,
    emojis: (Array.isArray(r.emojis) && r.emojis.length ? r.emojis : DEFAULT_EMOJIS).map((e) =>
      String(e).replace(/\uFE0F/g, '')
    ),
    minDelay: Number(r.minDelayMs) >= 0 ? Number(r.minDelayMs) : 1500,
    maxDelay: Number(r.maxDelayMs) >= 0 ? Number(r.maxDelayMs) : 6000,
  };
}

function shuffle(a) {
  const x = a.slice();
  for (let i = x.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reactWithToken(token, chatId, messageId, emoji) {
  await axios.post(
    `https://api.telegram.org/bot${token}/setMessageReaction`,
    {
      chat_id: chatId,
      message_id: messageId,
      reaction: [{ type: 'emoji', emoji }],
      is_big: false,
    },
    { timeout: 15000 }
  );
}

/**
 * Send emoji reactions to a channel message using the main bot and configured extra reactionBots.
 * Never throws; failures are logged as warnings so transactions are unaffected.
 * @param {import('telegraf').Telegraf} bot
 * @param {string | number} chatId
 * @param {number} messageId
 */
export async function react(bot, chatId, messageId) {
  try {
    const c = cfg();
    if (!c.enabled || !chatId || !messageId) return;

    const extra = (Array.isArray(config.reactionBots) ? config.reactionBots : [])
      .map((t) => String(t || '').trim())
      .filter(Boolean);

    const pool = shuffle(c.emojis);
    const pick = (i) => pool[i % pool.length];

    if (bot?.telegram?.callApi) {
      try {
        await bot.telegram.callApi('setMessageReaction', {
          chat_id: chatId,
          message_id: messageId,
          reaction: [{ type: 'emoji', emoji: pick(0) }],
        });
      } catch (e) {
        console.error('[WARN] Reaction bot utama gagal:', e?.response?.description || e.message);
      }
    }

    for (let i = 0; i < extra.length; i += 1) {
      await sleep(c.minDelay + Math.random() * Math.max(0, c.maxDelay - c.minDelay));
      try {
        await reactWithToken(extra[i], chatId, messageId, pick(i + 1));
      } catch (e) {
        console.error(`[WARN] Reaction bot #${i + 2} gagal:`, e?.response?.data?.description || e.message);
      }
    }
  } catch (e) {
    console.error('[WARN] reactions:', e.message);
  }
}

/**
 * Alias for `react(bot, chatId, messageId)` for channel message reactions.
 */
export const reactChannelMessage = react;

/**
 * Fire-and-forget safe wrapper: never throws synchronously or asynchronously.
 * @param {import('telegraf').Telegraf} bot
 * @param {string | number} chatId
 * @param {number} messageId
 */
export function fire(bot, chatId, messageId) {
  try {
    Promise.resolve(react(bot, chatId, messageId)).catch(() => {});
  } catch {
    /* abaikan */
  }
}

export default {
  DEFAULT_EMOJIS,
  react,
  reactChannelMessage,
  fire,
};
