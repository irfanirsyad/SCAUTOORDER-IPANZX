import { Telegraf, session } from 'telegraf';
import config from '../config/index.js';
import * as richTyping from '../ui/richTyping.js';

let defaultBot = null;
let formatPremiumEmoji = (text) => text;

/**
 * Registers the emoji formatter (e.g., premiumEmoji) used for HTML messages.
 * @param {(text: string) => string} fn
 */
export function setEmojiFormatter(fn) {
  if (typeof fn === 'function') {
    formatPremiumEmoji = fn;
  }
}

/**
 * Sets or retrieves the active default Telegraf instance.
 */
export function setBotInstance(bot) {
  defaultBot = bot;
}

export function getBotInstance() {
  return defaultBot;
}

export function enhanceKeyboard(markup) {
  // Keep standard emoji inside button labels untouched.
  return markup;
}

export function enhanceExtra(extra) {
  if (!extra || typeof extra !== 'object') return extra;
  return extra.reply_markup
    ? { ...extra, reply_markup: enhanceKeyboard(extra.reply_markup) }
    : extra;
}

function isHtmlMode(extra) {
  return extra?.parse_mode === 'HTML' || extra?.parse_mode === 'html';
}

function isBlockedOrDeactivatedError(err) {
  const msg = err?.response?.description || err?.description || err?.message || String(err);
  if (typeof msg !== 'string') return false;
  const lower = msg.toLowerCase();
  return (
    lower.includes('user is deactivated') ||
    lower.includes('bot was blocked') ||
    lower.includes('blocked')
  );
}

function resolveTelegram(botOrTg) {
  if (!botOrTg) return defaultBot?.telegram || null;
  if (botOrTg.telegram) return botOrTg.telegram;
  return botOrTg;
}

/**
 * Creates and configures a Telegraf bot instance with session, HTML emoji formatting, and error handler.
 * @param {string} [token=config.botToken]
 * @param {{ useSession?: boolean, premiumEmoji?: (text: string) => string }} [options]
 * @returns {Telegraf}
 */
