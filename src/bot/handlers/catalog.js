import config from '../../config/index.js';
import { requirePrivateChat } from '../../core/auth.js';
import { editMenuMessage, safeReply } from '../../core/bot.js';
import { userState } from '../../core/state.js';
import * as payment from '../../services/payment.js';
import * as storeRepo from '../../storage/repositories/storeRepo.js';
import * as gamesRepo from '../../storage/repositories/gamesRepo.js';
import { nokosmRepo, noktelRepo } from '../../storage/repositories/nokosRepo.js';
import { buildButton } from '../../ui/emoji.js';
import U, { mb } from '../../ui/ui15.js';
import { toRupiah } from '../../utils/format.js';

const escCP = (x) => String(x == null ? '' : x).replace(/[&<>]/g, '');

function startStyleCycle() {
  const cycle = ['success', 'primary', 'danger'];
  let i =
    (globalThis.__raraMenuColorRound =
      ((globalThis.__raraMenuColorRound || 0) + 1)) % cycle.length;
  return () => cycle[i++ % cycle.length];
}

export function getRoles() {
  try {
    const db = storeRepo.readDb();
    if (!Array.isArray(db.roles)) {
      db.roles = Array.isArray(config.roles)
        ? JSON.parse(JSON.stringify(config.roles))
        : [];
      storeRepo.saveDb(db);
    }
    return db.roles;
  } catch (err) {
    console.warn('[catalog] getRoles fallback config.roles:', err?.message || err);
    return Array.isArray(config.roles) ? config.roles : [];
  }
}

export function calcTotalPrice(basePrice, qty) {
  if (qty <= 1) return basePrice;
  return basePrice * qty;
}

export function renderPurchaseText(app, qty, total) {
  const stock = (app.accounts || []).length;
  return `<b>• Produk :</b> ${app.nama}
<b>• Sisa Stok :</b> ${stock}
<b>• Deskripsi :</b> ${app.deskripsi || '-'}

──────────────

<b>• Jumlah :</b> ${qty}
<b>• Harga Satuan :</b> ${toRupiah(app.harga)}
<b>• Total Harga :</b> ${toRupiah(total)}

<i>Updated: ${new Date().toLocaleTimeString()}</i>`;
}

export function buildEggKeyboard(eggs, page, prefix, cancelCb) {
  const PAGE_SIZE = 8;
  const totalPages = Math.ceil(eggs.length / PAGE_SIZE);
  const start = page * PAGE_SIZE;
  const pageEggs = eggs.slice(start, start + PAGE_SIZE);

  const rows = [];

  for (let i = 0; i < pageEggs.length; i += 2) {
    const globalIdx = start + i;
    const row = [];

    const e1 = pageEggs[i];
    const num1 = globalIdx + 1;
    row.push(buildButton(`🥚 ${num1}. ${e1.name}`, `${prefix}${e1.id}`));

    if (pageEggs[i + 1]) {
      const e2 = pageEggs[i + 1];
      const num2 = globalIdx + 2;
      row.push(buildButton(`🥚 ${num2}. ${e2.name}`, `${prefix}${e2.id}`));
    }

    rows.push(row);
  }

  if (totalPages > 1) {
    const navRow = [];
    if (page > 0) {
      navRow.push(buildButton('🔙 Sebelumnya', `${prefix}page_${page - 1}`));
    }
    navRow.push(buildButton(`📋 ${page + 1} / ${totalPages}`, 'noop'));
    if (page < totalPages - 1) {
      navRow.push(buildButton('⏩ Selanjutnya', `${prefix}page_${page + 1}`));
    }
    rows.push(navRow);
  }

  rows.push([buildButton('❌ Batalkan', cancelCb, { style: 'primary' })]);
  return rows;
}

export async function showScriptMenu(ctx) {
  const db = storeRepo.readDb();
  const nextStyle = startStyleCycle();
  const backRow = [{ text: '🔙 𝗞𝗘𝗠𝗕𝗔𝗟𝗜', callback_data: 'back_home', style: 'danger' }];
  if ((db.scripts || []).length === 0) {
    return editMenuMessage(
      ctx,
      '<blockquote>🚫 <b>𝗦𝗰𝗿𝗶𝗽𝘁 𝗕𝗲𝗹𝘂𝗺 𝗗𝗶𝘀𝗲𝗱𝗶𝗮𝗸𝗮𝗻 𝗢𝘄𝗻𝗲𝗿 𝗙𝗼𝗿𝗲𝘃𝗲𝗿</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶.</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [backRow] },
      }
    );
  }
  const buttons = db.scripts.map((item, index) => [
    {
      text: `📁 ${mb(item.nama)} • ${toRupiah(item.harga)}`,
      callback_data: `buy_sc_${index}`,
      style: nextStyle(),
    },
  ]);
  buttons.push(backRow);
  return editMenuMessage(
    ctx,
    '<blockquote><b>🛒 𝗢𝗥𝗗𝗘𝗥 𝗦𝗖𝗥𝗜𝗣𝗧</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗣𝗶𝗹𝗶𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗲𝗹𝗶:</blockquote>',
    {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: buttons },
    }
  );
}

