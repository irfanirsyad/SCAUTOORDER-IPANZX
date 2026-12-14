import config from '../config/index.js';
import { getBotInstance, safeReply, editMenuMessage } from '../core/bot.js';
import { getOwnerIdList } from '../core/auth.js';
import { userState } from '../core/state.js';
import { toRupiah, escapeHtml } from '../utils/format.js';
import { logPaymentEvent } from '../utils/logger.js';
import * as storeRepo from '../storage/repositories/storeRepo.js';
import * as gamesRepo from '../storage/repositories/gamesRepo.js';
import { noktelRepo, nokosmRepo } from '../storage/repositories/nokosRepo.js';
import * as walletRepo from '../storage/repositories/walletRepo.js';
import * as referralRepo from '../storage/repositories/referralRepo.js';
import * as trxLogRepo from '../storage/repositories/trxLogRepo.js';
import * as panelRepo from '../storage/repositories/panelRepo.js';
import * as settingsRepo from '../storage/repositories/settingsRepo.js';
import { createVPSDroplet, getDropletCount } from './digitalOcean.js';
import {
  createPanelAccount,
  createPanelLegalAccount,
  createAdminAccount,
  checkOrderPanelStock,
} from './pterodactyl.js';
import {
  updateTestimoniSelesai,
  notifAdmin,
  buildReceiptDetails,
  notifyOwnerChannelFail,
} from './testimoni.js';
import * as strukV16 from '../ui/strukV16.js';

export const NOKTEL_CATS = Object.freeze({
  scam: { label: 'BERTABEL FAKE/SCAM', icon: '🔴', style: 'danger' },
  sehat: { label: 'SEHAT WALAFIAT', icon: '🟢', style: 'primary' },
  limper: { label: 'LIMPER/LIMBUSE', icon: '🟡', style: 'primary' },
});

export const NOKOSM_CATS = Object.freeze({
  wa: { label: 'WHATSAPP', icon: '🟢', style: 'primary' },
  tg: { label: 'TELEGRAM', icon: '🔵', style: 'primary' },
  lain: { label: 'LAINNYA', icon: '🟡', style: 'danger' },
});