export function createBot(token = config.botToken, options = {}) {
  if (typeof options.premiumEmoji === 'function') {
    setEmojiFormatter(options.premiumEmoji);
  }

  const bot = new Telegraf(token);
  defaultBot = bot;

  if (options.useSession !== false) {
    bot.use(session());
  }

  // Wrap context reply helpers for HTML premiumEmoji + markup enhancement.
  bot.use(async (ctx, next) => {
    const originalReply = ctx.reply?.bind(ctx);
    if (originalReply) {
      ctx.reply = async (text, extra = {}) => {
        const finalText = isHtmlMode(extra) && typeof text === 'string'
          ? formatPremiumEmoji(text)
          : text;
        return originalReply(finalText, enhanceExtra(extra));
      };
    }

    const originalReplyWithPhoto = ctx.replyWithPhoto?.bind(ctx);
    if (originalReplyWithPhoto) {
      ctx.replyWithPhoto = async (photo, extra = {}) => {
        const nextExtra = isHtmlMode(extra) && typeof extra.caption === 'string'
          ? { ...extra, caption: formatPremiumEmoji(extra.caption) }
          : extra;
        return originalReplyWithPhoto(photo, enhanceExtra(nextExtra));
      };
    }

    const originalReplyWithAudio = ctx.replyWithAudio?.bind(ctx);
    if (originalReplyWithAudio) {
      ctx.replyWithAudio = async (audio, extra = {}) => {
        const nextExtra = isHtmlMode(extra) && typeof extra.caption === 'string'
          ? { ...extra, caption: formatPremiumEmoji(extra.caption) }
          : extra;
        return originalReplyWithAudio(audio, nextExtra);
      };
    }

    const originalReplyWithDocument = ctx.replyWithDocument?.bind(ctx);
    if (originalReplyWithDocument) {
      ctx.replyWithDocument = async (doc, extra = {}) => {
        const nextExtra = isHtmlMode(extra) && typeof extra.caption === 'string'
          ? { ...extra, caption: formatPremiumEmoji(extra.caption) }
          : extra;
        return originalReplyWithDocument(doc, nextExtra);
      };
    }

    return next();
  });

  // Wrap direct bot.telegram send/edit methods to apply HTML emoji formatting & markup enhancement.
  const origSendMsg = bot.telegram.sendMessage.bind(bot.telegram);
  bot.telegram.sendMessage = function (chatId, text, extra = {}) {
    const finalText = isHtmlMode(extra) && typeof text === 'string'
      ? formatPremiumEmoji(text)
      : text;
    return origSendMsg(chatId, finalText, enhanceExtra(extra));
  };

  const origSendPhoto = bot.telegram.sendPhoto.bind(bot.telegram);
  bot.telegram.sendPhoto = function (chatId, photo, extra = {}) {
    const nextExtra = isHtmlMode(extra) && typeof extra.caption === 'string'
      ? { ...extra, caption: formatPremiumEmoji(extra.caption) }
      : extra;
    return origSendPhoto(chatId, photo, enhanceExtra(nextExtra));
  };

  const origEditMsg = bot.telegram.editMessageText.bind(bot.telegram);
  bot.telegram.editMessageText = function (chatId, msgId, inlineMsgId, text, extra = {}) {
    const finalText = isHtmlMode(extra) && typeof text === 'string'
      ? formatPremiumEmoji(text)
      : text;
    return origEditMsg(chatId, msgId, inlineMsgId, finalText, enhanceExtra(extra));
  };

  const origEditCaption = bot.telegram.editMessageCaption.bind(bot.telegram);
  bot.telegram.editMessageCaption = function (chatId, msgId, inlineMsgId, caption, extra = {}) {
    const finalCaption = isHtmlMode(extra) && typeof caption === 'string'
      ? formatPremiumEmoji(caption)
      : caption;
    return origEditCaption(chatId, msgId, inlineMsgId, finalCaption, enhanceExtra(extra));
  };

  bot.catch((err, ctx) => {
    console.error('Bot Error:', err);
    safeReply(ctx, '<blockquote>❌ <b>Terjadi kesalahan.</b></blockquote>', {
      parse_mode: 'HTML',
    }).catch((replyErr) => {
      console.error('Bot catch fallback reply failed:', replyErr?.message || replyErr);
    });
  });

  return bot;
}

/**
 * Safely calls a Telegram Bot API method on bot.telegram, returning null if user blocked/deactivated bot.
 * Supports both safeSend(bot, method, chatId, ...args) and safeSend(method, chatId, ...args).
 */
export async function safeSend(botOrMethod, ...rest) {
  let telegram;
  let method;
  let chatId;
  let args;

  if (typeof botOrMethod === 'string') {
    telegram = defaultBot?.telegram || null;
    method = botOrMethod;
    [chatId, ...args] = rest;
  } else {
    telegram = resolveTelegram(botOrMethod);
    [method, chatId, ...args] = rest;
  }

  if (!telegram || typeof telegram[method] !== 'function') {
    throw new Error(`Invalid Telegram method: ${String(method)}`);
  }

  try {
    return await telegram[method](chatId, ...args);
  } catch (err) {
    if (isBlockedOrDeactivatedError(err)) {
      return null;
    }
    throw err;
  }
}

/**
 * Safely replies to ctx, returning null if user blocked/deactivated bot.
 */
export async function safeReply(ctx, text, extra = {}) {
  if (!ctx || typeof ctx.reply !== 'function') return null;
  try {
    const finalText = isHtmlMode(extra) ? formatPremiumEmoji(text) : text;
    return await ctx.reply(finalText, enhanceExtra(extra));
  } catch (err) {
    if (isBlockedOrDeactivatedError(err)) {
      return null;
    }
    throw err;
  }
}

/**
 * Sends a new menu message with staged typing animation, showing buttons on the final stage.
 */
