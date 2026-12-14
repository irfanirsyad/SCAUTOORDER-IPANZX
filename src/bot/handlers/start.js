import config from '../../config/index.js';
import { isOwnerCtx, requirePrivateChat } from '../../core/auth.js';
import { editMenuMessage, getBotInstance, safeReply } from '../../core/bot.js';
import { getUptimeMs, liveChatState, userState } from '../../core/state.js';
import { paymentAvail } from '../../services/payment.js';
import { priceRange } from '../../services/testimoni.js';
import * as manualPaymentsRepo from '../../storage/repositories/manualPaymentsRepo.js';
import { nokosmRepo, noktelRepo } from '../../storage/repositories/nokosRepo.js';
import * as referralRepo from '../../storage/repositories/referralRepo.js';
import * as settingsRepo from '../../storage/repositories/settingsRepo.js';
import * as storeRepo from '../../storage/repositories/storeRepo.js';
import * as trxLogRepo from '../../storage/repositories/trxLogRepo.js';
import * as usersRepo from '../../storage/repositories/usersRepo.js';
import { pe } from '../../ui/emoji.js';
import qrisCanvas from '../../ui/qrisCanvas.js';
import richStart from '../../ui/richStart.js';
import startMedia from '../../ui/startMedia.js';
import terms from '../../ui/terms.js';
import U from '../../ui/ui15.js';
import { toRupiah } from '../../utils/format.js';
import { getRoles, showScriptMenu } from './catalog.js';

const ORDER_PANEL_PLANS = [
  ...Array.from({ length: 10 }, (_, i) => ({
    key: `ram${i + 1}`,
    label: `RAM ${i + 1} GB`,
    ram: (i + 1) * 1024,
    disk: (i + 1) * 1024,
    cpu: (i + 1) * 100,
    price: 500,
  })),
  { key: 'unli', label: 'Unlimited GB', ram: 0, disk: 0, cpu: 0, price: 1000 },
  { key: 'admin', label: 'Admin Panel', admin: true, price: 2000 },
];

function homeKb(extra = []) {
  return { inline_keyboard: [...extra, [U.btnHome()]] };
}