const ORDER_PLANS = [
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

const PRODUCT_LABELS = Object.freeze({
  script: 'Script',
  app: 'Aplikasi',
  game: 'Game',
  panel_legal: 'Panel Legal',
  panel: 'Panel',
  admin_panel: 'Admin Panel',
  ubot_prem: 'Ubot Premium',
  ubot: 'Ubot Premium',
  up_role: 'Role Layanan',
  custom_link: 'Produk Layanan',
  noktel: 'Nokos Telegram',
  nokosm: 'Nokos',
  reseller_panel_legal: 'Reseller Panel Legal',
  reseller_vps: 'Reseller VPS',
  reseller_panel: 'Reseller Panel',
  vps: 'VPS',
  order_panel: 'Panel Pterodactyl',
  topup_saldo: 'Deposit Saldo',
  topup_wallet: 'Top-Up Saldo Wallet',
});

const escCP = (x) => String(x == null ? '' : x).replace(/[&<>]/g, '');

function getNokosAdminIds() {
  const set = new Set(getOwnerIdList());
  if (Array.isArray(config.adminIds)) {
    for (const id of config.adminIds) {
      if (id !== undefined && id !== null && String(id).trim() !== '') {
        set.add(String(id).trim());
      }
    }
  }
  return [...set];
}

function resolveTelegram(ctx) {
  return ctx?.telegram || getBotInstance()?.telegram || null;
}

function buildProductLabel(productData) {
  if (!productData) return 'Produk Digital';
  return PRODUCT_LABELS[productData.type] || 'Produk Digital';
}

function panelTable(title, rows) {
  const lines = rows.map(([a, b]) => `<b>${escapeHtml(a)}</b>\n${escapeHtml(b)}`).join('\n\n');
  return `<blockquote><b>✦ ${escapeHtml(title)} ✦</b>\n\n${lines}</blockquote>`;
}

/**
 * Load service roles from `database/database.json`, seeding from `config.roles` if absent.
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function getRoles() {
  try {
    const db = storeRepo.readDb();
    if (Array.isArray(db.roles)) {
      return db.roles;
    }
    const seeded = Array.isArray(config.roles) ? JSON.parse(JSON.stringify(config.roles)) : [];
    await storeRepo.updateDb((current) => {
      if (!Array.isArray(current.roles)) {
        current.roles = seeded;
      }
      return current;
    });
    return seeded;
  } catch (err) {
    console.warn('[delivery] getRoles fallback to config.roles:', err.message);
    return Array.isArray(config.roles) ? config.roles : [];
  }
}

async function finalizeSale({
  ctx,
  testimoniResult,
  userNameFull,
  userId,
  productName,
  amount,
  productData,
  tx = null,
  details = null,
}) {
  const isTopup =
    productData?.type === 'topup_wallet' ||
    productData?.type === 'topup_saldo' ||
    productName === 'Deposit Saldo';

  logPaymentEvent({
    stage: isTopup ? 'TOPUP_OK' : 'DELIVERED',
    from: ctx?.from,
    userId,
    item: productName,
    amount: Number(amount || 0),
    method: tx?.paymentMethod || productData?.paymentMethod || 'PAID',
    ref: tx?.trx || '',
  });

  if (testimoniResult && typeof updateTestimoniSelesai === 'function') {
    await updateTestimoniSelesai(testimoniResult, userNameFull, userId, productName, amount);
  } else {
    const numericAmount = Number(amount || 0);
    if (!isTopup) {
      await storeRepo.addRevenue(numericAmount);
    }

    const tgUsername = ctx?.from?.username
      ? `@${ctx.from.username}`
      : (userNameFull || String(userId));

    await trxLogRepo.record({
      userId,
      name: userNameFull || tgUsername || '-',
      username: tgUsername || '',
      total: numericAmount,
    });

    if (settingsRepo.get('notifTransaksi')) {
      const bot = getBotInstance();
      if (bot) {
        const kode = Number(productData?.__kode || 0);
        const total = Number(productData?.__total || 0) || (numericAmount + kode);
        const metode =
          tx?.paymentMethod ||
          (productData?.__method === 'otomatis'
            ? 'QRIS OTOMATIS'
            : productData?.__method === 'wallet'
              ? 'SALDO WALLET'
              : 'QRIS MANUAL');
        const strukData = strukV16.buildData({
          trx: tx?.trx || productData?.__trx,
          userId,
          name: userNameFull || tgUsername,
          username: tgUsername,
          itemName: productName,
          tipe: buildProductLabel(productData),
          details: Array.isArray(details) ? details : buildReceiptDetails(productData),
          qty: Number(productData?.qty) > 0 ? Number(productData.qty) : 1,
          nominal: numericAmount,
          kodeUnik: kode,
          total,
          metode,
        });

        await strukV16.publish(bot, strukData, { onChannelFail: notifyOwnerChannelFail });
      }
    }
  }

  if (!isTopup) {
    const paidAmount = Number(
      tx?.price ?? productData?.__paidAmount ?? productData?.price ?? amount ?? 0
    );
    if (Number.isFinite(paidAmount) && paidAmount > 0) {
      try {
        const trxRef = tx?.trx || productData?.__trx || '';
        const awardRes = await referralRepo.awardFirstPurchaseCommission(userId, paidAmount, trxRef, {
          enabled: settingsRepo.get('referralEnabled') !== false,
          percent: settingsRepo.get('referralPercent') ?? 5,
          minOrder: settingsRepo.get('referralMinOrder') ?? 1000,
        });
        if (awardRes?.awarded && awardRes.commission > 0) {
          await walletRepo.credit(awardRes.referrerId, awardRes.commission, {
            type: 'referral',
            note: 'Komisi Referral Transaksi Pertama',
            ref: trxRef,
          });
          const tg = resolveTelegram(ctx);
          if (tg) {
            await tg
              .sendMessage(
                awardRes.referrerId,
                `<blockquote>🎉 <b>KOMISI REFERRAL MASUK!</b>\n\n💰 Bonus: <b>+${toRupiah(awardRes.commission)}</b>\n👤 Dari transaksi pertama user yang kamu undang.\n🧾 Ref: <code>${escapeHtml(trxRef || '-')}</code></blockquote>`,
                {
                  parse_mode: 'HTML',
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: '💰 Buka Dompet', callback_data: 'menu_wallet', style: 'primary' }],
                    ],
                  },
                }
              )
              .catch(() => {});
          }
        }
      } catch (refErr) {
        console.error('[delivery] Referral commission error:', refErr.message);
      }
    }
  }
}

async function deliverNokos({
  kind,
  repo,
  cats,
  ctx,
  userId,
  userNameFull,
  productData,
  testimoniResult,
  tx = null,
}) {
  const tg = resolveTelegram(ctx);
  const claim = await repo.claimForDelivery(productData.itemId, userId, {
    soldName: userNameFull,
    soldUsername: ctx?.from?.username || '',
  });

  const isTel = kind === 'noktel';
  const conflictLabel = isTel ? 'NOKTEL BENTROK' : 'NOKOS BENTROK';
  const soldTitle = isTel ? '📱 𝗡𝗢𝗞𝗧𝗘𝗟 𝗧𝗘𝗥𝗝𝗨𝗔𝗟' : '📲 𝗡𝗢𝗞𝗢𝗦 𝗧𝗘𝗥𝗝𝗨𝗔𝗟';
  const loginHint = isTel
    ? '1. Buka Telegram → masukkan nomor di atas\n2. Setelah Telegram minta kode, tekan tombol <b>Minta Kode OTP</b> di bawah\n3. Admin akan kirim kodenya lewat bot ini'
    : '1. Buka aplikasi (WA/Telegram/dll) → masukkan nomor di atas\n2. Setelah aplikasi minta kode, tekan tombol <b>Minta Kode OTP</b> di bawah\n3. Admin akan kirim kodenya lewat bot ini';
  const reqPrefix = isTel ? 'noktel_req_' : 'nokosm_req_';
  const testiPrefix = isTel ? 'NOKTEL' : 'NOKOS';
  const logTag = isTel ? '[NOKTEL]' : '[NOKOS]';

  if (!claim.ok || !claim.item) {
    if (tx?.rethrowOnError) {
      throw new Error('Nomor sudah tidak tersedia');
    }
    if (tg) {
      await tg
        .sendMessage(
          userId,
          '<blockquote>⚠️ <b>Nomor sudah tidak tersedia.</b>\nPembayaran kamu tercatat, owner akan segera menghubungi untuk ganti nomor / refund.</blockquote>',
          { parse_mode: 'HTML' }
        )
        .catch(() => {});

      for (const adminId of getNokosAdminIds()) {
        await tg
          .sendMessage(
            adminId,
            `<blockquote><b>⚠️ ${conflictLabel}</b>\nUser <code>${userId}</code> (${escCP(userNameFull)}) sudah bayar ${toRupiah(productData.price)} tapi nomor tidak tersedia. Hubungi user untuk ganti/refund.</blockquote>`,
            { parse_mode: 'HTML' }
          )
          .catch(() => {});
      }
    }
    return;
  }

  const it = claim.item;
  const c = cats[it.cat] || { icon: '📱', label: String(it.cat || '-') };
  const paidPrice = productData.price || it.price;

  if (tg) {
    await tg
      .sendMessage(
        userId,
        `<blockquote><b>✅ 𝗣𝗘𝗠𝗕𝗔𝗬𝗔𝗥𝗔𝗡 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟!</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${it.number}</code>\n💰 Harga : ${toRupiah(paidPrice)}${it.desc ? `\n📝 ${escCP(it.desc)}` : ''}\n\n<b>Cara login:</b>\n${loginHint}\n\n🍂 <i>Tekan tombol hanya setelah kamu siap login.</i></blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: '📩  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗢𝗧𝗣', callback_data: `${reqPrefix}${it.id}`, style: 'primary' }],
            ],
          },
        }
      )
      .catch((e) => console.log(`${logTag} kirim ke buyer gagal:`, e.message));

    const userHandle = ctx?.from?.username ? ` (@${escCP(ctx.from.username)})` : '';
    for (const adminId of getNokosAdminIds()) {
      await tg
        .sendMessage(
          adminId,
          `<blockquote><b>${soldTitle}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 Pembeli : ${escCP(userNameFull)}${userHandle}\n🆔 ID : <code>${userId}</code>\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${it.number}</code>\n💰 Harga : ${toRupiah(paidPrice)}\n\n🍂 Tunggu pembeli menekan <b>Minta Kode OTP</b>.</blockquote>`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
  }

  try {
    await finalizeSale({
      ctx,
      testimoniResult,
      userNameFull,
      userId,
      productName: `${testiPrefix} ${c.label}`,
      amount: paidPrice,
      productData,
      tx,
    });
  } catch (err) {
    console.error(`${logTag} finalizeSale error:`, err.message);
  }
}

export async function deliverNoktel(ctx, productData, testimoniResult = null, explicitUserId = null, tx = null) {
  const userId = explicitUserId ?? ctx?.from?.id;
  const userNameFull = `${ctx?.from?.first_name || ''} ${ctx?.from?.last_name || ''}`.trim();
  return deliverNokos({
    kind: 'noktel',
    repo: noktelRepo,
    cats: NOKTEL_CATS,
    ctx,
    userId,
    userNameFull,
    productData,
    testimoniResult,
    tx,
  });
}

export async function deliverNokosm(ctx, productData, testimoniResult = null, explicitUserId = null, tx = null) {
  const userId = explicitUserId ?? ctx?.from?.id;
  const userNameFull = `${ctx?.from?.first_name || ''} ${ctx?.from?.last_name || ''}`.trim();
  return deliverNokos({
    kind: 'nokosm',
    repo: nokosmRepo,
    cats: NOKOSM_CATS,
    ctx,
    userId,
    userNameFull,
    productData,
    testimoniResult,
    tx,
  });
}

function normalizeDeliveryArgs(ctx, userIdOrProductData, txOrTestimoni) {
  if (userIdOrProductData && typeof userIdOrProductData === 'object') {
    const productData = userIdOrProductData;
    const userId = ctx?.from?.id ?? productData.userId;
    return {
      userId,
      productData,
      testimoniResult: txOrTestimoni ?? null,
      tx: null,
    };
  }

  const userId = userIdOrProductData ?? ctx?.from?.id;
  if (txOrTestimoni && typeof txOrTestimoni === 'object' && txOrTestimoni.productData) {
    return {
      userId,
      productData: txOrTestimoni.productData,
      testimoniResult: txOrTestimoni.testimoniResult ?? null,
      tx: txOrTestimoni,
    };
  }

  return {
    userId,
    productData: txOrTestimoni || {},
    testimoniResult: null,
    tx: txOrTestimoni && typeof txOrTestimoni === 'object' ? txOrTestimoni : null,
  };
}

/**
 * Deliver a purchased product to the buyer atomically and record revenue / receipt / testimoni.
 * Supports both `sendProductToUser(ctx, userId, tx)` and legacy `sendProductToUser(ctx, productData, testimoniResult)`.
 * @param {import('telegraf').Context | Record<string, any>} ctx
 * @param {number | string | Record<string, any>} userIdOrProductData
 * @param {Record<string, any> | null} [txOrTestimoni]
 */
export async function sendProductToUser(ctx, userIdOrProductData, txOrTestimoni = null) {
  const { userId, productData, testimoniResult, tx } = normalizeDeliveryArgs(
    ctx,
    userIdOrProductData,
    txOrTestimoni
  );
  try {
    if (productData && typeof productData === 'object' && tx) {
      if (tx.trx && !productData.__trx) productData.__trx = tx.trx;
      if (tx.price !== undefined && productData.__paidAmount === undefined) {
        productData.__paidAmount = Number(tx.price);
      }
    }

    const username = ctx?.from?.username || ctx?.from?.first_name || String(userId);
    const userNameFull = `${ctx?.from?.first_name || ''} ${ctx?.from?.last_name || ''}`.trim() || String(username);
    const bot = getBotInstance();
    const botUsername = bot?.botInfo?.username || ctx?.botInfo?.username || '';
    const tg = resolveTelegram(ctx);

    if (!productData || !productData.type) {
      if (tx?.rethrowOnError) throw new Error('Data produk tidak valid');
      return safeReply(ctx, '<blockquote>❌ <b>Data produk tidak valid.</b> Hubungi owner.</blockquote>', {
        parse_mode: 'HTML',
      });
    }

    switch (productData.type) {
      case 'noktel':
        return await deliverNoktel(ctx, productData, testimoniResult, userId, tx);

      case 'nokosm':
        return await deliverNokosm(ctx, productData, testimoniResult, userId, tx);

      case 'custom_link': {
        const db = storeRepo.readDb();
        const item = productData.productId
          ? (db.customProducts || []).find((p) => p.id === productData.productId)
          : db.customProducts?.[Number(productData.index)];

        if (!item || (!item.url && !item.groupUrl)) {
          if (tx?.rethrowOnError) throw new Error('Produk atau link pengiriman tidak ditemukan');
          return safeReply(ctx, '❌ Produk atau link pengiriman tidak ditemukan. Hubungi owner.', {
            parse_mode: 'HTML',
          });
        }

        const role = Number.isInteger(productData.roleIndex)
          ? (item.roles || [])[productData.roleIndex]
          : null;
        const paid = Number(productData.price || (role ? role.price : item.price));
        const safeName = escCP(item.name || 'Produk');
        let delivery =
          `<blockquote><b>✅ 𝗧𝗥𝗔𝗡𝗦𝗔𝗞𝗦𝗜 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━\n` +
          `🛍️ Produk : <b>${safeName}${role ? ` — ${escCP(role.name)}` : ''}</b>\n` +
          `💰 Harga : <b>${toRupiah(paid)}</b>\n` +
          `⚡ Status : <b>Lunas &amp; diproses otomatis</b></blockquote>` +
          `<blockquote expandable><b>📌 Cara pakai</b>\nGunakan link di bawah, simpan baik-baik pesan ini. Butuh bantuan? Tekan Live Chats di menu utama.</blockquote>`;

        if (item.url) delivery += `\n\n<b>🔗 LINK PRODUK:</b>\n${item.url}`;
        if (item.groupUrl) {
          delivery += `\n\n<b>👥 LINK GRUP WAJIB JOIN:</b>\n${item.groupUrl}\n\nSilakan bergabung ke grup tersebut untuk mendapatkan akses/layanan.`;
        }
        if (item.description) delivery += `\n\n<b>Detail:</b> ${escCP(item.description)}`;

        const btns = [];
        if (item.url) btns.push([{ text: '🔗 Buka Link Produk', url: item.url, style: 'primary' }]);
        if (item.groupUrl) btns.push([{ text: '👥 JOIN GRUP', url: item.groupUrl, style: 'primary' }]);

        await safeReply(ctx, delivery, {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: btns },
        });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: `Produk: ${item.name}${role ? ` (${role.name})` : ''}`,
          amount: paid,
          productData,
          tx,
        });
        return;
      }

      case 'up_role': {
        const roles = await getRoles();
        const g = roles[productData.g];
        const t = g && (g.types || [])[productData.t];
        if (!g || !t) {
          if (tx?.rethrowOnError) throw new Error('Role tidak ditemukan');
          return safeReply(ctx, '❌ Role tidak ditemukan. Hubungi owner.', { parse_mode: 'HTML' });
        }

        const esc = (x) => String(x).replace(/[&<>"]/g, '');
        const link = g.groupUrl || 'https://t.me/LinkBelumDiset';
        const gname = esc(g.groupName || g.name);
        const msg =
          `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 ${esc(String(g.name).toUpperCase())}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 Role ${esc(g.name)} (${esc(t.name)})!</b>\n` +
          `<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 ${gname}:</b>\n${link}\n\n` +
          `🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>\n━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

        await ctx.reply(msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: `Join ${g.name} (${t.name})`,
          amount: productData.price,
          productData,
          tx,
        });
        return;
      }

      case 'script': {
        const db = storeRepo.readDb();
        const item = db.scripts?.[productData.index];
        if (!item) {
          if (tx?.rethrowOnError) throw new Error('Script tidak ditemukan');
          return safeReply(ctx, '<blockquote>❌ <b>Script tidak ditemukan!</b> Silakan hubungi owner.</blockquote>', {
            parse_mode: 'HTML',
          });
        }
        if (!item.file_id) {
          if (tx?.rethrowOnError) throw new Error('File script tidak tersedia');
          return safeReply(ctx, '<blockquote>❌ <b>File script tidak tersedia!</b> Silakan hubungi owner.</blockquote>', {
            parse_mode: 'HTML',
          });
        }

        await safeReply(ctx, '<blockquote>✅ <b>Pembayaran valid! Mengirim file...</b></blockquote>', {
          parse_mode: 'HTML',
        });

        await ctx.replyWithDocument(item.file_id, {
          caption:
            `<b>📦 ${item.nama}</b>\n\n` +
            `<b>├⌑ 💰 𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(item.harga)}\n` +
            `<b>├⌑ 📝 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂 :</b>\n${item.deskripsi || 'Tidak ada deskripsi'}\n` +
            `<b>└⌑ 🍂 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗵 𝖮𝗋𝖽𝖾𝗿!</b>`,
          filename: item.fileName || `${item.nama}.zip`,
          parse_mode: 'HTML',
        });

        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: `Script: ${item.nama}`,
          amount: item.harga,
          productData,
          tx,
        });
        return;
      }

      case 'app': {
        const qty = Math.max(1, Number(productData.qty || 1));
        let claimState = { status: 'not_found', available: 0, taken: [], app: null };

        await storeRepo.updateDb((db) => {
          const app = db.apps?.[productData.idx];
          if (!app) {
            claimState = { status: 'not_found', available: 0, taken: [], app: null };
            return db;
          }

          app.accounts = Array.isArray(app.accounts) ? app.accounts : [];
          if (app.accounts.length < qty) {
            claimState = {
              status: 'insufficient',
              available: app.accounts.length,
              taken: [],
              app: { nama: app.nama, deskripsi: app.deskripsi },
            };
            return db;
          }

          const taken = app.accounts.splice(0, qty);
          claimState = {
            status: 'ok',
            available: app.accounts.length,
            taken,
            app: { nama: app.nama, deskripsi: app.deskripsi },
          };
          return db;
        });

        if (claimState.status === 'not_found') {
          if (tx?.rethrowOnError) throw new Error('Aplikasi tidak ditemukan');
          return safeReply(ctx, '<blockquote>❌ <b>Aplikasi tidak ditemukan!</b> Silakan hubungi owner.</blockquote>', {
            parse_mode: 'HTML',
          });
        }
        if (claimState.status === 'insufficient') {
          if (tx?.rethrowOnError) throw new Error(`Stok tidak mencukupi (tersedia ${claimState.available})`);
          return safeReply(
            ctx,
            `<blockquote>❌ <b>Stok tidak mencukupi!</b>\nStok tersedia: ${claimState.available}\nYang dibeli: ${qty}</blockquote>`,
            { parse_mode: 'HTML' }
          );
        }

        const appMeta = claimState.app;
        let msg = `<blockquote><b>✅ Transaksi Sukses</b>\n\n<b>» Produk :</b> ${appMeta.nama}\n<b>» Jumlah Beli :</b> ${qty}\n<b>» Total Harga :</b> ${toRupiah(productData.total)}\n<b>» Deskripsi Produk :</b> ${appMeta.deskripsi || '-'}\n\n</blockquote>`;

        claimState.taken.forEach((a, i) => {
          msg += `<blockquote><b>— Akun ${i + 1} —</b>\n<b>Username:</b> ${a.user}\n<b>Password:</b> ${a.pass}\n<b>Link Akses:</b> ${a.link}\n<b>Deskripsi:</b> ${a.desc || '-'}\n\n</blockquote>`;
        });

        await safeReply(ctx, msg, { parse_mode: 'HTML' });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: `App: ${appMeta.nama} x${qty}`,
          amount: productData.total,
          productData,
          tx,
        });
        return;
      }

      case 'game': {
        const qty = Math.max(1, Number(productData.qty || 1));
        let claimState = { status: 'not_found', available: 0, taken: [], game: null };

        await gamesRepo.updateGamesDB((gamesDB) => {
          const game = gamesDB.find((g) => g.id === productData.gameId);
          if (!game) {
            claimState = { status: 'not_found', available: 0, taken: [], game: null };
            return gamesDB;
          }

          game.accounts = Array.isArray(game.accounts) ? game.accounts : [];
          if (game.accounts.length < qty) {
            claimState = {
              status: 'insufficient',
              available: game.accounts.length,
              taken: [],
              game: { name: game.name, gameType: game.gameType, description: game.description },
            };
            return gamesDB;
          }

          const taken = game.accounts.splice(0, qty);
          claimState = {
            status: 'ok',
            available: game.accounts.length,
            taken,
            game: { name: game.name, gameType: game.gameType, description: game.description },
          };
          return gamesDB;
        });

        if (claimState.status === 'not_found') {
          if (tx?.rethrowOnError) throw new Error('Game tidak ditemukan');
          return safeReply(ctx, '<blockquote>❌ <b>Game tidak ditemukan!</b> Silakan hubungi owner.</blockquote>', {
            parse_mode: 'HTML',
          });
        }
        if (claimState.status === 'insufficient') {
          if (tx?.rethrowOnError) throw new Error(`Stok game tidak mencukupi (tersedia ${claimState.available})`);
          return safeReply(
            ctx,
            `<blockquote>❌ <b>Stok tidak mencukupi!</b>\nStok tersedia: ${claimState.available}\nYang dibeli: ${qty}</blockquote>`,
            { parse_mode: 'HTML' }
          );
        }

        const gameMeta = claimState.game;
        let msg = `<blockquote><b>✅ Transaksi Akun Game Sukses</b>\n\n<b>» Game :</b> ${gameMeta.name}\n<b>» Tipe :</b> ${String(gameMeta.gameType || '').toUpperCase()}\n<b>» Jumlah Beli :</b> ${qty}\n<b>» Total Harga :</b> ${toRupiah(productData.total)}\n<b>» Deskripsi :</b> ${gameMeta.description || '-'}\n\n</blockquote>`;

        claimState.taken.forEach((a, i) => {
          msg += `<blockquote><b>— Akun ${i + 1} —</b>\n<b>Email:</b> ${a.email}\n<b>Password:</b> ${a.password}\n<b>Info Tambahan:</b> ${a.additionalInfo || '-'}\n\n</blockquote>`;
        });

        await safeReply(ctx, msg, { parse_mode: 'HTML' });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: `Game: ${gameMeta.name} (${gameMeta.gameType}) x${qty}`,
          amount: productData.total,
          productData,
          tx,
        });
        return;
      }

      case 'panel_legal':
      case 'panel': {
        const isLegal = productData.type === 'panel_legal';
        let disk;
        let cpu;
        if (productData.ram === 0) {
          disk = 0;
          cpu = 0;
        } else {
          const gb = productData.ram / 1024;
          disk = gb * 2048;
          cpu = gb * 50;
        }

        const createFn = isLegal ? createPanelLegalAccount : createPanelAccount;
        const result = await createFn(
          productData.username,
          productData.ram,
          disk,
          cpu,
          productData.eggId || null,
          productData.dockerImage || null,
          productData.startupCmd || null
        );

        if (result.success) {
          const d = result.data;
          const title = isLegal ? 'PANEL LEGAL BERHASIL DIBUAT' : 'PANEL BERHASIL DIBUAT';
          const labelPrefix = isLegal ? 'Panel Legal' : 'Panel';
          await ctx.reply(
            `<blockquote><b>✅ PEMBAYARAN TELAH BERHASIL</b>\n\n<b>${title}</b>\n\n<b>User:</b> ${productData.username}\n<b>ID:</b> <code>${d.username}</code>\n<b>PW:</b> <code>${d.password}</code>\n<b>Login:</b> ${d.login}</blockquote>`,
            { parse_mode: 'HTML' }
          );
          await finalizeSale({
            ctx,
            testimoniResult,
            userNameFull,
            userId,
            productName: `${labelPrefix} ${productData.ram === 0 ? 'Unlimited' : `${productData.ram / 1024}GB`}`,
            amount: productData.price,
            productData,
            tx,
          });
        } else if (result.emailTaken) {
          userState[userId] = {
            step: isLegal ? 'WAITING_RETRY_USERNAME_PANEL_LEGAL' : 'WAITING_RETRY_USERNAME_PANEL',
            ram: productData.ram,
            disk,
            cpu,
            price: productData.price,
            eggId: productData.eggId || null,
            dockerImage: productData.dockerImage || null,
            startupCmd: productData.startupCmd || null,
            testimoniResult,
            userNameFull,
            chatId: ctx?.chat?.id ?? userId,
            promptMsgId: ctx?.callbackQuery?.message?.message_id,
          };
          await editMenuMessage(
            ctx,
            `<blockquote><b>Username/Email Sudah Digunakan!</b>\n\nUsername <code>${productData.username}</code> sudah terdaftar di panel.\n\nSilakan ketik username baru untuk mencoba lagi:</blockquote>`,
            { reply_markup: { inline_keyboard: [[{ text: 'Batalkan', callback_data: 'back_home' }]] } }
          );
        } else {
          if (tx?.rethrowOnError) throw new Error(result.msg || 'Gagal membuat panel');
          await editMenuMessage(
            ctx,
            `<blockquote><b>Gagal:</b> ${result.msg}\nHubungi owner jika masalah berlanjut.</blockquote>`,
            { reply_markup: { inline_keyboard: [[{ text: 'Kembali', callback_data: 'back_home' }]] } }
          );
        }
        return;
      }

      case 'admin_panel': {
        const result = await createAdminAccount(productData.username);
        const link = config.linkResellerPanel || 'https://t.me/LinkBelumDiset';

        if (result.success) {
          const d = result.data;
          const msg =
            `<blockquote><b>🛠️ 𝗔𝗗𝗠𝗜𝗡 𝗣𝗔𝗡𝗘𝗟 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗨𝗔𝗧</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `<b>👤 𝖴𝗌𝖾𝗋 :</b> ${productData.username}\n` +
            `<b>🆔 𝖴𝗌𝖾𝗋𝗇𝖺𝗆𝖾 :</b> <code>${d.username}</code>\n` +
            `<b>🔑 𝖯𝖺𝗌𝗌𝗐𝗈𝗋𝖽 :</b> <code>${d.password}</code>\n` +
            `<b>📧 𝖤𝗆𝖺𝗂𝗅 :</b> ${d.email}\n` +
            `<b>🌐 𝖫𝗈𝗀𝗂𝗇 :</b> ${d.login}\n` +
            `<b>🛡️ 𝖠𝖼𝖼𝖾𝗌𝗌 :</b> ROOT ADMIN (Full Control)\n` +
            `<b>🔗 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 𝖯𝖺𝗇𝖾𝗅:</b>\n${link}\n\n` +
            `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
            `<i>📝 𝖭𝗈𝗍𝖾 : 𝖲𝗂𝗆𝗉𝖺𝗇 𝖣𝖺𝗍𝖺 𝖨𝗇𝗂 𝖣𝖺𝗇 𝖩𝖺𝗇𝗀𝖺𝗇\n𝖣𝗂𝗌𝖾𝖻𝖺𝗋𝗄𝖺𝗇 𝖲𝖾𝖼𝖺𝗋𝖺 𝖦𝗋𝖺𝗍𝗂𝗌!</i></blockquote>`;

          await ctx.reply(msg, { parse_mode: 'HTML' });
          await finalizeSale({
            ctx,
            testimoniResult,
            userNameFull,
            userId,
            productName: `Admin Panel (${d.username})`,
            amount: productData.price,
            productData,
            tx,
          });
        } else {
          if (tx?.rethrowOnError) throw new Error(result.msg || 'Gagal membuat Admin Panel');
          await ctx.reply(
            `<blockquote>⚠️ <b>Gagal membuat Admin Panel:</b> ${result.msg}\nSilakan hubungi owner.</blockquote>`,
            { parse_mode: 'HTML' }
          );
        }
        return;
      }

      case 'ubot':
      case 'ubot_prem': {
        const link = config.linkUbot || 'https://t.me/LinkBelumDiset';
        const msg =
          `<blockquote><b>🤖 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗕𝗨𝗬𝗘𝗥 𝗨𝗕𝗢𝗧 𝗣𝗥𝗘𝗠𝗜𝗨𝗠 </b>\n━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 Akses Ubot Premium!</b>\n` +
          `<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 Akses Ubot :</b>\n${link}\n\n` +
          `🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 All Buyer Ubot 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>\n━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

        await ctx.reply(msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: 'Buy Ubot Premium',
          amount: productData.price,
          productData,
          tx,
        });
        return;
      }

      case 'reseller_panel_legal': {
        const link = config.linkResellerPanelLegal || 'https://t.me/LinkBelumDiset';
        const msg =
          `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟 𝗟𝗘𝗚𝗔𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋\n𝖯𝖺𝗇𝖾𝗅 Legal 𝖪𝖺𝗆𝗂!</b>\n` +
          `<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 𝖯𝖺𝗇𝖾𝗅 Legal:</b>\n${link}\n\n` +
          `🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋\n𝖯𝖺𝗇𝖾𝗅 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>\n━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

        await ctx.reply(msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: 'Join Reseller Panel Legal',
          amount: productData.price,
          productData,
          tx,
        });
        return;
      }

      case 'reseller_vps': {
        const link = config.linkResellerVps || 'https://t.me/LinkBelumDiset';
        const msg =
          `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗩𝗣𝗦</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋\nVPS 𝖪𝖺𝗆𝗂!</b>\n` +
          `<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 VPS:</b>\n${link}\n\n` +
          `🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋\nVPS 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>\n━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

        await ctx.reply(msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: 'Join Reseller VPS',
          amount: productData.price,
          productData,
          tx,
        });
        return;
      }

      case 'reseller_panel': {
        const link = config.linkResellerPanel || 'https://t.me/LinkBelumDiset';
        const msg =
          `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋\n𝖯𝖺𝗇𝖾𝗅 𝖪𝖺𝗆𝗂!</b>\n` +
          `<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 𝖯𝖺𝗇𝖾𝗅 :</b>\n${link}\n\n` +
          `🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋\n𝖯𝖺𝗇𝖾𝗅 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>\n━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

        await ctx.reply(msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: 'Join Reseller Panel',
          amount: productData.price,
          productData,
          tx,
        });
        return;
      }

      case 'vps': {
        const loadingMsg = await ctx.reply(
          '<blockquote>⏳ <b>Sedang membuat VPS DigitalOcean...</b>\nProses membutuhkan waktu ±60 detik.</blockquote>',
          { parse_mode: 'HTML' }
        );

        try {
          productData.vpsData.username = username;
          const result = await createVPSDroplet(userId, productData.vpsData, { botUsername });

          try {
            await ctx.deleteMessage(loadingMsg.message_id);
          } catch {
            // Ignore if loading message was already deleted
          }

          if (result.success) {
            const data = result.data;
            const paketInfo = {
              low: { garansi: 1, replace: 1 },
              medium: { garansi: 3, replace: 2 },
              high: { garansi: 7, replace: 3 },
            };

            const paket = productData.vpsData.paket;
            const cpuTypeLabel = productData.vpsData?.cpu === 'intel' ? 'Intel Premium' : 'Regular';
            const paketMeta = paketInfo[paket] || { garansi: 1, replace: 1 };

            const detailVPS =
              `<blockquote>✅ <b>𝗩𝗣𝗦 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗨𝗔𝗧!</b></blockquote>\n\n` +
              `<blockquote>🖥️ <b>𝗕𝗘𝗥𝗜𝗞𝗨𝗧 𝗗𝗘𝗧𝗔𝗜𝗟 𝗩𝗣𝗦</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
              `<b>🌐 𝖨𝖯 𝖠𝖣𝖣𝖱𝖤𝖲𝖲:</b> <code>${data.ip}</code>\n` +
              `<b>🆔 𝖴𝖲𝖤𝖱𝖭𝖠𝖬𝖤 :</b> <code>root</code>\n` +
              `<b>🔐 𝖯𝖠𝖲𝖲𝖶𝖮𝖱𝖣 :</b> <code>${data.password}</code>\n` +
              `<b>🔢 ID DROPLET:</b> <code>${data.dropletId}</code>\n` +
              `<b>🧩 𝖧𝖮𝖲𝖳𝖭𝖠𝖬𝖤 :</b> ${data.hostname}\n` +
              `<b>🌍 𝖱𝖤𝖦𝖨𝖮𝖭 :</b> ${data.region.toUpperCase()}\n` +
              `<b>💿 𝖮𝖲 :</b> ${data.os.toUpperCase()}\n` +
              `<b>🖥️ 𝖢𝖯𝖴 :</b> ${cpuTypeLabel}</blockquote>\n\n` +
              `<blockquote>🛍️ <b>𝗗𝗘𝗧𝗔𝗜𝗟 𝗣𝗘𝗠𝗕𝗘𝗟𝗜𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
              `<b>📦 𝖯𝖠𝖪𝖤𝖳 :</b> ${paket.toUpperCase()}\n` +
              `<b>💾 𝖲𝖯𝖤𝖲𝖨𝖥𝖨𝖪𝖠𝖲𝖨 :</b> ${productData.vpsData.plan}\n` +
              `<b>💰 𝖧𝖠𝖱𝖦𝖠 :</b> ${toRupiah(productData.vpsData.harga)}\n` +
              `<b>🛡️ 𝖦𝖠𝖱𝖠𝖭𝖲𝖨 :</b> ${paketMeta.garansi} Hari\n` +
              `<b>♻️ 𝖱𝖤𝖯𝖫𝖠𝖢𝖤 :</b> ${paketMeta.replace === -1 ? 'Unlimited' : `${paketMeta.replace}x`}\n` +
              `<b>📅 𝖳𝖠𝖭𝖦𝖦𝖠𝖫 :</b> ${data.created}\n` +
              `<b>👤 𝖯𝖤𝖬𝖡𝖤𝖫𝖨 :</b> ${username}\n` +
              `<b>🤝 𝖯𝖤𝖭𝖩𝖴𝖠𝖫 :</b> @${botUsername}</blockquote>`;

            await ctx.reply(detailVPS, { parse_mode: 'HTML' });
            await ctx.reply(
              `<blockquote>📌 <b>𝗜𝗡𝗙𝗢𝗥𝗠𝗔𝗦𝗜 𝗣𝗘𝗡𝗧𝗜𝗡𝗚</b>\n━━━━━━━━━━━━━━━━━━━━━━━━\n` +
              `• Gunakan IP <code>${data.ip}</code> untuk akses VPS\n` +
              `• Login dengan username <code>root</code> dan password di atas\n` +
              `• VPS sudah ready untuk digunakan\n` +
              `• Mau install Pterodactyl tapi gabisa? silahkan hubungi admin\n` +
              `• Jika ada masalah, silakan hubungi admin</blockquote>`,
              { parse_mode: 'HTML' }
            );

            try {
              const sisaVPSTesti = await getDropletCount();
              const sisaVPSDisplay = sisaVPSTesti !== null ? sisaVPSTesti : '?';
              const usernameEsc = escapeHtml(username);
              const testiText =
                `🖥️ <b>𝗩𝗣𝗦 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗘𝗟𝗜!</b>\n\n` +
                `👤 <b>𝖯𝖾𝗆𝖻𝖾𝗅𝗂 :</b> ${usernameEsc}\n` +
                `📦 <b>𝖯𝖺𝗄𝖾𝗍 :</b> ${paket.toUpperCase()}\n` +
                `💾 <b>𝖲𝗉𝖾𝗄 :</b> ${productData.vpsData.plan}\n` +
                `💰 <b>𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(productData.vpsData.harga)}\n` +
                `🕒 <b>𝖶𝖺𝗄𝗍𝗎 :</b> ${new Date().toLocaleString('id-ID')}\n\n` +
                `🎉 <b>𝖳𝗋𝖺𝗇𝗌𝖺𝗄𝗌𝗂 𝖲𝗎𝖼𝖼𝖾𝗌𝗌𝖿𝗎𝗅!</b>\n` +
                `🖥️ <b>VPS TERSISA :</b> ${sisaVPSDisplay}`;

              if (config.testimoniChannel && tg) {
                await tg.sendMessage(config.testimoniChannel, testiText, {
                  parse_mode: 'HTML',
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: '🛒 𝗢𝗿𝗱𝗲𝗿 𝗩𝗣𝗦', url: `https://t.me/${botUsername}?start=shop` }],
                    ],
                  },
                });
              }
            } catch (chanErr) {
              console.warn('[VPS] Gagal kirim testimoni VPS ke channel:', chanErr.message);
            }

            await finalizeSale({
              ctx,
              testimoniResult,
              userNameFull,
              userId,
              productName: `VPS ${paket.toUpperCase()} - ${productData.vpsData.plan}`,
              amount: productData.vpsData.harga,
              productData,
              tx,
            });
          } else {
            const errMsg = result.msg || '';
            const isRegionFull =
              /region.*full|unavailable.*region|region.*unavailable|not.*available.*region|does not support/i.test(
                errMsg
              );
            const isOsError =
              /invalid.*image|image.*not.*found|os.*not.*found|image.*error|invalid.*slug|not.*valid.*image/i.test(
                errMsg
              );
            const isRetryable = isRegionFull || isOsError;

            if (isRetryable) {
              if (!userState[userId]) userState[userId] = {};
              userState[userId].vpsRetry = {
                productData: JSON.parse(JSON.stringify(productData)),
                testimoniResult,
                userNameFull,
                failedRegion: isRegionFull ? (productData.vpsData.region || null) : null,
                failedOsFamily: isOsError ? (productData.vpsData.osFamily || null) : null,
                failedOsSlug: isOsError ? (productData.vpsData.os || null) : null,
              };

              const errorType = isRegionFull
                ? '❗ Region yang kamu pilih sedang <b>penuh/tidak tersedia</b>.'
                : '❗ OS/Versi OS yang kamu pilih <b>tidak valid atau tidak tersedia</b>.';

              const retryButtons = [];
              if (isRegionFull) {
                retryButtons.push([
                  { text: '🌍 Ganti Region', callback_data: `vps_retry_region:${userId}`, style: 'primary' },
                ]);
              }
              if (isOsError) {
                retryButtons.push([
                  {
                    text: '💿 Pilih Ulang OS / Versi OS',
                    callback_data: `vps_retry_osfamily:${userId}`,
                    style: 'primary',
                  },
                ]);
              }
              retryButtons.push([
                { text: '📞 Hubungi Admin', url: `https://t.me/${config.ownerUsername}`, style: 'primary' },
              ]);

              await editMenuMessage(
                ctx,
                `<blockquote>⚠️ <b>PERLU PILIH ULANG</b>\n\n` +
                `❌ <b>Gagal membuat VPS:</b> ${errMsg}\n\n` +
                `${errorType}\n\n` +
                `✅ <b>Pembayaranmu sudah diterima.</b> Silakan pilih ulang opsi VPS di bawah.\n` +
                `Kamu tidak perlu bayar lagi!</blockquote>`,
                { reply_markup: { inline_keyboard: retryButtons } }
              );
            } else {
              if (tx?.rethrowOnError) {
                if (userState[userId]?.vpsData) delete userState[userId].vpsData;
                throw new Error(errMsg || 'Gagal membuat VPS');
              }
              await editMenuMessage(
                ctx,
                `<blockquote>⚠️ <b>TRANSAKSI GAGAL</b>\n\n` +
                `❌ <b>Error:</b> ${errMsg}\n\n` +
                `Maaf, terjadi kesalahan saat membuat VPS Anda.\n\nSilakan:\n Hubungi admin untuk bantuan</blockquote>`,
                {
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: '📞 Hubungi Admin', url: `https://t.me/${config.ownerUsername}`, style: 'primary' }],
                    ],
                  },
                }
              );
              if (userState[userId]?.vpsData) delete userState[userId].vpsData;
            }

            notifAdmin('error', [
              ['Jenis', 'Error buat VPS'],
              ['User', String(username)],
              ['Paket', String(productData.vpsData.paket)],
              ['Error', String(errMsg)],
              ['Catatan', isRetryable ? 'User ditawarkan pilih ulang region/OS' : 'Perlu dicek admin'],
            ]);
          }

          if (!userState[userId]?.vpsRetry && userState[userId]?.vpsData) {
            delete userState[userId].vpsData;
          }
        } catch (error) {
          try {
            await ctx.deleteMessage(loadingMsg.message_id);
          } catch {
            // Ignore delete failure
          }
          if (tx?.rethrowOnError) throw error;
          await ctx.reply(`<blockquote>❌ <b>Error sistem VPS:</b> ${error.message}</blockquote>`, {
            parse_mode: 'HTML',
          });
        }
        return;
      }

      case 'order_panel': {
        const orderId = productData.orderId;
        const serverName = productData.serverName || productData.username;

        // Flow 1: awaiting panel name input from buyer after payment
        if (orderId && !serverName) {
          let orderSnapshot = null;
          await panelRepo.updateOrderPanelDB((db) => {
            const ord = db.orders?.[orderId];
            if (ord) {
              ord.status = 'awaiting_panel_name';
              if (productData.__total) ord.total = productData.__total;
              ord.paymentNotifiedAt = new Date().toISOString();
              orderSnapshot = { ...ord };
            }
            return db;
          });

          userState[userId] = { step: 'ORDER_PANEL_NAME', orderId };
          const label = orderSnapshot?.label || productData.label || 'Panel';
          const trxRef = orderSnapshot?.trx || productData.__trx || '-';
          await safeReply(
            ctx,
            `<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n📦 Paket: <b>${escapeHtml(label)}</b>\n🧾 Ref: <code>${escapeHtml(trxRef)}</code>\n\nSilakan kirim <b>nama panel</b> yang ingin digunakan (username panel). Setelah nama diterima, panel dibuat dan detail login dikirim otomatis.</blockquote>`,
            { parse_mode: 'HTML' }
          );
          return;
        }

        // Flow 2: direct server creation when serverName/username is already present
        const name = serverName || `user${String(userId).slice(-6)}`;
        const plan = ORDER_PLANS.find((p) => p.key === productData.plan) || {
          label: productData.label || 'Panel',
          ram: productData.ram ?? 1024 * 1024,
          disk: productData.disk ?? 1024 * 1024,
          cpu: productData.cpu ?? 0,
          admin: Boolean(productData.admin),
          price: Number(productData.price || 0),
        };

        const stock = await checkOrderPanelStock(false);
        if (!stock.available) {
          if (orderId) {
            await panelRepo.updateOrderPanelDB((db) => {
              if (db.orders?.[orderId]) {
                db.orders[orderId].status = 'creation_failed';
                db.orders[orderId].createError = stock.reason;
              }
              return db;
            });
          }
          if (tx?.rethrowOnError) throw new Error(stock.reason || 'Stok panel habis');
          await safeReply(
            ctx,
            panelTable('PANEL GAGAL DIBUAT', [
              ['Alasan', stock.reason],
              ['Info', 'Admin akan menindaklanjuti pesanan ini'],
            ]),
            { parse_mode: 'HTML' }
          );
          return;
        }

        const ram = plan.admin ? 1024 * 1024 : (plan.ram ?? 1024 * 1024);
        const disk = plan.admin ? 1024 * 1024 : (plan.disk ?? 1024 * 1024);
        const cpu = plan.admin ? 0 : (plan.cpu ?? 0);
        const created = plan.admin
          ? await createAdminAccount(name, false)
          : await createPanelAccount(name, ram, disk, cpu);

        if (!created.success) {
          if (orderId) {
            await panelRepo.updateOrderPanelDB((db) => {
              if (db.orders?.[orderId]) {
                db.orders[orderId].status = 'creation_failed';
                db.orders[orderId].createError = String(created.msg || 'Gagal').slice(0, 300);
              }
              return db;
            });
          }
          if (tx?.rethrowOnError) throw new Error(created.msg || 'Gagal membuat panel');
          await safeReply(
            ctx,
            panelTable('PANEL GAGAL DIBUAT', [
              ['Alasan', created.msg],
              ['Info', 'Admin akan menindaklanjuti pesanan ini'],
            ]),
            { parse_mode: 'HTML' }
          );
          return;
        }

        if (orderId) {
          await panelRepo.updateOrderPanelDB((db) => {
            if (db.orders?.[orderId]) {
              db.orders[orderId].status = 'delivered';
              db.orders[orderId].deliveredAt = new Date().toISOString();
              db.orders[orderId].serverName = name;
              db.delivered[orderId] = true;
            }
            return db;
          });
        }

        const d = created.data;
        await safeReply(
          ctx,
          panelTable('✅ PEMBAYARAN TELAH BERHASIL', [
            ['Paket', plan.label],
            ['Nama Server', name],
            ['Login', d.login],
            ['Username', d.username],
            ['Password', d.password],
            ['Catatan', '📝 Simpan panel sebaik mungkin. Data panel dikirim 1x dan tidak dapat diminta ulang.'],
            ['Ketentuan', 'No refund • No garansi resmi'],
          ]),
          { parse_mode: 'HTML', disable_web_page_preview: true }
        );

        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: `Panel ${plan.label}`,
          amount: Number(productData.price || plan.price || 0),
          productData,
          tx,
          details: [
            { label: 'Paket', value: plan.label },
            { label: 'Jenis', value: plan.admin ? 'Admin Panel Pterodactyl' : 'Panel Pterodactyl' },
          ],
        });
        return;
      }

      case 'topup_wallet':
      case 'topup_saldo': {
        const saldoMasuk = Number(
          productData.topupAmount ||
            productData.amount ||
            tx?.price ||
            productData.total ||
            productData.price ||
            0
        );
        if (!Number.isFinite(saldoMasuk) || saldoMasuk <= 0) {
          return safeReply(ctx, '<blockquote>❌ <b>Nominal deposit tidak valid.</b> Hubungi owner.</blockquote>', {
            parse_mode: 'HTML',
          });
        }

        const trxRef = tx?.trx || productData.__trx || null;
        const creditRes = await walletRepo.credit(userId, saldoMasuk, {
          type: 'topup',
          note: 'Top-Up Saldo Wallet',
          ref: trxRef,
        });
        if (!creditRes?.ok) {
          return safeReply(ctx, '<blockquote>❌ <b>Gagal menambahkan saldo wallet.</b> Hubungi owner.</blockquote>', {
            parse_mode: 'HTML',
          });
        }
        const totalSaldo = creditRes.balance;
        await safeReply(
          ctx,
          `<blockquote>✅ <b>TOP-UP SALDO SUKSES!</b>\n\n💰 Saldo Masuk: <b>${toRupiah(saldoMasuk)}</b>\n💼 Saldo Sekarang: <b>${toRupiah(totalSaldo)}</b></blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '💰 Buka Dompet', callback_data: 'menu_wallet', style: 'primary' }]],
            },
          }
        );

        await finalizeSale({
          ctx,
          testimoniResult,
          userNameFull,
          userId,
          productName: 'Deposit Saldo',
          amount: saldoMasuk,
          productData,
          tx,
          details: [
            { label: 'Jenis', value: 'Top-Up Saldo Wallet' },
            { label: 'Jumlah', value: toRupiah(saldoMasuk) },
          ],
        });
        return;
      }

      default:
        console.warn('[delivery] Unknown productData.type:', productData.type);
        if (tx?.rethrowOnError) {
          throw new Error(`Tipe produk tidak dikenali: ${productData.type}`);
        }
        await safeReply(
          ctx,
          '<blockquote>⚠️ <b>Tipe produk tidak dikenali.</b> Silakan hubungi owner.</blockquote>',
          { parse_mode: 'HTML' }
        );
    }
  } catch (error) {
    console.error('[ERROR] Error sending product:', error);
    if (tx?.rethrowOnError) {
      throw error;
    }
    await safeReply(ctx, '<blockquote>❌ <b>Gagal mengirim produk.</b> Silakan hubungi owner.</blockquote>', {
      parse_mode: 'HTML',
    }).catch(() => {});
  }
}