export async function sendMenuTyped(ctx, finalText, extra, typing = richTyping) {
  const oldMsg = ctx?.callbackQuery?.message;
  if (!typing.enabled(ctx?.chat?.type)) return null;

  const stages = typing.htmlStages(finalText);
  if (!stages.length) return null;

  const { reply_markup: _rm, ...plain } = extra || {};
  let first;
  try {
    first = await ctx.reply(stages[0], plain);
  } catch {
    return null;
  }
  if (!first) return null;

  if (oldMsg) {
    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete failures on stale/uneditable messages
    }
  }

  const delay = Math.max(250, Number(typing.cfg().delayMs) || 350);
  try {
    for (let i = 1; i < stages.length; i += 1) {
      await typing.wait(delay);
      try {
        await ctx.telegram.editMessageText(ctx.chat.id, first.message_id, undefined, stages[i], plain);
      } catch (err) {
        if (!typing.isNotModified(err)) break;
      }
    }
    await typing.wait(delay);
    await ctx.telegram.editMessageText(ctx.chat.id, first.message_id, undefined, finalText, extra);
  } catch (err) {
    if (!typing.isNotModified(err)) {
      try {
        const fin = await ctx.reply(finalText, extra);
        ctx.telegram.deleteMessage(ctx.chat.id, first.message_id).catch(() => {});
        return fin;
      } catch (replyErr) {
        console.error('sendMenuTyped final fallback failed:', replyErr?.message || replyErr);
      }
    }
  }

  return first;
}

/**
 * Edits an existing menu message (with optional staged typing) or sends a fresh menu message on fallback.
 */
export async function editMenuMessage(ctx, text, keyboard = {}, typing = richTyping) {
  const finalText = formatPremiumEmoji(text);
  const extra = enhanceExtra({ ...keyboard, parse_mode: 'HTML' });
  const cbMsg = ctx?.callbackQuery?.message;
  const canType = typing.enabled(ctx?.chat?.type) && !(keyboard && keyboard.noTyping);
  if (extra && extra.noTyping) delete extra.noTyping;

  try {
    if (canType && cbMsg && typeof cbMsg.text === 'string' && !cbMsg.caption) {
      return await typing.editTyped(ctx.telegram, ctx.chat.id, cbMsg.message_id, finalText, extra);
    }
    return await ctx.editMessageText(finalText, extra);
  } catch (err) {
    if (typing.isNotModified(err)) return null;

    try {
      if (canType) {
        const typed = await sendMenuTyped(ctx, finalText, extra, typing);
        if (typed) return typed;
      }
      const newMsg = await safeReply(ctx, finalText, extra);
      try {
        if (ctx?.callbackQuery) {
          await ctx.deleteMessage();
        }
      } catch {
        // Ignore if original message cannot be deleted
      }
      return newMsg;
    } catch (replyErr) {
      console.error('Edit menu error:', replyErr);
      return null;
    }
  }
}

/**
 * Edits a stored message by chatId & msgId, falling back to sending a new message.
 */
export async function editStoredMessage(bot, chatId, msgId, text, extra = {}) {
  const telegram = resolveTelegram(bot);
  if (!telegram) throw new Error('Bot instance is not initialized');

  const finalText = formatPremiumEmoji(text);
  const finalExtra = enhanceExtra({ parse_mode: 'HTML', ...extra });
  try {
    return await telegram.editMessageText(chatId, msgId, undefined, finalText, finalExtra);
  } catch (err) {
    if (richTyping.isNotModified(err)) return null;
    return await telegram.sendMessage(chatId, finalText, finalExtra);
  }
}

/**
 * Edits a menu message with a photo media payload, falling back to delete + replyWithPhoto.
 */
export async function editMenuMessageWithPhoto(ctx, photo, caption, keyboard = {}) {
  const finalCaption = formatPremiumEmoji(caption);
  const enhancedKeyboard = enhanceExtra({ parse_mode: 'HTML', ...keyboard });

  try {
    return await ctx.editMessageMedia(
      {
        type: 'photo',
        media: photo,
        caption: finalCaption,
        parse_mode: 'HTML',
      },
      enhancedKeyboard
    );
  } catch {
    try {
      try {
        if (ctx?.callbackQuery) {
          await ctx.deleteMessage();
        }
      } catch {
        // Ignore if original message cannot be deleted
      }
      return await ctx.replyWithPhoto(
        photo,
        enhanceExtra({
          caption: finalCaption,
          parse_mode: 'HTML',
          ...keyboard,
        })
      );
    } catch (replyErr) {
      console.error('Edit menu with photo error:', replyErr);
      return null;
    }
  }
}
