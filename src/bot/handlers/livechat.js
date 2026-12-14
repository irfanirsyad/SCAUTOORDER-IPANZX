import config from '../../config/index.js';
import { safeReply } from '../../core/bot.js';
import { isOwner } from '../../core/auth.js';
import { userState, liveChatState, ownerReplyState } from '../../core/state.js';
import { escapeHtml } from '../../utils/format.js';

function panelTable(title, rows) {
  const lines = rows
    .map(([a, b]) => `<b>${escapeHtml(a)}</b>\n${escapeHtml(b)}`)
    .join('\n\n');
  return `<blockquote><b>✦ ${escapeHtml(title)} ✦</b>\n\n${lines}</blockquote>`;
}

function formatUserCard(ctx, msg) {
  const username = ctx.from?.username ? `@${ctx.from.username}` : '-';
  return (
    `<b>📩 PESAN DARI USER</b>\n` +
    `<b>Username :</b> ${escapeHtml(username)}\n` +
    `<b>ID User  :</b> ${ctx.from?.id}\n\n` +
    `<b>Pesan:</b>\n${escapeHtml(msg)}`
  );
}

/**
 * Forward a user's live-chat message to the configured bot owner.
 * @param {import('telegraf').Telegraf} bot
 * @param {import('telegraf').Context} ctx
 * @param {string} messageText
 */
export async function sendToOwner(bot, ctx, messageText) {
  try {
    const owner = config.ownerId;
    const layout = formatUserCard(ctx, messageText);
    await bot.telegram.sendMessage(owner, layout, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '📨 𝗕𝗮𝗹𝗮𝘀 𝗣𝗲𝘀𝗮𝗻 𝗨𝘀𝗲𝗿', callback_data: `reply_${ctx.from.id}`, style: 'primary' }],
        ],
      },
    });
    return await safeReply(
      ctx,
      panelTable('LIVE CHATS • TERKIRIM', [['Status', 'Pesan berhasil dikirim kepada owner']]),
      { parse_mode: 'HTML' }
    );
  } catch (err) {
    console.error('[livechat] sendToOwner error:', err?.message || err);
    return safeReply(ctx, '❌ 𝗣𝗲𝗻𝗴𝗶𝗿𝗶𝗺𝗮𝗻 𝗣𝗲𝘀𝗮𝗻 𝗚𝗮𝗴𝗮𝗹, 𝗧𝗲𝗿𝗷𝗮𝗱𝗶 𝗘𝗿𝗿𝗼𝗿 𝗦𝗶𝘀𝘁𝗲𝗺.');
  }
}

/**
 * Forward the owner's reply back to the target user.
 * @param {import('telegraf').Telegraf} bot
 * @param {import('telegraf').Context} ownerCtx
 * @param {string | number} targetUserId
 * @param {'text'} messageType
 * @param {string} payload
 */
export async function forwardReplyToUser(bot, ownerCtx, targetUserId, messageType, payload) {
  try {
    if (messageType === 'text') {
      await bot.telegram.sendMessage(
        targetUserId,
        `💬 <b>𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗗𝗮𝗿𝗶 𝗢𝘄𝗻𝗲𝗿:</b>\n\n${escapeHtml(payload)}`,
        { parse_mode: 'HTML' }
      );
      await ownerCtx.reply(
        panelTable('LIVE CHATS • BALASAN TERKIRIM', [['Status', 'Balasan berhasil dikirim ke pembeli']]),
        { parse_mode: 'HTML' }
      );
      return;
    }
  } catch (err) {
    console.error('[livechat] forwardReplyToUser error:', err?.message || err);
    await ownerCtx
      .reply(panelTable('LIVE CHATS • GAGAL', [['Status', 'Balasan gagal dikirim ke pembeli']]), {
        parse_mode: 'HTML',
      })
      .catch(() => {});
  }
}