function fmtRuntime(ms) {
  const t = Math.floor(Math.max(0, ms) / 1000);
  const d = Math.floor(t / 86400);
  const h = Math.floor((t % 86400) / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sc = t % 60;
  return `${d}d ${h}h ${m}m ${sc}s`;
}

function getTotalPendapatan() {
  try {
    const payments = manualPaymentsRepo.readManualPayments();
    const manualTotal = payments
      .filter((p) => p && p.status === 'approved')
      .reduce((sum, p) => sum + Number(p.nominal || 0), 0);
    const db = storeRepo.readDb();
    const qrisTotal = Number(db.totalPendapatan || 0);
    return manualTotal + qrisTotal;
  } catch (err) {
    console.warn('[start] getTotalPendapatan error:', err?.message || err);
    return 0;
  }
}

function getBotStats() {
  try {
    const users = usersRepo.loadUsers();
    const totalPendapatan = getTotalPendapatan();
    return {
      totalUsers: users.length,
      totalPendapatan: toRupiah(totalPendapatan),
      botName: config.botName || 'BOT TELEGRAM',
      ownerName: config.ownerName || 'Owner',
      backupCount: 'Auto',
      totalTrx: trxLogRepo.stats(1).count,
    };
  } catch (err) {
    console.warn('[start] getBotStats error:', err?.message || err);
    return {
      totalUsers: 'Error',
      totalPendapatan: 'Rp 0',
      botName: config.botName || 'BOT TELEGRAM',
      ownerName: config.ownerName || 'Owner',
      backupCount: '-',
      totalTrx: 0,
    };
  }
}

function buildStartMenuStats(ctx) {
  const baseStats = getBotStats();
  return richStart.buildStartStats(ctx, {
    ...baseStats,
    botName: String(config.botName || 'Auto Order Ipanzx').toUpperCase(),
    runtime: fmtRuntime(getUptimeMs()),
    isOwner: isOwnerCtx(ctx),
    restok: Boolean(settingsRepo.get('restokMode')),
  });
}

function contactOwnerRichHtml() {
  const e = (t) =>
    String(t ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  return (
    '<h2>📞 Contact Owner Bot</h2>\n' +
    '<table bordered striped compact>' +
    '<tr><th>Kontak</th><th>Detail</th></tr>' +
    `<tr><td>Name</td><td>${e(config.ownerName || 'Admin')}</td></tr>` +
    `<tr><td>Whatsapp</td><td>${e(config.ownerWa)}</td></tr>` +
    `<tr><td>Telegram</td><td>${e(config.ownerUser)}</td></tr>` +
    '</table>\n' +
    '<p>💌 Kamu limit? Silahkan klik tombol di bawah:</p>'
  );
}

/**
 * Sends (or edits into) the main /start menu with Rich Message + fallback photo/text + optional audio.
 * @param {import('telegraf').Context} ctx
 * @param {{ edit?: number | null }} [opts]
 */
export async function sendStartMenu(ctx, opts = {}) {
  const stats = buildStartMenuStats(ctx);

  if (ctx?.from?.id && !opts?.edit) {
    const rawPayload =
      ctx.startPayload ??
      (typeof ctx.message?.text === 'string'
        ? ctx.message.text.trim().split(/\s+/)[1] || ''
        : '');
    const refMatch = String(rawPayload || '').trim().match(/^ref_(\d+)$/i);
    if (refMatch) {
      try {
        await referralRepo.bindReferrer(ctx.from.id, refMatch[1]);
      } catch (err) {
        console.warn('[start] bindReferrer error:', err?.message || err);
      }
    }

    const isNewStartUser = usersRepo.checkAndAddUser(ctx.from);
    const botRef = getBotInstance() || ctx;
    if (isNewStartUser) {
      qrisCanvas.notifyOwnerNewUser(botRef, ctx.from).catch(() => {});
    } else {
      qrisCanvas.notifyOwnerStart(botRef, ctx.from);
    }
  }

  let richSent = false;
  try {
    richSent = await richStart.sendRichStart(ctx, stats, opts);
  } catch (err) {
    console.warn('[start] sendRichStart fallback:', err?.message || err);
    richSent = false;
  }

  if (!richSent) {
    const welcomeText = richStart.buildFallbackWelcome(stats);
    const menuKeyboard = richStart.buildStartKeyboard(stats.isOwner, stats.restok);
    try {
      const photoId = startMedia.getStartPhotoId();
      if (photoId) {
        await ctx.replyWithPhoto(photoId, {
          caption: welcomeText,
          parse_mode: 'HTML',
          reply_markup: menuKeyboard,
        });
      } else {
        await safeReply(ctx, welcomeText, {
          parse_mode: 'HTML',
          reply_markup: menuKeyboard,
        });
      }
    } catch {
      await safeReply(ctx, welcomeText, {
        parse_mode: 'HTML',
        reply_markup: menuKeyboard,
      });
    }
  }

  if (!opts?.edit) {
    let aid = null;
    try {
      aid = startMedia.getStartAudioId();
    } catch {
      aid = null;
    }
    if (aid) {
      try {
        await ctx.replyWithAudio(aid, {
          caption: config.startAudioCaption || '',
          parse_mode: 'HTML',
        });
      } catch {
        // Ignore optional audio send failure
      }
    }
  }
}

/**
 * Registers /start, home navigation, info/leaderboard/terms/tools/contact menus.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerStartHandlers(bot) {
  bot.start((ctx) => sendStartMenu(ctx));

  bot.action('back_home', async (ctx) => {
    try {
      await ctx.answerCbQuery();
    } catch {
      // Ignore stale callback answer error
    }

    const uid = ctx.from?.id;
    if (
      uid &&
      userState[uid] &&
      /^(NOKTEL_|NOKOSM_|CUSTOM_|ADD_|WAITING_WALLET_|WAITING_VOUCHER_|WAITING_REFERRAL_)/.test(
        String(userState[uid].step || '')
      )
    ) {
      delete userState[uid];
    }

    const stats = buildStartMenuStats(ctx);
    const msgId = ctx.callbackQuery?.message?.message_id;
    try {
      if (await richStart.sendRichStart(ctx, stats, { edit: msgId })) return;
    } catch {
      // Fall back to standard message edit/reply
    }

    const welcomeText = richStart.buildFallbackWelcome(stats);
    const menuKeyboard = richStart.buildStartKeyboard(stats.isOwner, stats.restok);
    try {
      await editMenuMessage(ctx, welcomeText, {
        parse_mode: 'HTML',
        reply_markup: menuKeyboard,
      });
    } catch {
      await safeReply(ctx, welcomeText, {
        parse_mode: 'HTML',
        reply_markup: menuKeyboard,
      });
    }
  });

  bot.action('menu_katalog', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    let wa = 0;
    let tg = 0;
    let sc = [];
    let cp = [];
    try {
      wa = nokosmRepo.read().filter((x) => x.cat === 'wa' && x.status === 'available').length;
    } catch (err) {
      console.warn('[start] menu_katalog nokosm read error:', err?.message || err);
    }
    try {
      tg = noktelRepo.read().filter((x) => x.status === 'available').length;
    } catch (err) {
      console.warn('[start] menu_katalog noktel read error:', err?.message || err);
    }
    try {
      const d = storeRepo.readDb();
      sc = (d.scripts || []).map((x) => ({ price: x.harga }));
      cp = d.customProducts || [];
    } catch (err) {
      console.warn('[start] menu_katalog store read error:', err?.message || err);
    }

    const vpsPrices = [];
    try {
      Object.values(config.hargaVPS || {}).forEach((g) =>
        Object.values(g || {}).forEach((v) => vpsPrices.push({ price: v }))
      );
    } catch {
      // Ignore malformed hargaVPS config
    }

    const rows = [
      [`${pe('📱')} Order Nomor`, `WA <b>${wa}</b> • Telegram <b>${tg}</b> tersedia`],
      [`${pe('👑')} Role Layanan`, `<b>${getRoles().length + cp.length}</b> produk`],
      [`${pe('📝')} Order Script`, `<b>${sc.length}</b> script • ${priceRange(sc)}`],
      [`${pe('🚀')} Create VPS D.O`, `mulai ${priceRange(vpsPrices).split(' - ')[0]}`],
      [
        `${pe('💻')} Order Panel`,
        `mulai ${toRupiah(Math.min(...ORDER_PANEL_PLANS.map((p) => p.price)))}`,
      ],
      [
        `${pe('🤝')} Reseller / Ubot`,
        `Reseller VPS ${toRupiah(config.hargaResellerVps)} • Ubot ${toRupiah(config.hargaUbot)}`,
      ],
    ];

    const html =
      U.rmJudul(pe('🛒'), U.mb('KATALOG SEMUA LAYANAN')) +
      `<table bordered striped compact><tr><th>Layanan</th><th>Info</th></tr>${rows
        .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
        .join('')}</table>` +
      U.rmCatatan('Pilih layanan di bawah. Pembayaran: QRIS Manual atau QRIS Otomatis.');

    const kb = homeKb([
      [
        U.btn('Order Nomor', 'menu_order_number', 'primary', 'card'),
        U.btn('Role Layanan', 'menu_up_role', 'success', 'crown'),
      ],
      [
        U.btn('Order Script', 'shop_menu', 'success', 'catatan'),
        U.btn('Create VPS D.O', 'buyvps_start', 'primary', 'ram'),
      ],
      [U.btn('Order Panel', 'order_panel', 'primary', 'panel')],
    ]);

    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: kb,
      noTyping: true,
    });
  });

  bot.action('menu_leaderboard', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const st = trxLogRepo.stats(10);
    const medal = ['🥇', '🥈', '🥉'];
    const mask = (t) => {
      const x = String(t || '-').replace(/^@/, '');
      return x.length <= 3 ? `${x}***` : `${x.slice(0, 3)}***${x.slice(-1)}`;
    };
    const body = st.top.length
      ? st.top
          .map(
            (u, i) =>
              `<tr><td>${pe(medal[i] || '🔹')} ${i + 1}</td><td>${U.esc(
                mask(u.username && u.username !== '-' ? u.username : u.name)
              )}</td><td><b>${toRupiah(u.total)}</b></td><td>${u.count}x</td></tr>`
          )
          .join('')
      : '<tr><td colspan="4">Belum ada transaksi tercatat.</td></tr>';

    const html =
      U.rmJudul(pe('🏆'), U.mb('LEADERBOARD PEMBELI')) +
      `<table bordered striped compact><tr><th>#</th><th>Pembeli</th><th>Total Belanja</th><th>Trx</th></tr>${body}</table>` +
      U.rmCatatan(`Total transaksi tercatat: ${st.count}x. Nama disamarkan demi privasi.`);

    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: homeKb(),
      noTyping: true,
    });
  });

  bot.action('menu_info_bot', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const stt = getBotStats();
    const av = paymentAvail();
    const rows = [
      [`${pe('🤖')} Bot`, `<b>${U.esc(String(config.botName || '').toUpperCase())}</b>`],
      [`${pe('👨‍💻')} Owner`, U.esc(config.ownerUser || '-')],
      [`${pe('⏱')} Runtime`, U.esc(fmtRuntime(getUptimeMs()))],
      [`${pe('👥')} Total Member`, `<b>${stt.totalUsers}</b>`],
      [`${pe('🧾')} Total Transaksi`, `<b>${stt.totalTrx}x</b>`],
      [
        `${pe('💳')} Pembayaran`,
        [av.auto ? 'QRIS Otomatis' : '', av.manual ? 'QRIS Manual' : '']
          .filter(Boolean)
          .join(' • ') || '-',
      ],
      [`${pe('📢')} Channel Testimoni`, U.esc(config.testimoniChannel || '-')],
    ];

    const html = U.rmJudul(pe('ℹ'), U.mb('INFO BOT')) + U.rmTabel(rows);
    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: homeKb(),
      noTyping: true,
    });
  });

  bot.action('menu_ketentuan', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const t = config.terms || {};
    const keys = ['default', ...Object.keys(t).filter((k) => k !== 'default')];
    const body = keys
      .map(
        (k) =>
          `<tr><td><b>${U.esc(k === 'default' ? 'Umum' : terms.typeLabel(k))}</b></td><td>${(
            t[k] || []
          )
            .map((x, i) => `${i + 1}. ${U.esc(x)}`)
            .join('<br/>')}</td></tr>`
      )
      .join('');

    const html =
      U.rmJudul(pe('📜'), U.mb('KETENTUAN LAYANAN')) +
      `<table bordered striped compact><tr><th>Kategori</th><th>Ketentuan</th></tr>${body}</table>` +
      U.rmCatatan('Ketentuan juga ditampilkan sebelum pembayaran setiap pesanan.');

    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: homeKb(),
      noTyping: true,
    });
  });

  bot.action(['shop_menu', 'menu_shop'], async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'shop_menu'))) return;
    await showScriptMenu(ctx);
  });

  bot.action('menu_tools', async (ctx) => {
    await editMenuMessage(
      ctx,
      `<blockquote><b>╭━━━✧「 𝗧𝗢𝗢𝗟𝗦 𝗠𝗘𝗡𝗨 」✧━━━❍</b>
<b>┃ 🎬 𝗬𝗼𝘂𝘁𝘂𝗯𝗲 𝗠𝗲𝗻𝘂</b>
<b>┃ ├⌑</b> /ytsearch <i>(Searching YouTube)</i>
<b>┃ └⌑</b> /ytmp3 <i>(Audio)</i>
<b>┃</b>
<b>┃ 🎥 𝗧𝗶𝗸𝗧𝗼𝗸 𝗠𝗲𝗻𝘂</b>
<b>┃ └⌑</b> /tiktokmp4 <i>(Video)</i>
<b>┃</b>
<b>┃ 📝 𝗛𝗲𝗹𝗽 𝗠𝗲𝗻𝘂</b>
<b>┃ ├⌑</b> /checkerror
<b>┃ └⌑</b> /fixerror
<b>┃</b>
<b>┃ 🛠️ 𝗧𝗼𝗼𝗹𝘀 𝗠𝗲𝗻𝘂</b>
<b>┃ ├⌑</b> /makeqr
<b>┃ ├⌑</b> /ssweb
<b>┃ ├⌑</b> /shorten
<b>┃ ├⌑</b> /react <i>(React WA Channel)</i>
<b>┃ ├⌑</b> /qc <i>(Quote Creator)</i>
<b>┃ ├⌑</b> /brat <i>(Brat Sticker)</i>
<b>┃ └⌑</b> /tourl <i>(Upload to URL)</i>
<b>╰━━━━━━━━━━━━━━━━━━━━━━❍</b></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
                callback_data: 'back_home',
                style: 'primary',
                icon_custom_emoji_id: '5352759161945867747',
              },
            ],
          ],
        },
      }
    );
  });

  bot.action(['menu_owner_contact', 'owner_contact', 'kontak_owner'], async (ctx) => {
    await editMenuMessage(
      ctx,
      '<blockquote><b>📞「 𝗖𝗢𝗡𝗧𝗔𝗖𝗧 𝗢𝗪𝗡𝗘𝗥 𝗕𝗢𝗧 」</b></blockquote>\n' +
        '<b>━━━━━━━━━━━━━━━━━━━━━━❍</b>\n' +
        `<b>☃️ 𝗡𝗮𝗺𝗲 :</b> ${config.ownerName || '𝗔𝗱𝗺𝗶𝗻'}\n` +
        `<b>🦠 𝗪𝗵𝗮𝘁𝘀𝗮𝗽𝗽 :</b> ${config.ownerWa}\n` +
        `<b>✈️ 𝗧𝗲𝗹𝗲𝗴𝗿𝗮𝗺 :</b> ${config.ownerUser}\n` +
        '<b>━━━━━━━━━━━━━━━━━━━━━━❍</b>\n' +
        '💌 𝗞𝗮𝗺𝘂 𝗟𝗶𝗺𝗶𝘁? 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗹𝗶𝗸 𝗖𝗼𝗺𝗺𝗮𝗻𝗱 𝗗𝗶𝗯𝗮𝘄𝗮𝗵 :\n',
      {
        parse_mode: 'HTML',
        rich_html: contactOwnerRichHtml(),
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '💌 𝗞𝗶𝗿𝗶𝗺 𝗣𝗲𝘀𝗮𝗻 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿',
                url: `https://t.me/${config.botLimit}`,
                style: 'primary',
              },
            ],
            [{ text: '↩️ 𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'back_home' }],
          ],
        },
      }
    );
  });

  bot.action('send_message_owner', async (ctx) => {
    liveChatState[ctx.from.id] = { step: 'WAITING_MESSAGE' };
    await editMenuMessage(
      ctx,
      '📝 <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗲𝘁𝗶𝗸 𝗣𝗲𝘀𝗮𝗻 𝗨𝗻𝘁𝘂𝗸 𝗗𝗶𝗸𝗶𝗿𝗶𝗺 𝗞𝗲𝗽𝗮𝗱𝗮 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>\n<b>🍂 𝗧𝗲𝗸𝗮𝗻 𝗕𝘂𝘁𝘁𝗼𝗻 𝗕𝗮𝘁𝗮𝗹 𝗗𝗶𝗯𝗮𝘄𝗮𝗵 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.</b>',
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗻𝗴𝗶𝗿𝗶𝗺 𝗣𝗲𝘀𝗮𝗻', callback_data: 'back_home', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('menu_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_panel'))) return;

    const db = storeRepo.readDb();
    if (!db.isPanelOpen) {
      await editMenuMessage(
        ctx,
        '<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.',
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
                  callback_data: 'back_home',
                  style: 'danger',
                  icon_custom_emoji_id: '5352759161945867747',
                },
              ],
            ],
          },
        }
      );
      return;
    }

    userState[ctx.from.id] = { step: 'WAITING_USERNAME_PANEL' };

    await editMenuMessage(
      ctx,
      '<b>🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗨𝘀𝗲𝗿𝗻𝗮𝗺𝗲 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗲𝗹𝗶 𝗗𝗲𝗻𝗴𝗮𝗻 𝗠𝗶𝗻𝗶𝗺𝗮𝗹 𝟱-𝟴 𝗛𝘂𝗿𝘂𝗳.</b>\n',
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗺𝗯𝗲𝗹𝗶 𝗣𝗮𝗻𝗲𝗹', callback_data: 'back_home', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('menu_panel_legal', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_panel_legal'))) return;

    const db = storeRepo.readDb();
    if (!db.isPanelLegalOpen) {
      await editMenuMessage(
        ctx,
        '<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.',
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
                  callback_data: 'back_home',
                  style: 'danger',
                  icon_custom_emoji_id: '5352759161945867747',
                },
              ],
            ],
          },
        }
      );
      return;
    }

    userState[ctx.from.id] = { step: 'WAITING_USERNAME_PANEL_LEGAL' };

    await editMenuMessage(
      ctx,
      '<b>🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗨𝘀𝗲𝗿𝗻𝗮𝗺𝗲 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗲𝗹𝗶 𝗗𝗲𝗻𝗴𝗮𝗻 𝗠𝗶𝗻𝗶𝗺𝗮𝗹 𝟱-𝟴 𝗛𝘂𝗿𝘂𝗳.</b>\n',
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗺𝗯𝗲𝗹𝗶 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹', callback_data: 'back_home', style: 'primary' }],
          ],
        },
      }
    );
  });
}

export default {
  sendStartMenu,
  registerStartHandlers,
};
