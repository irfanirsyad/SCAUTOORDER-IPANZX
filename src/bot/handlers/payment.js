import config from '../../config/index.js';
import { requireOwner } from '../../core/auth.js';
import { checkoutDraft, userState } from '../../core/state.js';
import * as payment from '../../services/payment.js';
import * as panelRepo from '../../storage/repositories/panelRepo.js';
import { btn, btnHome } from '../../ui/ui15.js';

/**
 * Registers checkout callbacks, manual payment approval/rejection, photo proof upload, and /cancel.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerPaymentHandlers(bot) {
  bot.action('trx_terms_ok', async (ctx) => {
    const d = payment.getDraft(ctx);
    if (!d) {
      return ctx
        .answerCbQuery('Sesi pembayaran habis. Ulangi pesanan.', { show_alert: true })
        .catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});

    if (userState[ctx.from.id]?.step === 'WAITING_VOUCHER_INPUT') {
      delete userState[ctx.from.id];
    }

    const avail = payment.paymentAvail();
    const isTopup =
      d.productData?.type === 'topup_wallet' || d.productData?.type === 'topup_saldo';

    if (isTopup) {
      if (!avail.manual && !avail.auto) {
        return payment.showScreen(
          ctx,
          '<blockquote>❌ <b>Metode pembayaran belum tersedia.</b> Hubungi owner.</blockquote>',
          { inline_keyboard: [[btnHome()]] }
        );
      }
      if (avail.manual && !avail.auto) return payment.startPayment(ctx, d, 'manual');
      if (avail.auto && !avail.manual) return payment.startPayment(ctx, d, 'auto');
    }

    return payment.showScreen(ctx, payment.methodHtml(d, avail), payment.methodKeyboard(d, avail));
  });

  bot.action('trx_pay_wallet', async (ctx) => payment.payWithWallet(ctx));

  bot.action('trx_voucher_prompt', async (ctx) => {
    const d = payment.getDraft(ctx);
    if (!d) {
      return ctx
        .answerCbQuery('Sesi pembayaran habis. Ulangi pesanan.', { show_alert: true })
        .catch(() => {});
    }
    const isTopup =
      d.productData?.type === 'topup_wallet' || d.productData?.type === 'topup_saldo';
    if (isTopup) {
      return ctx
        .answerCbQuery('Voucher tidak dapat digunakan untuk top-up saldo.', { show_alert: true })
        .catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_VOUCHER_INPUT' };
    return payment.showScreen(
      ctx,
      '<blockquote>🎟 <b>MASUKKAN KODE VOUCHER</b>\n\nKetik dan kirim kode voucher kamu sekarang.\nContoh: <code>HEMAT10</code></blockquote>',
      {
        inline_keyboard: [[btn('Batal', 'trx_terms_ok', 'danger', 'dilarang')]],
      }
    );
  });

  bot.action('trx_voucher_clear', async (ctx) => payment.clearVoucherFromDraft(ctx));

  bot.action('trx_pay_auto', async (ctx) => {
    const d = payment.getDraft(ctx);
    if (!d) {
      return ctx
        .answerCbQuery('Sesi pembayaran habis. Ulangi pesanan.', { show_alert: true })
        .catch(() => {});
    }
    if (userState[ctx.from.id]?.step === 'WAITING_VOUCHER_INPUT') {
      delete userState[ctx.from.id];
    }
    return payment.startPayment(ctx, d, 'auto');
  });

  bot.action('trx_pay_manual', async (ctx) => {
    const d = payment.getDraft(ctx);
    if (!d) {
      return ctx
        .answerCbQuery('Sesi pembayaran habis. Ulangi pesanan.', { show_alert: true })
        .catch(() => {});
    }
    if (userState[ctx.from.id]?.step === 'WAITING_VOUCHER_INPUT') {
      delete userState[ctx.from.id];
    }
    return payment.startPayment(ctx, d, 'manual');
  });

  bot.action('trx_cancel', async (ctx) => {
    const userId = ctx.from.id;
    delete checkoutDraft[userId];
    await payment.releaseReserved(userId);
    if (
      userState[userId] &&
      (userState[userId].step === 'PAYMENT_MANUAL_PENDING' ||
        userState[userId].step === 'WAITING_VOUCHER_INPUT')
    ) {
      delete userState[userId];
    }
    await ctx.answerCbQuery('Dibatalkan').catch(() => {});
    return payment.showScreen(
      ctx,
      '<blockquote>✅ <b>Pesanan dibatalkan.</b></blockquote>',
      { inline_keyboard: [[btnHome()]] }
    );
  });

  bot.action('manual_paid', async (ctx) => {
    const userId = ctx.from.id;
    const state = userState[userId];
    if (state?.step !== 'PAYMENT_MANUAL_PENDING') {
      return ctx.answerCbQuery('Tidak ada pembayaran yang menunggu', { show_alert: true });
    }
    if (!state.proofPhotoId) {
      return ctx.answerCbQuery('Kirim foto bukti transfer dulu', { show_alert: true });
    }
    return payment.submitManualPayment(ctx, userId, state);
  });

  bot.action(/^approve_payment_(.+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, '❌ Hanya owner yang boleh verifikasi!'))) return;
    return payment.approveManualPayment(bot, ctx, ctx.match[1]);
  });

  bot.action(/^reject_payment_(.+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, '❌ Hanya owner yang boleh verifikasi!'))) return;
    return payment.rejectManualPayment(bot, ctx, ctx.match[1]);
  });

  bot.on('photo', async (ctx, next) => {
    try {
      const userId = ctx.from?.id;
      if (!userId) return next();
      const state = userState[userId];

      if (state?.step === 'ORDER_PANEL_PROOF') {
        const photos = ctx.message?.photo || [];
        if (!photos.length) return;
        const odb = panelRepo.readOrderPanelDB();
        const od = odb.orders[state.orderId];
        if (!od || od.userId !== String(userId) || od.status !== 'awaiting_payment') {
          delete userState[userId];
          return;
        }
        od.proofPhotoId = photos[photos.length - 1].file_id;
        const uname = od.username ? `@${od.username}` : od.firstName || '-';
        try {
          await bot.telegram.sendPhoto(config.ownerId, od.proofPhotoId, {
            caption: payment.paymentConfirmCaption({
              username: uname,
              harga: od.total || od.price,
              produkId: `PANEL-${String(od.plan).toUpperCase()}`,
              ts: Date.now(),
            }),
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: '✅ Terima & Lanjutkan',
                    callback_data: `orderpanel_approve_${od.id}`,
                    style: 'success',
                  },
                  {
                    text: '❌ Tolak Pembayaran',
                    callback_data: `orderpanel_reject_${od.id}`,
                    style: 'danger',
                  },
                ],
              ],
            },
          });
          od.status = 'waiting_admin';
          od.paymentNotifiedAt = new Date().toISOString();
          panelRepo.saveOrderPanelDB(odb);
          delete userState[userId];
        } catch (e) {
          console.error('[ORDER PANEL] Gagal mengirim bukti ke admin:', e.message);
        }
        return;
      }

      if (state?.step === 'PAYMENT_MANUAL_PENDING') {
        const photos = ctx.message?.photo || [];
        if (photos.length === 0) {
          await ctx.reply('❌ Foto tidak ditemukan. Silakan kirim ulang.');
          return;
        }
        state.proofPhotoId = photos[photos.length - 1].file_id;
        await payment.submitManualPayment(ctx, userId, state);
        return;
      }

      return next();
    } catch (e) {
      console.error('[ERROR] Payment proof error:', e);
      try {
        await ctx.reply(
          '<blockquote>❌ <b>Terjadi kesalahan saat memproses bukti pembayaran.</b> Silakan coba lagi.</blockquote>',
          { parse_mode: 'HTML' }
        );
      } catch (replyError) {
        console.error('[ERROR] Cannot send error message:', replyError);
      }
    }
  });

  bot.command('cancel', (ctx) => payment.cancelTransaction(ctx));
  bot.action('cancel_trx', (ctx) => payment.cancelTransaction(ctx));
}

export default {
  registerPaymentHandlers,
};