async function showAppsMenu(ctx) {
  const db = storeRepo.readDb();
  if ((db.apps || []).length === 0) {
    await editMenuMessage(
      ctx,
      '🚫 <b>𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗬𝗮𝗻𝗴 𝗗𝗶𝗷𝘂𝗮𝗹 𝗢𝗹𝗲𝗵 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>',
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

  const buttons = db.apps.map((app, i) => {
    const stock = (app.accounts || []).length;
    return [
      {
        text: `${app.nama} (${stock} stok) - ${toRupiah(app.harga)}`,
        callback_data: `buy_app_${i}`,
        style: 'primary',
      },
    ];
  });

  buttons.push([
    {
      text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
      callback_data: 'back_home',
      style: 'danger',
      icon_custom_emoji_id: '5352759161945867747',
    },
  ]);

  await editMenuMessage(ctx, '<b>📱 𝗗𝗮𝗳𝘁𝗮𝗿 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 :</b>', {
    reply_markup: { inline_keyboard: buttons },
  });
}

async function showGamesMenu(ctx) {
  const gamesDB = gamesRepo.readGamesDB();
  if (gamesDB.length === 0) {
    await editMenuMessage(
      ctx,
      '🚫 <b>𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗔𝗸𝘂𝗻 𝗚𝗮𝗺𝗲 𝗬𝗮𝗻𝗴 𝗗𝗶𝗷𝘂𝗮𝗹 𝗢𝗹𝗲𝗵 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>',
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

  const freeFireGames = gamesDB.filter((game) => game.gameType === 'freefire');
  const mlGames = gamesDB.filter((game) => game.gameType === 'mobilelegends');
  const robloxGames = gamesDB.filter((game) => game.gameType === 'roblox');

  let caption = '<b>🎮 𝗗𝗔𝗙𝗧𝗔𝗥 𝗔𝗞𝗨𝗡 𝗚𝗔𝗠𝗘</b>\n\n';

  if (freeFireGames.length > 0) {
    caption += `<b>🔫 FREE FIRE (${freeFireGames.length})</b>\n`;
    freeFireGames.forEach((game, i) => {
      caption += `${i + 1}. ${game.name} - ${toRupiah(game.price)}\n`;
    });
    caption += '\n';
  }

  if (mlGames.length > 0) {
    caption += `<b>⚔️ MOBILE LEGENDS (${mlGames.length})</b>\n`;
    mlGames.forEach((game, i) => {
      caption += `${i + 1}. ${game.name} - ${toRupiah(game.price)}\n`;
    });
    caption += '\n';
  }

  if (robloxGames.length > 0) {
    caption += `<b>🧱 ROBLOX (${robloxGames.length})</b>\n`;
    robloxGames.forEach((game, i) => {
      caption += `${i + 1}. ${game.name} - ${toRupiah(game.price)}\n`;
    });
    caption += '\n';
  }

  const buttons = [
    [{ text: '🔫 FREE FIRE', callback_data: 'game_category_freefire', style: 'primary' }],
    [{ text: '⚔️ MOBILE LEGENDS', callback_data: 'game_category_mobilelegends', style: 'primary' }],
    [{ text: '🧱 ROBLOX', callback_data: 'game_category_roblox', style: 'primary' }],
    [
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'shop_menu',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ],
  ];

  await editMenuMessage(ctx, caption, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: buttons },
  });
}

function buildGamePurchaseMessage(game, qty, stock, total) {
  const gameId = game.id;
  const caption =
    '<b>🎮 ORDER AKUN GAME</b>\n\n' +
    `<b>Game:</b> ${game.name}\n` +
    `<b>Tipe:</b> ${game.gameType.toUpperCase()}\n` +
    `<b>Deskripsi:</b> ${game.description || '-'}\n` +
    `<b>Stok Tersedia:</b> ${stock}\n\n` +
    `<b>Harga Satuan:</b> ${toRupiah(game.price)}\n` +
    `<b>Jumlah:</b> ${qty}\n` +
    `<b>Total Harga:</b> ${toRupiah(total)}\n\n` +
    '<i>Silakan pilih jumlah yang ingin dibeli:</i>';

  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [
          { text: '➖', callback_data: `game_qty_minus_${gameId}`, style: 'primary' },
          { text: `${qty}`, callback_data: `game_qty_show_${gameId}`, style: 'primary' },
          { text: '➕', callback_data: `game_qty_plus_${gameId}`, style: 'primary' },
        ],
        [{ text: '🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', callback_data: `game_buy_now_${gameId}`, style: 'primary' }],
        [{ text: '🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: `game_category_${game.gameType}`, style: 'primary' }],
      ],
    },
  };

  return { caption, keyboard };
}

function showCustomList(ctx) {
  const db = storeRepo.readDb();
  const products = db.customProducts || [];
  if (!products.length) {
    return editMenuMessage(ctx, 'Belum ada produk tambahan yang tersedia.', {
      reply_markup: {
        inline_keyboard: [[{ text: '🔙 Kembali', callback_data: 'shop_menu', style: 'primary' }]],
      },
    });
  }
  const rows = products.map((p, i) => [
    { text: `🛍️ ${p.name}`, callback_data: `uprole_c_${i}`, style: 'primary' },
  ]);
  rows.push([{ text: '🔙 Kembali', callback_data: 'shop_menu', style: 'primary' }]);
  return editMenuMessage(
    ctx,
    '<b>🛍️ PRODUK TAMBAHAN</b>\nPilih produk yang ingin dibeli:',
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
  );
}

async function showCustomConfirm(ctx, i, j, backData) {
  const db = storeRepo.readDb();
  const p = db.customProducts?.[i];
  const role = Number.isInteger(j) ? p?.roles?.[j] : null;
  if (!p || (Number.isInteger(j) && !role)) {
    return ctx.answerCbQuery('Produk tidak tersedia', { show_alert: true }).catch(() => {});
  }
  const price = role ? role.price : p.price;
  const hasGroup = Boolean(p.groupUrl);
  const hasUrl = Boolean(p.url);
  const delivered =
    hasUrl && hasGroup
      ? 'link produk dan link grup'
      : hasGroup
        ? 'link grup untuk join'
        : 'link produk';

  return editMenuMessage(
    ctx,
    `<blockquote><b>🛠️ 𝗞𝗢𝗡𝗙𝗜𝗥𝗠𝗔𝗦𝗜 𝗟𝗔𝗬𝗔𝗡𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Produk : ${escCP(p.name)}${role ? ` — ${escCP(role.name)}` : ''}\n💰 Harga : ${toRupiah(price)}${p.description ? `\n📝 ${escCP(p.description)}` : ''}\n\n🍂 <i>Setelah pembayaran berhasil, bot mengirim ${delivered} otomatis.</i></blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴',
              callback_data: `custom_pay_${i}${role ? `_${j}` : ''}`,
              style: 'primary',
            },
          ],
          [{ text: 'KEMBALI', callback_data: backData, style: 'primary' }],
        ],
      },
    }
  );
}

async function showCustomService(ctx, i, backData = 'menu_up_role') {
  const db = storeRepo.readDb();
  const p = db.customProducts?.[i];
  if (!p) {
    return ctx.answerCbQuery('Produk tidak tersedia', { show_alert: true }).catch(() => {});
  }
  const roles = Array.isArray(p.roles) ? p.roles : [];
  if (!roles.length) return showCustomConfirm(ctx, i, null, backData);
  const rows = roles.map((r, j) => [
    {
      text: `🏷️  ${mb(r.name)} • ${toRupiah(r.price)}`,
      callback_data: `custom_buy_${i}_${j}`,
      style: j % 2 === 0 ? 'success' : 'primary',
    },
  ]);
  rows.push([{ text: 'KEMBALI', callback_data: backData, style: 'primary' }]);
  return editMenuMessage(
    ctx,
    `<blockquote><b>🛠️ 𝗟𝗔𝗬𝗔𝗡𝗔𝗡 ${mb(escCP(p.name).toUpperCase())}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗜𝗟𝗔𝗛𝗞𝗔𝗡 𝗣𝗜𝗟𝗜𝗛 𝗝𝗘𝗡𝗜𝗦 𝗥𝗢𝗟𝗘:</blockquote>`,
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
  );
}

async function showUpRoleMenu(ctx) {
  await ctx.answerCbQuery().catch(() => {});
  const roles = getRoles();
  const B = (t) => mb(String(t).toUpperCase());
  const rows = [];
  const serviceColorCycle = ['success', 'primary', 'danger'];
  const serviceColorOffset =
    (globalThis.__raraServiceColorRound =
      ((globalThis.__raraServiceColorRound || 0) + 1)) % serviceColorCycle.length;
  let serviceButtonIndex = 0;
  const serviceStyle = () =>
    serviceColorCycle[(serviceButtonIndex++ + serviceColorOffset) % serviceColorCycle.length];

  for (let i = 0; i < roles.length; i += 1) {
    rows.push([
      {
        text: `${B(roles[i].name)}`,
        callback_data: `uprole_g_${i}`,
        style: serviceStyle(),
      },
    ]);
  }

  const customList = storeRepo.readDb().customProducts || [];
  customList.forEach((cp, ci) => {
    rows.push([
      {
        text: `${B(cp.name)}`,
        callback_data: `uprole_c_${ci}`,
        style: serviceStyle(),
      },
    ]);
  });

  rows.push([{ text: `${B('KEMBALI')}`, callback_data: 'back_home', style: serviceStyle() }]);
  const serviceCaption =
    `<b>${B('ROLE LAYANAN')}</b>\n\n` +
    `${B('Silakan pilih layanan yang ingin Anda beli:')}\n\n` +
    'Pilih kategori produk di bawah untuk melihat pilihan dan detailnya.';

  try {
    await ctx.deleteMessage();
  } catch {
    // Ignore if message cannot be deleted
  }
  await ctx.telegram.sendMessage(ctx.chat.id, serviceCaption, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  });
}

async function showResellerMenu(ctx) {
  const html =
    `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥</b>\n━━━━━━━━━━━━━━━━━━━━━━━━\n` +
    `• Reseller VPS: <b>${toRupiah(config.hargaResellerVps || 25000)}</b>\n` +
    `• Reseller Panel: <b>${toRupiah(config.hargaResellerPanel || 25000)}</b>\n` +
    `• Reseller Panel Legal: <b>${toRupiah(config.hargaResellerPanelLegal || 25000)}</b>\n\n` +
    `<i>Pilih paket reseller yang ingin kamu beli:</i></blockquote>`;
  return editMenuMessage(ctx, html, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '🖥️ Reseller VPS', callback_data: 'buy_reseller_vps', style: 'primary' }],
        [{ text: '💻 Reseller Panel', callback_data: 'buy_reseller_panel', style: 'primary' }],
        [{ text: '🛡️ Reseller Panel Legal', callback_data: 'buy_reseller_panel_legal', style: 'primary' }],
        [{ text: '🔙 Kembali', callback_data: 'back_home', style: 'danger' }],
      ],
    },
  });
}

async function showUbotOffer(ctx) {
  const harga = config.hargaUbot || 25000;
  return editMenuMessage(
    ctx,
    `<blockquote><b>🤖 𝗔𝗞𝗦𝗘𝗦 𝗨𝗕𝗢𝗧 𝗣𝗥𝗘𝗠𝗜𝗨𝗠 </b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗕𝘂𝘆 𝗨𝗯𝗼𝘁 𝗣𝗿𝗲𝗺𝗶𝘂𝗺:</b>
├≫ 𝖧𝖺𝗋𝗀𝖺 𝖳𝖾𝗋𝗃𝖺𝗇𝗀𝗄𝖺𝗎
├≫ 𝖡𝗂𝗌𝖺 Broadcast Secara Instant
├≫ 𝖡𝗂𝗌𝖺 Mempermudah Anda Untuk Berjualan
├≫ Diurus 100%
├≫ 𝖡anyak Fitur² Berguna
└≫ Bermodule 255

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗕𝘂𝘆 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿', callback_data: 'pay_ubot', style: 'primary' }],
          [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'shop_menu', style: 'primary' }],
        ],
      },
    }
  );
}

