import config from '../config/index.js';

/**
 * Returns normalized list of owner ID strings from config.ownerId and config.ownerIds.
 * @returns {string[]}
 */
export function getOwnerIdList() {
  const raw = [
    config?.ownerId,
    ...(Array.isArray(config?.ownerIds) ? config.ownerIds : []),
  ];

  return [
    ...new Set(
      raw
        .map((id) => String(id ?? '').trim())
        .filter((id) => id !== '' && id !== 'undefined' && id !== 'null')
    ),
  ];
}

/**
 * Checks whether a given user ID belongs to an owner.
 * @param {string|number|undefined|null} userId
 * @returns {boolean}
 */
export function isOwner(userId) {
  if (userId === undefined || userId === null || userId === '') return false;
  return getOwnerIdList().includes(String(userId).trim());
}

/**
 * Checks whether the Telegram context sender is an owner.
 * @param {import('telegraf').Context} ctx
 * @returns {boolean}
 */
export function isOwnerCtx(ctx) {
  return isOwner(ctx?.from?.id);
}

/**
 * Guards owner-only actions/commands. Answers callback query or replies denial if unauthorized.
 * @param {import('telegraf').Context} ctx
 * @param {string} [alertText]
 * @returns {Promise<boolean>}
 */
export async function requireOwner(ctx, alertText = '❌ Hanya owner yang boleh mengakses fitur ini!') {
  if (isOwnerCtx(ctx)) return true;

  const message = alertText || '❌ Hanya owner yang boleh mengakses fitur ini!';
  try {
    if (ctx?.callbackQuery && typeof ctx.answerCbQuery === 'function') {
      await ctx.answerCbQuery(message, { show_alert: true }).catch(() => {});
    } else if (typeof ctx?.reply === 'function') {
      await ctx.reply(message).catch(() => {});
    }
  } catch (err) {
    console.error('requireOwner error:', err?.message || err);
  }

  return false;
}

/**
 * Checks whether the current update originates from a private chat.
 * @param {import('telegraf').Context} ctx
 * @returns {boolean}
 */
export function isPrivateChat(ctx) {
  return ctx?.chat?.type === 'private';
}

/**
 * Ensures the command/action runs only in a private chat; notifies user otherwise.
 * @param {import('telegraf').Context} ctx
 * @param {string} [_actionName]
 * @returns {Promise<boolean>}
 */
export async function requirePrivateChat(ctx, _actionName) {
  if (isPrivateChat(ctx)) return true;

  if (ctx?.callbackQuery && typeof ctx.answerCbQuery === 'function') {
    await ctx
      .answerCbQuery('❌ Perintah ini hanya bisa digunakan di Private Chat!', { show_alert: true })
      .catch(() => {});
  }

  try {
    const botUsername = ctx?.botInfo?.username || ctx?.me;
    const extra = botUsername
      ? {
          reply_markup: {
            inline_keyboard: [
              [{ text: '🌸 𝗖𝗵𝗮𝘁 𝗕𝗼𝘁 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', url: `https://t.me/${botUsername}` }],
            ],
          },
        }
      : undefined;

    await ctx.reply(
      '🚫 𝗙𝗜𝗧𝗨𝗥 𝗧𝗜𝗗𝗔𝗞 𝗕𝗜𝗦𝗔 𝗗𝗜𝗚𝗨𝗡𝗔𝗞𝗔𝗡!\n━━━━━━━━━━━━━━━━━━━━❍\n🚀 𝗛𝗮𝗻𝘆𝗮 𝗕𝗶𝘀𝗮 𝗗𝗶𝗴𝗨𝗻𝗮𝗸𝗮𝗻 𝗗𝗶\n𝗣𝗿𝗶𝘃𝗮𝘁𝗲 𝗖𝗵𝗮𝘁 𝗕𝗼𝘁!:',
      extra
    );
  } catch (err) {
    console.error('requirePrivateChat reply error:', err?.message || err);
  }

  return false;
}