/**
 * Register live-chat commands, owner reply actions, and owner document/audio upload handlers.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerLiveChatHandlers(bot) {
  bot.on('document', async (ctx, next) => {
    const userId = ctx.from?.id;
    const state = userState[userId];

    if (state?.step === 'WAITING_SCRIPT_FILE' && isOwner(userId)) {
      const doc = ctx.message?.document;

      if (!doc?.file_name?.endsWith('.zip')) {
        return safeReply(ctx, '<blockquote>❌ File harus format .zip!</blockquote>', {
          parse_mode: 'HTML',
        });
      }

      userState[userId] = {
        step: 'WAITING_SCRIPT_DETAIL',
        file_id: doc.file_id,
        temp_fileName: doc.file_name.replace(/\s/g, '_'),
        multi: !!state.multi,
        added: state.added || 0,
      };

      return safeReply(
        ctx,
        '<blockquote>✅ <b>File diterima!</b>\n<b>Kirim detail:</b>\nNama | Harga | Deskripsi</blockquote>',
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: state.multi
              ? [[{ text: '✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜', callback_data: 'add_script_done', style: 'success' }]]
              : [],
          },
        }
      );
    }

    return next();
  });

  bot.on('audio', async (ctx, next) => {
    if (isOwner(ctx.from?.id) && ctx.message?.audio) {
      console.log('Audio File ID:', ctx.message.audio.file_id);
      console.log('Audio Metadata:', {
        title: ctx.message.audio.title,
        performer: ctx.message.audio.performer,
        duration: ctx.message.audio.duration,
      });
    }
    return next();
  });

  bot.command('pesan', async (ctx) => {
    const raw = ctx.message?.text || '';
    const msg = raw.replace(/^\/pesan(@\w+)?\s*/i, '').trim();

    if (!msg) {
      liveChatState[ctx.from.id] = { step: 'WAITING_MESSAGE' };
      return safeReply(
        ctx,
        '📝 <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗲𝘁𝗶𝗸 𝗣𝗲𝘀𝗮𝗻 𝗔𝗻𝗱𝗮 𝗨𝗻𝘁𝘂𝗸 𝗗𝗶𝗸𝗶𝗿𝗶𝗺 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>\n❌ 𝗞𝗲𝘁𝗶𝗸 /batal 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻 𝗠𝗲𝗻𝗴𝗶𝗿𝗶𝗺 𝗣𝗲𝘀𝗮𝗻',
        { parse_mode: 'HTML' }
      );
    }

    return sendToOwner(bot, ctx, msg);
  });

  bot.command('batal', async (ctx) => {
    const userId = ctx.from?.id;
    if (liveChatState[userId]?.step === 'WAITING_MESSAGE') {
      delete liveChatState[userId];
      return safeReply(ctx, '❌ 𝗣𝗲𝗻𝗴𝗶𝗿𝗶𝗺𝗮𝗻 𝗣𝗲𝘀𝗮𝗻 𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗗𝗶𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.');
    }
    if (ownerReplyState[userId]) {
      delete ownerReplyState[userId];
      return safeReply(ctx, '❌ 𝗠𝗼𝗱𝗲 𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗢𝘄𝗻𝗲𝗿 𝗗𝗶𝗵𝗲𝗻𝘁𝗶𝗸𝗮𝗻.');
    }
    if (userState[userId]?.step === 'WAITING_BROADCAST' && isOwner(userId)) {
      delete userState[userId];
      return safeReply(ctx, '❌ 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁 𝗗𝗶𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.');
    }
    if (userState[userId]?.step === 'WAITING_DO_APIKEY' && isOwner(userId)) {
      delete userState[userId];
      return safeReply(ctx, '❌ Pengisian API Key DO dibatalkan.');
    }
    return undefined;
  });

  bot.action(/reply_(\d+)/, async (ctx) => {
    try {
      if (!isOwner(ctx.from?.id)) {
        await ctx.answerCbQuery('❌ 𝗛𝗮𝗻𝘆𝗮 𝗢𝘄𝗻𝗲𝗿 𝗦𝗮𝗷𝗮 𝗬𝗮𝗻𝗴 𝗕𝗶𝘀𝗮 𝗠𝗲𝗺𝗯𝗮𝗹𝗮𝘀 𝗣𝗲𝘀𝗮𝗻 𝗨𝘀𝗲𝗿.', {
          show_alert: true,
        });
        return;
      }
      const targetId = ctx.match[1];
      ownerReplyState[ctx.from.id] = { target: targetId, step: 'WAITING_REPLY' };
      await ctx.answerCbQuery();
      await safeReply(
        ctx,
        '✉️ <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗔𝗻𝗱𝗮 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴!</b>\n━━━━━━━━━━━━━━━━━━━━❍\n<b>🌸 𝗝𝗲𝗻𝗶𝘀 𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗕𝗶𝘀𝗮 𝗕𝗲𝗿𝘂𝗽𝗮 :</b>\n<b>➥ 𝗧𝗲𝗸𝘀 | 𝗙𝗼𝘁𝗼 | 𝗩𝗶𝗱𝗲𝗼 | 𝗙𝗶𝗹𝗲</b>\n<b>➥ 𝗞𝗲𝘁𝗶𝗸 /batal 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.</b>',
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      console.error('[livechat] reply action error:', err?.message || err);
    }
  });
}

export default registerLiveChatHandlers;
