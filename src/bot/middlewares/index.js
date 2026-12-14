import { session } from 'telegraf';
import * as richButtons from '../../ui/richButtons.js';
import * as imgHost from '../../ui/imgHost.js';
import * as startMedia from '../../ui/startMedia.js';
import * as richStart from '../../ui/richStart.js';
import { premiumEmoji } from '../../ui/emoji.js';
import { enhanceExtra } from '../../core/bot.js';
import { isOwnerCtx } from '../../core/auth.js';
import { userState } from '../../core/state.js';
import * as usersRepo from '../../storage/repositories/usersRepo.js';
import * as settingsRepo from '../../storage/repositories/settingsRepo.js';
import { notifyOwnerNewUser } from '../../ui/qrisCanvas.js';
import * as forceJoin from './forceJoin.js';
import { errorBoundaryMiddleware, handleBotError } from './errorHandler.js';
import { activityLoggerMiddleware } from '../../utils/logger.js';

const RESTOK_BLOCKED_ACTION_RE =
  /^(menu_order_number|menu_up_role|shop_menu|buyvps_start|order_panel|menu_noktel|menu_nokosm|noktel_|nokosm_|buy_|orderpanel_pick_|custom_)/;

function isHtmlParseMode(extra) {
  return extra?.parse_mode === 'HTML' || extra?.parse_mode === 'html';
}

async function triggerStartMenu(ctx, onVerified) {
  if (typeof onVerified === 'function') {
    return onVerified(ctx);
  }
  try {
    const startMod = await import('../handlers/start.js');
    if (typeof startMod.sendStartMenu === 'function') {
      return startMod.sendStartMenu(ctx);
    }
  } catch (err) {
    console.warn('[middlewares] fallback richStart.send:', err?.message || err);
  }

  const sent = await richStart.send(ctx).catch(() => false);
  if (!sent) {
    const stats = richStart.buildStartStats(ctx);
    return ctx.reply(richStart.buildFallbackWelcome(stats), {
      parse_mode: 'HTML',
      reply_markup: richStart.buildStartKeyboard(stats.isOwner, stats.restok),
    });
  }
  return sent;
}

function wrapTelegramEmojiMethods(bot) {
  if (!bot?.telegram || bot.telegram.__raraEmojiWrapped) return;

  if (typeof bot.telegram.sendMessage === 'function') {
    const origSendMsg = bot.telegram.sendMessage.bind(bot.telegram);
    bot.telegram.sendMessage = function (chatId, text, extra = {}) {
      const finalText = isHtmlParseMode(extra) && typeof text === 'string' ? premiumEmoji(text) : text;
      return origSendMsg(chatId, finalText, enhanceExtra(extra));
    };
  }

  if (typeof bot.telegram.sendPhoto === 'function') {
    const origSendPhoto = bot.telegram.sendPhoto.bind(bot.telegram);
    bot.telegram.sendPhoto = function (chatId, photo, extra = {}) {
      const nextExtra =
        isHtmlParseMode(extra) && typeof extra.caption === 'string'
          ? { ...extra, caption: premiumEmoji(extra.caption) }
          : extra;
      return origSendPhoto(chatId, photo, enhanceExtra(nextExtra));
    };
  }

  if (typeof bot.telegram.editMessageText === 'function') {
    const origEditMsg = bot.telegram.editMessageText.bind(bot.telegram);
    bot.telegram.editMessageText = function (chatId, msgId, inlineMsgId, text, extra = {}) {
      const finalText = isHtmlParseMode(extra) && typeof text === 'string' ? premiumEmoji(text) : text;
      return origEditMsg(chatId, msgId, inlineMsgId, finalText, enhanceExtra(extra));
    };
  }

  if (typeof bot.telegram.editMessageCaption === 'function') {
    const origEditCaption = bot.telegram.editMessageCaption.bind(bot.telegram);
    bot.telegram.editMessageCaption = function (chatId, msgId, inlineMsgId, caption, extra = {}) {
      const finalCaption =
        isHtmlParseMode(extra) && typeof caption === 'string' ? premiumEmoji(caption) : caption;
      return origEditCaption(chatId, msgId, inlineMsgId, finalCaption, enhanceExtra(extra));
    };
  }

  bot.telegram.__raraEmojiWrapped = true;
}

/**
 * Pasang seluruh middleware global bot sesuai urutan eksekusi asli.
 * @param {import('telegraf').Telegraf} bot
 * @param {{ onForceJoinVerified?: (ctx: any) => any }} [options]
 * @returns {import('telegraf').Telegraf}
 */
