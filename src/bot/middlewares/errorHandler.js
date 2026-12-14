import { logError } from '../../utils/logger.js';

const IGNORABLE_ERROR_RE =
  /message is not modified|query is too old|response timeout expired|bot was blocked by the user|user is deactivated|message to delete not found|message can't be deleted|message to edit not found/i;

const PERMANENT_CHANNEL_ERROR_RE =
  /bot is not a member|not enough rights|have no rights|need administrator rights|chat not found|channel_invalid|bot was kicked|forbidden:.*channel|chat_write_forbidden/i;

const TIMEOUT_NETWORK_ERROR_RE =
  /ETIMEDOUT|ECONNABORTED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|timeout of \d+ms exceeded|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout/i;

const RATE_LIMIT_ERROR_RE = /Too Many Requests|retry after (\d+)|429/i;

/**
 * Ekstrak pesan error yang ringkas dan aman dari berbagai bentuk error (Telegram, Axios, JS Error).
 * @param {any} err
 * @returns {string}
 */
export function extractErrorMessage(err) {
  if (!err) return 'Unknown error';
  const desc =
    err?.response?.description ||
    err?.response?.data?.description ||
    err?.response?.data?.message ||
    err?.description ||
    err?.message;
  return String(desc || err).slice(0, 400);
}

/**
 * Error Telegram yang aman diabaikan (tidak perlu membalas user dengan pesan error).
 * @param {any} err
 * @returns {boolean}
 */
export function isIgnorableTelegramError(err) {
  return IGNORABLE_ERROR_RE.test(extractErrorMessage(err));
}

/**
 * Error permanen pada channel/chat (bot bukan member/admin atau chat tidak ditemukan).
 * Percobaan fallback format lain tidak akan pernah berhasil, sehingga harus fail-fast.
 * @param {any} err
 * @returns {boolean}
 */
export function isPermanentChannelError(err) {
  const code = err?.response?.error_code || err?.code;
  const msg = extractErrorMessage(err);
  if (PERMANENT_CHANNEL_ERROR_RE.test(msg)) return true;
  if (Number(code) === 403 && /channel|member|rights|kicked/i.test(msg)) return true;
  return false;
}

/**
 * Klasifikasikan error menjadi kategori + pesan ramah untuk user.
 * @param {any} err
 */
export function classifyError(err) {
  const message = extractErrorMessage(err);

  if (isIgnorableTelegramError(err)) {
    return { kind: 'ignorable', message, userReply: null };
  }

  if (isPermanentChannelError(err)) {
    return {
      kind: 'channel_permission',
      message,
      userReply:
        '⚠️ <b>Gagal mengirim ke channel.</b>\nPastikan bot sudah ditambahkan sebagai <b>Admin</b> di channel tujuan dan ID/username channel di <code>.env</code> sudah benar.',
    };
  }

  if (RATE_LIMIT_ERROR_RE.test(message)) {
    return {
      kind: 'rate_limit',
      message,
      userReply: '⏳ <b>Terlalu banyak permintaan.</b> Silakan tunggu beberapa detik lalu coba lagi.',
    };
  }

  if (TIMEOUT_NETWORK_ERROR_RE.test(message)) {
    return {
      kind: 'timeout',
      message,
      userReply: '⏳ <b>Koneksi ke server/API sedang sibuk atau timeout.</b> Silakan coba lagi sebentar.',
    };
  }

  return {
    kind: 'unexpected',
    message,
    userReply: '❌ <b>Terjadi kendala saat memproses permintaan.</b> Silakan coba lagi atau hubungi owner jika berlanjut.',
  };
}

function getTriggerLabel(ctx) {
  if (ctx?.callbackQuery?.data) return `action:${String(ctx.callbackQuery.data).slice(0, 48)}`;
  const text = ctx?.message?.text || ctx?.message?.caption;
  if (typeof text === 'string' && text.startsWith('/')) {
    return `cmd:${text.split(/\s+/)[0].slice(0, 32)}`;
  }
  return ctx?.updateType || 'update';
}

/**
 * Tangani error dari command/action/middleware secara konsisten:
 * - log terstruktur tanpa crash proses
 * - jawab callback query agar tombol tidak stuck loading
 * - balas user dengan pesan aman (tanpa stack trace/secret)
 * @param {any} err
 * @param {any} ctx
 * @param {string} [source]
 */
export async function handleBotError(err, ctx, source) {
  const info = classifyError(err);
  const trigger = source || getTriggerLabel(ctx);
  const userId = ctx?.from?.id ?? '-';

  if (info.kind === 'ignorable') {
    if (ctx?.callbackQuery && typeof ctx.answerCbQuery === 'function') {
      await ctx.answerCbQuery().catch(() => {});
    }
    return info;
  }

  logError(trigger, userId, info.kind, info.message);

  if (ctx?.callbackQuery && typeof ctx.answerCbQuery === 'function') {
    const shortAlert =
      info.kind === 'timeout'
        ? '⏳ Server sibuk/timeout, coba lagi.'
        : info.kind === 'rate_limit'
          ? '⏳ Terlalu cepat, tunggu sebentar.'
          : '❌ Terjadi kendala, silakan coba lagi.';
    await ctx.answerCbQuery(shortAlert, { show_alert: false }).catch(() => {});
  }

  if (info.userReply && ctx && typeof ctx.reply === 'function') {
    await ctx.reply(`<blockquote>${info.userReply}</blockquote>`, { parse_mode: 'HTML' }).catch(() => {});
  }

  return info;
}

/**
 * Middleware global paling luar yang membungkus SEMUA command, action, dan handler Telegraf.
 */
export function errorBoundaryMiddleware() {
  return async (ctx, next) => {
    try {
      return await next();
    } catch (err) {
      await handleBotError(err, ctx);
      return undefined;
    }
  };
}

/**
 * Wrapper opsional untuk membungkus handler/command spesifik atau async task terisolasi.
 * @template {(...args: any[]) => any} T
 * @param {string} label
 * @param {T} fn
 * @returns {T}
 */
export function withErrorHandler(label, fn) {
  return /** @type {T} */ (
    async function wrappedHandler(ctx, ...rest) {
      try {
        return await fn(ctx, ...rest);
      } catch (err) {
        await handleBotError(err, ctx, label);
        return undefined;
      }
    }
  );
}

export default {
  extractErrorMessage,
  isIgnorableTelegramError,
  isPermanentChannelError,
  classifyError,
  handleBotError,
  errorBoundaryMiddleware,
  withErrorHandler,
};