/**
 * Registers all catalog browsing and purchase flow handlers on the Telegraf bot.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerCatalogHandlers(bot) {
  // ── Scripts ────────────────────────────────────────────────────────────────
  bot.action(['menu_scripts', 'menu_script'], async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_scripts'))) return;
    await showScriptMenu(ctx);
  });

  bot.action(/^(?:buy_sc_|view_sc_)(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_sc'))) return;

    const index = parseInt(ctx.match[1], 10);
    const db = storeRepo.readDb();
    const item = db.scripts[index];
    if (!item || !item.file_id) {
      return safeReply(ctx, 'Script tidak ditemukan/file hilang.');
    }

    await payment.handlePayment(ctx, item.harga, `Script: ${item.nama}`, {
      type: 'script',
      index,
    });
  });

  // ── Apps Premium ───────────────────────────────────────────────────────────
  bot.action(['menu_apps', 'menu_app'], async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_apps'))) return;
    await showAppsMenu(ctx);
  });

  bot.action(/^(?:buy_app_|view_app_)(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_app'))) return;

    const idx = parseInt(ctx.match[1], 10);
    const db = storeRepo.readDb();
    const app = db.apps[idx];
    if (!app) return ctx.answerCbQuery('❌ App tidak ditemukan.');
    const stock = (app.accounts || []).length;
    if (stock <= 0) return ctx.answerCbQuery('❌ Stock habis.');

    userState[ctx.from.id] = {
      step: 'PURCHASE_APP',
      appIndex: idx,
      qty: 1,
      message: null,
    };

    const base = parseInt(app.harga, 10) || 0;
    const qty = 1;
    const total = calcTotalPrice(base, qty);
    const caption = renderPurchaseText(app, qty, total);
    const keyboard = {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '➖', callback_data: `app_qty_minus_${idx}`, style: 'primary' },
            { text: `${qty}`, callback_data: `app_qty_show_${idx}`, style: 'primary' },
            { text: '➕', callback_data: `app_qty_plus_${idx}`, style: 'primary' },
          ],
          [{ text: '🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', callback_data: `app_buy_now_${idx}`, style: 'primary' }],
          [{ text: '🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'back_home', style: 'primary' }],
        ],
      },
    };

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      ...keyboard,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/app_qty_minus_(\d+)/, async (ctx) => {
    const uid = ctx.from.id;
    const idx = parseInt(ctx.match[1], 10);
    if (
      !userState[uid] ||
      userState[uid].step !== 'PURCHASE_APP' ||
      userState[uid].appIndex !== idx
    ) {
      userState[uid] = { step: 'PURCHASE_APP', appIndex: idx, qty: 1, message: null };
    }
    const db = storeRepo.readDb();
    const app = db.apps[idx];
    if (!app) {
      ctx.answerCbQuery('🚫 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻.');
      return;
    }
    userState[uid].qty = Math.max(1, (userState[uid].qty || 1) - 1);
    const qty = userState[uid].qty;
    const base = parseInt(app.harga, 10) || 0;
    const stock = (app.accounts || []).length;
    if (qty > stock) userState[uid].qty = stock;
    const total = calcTotalPrice(base, userState[uid].qty);
    const caption = renderPurchaseText(app, userState[uid].qty, total);

    const keyboard = {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '➖', callback_data: `app_qty_minus_${idx}`, style: 'primary' },
            { text: `${userState[uid].qty}`, callback_data: `app_qty_show_${idx}`, style: 'primary' },
            { text: '➕', callback_data: `app_qty_plus_${idx}`, style: 'primary' },
          ],
          [{ text: '🛒 Buy Now', callback_data: `app_buy_now_${idx}`, style: 'primary' }],
          [{ text: '🔙 Batal', callback_data: 'back_home', style: 'primary' }],
        ],
      },
    };

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      ...keyboard,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/app_qty_plus_(\d+)/, async (ctx) => {
    const uid = ctx.from.id;
    const idx = parseInt(ctx.match[1], 10);
    if (
      !userState[uid] ||
      userState[uid].step !== 'PURCHASE_APP' ||
      userState[uid].appIndex !== idx
    ) {
      userState[uid] = { step: 'PURCHASE_APP', appIndex: idx, qty: 1, message: null };
    }
    const db = storeRepo.readDb();
    const app = db.apps[idx];
    if (!app) {
      ctx.answerCbQuery('🚫 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻');
      return;
    }
    const stock = (app.accounts || []).length;
    userState[uid].qty = (userState[uid].qty || 1) + 1;
    if (userState[uid].qty > stock) userState[uid].qty = stock;
    const total = calcTotalPrice(parseInt(app.harga, 10) || 0, userState[uid].qty);
    const caption = renderPurchaseText(app, userState[uid].qty, total);

    const keyboard = {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '➖', callback_data: `app_qty_minus_${idx}`, style: 'primary' },
            { text: `${userState[uid].qty}`, callback_data: `app_qty_show_${idx}`, style: 'primary' },
            { text: '➕', callback_data: `app_qty_plus_${idx}`, style: 'primary' },
          ],
          [{ text: '🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', callback_data: `app_buy_now_${idx}`, style: 'primary' }],
          [{ text: '🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'back_home', style: 'primary' }],
        ],
      },
    };

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      ...keyboard,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/app_qty_show_(\d+)/, (ctx) => {
    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/^(?:app_buy_now_|app_buy_confirm_)(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'app_buy_now'))) return;

    const uid = ctx.from.id;
    const idx = parseInt(ctx.match[1], 10);
    const db = storeRepo.readDb();
    const app = db.apps[idx];
    if (!app) return ctx.answerCbQuery('🚫 𝗔𝗽𝗽𝘀 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻.');
    const stock = (app.accounts || []).length;
    const st = userState[uid];
    if (!st || st.step !== 'PURCHASE_APP' || st.appIndex !== idx) {
      userState[uid] = { step: 'PURCHASE_APP', appIndex: idx, qty: 1, message: null };
    }
    const qty = Math.max(1, userState[uid].qty || 1);
    if (qty > stock) return ctx.answerCbQuery('🚫 𝗝𝘂𝗺𝗹𝗮𝗵 𝗗𝗲𝗽𝗼𝘀𝗶𝘁 𝗠𝗲𝗹𝗲𝗯𝗶𝗵𝗶 𝗦𝘁𝗼𝗰𝗸.');
    const total = calcTotalPrice(parseInt(app.harga, 10) || 0, qty);

    await payment.handlePayment(ctx, total, `App: ${app.nama} x${qty}`, {
      type: 'app',
      idx,
      qty,
      total,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  // ── Games ──────────────────────────────────────────────────────────────────
  bot.action(['menu_games', 'menu_game'], async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_games'))) return;
    await showGamesMenu(ctx);
  });

  bot.action(/game_category_(freefire|mobilelegends|roblox)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'game_category'))) return;

    const gameType = ctx.match[1];
    const gamesDB = gamesRepo.readGamesDB();
    const filteredGames = gamesDB.filter((game) => game.gameType === gameType);

    if (filteredGames.length === 0) {
      await editMenuMessage(
        ctx,
        `🚫 <b>𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗔𝗸𝘂𝗻 ${gameType.toUpperCase()} 𝗬𝗮𝗻𝗴 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮.</b>`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
                  callback_data: 'menu_games',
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

    let caption = `<b>🎮 ${gameType.toUpperCase()} ACCOUNTS</b>\n\n`;

    filteredGames.forEach((game, i) => {
      const stock = game.accounts ? game.accounts.length : 0;
      caption += `<b>${i + 1}. ${game.name}</b>\n`;
      caption += `├💰 Harga: ${toRupiah(game.price)}\n`;
      caption += `├📦 Stok: ${stock}\n`;
      caption += `└📝 Deskripsi: ${game.description || '-'}\n\n`;
    });

    const buttons = filteredGames.map((game, i) => [
      {
        text: `${i + 1}. ${game.name} - ${toRupiah(game.price)}`,
        callback_data: `buy_game_${game.id}`,
        style: 'primary',
      },
    ]);

    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_games',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: buttons },
    });
  });

  bot.action(/^(?:buy_game_|view_game_)(.+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_game'))) return;

    const gameId = ctx.match[1];
    const gamesDB = gamesRepo.readGamesDB();
    const game = gamesDB.find((g) => g.id === gameId);

    if (!game) {
      await ctx.answerCbQuery('❌ Game tidak ditemukan!', { show_alert: true });
      return;
    }

    const stock = game.accounts ? game.accounts.length : 0;
    if (stock <= 0) {
      await ctx.answerCbQuery('❌ Stok habis!', { show_alert: true });
      return;
    }

    userState[ctx.from.id] = {
      step: 'PURCHASE_GAME',
      gameId,
      qty: 1,
      message: null,
    };

    const total = game.price * 1;
    const { caption, keyboard } = buildGamePurchaseMessage(game, 1, stock, total);

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      ...keyboard,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/game_qty_minus_(.+)/, async (ctx) => {
    const uid = ctx.from.id;
    const gameId = ctx.match[1];

    if (
      !userState[uid] ||
      userState[uid].step !== 'PURCHASE_GAME' ||
      userState[uid].gameId !== gameId
    ) {
      userState[uid] = { step: 'PURCHASE_GAME', gameId, qty: 1, message: null };
    }

    const gamesDB = gamesRepo.readGamesDB();
    const game = gamesDB.find((g) => g.id === gameId);
    if (!game) {
      ctx.answerCbQuery('🚫 Game tidak ditemukan!');
      return;
    }

    userState[uid].qty = Math.max(1, (userState[uid].qty || 1) - 1);
    const qty = userState[uid].qty;
    const stock = game.accounts ? game.accounts.length : 0;

    if (qty > stock) userState[uid].qty = stock;
    const total = game.price * userState[uid].qty;
    const { caption, keyboard } = buildGamePurchaseMessage(game, userState[uid].qty, stock, total);

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      ...keyboard,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/game_qty_plus_(.+)/, async (ctx) => {
    const uid = ctx.from.id;
    const gameId = ctx.match[1];

    if (
      !userState[uid] ||
      userState[uid].step !== 'PURCHASE_GAME' ||
      userState[uid].gameId !== gameId
    ) {
      userState[uid] = { step: 'PURCHASE_GAME', gameId, qty: 1, message: null };
    }

    const gamesDB = gamesRepo.readGamesDB();
    const game = gamesDB.find((g) => g.id === gameId);
    if (!game) {
      ctx.answerCbQuery('🚫 Game tidak ditemukan!');
      return;
    }

    const stock = game.accounts ? game.accounts.length : 0;
    userState[uid].qty = (userState[uid].qty || 1) + 1;
    if (userState[uid].qty > stock) userState[uid].qty = stock;

    const total = game.price * userState[uid].qty;
    const { caption, keyboard } = buildGamePurchaseMessage(game, userState[uid].qty, stock, total);

    await editMenuMessage(ctx, caption, {
      parse_mode: 'HTML',
      ...keyboard,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/game_qty_show_(.+)/, (ctx) => {
    ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/game_buy_now_(.+)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'game_buy_now'))) return;

    const uid = ctx.from.id;
    const gameId = ctx.match[1];
    const gamesDB = gamesRepo.readGamesDB();
    const game = gamesDB.find((g) => g.id === gameId);

    if (!game) {
      ctx.answerCbQuery('🚫 Game tidak ditemukan!');
      return;
    }

    const st = userState[uid];
    if (!st || st.step !== 'PURCHASE_GAME' || st.gameId !== gameId) {
      userState[uid] = { step: 'PURCHASE_GAME', gameId, qty: 1, message: null };
    }

    const qty = Math.max(1, userState[uid].qty || 1);
    const stock = game.accounts ? game.accounts.length : 0;

    if (qty > stock) {
      ctx.answerCbQuery('🚫 Jumlah melebihi stok!');
      return;
    }

    const total = game.price * qty;

    await payment.handlePayment(ctx, total, `Akun ${game.name} (${game.gameType}) x${qty}`, {
      type: 'game',
      gameId,
      qty,
      total,
    });

    ctx.answerCbQuery().catch(() => {});
  });

  // ── Custom Products & Up-Role Layanan ──────────────────────────────────────
  bot.action('custom_products', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'custom_products'))) return;
    await ctx.answerCbQuery().catch(() => {});
    return showCustomList(ctx);
  });

  bot.action(/^(?:custom_buy_|cust_buy_)(\d+)(?:_(\d+))?$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'custom_buy'))) return;
    await ctx.answerCbQuery().catch(() => {});
    const i = Number(ctx.match[1]);
    if (ctx.match[2] === undefined) return showCustomService(ctx, i);
    return showCustomConfirm(ctx, i, Number(ctx.match[2]), `uprole_c_${i}`);
  });

  bot.action(/^custom_pay_(\d+)(?:_(\d+))?$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'custom_pay'))) return;
    const db = storeRepo.readDb();
    const i = Number(ctx.match[1]);
    const j = ctx.match[2] === undefined ? null : Number(ctx.match[2]);
    const p = db.customProducts?.[i];
    const role = j !== null ? p?.roles?.[j] : null;
    if (!p || (j !== null && !role)) {
      return ctx.answerCbQuery('Produk tidak tersedia', { show_alert: true });
    }
    await ctx.answerCbQuery().catch(() => {});
    const price = Number(role ? role.price : p.price);
    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }
    await payment.handlePayment(ctx, price, role ? `${p.name} ${role.name}` : p.name, {
      type: 'custom_link',
      index: i,
      productId: p.id,
      roleIndex: j,
      price,
    });
  });

  bot.action(['menu_up_role', 'menu_uprole'], async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_up_role'))) return;
    return showUpRoleMenu(ctx);
  });

  bot.action(/^uprole_c_(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'uprole_c'))) return;
    await ctx.answerCbQuery().catch(() => {});
    return showCustomService(ctx, Number(ctx.match[1]));
  });

  bot.action(/^uprole_g_(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'uprole_g'))) return;
    const gi = Number(ctx.match[1]);
    const g = getRoles()[gi];
    if (!g) return ctx.answerCbQuery('Role tidak tersedia', { show_alert: true });
    await ctx.answerCbQuery().catch(() => {});
    const types = g.types || [];
    const rows = [];
    for (let i = 0; i < types.length; i += 1) {
      rows.push(
        types.slice(i, i + 1).map((t, k) => ({
          text: `${mb(String(t.name).toUpperCase())} • ${toRupiah(t.price)}`,
          callback_data: `uprole_t_${gi}_${i + k}`,
          style: (i + k) % 2 === 0 ? 'success' : 'primary',
        }))
      );
    }
    rows.push([{ text: 'KEMBALI', callback_data: 'menu_up_role', style: 'primary' }]);
    return editMenuMessage(
      ctx,
      `<blockquote><b>🛠️ 𝗟𝗔𝗬𝗔𝗡𝗔𝗡 ${mb(String(g.name).toUpperCase())}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗣𝗶𝗹𝗶𝗵 𝗝𝗲𝗻𝗶𝘀 𝗥𝗼𝗹𝗲:</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  bot.action(/^uprole_t_(\d+)_(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'uprole_t'))) return;
    const gi = Number(ctx.match[1]);
    const ti = Number(ctx.match[2]);
    const g = getRoles()[gi];
    const t = g && (g.types || [])[ti];
    if (!t) return ctx.answerCbQuery('Role tidak tersedia', { show_alert: true });
    await ctx.answerCbQuery().catch(() => {});
    const esc = (x) => String(x).replace(/[&<>]/g, '');
    return editMenuMessage(
      ctx,
      `<blockquote><b>🛠️ 𝗞𝗢𝗡𝗙𝗜𝗥𝗠𝗔𝗦𝗜 𝗟𝗔𝗬𝗔𝗡𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Role : ${esc(g.name)} — ${esc(t.name)}\n💰 Harga : ${toRupiah(t.price)}${g.groupUrl ? `\n👥 Grup : ${esc(g.groupName || g.name)}` : ''}\n\n🍂 <i>Setelah pembayaran berhasil, bot mengirim ${g.groupUrl ? 'link grup untuk join' : 'info role'} otomatis.</i></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', callback_data: `uprole_pay_${gi}_${ti}`, style: 'primary' }],
            [{ text: 'KEMBALI', callback_data: `uprole_g_${gi}`, style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action(/^uprole_pay_(\d+)_(\d+)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'uprole_pay'))) return;
    const gi = Number(ctx.match[1]);
    const ti = Number(ctx.match[2]);
    const g = getRoles()[gi];
    const t = g && (g.types || [])[ti];
    if (!t) return ctx.answerCbQuery('Role tidak tersedia', { show_alert: true });
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }
    await payment.handlePayment(ctx, Number(t.price), `Role ${g.name} ${t.name}`, {
      type: 'up_role',
      g: gi,
      t: ti,
      price: Number(t.price),
    });
  });

  // ── Order Nomor Hub ────────────────────────────────────────────────────────
  bot.action('menu_order_number', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_order_number'))) return;
    await ctx.answerCbQuery().catch(() => {});
    let wa = 0;
    let tg = 0;
    try {
      wa = nokosmRepo.read().filter((x) => x.cat === 'wa' && x.status === 'available').length;
    } catch (err) {
      console.warn('[catalog] nokosmRepo.read error:', err?.message || err);
    }
    try {
      tg = noktelRepo.read().filter((x) => x.status === 'available').length;
    } catch (err) {
      console.warn('[catalog] noktelRepo.read error:', err?.message || err);
    }
    const html =
      U.rmJudul(U.ce('card'), U.mb('ORDER NOMOR')) +
      U.rmTabel([
        [
          `${U.ce('product')} Nomor WhatsApp`,
          wa ? `${U.ce('online')} <b>${wa}</b> tersedia` : `${U.ce('offline')} Stok kosong`,
        ],
        [
          `${U.ce('telegram')} Nomor Telegram`,
          tg ? `${U.ce('online')} <b>${tg}</b> tersedia` : `${U.ce('offline')} Stok kosong`,
        ],
      ]) +
      U.rmLipat(
        `${U.ce('catatan')} <b>Cara order</b>`,
        '1. Pilih jenis nomor\n2. Pilih nomor yang tersedia\n3. Bayar lewat QRIS\n4. Nomor & kode OTP dikirim setelah pembayaran terverifikasi'
      ) +
      (wa || tg
        ? ''
        : U.rmSorot(
            `${U.ce('warning')} <b>STOK SEDANG KOSONG</b>\nBelum ada nomor tersedia. Silakan cek lagi nanti.`
          )) +
      U.rmCatatan('Semua nomor sudah diverifikasi owner.');

    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            U.btn('Nomor WhatsApp', 'menu_nokosm', 'success', 'product'),
            U.btn('Nomor Telegram', 'menu_noktel', 'primary', 'telegram'),
          ],
          [U.btnHome()],
        ],
      },
    });
  });

  // ── Reseller & Ubot & Admin Panel ──────────────────────────────────────────
  bot.action('menu_reseller', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_reseller'))) return;
    await ctx.answerCbQuery().catch(() => {});
    return showResellerMenu(ctx);
  });

  bot.action('buy_reseller_vps', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_reseller_vps'))) return;

    const harga = config.hargaResellerVps || 25000;

    await editMenuMessage(
      ctx,
      `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗩𝗣𝗦</b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗝𝗼𝗶𝗻 𝗥𝗲𝘀𝘀𝗲𝗹𝗲𝗿 𝗥𝗲𝘀𝗲𝗹𝗹𝗲𝗿 𝗩𝗣𝗦:</b>
├≫ Dapat Membuat VPS Sendiri 
├≫ 𝖡𝗂𝗌𝖺 𝖬𝖾𝗇𝗃𝗎𝖺𝗅 VPS
├≫ Pajak Per Create VPS 5.000 (Bisa Turun/Naik)
├≫ Anti PT PT Kalo DO Suspend
├≫ Pasti Balmod Besar
├≫ Pasti Diurus 100%
├≫ Disediakan 10 Droplet VPS
├≫ Bebas Create Ram VPS
├≫ Sudah Disediakan Bot Install & Subdomain

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗝𝗼𝗶𝗻 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿', callback_data: 'pay_reseller_vps', style: 'primary' }],
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'shop_menu', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('pay_reseller_vps', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'pay_reseller_vps'))) return;

    const harga = config.hargaResellerVps || 25000;

    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }

    await payment.handlePayment(ctx, harga, 'Join Reseller VPS', {
      type: 'reseller_vps',
      price: harga,
    });
  });

  bot.action(['buy_ubot', 'menu_ubot'], async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_ubot'))) return;
    await showUbotOffer(ctx);
  });

  bot.action('pay_ubot', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'pay_ubot'))) return;

    const harga = config.hargaUbot || 25000;

    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }

    await payment.handlePayment(ctx, harga, 'Akses Ubot Premium', {
      type: 'ubot_prem',
      price: harga,
    });
  });

  bot.action('buy_reseller_panel_legal', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_reseller_panel_legal'))) return;

    const harga = config.hargaResellerPanelLegal || 25000;

    await editMenuMessage(
      ctx,
      `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟 𝗟𝗘𝗚𝗔𝗟</b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗝𝗼𝗶𝗻 𝗥𝗲𝘀𝘀𝗲𝗹𝗲𝗿 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹:</b>
├≫ 𝖧𝖺𝗋𝗀𝖺 𝖳𝖾𝗋𝗃𝖺𝗇𝗀𝗄𝖺𝗎
├≫ 𝖡𝗂𝗌𝖺 𝖬𝖾𝗇𝗃𝗎𝖺𝗅 𝖯𝖺𝗇𝖾𝗅 Legal 𝖪𝖾𝗆𝖻𝖺𝗅𝗂
├≫ Panel Anti Mokad Atau Mati
├≫ Spek VPS Ram 56 vCPU 4
├≫ Processor Intel Xeon Platinum
├≫ Panel On 24Jam Nonstop
├≫ Menggunakan VPS LEGAL bukan DO
├≫ Bisa Diperpanjang Masa Aktifnya
├≫ Anti Razia Razia an
└≫ 𝖩𝖺𝗆𝗂𝗇 𝖡𝖺𝗅𝗆𝗈𝖽 𝖪𝖺𝗅𝗈 𝖠𝖽𝖺 𝖴𝗌𝖺𝗁𝖺

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗝𝗼𝗶𝗻 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿',
                callback_data: 'pay_reseller_panel_legal',
                style: 'primary',
              },
            ],
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'shop_menu', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('pay_reseller_panel_legal', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'pay_reseller_panel_legal'))) return;

    const harga = config.hargaResellerPanelLegal || 25000;

    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }

    await payment.handlePayment(ctx, harga, 'Akses Reseller Panel Legal', {
      type: 'reseller_panel_legal',
      price: harga,
    });
  });

  bot.action('buy_reseller_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_reseller_panel'))) return;

    const harga = config.hargaResellerPanel || 25000;

    await editMenuMessage(
      ctx,
      `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟</b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗝𝗼𝗶𝗻 𝗥𝗲𝘀𝘀𝗲𝗹𝗲𝗿 𝗣𝗮𝗻𝗲𝗹:</b>
├≫ 𝖧𝖺𝗋𝗀𝖺 𝖳𝖾𝗋𝗃𝖺𝗇𝗀𝗄𝖺𝗎 𝖴𝗇𝗍𝗎𝗄 𝖯𝖾𝗆𝗎𝗅𝖺
├≫ 𝖡𝗂𝗌𝖺 𝖬𝖾𝗇𝗃𝗎𝖺𝗅 𝖯𝖺𝗇𝖾𝗅 𝖪𝖾𝗆𝖻𝖺𝗅𝗂
├≫ 𝖡𝗂𝗌𝖺 𝖮𝗉𝖾𝗇 𝖩𝖺𝗌𝖺 𝖲𝖾𝗐𝖺 𝖡𝗈𝗍
├≫ 𝖡𝗂𝗌𝖺 𝖮𝗉𝖾𝗇 𝖩𝖺𝗌𝖺 𝖱𝗎𝗇 𝖡𝗈𝗍
└≫ 𝖩𝖺𝗆𝗂𝗇 𝖡𝖺𝗅𝗆𝗈𝖽 𝖪𝖺𝗅𝗈 𝖠𝖽𝖺 𝖴𝗌𝖺𝗁𝖺

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗝𝗼𝗶𝗻 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿', callback_data: 'pay_reseller_panel', style: 'primary' }],
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'shop_menu', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('pay_reseller_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'pay_reseller_panel'))) return;

    const harga = config.hargaResellerPanel || 25000;

    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }

    await payment.handlePayment(ctx, harga, 'Akses Reseller Panel', {
      type: 'reseller_panel',
      price: harga,
    });
  });

  bot.action('buy_admin_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_admin_panel'))) return;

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

    userState[ctx.from.id] = { step: 'WAITING_USERNAME_ADMIN_PANEL' };

    await editMenuMessage(
      ctx,
      '<b>🛠️ 𝗕𝗘𝗟𝗜 𝗔𝗗𝗠𝗜𝗡 𝗣𝗔𝗡𝗘𝗟</b>\n\n' +
        `Harga: <b>${toRupiah(config.hargaAdminPanel)}</b>\n` +
        'Benefit: Akun Root Admin (Full Akses)\n\n' +
        '<i>Silahkan Kirim Username Untuk Akun Admin Kamu (Min 5 Huruf)...</i>',
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'shop_menu', style: 'primary' }],
          ],
        },
      }
    );
  });
}

export default {
  registerCatalogHandlers,
  showScriptMenu,
  getRoles,
  calcTotalPrice,
  renderPurchaseText,
  buildEggKeyboard,
};