export function registerMiddlewares(bot, options = {}) {
  // 0. Global error boundary + colored activity logger untuk semua command, tombol, beli, dan pesan
  bot.use(errorBoundaryMiddleware());
  bot.use(activityLoggerMiddleware());
  if (typeof bot.catch === 'function') {
    bot.catch((err, ctx) => handleBotError(err, ctx, 'bot.catch'));
  }

  // 1. Session middleware (aman jika createBot sudah memasang session lebih dulu)
  const sessionMiddleware = session();
  bot.use((ctx, next) => {
    if (ctx && Object.getOwnPropertyDescriptor(ctx, 'session')) {
      return next();
    }
    return sessionMiddleware(ctx, next);
  });

  // 2. UI & media installers
  richButtons.install(bot);
  imgHost.install(bot);
  startMedia.install(bot);

  // 3. Context reply* wrapper & bot.telegram.* premium emoji enhancement
  bot.use(async (ctx, next) => {
    if (!ctx.__raraReplyWrapped) {
      const originalReply = ctx.reply?.bind(ctx);
      if (originalReply) {
        ctx.reply = async (text, extra = {}) => {
          const finalText =
            isHtmlParseMode(extra) && typeof text === 'string' ? premiumEmoji(text) : text;
          return originalReply(finalText, enhanceExtra(extra));
        };
      }

      const originalReplyWithPhoto = ctx.replyWithPhoto?.bind(ctx);
      if (originalReplyWithPhoto) {
        ctx.replyWithPhoto = async (photo, extra = {}) => {
          const nextExtra =
            isHtmlParseMode(extra) && typeof extra.caption === 'string'
              ? { ...extra, caption: premiumEmoji(extra.caption) }
              : extra;
          return originalReplyWithPhoto(photo, enhanceExtra(nextExtra));
        };
      }

      const originalReplyWithAudio = ctx.replyWithAudio?.bind(ctx);
      if (originalReplyWithAudio) {
        ctx.replyWithAudio = async (audio, extra = {}) => {
          const nextExtra =
            isHtmlParseMode(extra) && typeof extra.caption === 'string'
              ? { ...extra, caption: premiumEmoji(extra.caption) }
              : extra;
          return originalReplyWithAudio(audio, nextExtra);
        };
      }

      const originalReplyWithDocument = ctx.replyWithDocument?.bind(ctx);
      if (originalReplyWithDocument) {
        ctx.replyWithDocument = async (doc, extra = {}) => {
          const nextExtra =
            isHtmlParseMode(extra) && typeof extra.caption === 'string'
              ? { ...extra, caption: premiumEmoji(extra.caption) }
              : extra;
          return originalReplyWithDocument(doc, nextExtra);
        };
      }

      ctx.__raraReplyWrapped = true;
    }

    return next();
  });

  wrapTelegramEmojiMethods(bot);

  // 4. Wajib join channel middleware & tombol verifikasi fj_check
  bot.use(forceJoin.middleware());
  bot.action('fj_check', async (ctx) => {
    if (!ctx.from?.id) return;
    const r = await forceJoin.check(ctx.telegram, ctx.from.id, { force: true });
    if (r.ok) {
      await ctx.answerCbQuery('✅ Verifikasi berhasil, selamat datang!').catch(() => {});
      try {
        await ctx.deleteMessage();
      } catch {
        // Abaikan jika pesan lama tidak dapat dihapus
      }
      return triggerStartMenu(ctx, options.onForceJoinVerified);
    }
    await ctx
      .answerCbQuery('❌ Kamu belum join semua channel. Join dulu lalu tekan Check Status.', { show_alert: true })
      .catch(() => {});
    try {
      await ctx.deleteMessage();
    } catch {
      // Abaikan jika pesan lama tidak dapat dihapus
    }
    return forceJoin.sendJoinScreen(ctx, r);
  });

  // 5. User registration middleware (O(1) cached via usersRepo.checkAndAddUser)
  bot.on('message', (ctx, next) => {
    try {
      if (ctx.from?.id) {
        const isNew = usersRepo.checkAndAddUser(ctx.from.id);
        if (isNew) {
          notifyOwnerNewUser(bot, ctx.from).catch((err) => {
            console.error('[middlewares] notifyOwnerNewUser error:', err?.message || err);
          });
        }
      }
    } catch (err) {
      console.error('[ERROR] Error adding user:', err);
    }
    return next();
  });

  bot.on('callback_query', (ctx, next) => {
    try {
      if (ctx.chat?.type === 'private' && ctx.from?.id) {
        const isNew = usersRepo.checkAndAddUser(ctx.from.id);
        if (isNew) {
          notifyOwnerNewUser(bot, ctx.from).catch((err) => {
            console.error('[middlewares] notifyOwnerNewUser error:', err?.message || err);
          });
        }
      }
    } catch (err) {
      console.error('[ERROR] Error adding user:', err);
    }
    return next();
  });

  // 6. Auto-exit NOKTEL_ADD / NOKOSM_ADD state saat navigasi tombol atau command
  bot.use(async (ctx, next) => {
    try {
      const st = ctx.from && userState[ctx.from.id];
      if (st && /^(NOKTEL_ADD|NOKOSM_ADD)/.test(String(st.step || ''))) {
        const d = ctx.callbackQuery?.data;
        const text = typeof ctx.message?.text === 'string' ? ctx.message.text.trim() : '';
        if (d && !/addcat|custom_add|owner_custom_(add|new)/.test(d)) {
          delete userState[ctx.from.id];
        } else if (text.startsWith('/')) {
          delete userState[ctx.from.id];
        }
      }
    } catch (err) {
      console.warn('[middlewares] auto-exit state error:', err?.message || err);
    }
    return next();
  });

  // 7. Mode Restok: user non-owner tidak bisa memulai pembelian
  bot.use(async (ctx, next) => {
    try {
      const d = ctx.callbackQuery?.data;
      if (d && settingsRepo.get('restokMode') && !isOwnerCtx(ctx) && RESTOK_BLOCKED_ACTION_RE.test(d)) {
        return ctx
          .answerCbQuery('🛡️ Mode Restok aktif. Pembelian dibuka kembali setelah stok siap.', { show_alert: true })
          .catch(() => {});
      }
    } catch (err) {
      console.warn('[middlewares] restokMode blocker error:', err?.message || err);
    }
    return next();
  });

  return bot;
}

export { forceJoin };
export default { registerMiddlewares, forceJoin };
