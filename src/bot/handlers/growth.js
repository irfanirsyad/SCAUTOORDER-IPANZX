import { isOwner, isPrivateChat, requireOwner, requirePrivateChat } from '../../core/auth.js';
import { editMenuMessage, getBotInstance, safeReply } from '../../core/bot.js';
import { liveChatState, ownerReplyState, userState } from '../../core/state.js';
import * as payment from '../../services/payment.js';
import * as referralRepo from '../../storage/repositories/referralRepo.js';
import * as settingsRepo from '../../storage/repositories/settingsRepo.js';
import * as voucherRepo from '../../storage/repositories/voucherRepo.js';
import * as walletRepo from '../../storage/repositories/walletRepo.js';
import { pe } from '../../ui/emoji.js';
import U from '../../ui/ui15.js';
import { toRupiah } from '../../utils/format.js';

const TOPUP_PRESETS = [10000, 25000, 50000, 100000];
const GROWTH_USER_STEPS = new Set(['WAITING_WALLET_TOPUP_CUSTOM']);
const GROWTH_OWNER_STEPS = new Set([
  'WAITING_VOUCHER_CREATE',
  'WAITING_WALLET_ADJUST',
  'WAITING_REFERRAL_PERCENT',
  'WAITING_REFERRAL_MIN',
]);

async function renderScreen(ctx, html, replyMarkup) {
  if (ctx?.callbackQuery) {
    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
      noTyping: true,
    });
  }
  return safeReply(ctx, html, {
    parse_mode: 'HTML',
    reply_markup: replyMarkup,
  });
}

function clearGrowthState(userId, steps) {
  if (!userId || !userState[userId]) return;
  if (steps.includes(userState[userId].step)) {
    delete userState[userId];
  }
}

function resolveBotUsername(ctx) {
  return (
    ctx?.botInfo?.username ||
    getBotInstance()?.botInfo?.username ||
    ctx?.me ||
    ''
  );
}

function formatHistoryTime(ts) {
  if (!ts) return '-';
  try {
    return (
      new Date(ts).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }) + ' WIB'
    );
  } catch {
    return '-';
  }
}

function formatVoucherStatus(voucher) {
  if (!voucher.active) return `${pe('🔴')} NONAKTIF`;
  if (voucher.expiresAt && Date.now() > Number(voucher.expiresAt)) {
    return `${pe('🔴')} EXPIRED`;
  }
  if (voucher.maxUses > 0 && voucher.usedCount >= voucher.maxUses) {
    return `${pe('🔴')} HABIS`;
  }
  return `${pe('🟢')} AKTIF`;
}

function formatVoucherValue(voucher) {
  return voucher.type === 'percent'
    ? `${Number(voucher.value || 0)}%`
    : toRupiah(voucher.value || 0);
}

/**
 * Render the user's Wallet & Balance menu.
 * @param {import('telegraf').Context} ctx
 */
export async function showWalletMenu(ctx) {
  const userId = ctx?.from?.id;
  clearGrowthState(userId, ['WAITING_WALLET_TOPUP_CUSTOM']);

  const balance = userId ? walletRepo.getBalance(userId) : 0;
  const html =
    U.rmJudul(pe('💳'), U.mb('DOMPET & SALDO')) +
    U.rmTabel([
      [`${pe('🆔')} User ID`, `<code>${U.esc(userId ?? '-')}</code>`],
      [`${pe('💰')} Saldo Wallet`, `<b>${U.esc(toRupiah(balance))}</b>`],
    ]) +
    U.rmCatatan('Saldo dapat digunakan untuk membayar pesanan secara instan atau top-up kapan saja.');

  const kb = {
    inline_keyboard: [
      [
        U.btn('Top-Up Saldo', 'wallet_topup', 'success', 'plus'),
        U.btn('Riwayat Mutasi', 'wallet_history', 'primary', 'catatan'),
      ],
      [U.btn('Program Referral', 'menu_referral', 'primary', 'crown')],
      [U.btn('Home', 'back_home', 'primary', 'back')],
    ],
  };

  return renderScreen(ctx, html, kb);
}

/**
 * Render the user's Referral info & deep-link menu.
 * @param {import('telegraf').Context} ctx
 */
export async function showReferralMenu(ctx) {
  const userId = ctx?.from?.id;
  const stats = userId ? referralRepo.getReferralStats(userId) : { invitedCount: 0, totalEarned: 0 };
  const enabled = settingsRepo.get('referralEnabled') !== false;
  const percent = Number(settingsRepo.get('referralPercent') ?? 5);
  const minOrder = Number(settingsRepo.get('referralMinOrder') ?? 1000);
  const botUsername = String(resolveBotUsername(ctx) || '').replace(/^@/, '');
  const refLink = botUsername
    ? `https://t.me/${botUsername}?start=ref_${userId}`
    : `https://t.me/?start=ref_${userId}`;

  const html =
    U.rmJudul(pe('🎁'), U.mb('PROGRAM REFERRAL')) +
    U.rmTabel([
      [`${pe('📌')} Status Program`, enabled ? `${pe('🟢')} <b>AKTIF</b>` : `${pe('🔴')} <b>NONAKTIF</b>`],
      [`${pe('💸')} Komisi Referral`, `<b>${U.esc(percent)}%</b> dari order pertama teman`],
      [`${pe('🛒')} Minimal Order`, `<b>${U.esc(toRupiah(minOrder))}</b>`],
      [`${pe('👥')} Teman Diundang`, `<b>${Number(stats.invitedCount || 0)}</b> orang`],
      [`${pe('💰')} Total Komisi`, `<b>${U.esc(toRupiah(stats.totalEarned || 0))}</b>`],
    ]) +
    U.rmSorot(`${pe('🔗')} <b>Link Referral Kamu:</b>\n<code>${U.esc(refLink)}</code>`) +
    U.rmCatatan('Bagikan link di atas. Komisi otomatis masuk ke Saldo Wallet saat teman menyelesaikan order pertamanya.');

  const kb = {
    inline_keyboard: [
      [
        U.btn('Dompet & Saldo', 'menu_wallet', 'success', 'card'),
        U.btn('Home', 'back_home', 'primary', 'back'),
      ],
    ],
  };

  return renderScreen(ctx, html, kb);
}

/**
 * Render the Owner Growth Hub menu (Vouchers, Wallet Adjust, Referral Settings).
 * @param {import('telegraf').Context} ctx
 */
export async function showOwnerGrowthMenu(ctx) {
  if (!await requireOwner(ctx)) return;
  clearGrowthState(ctx?.from?.id, [
    'WAITING_VOUCHER_CREATE',
    'WAITING_WALLET_ADJUST',
    'WAITING_REFERRAL_PERCENT',
    'WAITING_REFERRAL_MIN',
  ]);

  const vouchers = voucherRepo.listVouchers();
  const enabled = settingsRepo.get('referralEnabled') !== false;
  const percent = Number(settingsRepo.get('referralPercent') ?? 5);
  const minOrder = Number(settingsRepo.get('referralMinOrder') ?? 1000);

  const html =
    U.rmJudul(pe('👑'), U.mb('GROWTH HUB — VOUCHER & REFERRAL')) +
    U.rmTabel([
      [`${pe('🏷️')} Total Voucher`, `<b>${vouchers.length}</b> voucher`],
      [
        `${pe('🎁')} Program Referral`,
        enabled ? `${pe('🟢')} AKTIF (${percent}% • Min ${U.esc(toRupiah(minOrder))})` : `${pe('🔴')} NONAKTIF`,
      ],
    ]) +
    U.rmCatatan('Pilih menu pengelolaan voucher, saldo wallet user, atau pengaturan referral.');

  const kb = {
    inline_keyboard: [
      [
        U.btn('Kelola Voucher', 'owner_vouchers', 'primary', 'product'),
        U.btn('Atur Saldo User', 'owner_wallet_adjust', 'success', 'duitkarung'),
      ],
      [U.btn('Setting Referral', 'owner_referral_setting', 'primary', 'crown')],
      [U.btnBack('menu_owner')],
    ],
  };

  return renderScreen(ctx, html, kb);
}

/**
 * Render the Owner Vouchers management menu.
 * @param {import('telegraf').Context} ctx
 */
export async function showOwnerVouchersMenu(ctx) {
  if (!await requireOwner(ctx)) return;
  clearGrowthState(ctx?.from?.id, ['WAITING_VOUCHER_CREATE']);

  const vouchers = voucherRepo.listVouchers();
  const rows = vouchers.length
    ? vouchers.map((v) => {
        const quota = v.maxUses > 0 ? `${v.usedCount}/${v.maxUses}` : `${v.usedCount}/∞`;
        const minTxt = v.minOrder > 0 ? `Min ${toRupiah(v.minOrder)}` : 'Tanpa Min';
        return [
          `<code>${U.esc(v.code)}</code>`,
          `<b>${U.esc(formatVoucherValue(v))}</b> (${U.esc(v.type)}) • ${U.esc(minTxt)} • Pakai <b>${U.esc(quota)}</b> • ${formatVoucherStatus(v)}`,
        ];
      })
    : [['-', 'Belum ada voucher yang dibuat.']];

  const html =
    U.rmJudul(pe('🎟️'), U.mb('KELOLA VOUCHER')) +
    `<table bordered striped compact><tr><th>Kode</th><th>Detail & Status</th></tr>${rows
      .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
      .join('')}</table>` +
    U.rmCatatan('Tekan Tambah Voucher untuk membuat kode promo baru, atau hapus voucher di bawah.');

  const buttons = [[U.btn('Tambah Voucher', 'owner_voucher_add', 'success', 'plus')]];
  for (const v of vouchers) {
    buttons.push([U.btn(`Hapus ${v.code}`, `owner_voucher_del_${v.code}`, 'danger', 'dilarang')]);
  }
  buttons.push([U.btnBack('owner_growth_menu')]);

  return renderScreen(ctx, html, { inline_keyboard: buttons });
}

/**
 * Render the Owner Referral Settings menu.
 * @param {import('telegraf').Context} ctx
 */
export async function showOwnerReferralMenu(ctx) {
  if (!await requireOwner(ctx)) return;
  clearGrowthState(ctx?.from?.id, ['WAITING_REFERRAL_PERCENT', 'WAITING_REFERRAL_MIN']);

  const enabled = settingsRepo.get('referralEnabled') !== false;
  const percent = Number(settingsRepo.get('referralPercent') ?? 5);
  const minOrder = Number(settingsRepo.get('referralMinOrder') ?? 1000);

  const html =
    U.rmJudul(pe('🎁'), U.mb('SETTING REFERRAL')) +
    U.rmTabel([
      [`${pe('📌')} Status`, enabled ? `${pe('🟢')} <b>AKTIF</b>` : `${pe('🔴')} <b>NONAKTIF</b>`],
      [`${pe('💸')} Komisi`, `<b>${U.esc(percent)}%</b>`],
      [`${pe('🛒')} Minimal Order`, `<b>${U.esc(toRupiah(minOrder))}</b>`],
    ]) +
    U.rmCatatan('Atur status program referral, persentase komisi, dan minimal transaksi order pertama.');

  const kb = {
    inline_keyboard: [
      [
        U.btn(
          `Status Referral: ${enabled ? 'ON' : 'OFF'}`,
          'owner_referral_toggle',
          enabled ? 'success' : 'danger',
          'crown'
        ),
      ],
      [
        U.btn('Ubah Komisi (%)', 'owner_referral_percent', 'primary', 'persen'),
        U.btn('Ubah Min Order', 'owner_referral_min', 'primary', 'duitkarung'),
      ],
      [U.btnBack('owner_growth_menu')],
    ],
  };

  return renderScreen(ctx, html, kb);
}

async function handleWalletTopupCustomText(ctx, userId, trimmed) {
  if (/^-/.test(trimmed)) {
    return safeReply(
      ctx,
      '<blockquote>❌ Nominal tidak valid. Kirim angka minimal <b>Rp 1.000</b> (contoh: <code>15000</code>).</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'menu_wallet', 'danger', 'dilarang')]] },
      }
    );
  }
  const cleaned = trimmed.replace(/[.\s,]/g, '');
  const amount = /^\d+$/.test(cleaned) ? Number(cleaned) : NaN;
  if (!Number.isSafeInteger(amount) || amount < 1000) {
    return safeReply(
      ctx,
      '<blockquote>❌ Nominal minimal top-up adalah <b>Rp 1.000</b>. Kirim angka saja, contoh: <code>15000</code>.</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'menu_wallet', 'danger', 'dilarang')]] },
      }
    );
  }

  delete userState[userId];
  return payment.handlePayment(ctx, {
    type: 'topup_wallet',
    name: 'Top-Up Saldo Wallet',
    price: amount,
    topupAmount: amount,
  });
}

async function handleVoucherCreateText(ctx, userId, trimmed) {
  const parts = trimmed.split('|').map((s) => s.trim());
  if (parts.length < 3 || parts.length > 6) {
    return safeReply(
      ctx,
      '<blockquote>❌ Format salah!\nGunakan: <code>KODE|percent atau fixed|NILAI|MIN_ORDER|MAX_USES|HARI_AKTIF</code>\nContoh: <code>HEMAT10|percent|10|10000|50|7</code></blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_vouchers', 'danger', 'dilarang')]] },
      }
    );
  }

  const [code, typeRaw, valueStr, minOrderStr = '0', maxUsesStr = '0', daysStr = '0'] = parts;
  const type = String(typeRaw || '').toLowerCase();
  const value = Number(String(valueStr || '').replace(/[.\s,]/g, ''));
  const minOrder = Number(String(minOrderStr || '0').replace(/[.\s,]/g, ''));
  const maxUses = Number(String(maxUsesStr || '0').replace(/[.\s,]/g, ''));
  const days = Number(String(daysStr || '0').replace(/[.\s,]/g, ''));

  if (!Number.isFinite(minOrder) || minOrder < 0 || !Number.isFinite(maxUses) || maxUses < 0 || !Number.isFinite(days) || days < 0) {
    return safeReply(
      ctx,
      '<blockquote>❌ MIN_ORDER, MAX_USES, dan HARI_AKTIF harus angka >= 0.</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_vouchers', 'danger', 'dilarang')]] },
      }
    );
  }

  const expiresAt = days > 0 ? Date.now() + Math.floor(days) * 86400 * 1000 : null;
  const res = await voucherRepo.createVoucher({
    code,
    type,
    value,
    minOrder,
    maxUses,
    expiresAt,
  });

  if (!res.ok) {
    const reasonMsg = {
      INVALID_CODE: 'Kode voucher tidak boleh kosong atau mengandung spasi.',
      INVALID_TYPE: 'Tipe harus <code>percent</code> atau <code>fixed</code>.',
      INVALID_VALUE: 'Nilai diskon tidak valid (untuk percent maksimal 100).',
      ALREADY_EXISTS: `Kode voucher <code>${U.esc(voucherRepo.normalizeCode(code))}</code> sudah ada.`,
    }[res.reason] || `Gagal membuat voucher (${U.esc(res.reason || 'ERROR')}).`;

    return safeReply(ctx, `<blockquote>❌ ${reasonMsg}</blockquote>`, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_vouchers', 'danger', 'dilarang')]] },
    });
  }

  delete userState[userId];
  const v = res.voucher;
  return safeReply(
    ctx,
    `<blockquote>✅ <b>Voucher berhasil dibuat!</b>\n\n` +
      `🏷️ <b>Kode:</b> <code>${U.esc(v.code)}</code>\n` +
      `💸 <b>Diskon:</b> ${U.esc(formatVoucherValue(v))} (${U.esc(v.type)})\n` +
      `🛒 <b>Min Order:</b> ${U.esc(v.minOrder > 0 ? toRupiah(v.minOrder) : 'Tanpa minimal')}\n` +
      `🔢 <b>Kuota:</b> ${v.maxUses > 0 ? v.maxUses : 'Unlimited'}</blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[U.btn('Kelola Voucher', 'owner_vouchers', 'primary', 'product')]],
      },
    }
  );
}

async function handleWalletAdjustText(ctx, userId, trimmed) {
  const m = trimmed.match(/^(\d+)\s+([+-]?\d+)(?:\s+([\s\S]+))?$/);
  if (!m) {
    return safeReply(
      ctx,
      '<blockquote>❌ Format salah!\nGunakan: <code>USER_ID +/-NOMINAL Catatan</code>\nContoh: <code>123456789 +50000 Bonus</code></blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_growth_menu', 'danger', 'dilarang')]] },
      }
    );
  }

  const targetId = m[1];
  const delta = Number(m[2]);
  const note = (m[3] || '').trim();

  if (!Number.isSafeInteger(delta) || delta === 0) {
    return safeReply(
      ctx,
      '<blockquote>❌ Nominal penyesuaian harus angka bukan nol (contoh: <code>+50000</code> atau <code>-10000</code>).</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_growth_menu', 'danger', 'dilarang')]] },
      }
    );
  }

  const res = await walletRepo.adjustByOwner(targetId, delta, note);
  if (!res.ok) {
    return safeReply(ctx, `<blockquote>❌ Gagal mengatur saldo (${U.esc(res.reason || 'ERROR')}).</blockquote>`, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_growth_menu', 'danger', 'dilarang')]] },
    });
  }

  delete userState[userId];
  const sign = res.appliedDelta > 0 ? '+' : res.appliedDelta < 0 ? '-' : '';
  const deltaDisplay = `${sign}${toRupiah(Math.abs(res.appliedDelta))}`;

  return safeReply(
    ctx,
    `<blockquote>✅ <b>Saldo wallet diperbarui!</b>\n\n` +
      `🆔 <b>User ID:</b> <code>${U.esc(targetId)}</code>\n` +
      `🔄 <b>Perubahan:</b> <b>${U.esc(deltaDisplay)}</b>\n` +
      `💰 <b>Saldo Baru:</b> <b>${U.esc(toRupiah(res.balance))}</b>\n` +
      `📝 <b>Catatan:</b> ${U.esc(note || 'Penyesuaian saldo oleh owner')}</blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[U.btn('Kembali ke Growth Hub', 'owner_growth_menu', 'primary', 'back')]],
      },
    }
  );
}

async function handleReferralPercentText(ctx, userId, trimmed) {
  const pct = Number(trimmed.replace('%', '').trim());
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
    return safeReply(
      ctx,
      '<blockquote>❌ Persentase komisi harus angka antara <b>1</b> sampai <b>100</b> (contoh: <code>5</code>).</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_referral_setting', 'danger', 'dilarang')]] },
      }
    );
  }

  const rounded = Math.round(pct * 100) / 100;
  settingsRepo.set('referralPercent', rounded);
  delete userState[userId];

  return safeReply(
    ctx,
    `<blockquote>✅ Komisi referral diubah menjadi <b>${U.esc(rounded)}%</b>.</blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[U.btn('Setting Referral', 'owner_referral_setting', 'primary', 'crown')]],
      },
    }
  );
}

async function handleReferralMinText(ctx, userId, trimmed) {
  if (/^-/.test(trimmed)) {
    return safeReply(
      ctx,
      '<blockquote>❌ Minimal order harus angka >= 0 (contoh: <code>10000</code>).</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_referral_setting', 'danger', 'dilarang')]] },
      }
    );
  }
  const cleaned = trimmed.replace(/[.\s,]/g, '');
  const minOrder = /^\d+$/.test(cleaned) ? Number(cleaned) : NaN;
  if (!Number.isSafeInteger(minOrder) || minOrder < 0) {
    return safeReply(
      ctx,
      '<blockquote>❌ Minimal order harus angka >= 0 (contoh: <code>10000</code>).</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_referral_setting', 'danger', 'dilarang')]] },
      }
    );
  }

  settingsRepo.set('referralMinOrder', minOrder);
  delete userState[userId];

  return safeReply(
    ctx,
    `<blockquote>✅ Minimal order referral diubah menjadi <b>${U.esc(toRupiah(minOrder))}</b>.</blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[U.btn('Setting Referral', 'owner_referral_setting', 'primary', 'crown')]],
      },
    }
  );
}

/**
 * Registers user wallet, top-up, history, referral, and owner growth hub handlers.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerGrowthHandlers(bot) {
  // ───────── USER WALLET ─────────
  bot.command('saldo', async (ctx) => showWalletMenu(ctx));

  bot.action('menu_wallet', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showWalletMenu(ctx);
  });

  bot.action('wallet_topup', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from?.id;
    clearGrowthState(userId, ['WAITING_WALLET_TOPUP_CUSTOM']);

    const balance = userId ? walletRepo.getBalance(userId) : 0;
    const html =
      U.rmJudul(pe('➕'), U.mb('TOP-UP SALDO WALLET')) +
      U.rmTabel([
        [`${pe('💰')} Saldo Saat Ini`, `<b>${U.esc(toRupiah(balance))}</b>`],
        [`${pe('💳')} Metode`, 'QRIS Otomatis / QRIS Manual'],
      ]) +
      U.rmCatatan('Pilih nominal top-up di bawah atau kirim nominal lain.');

    const kb = {
      inline_keyboard: [
        [
          U.btn(toRupiah(TOPUP_PRESETS[0]), `wallet_topup_amt_${TOPUP_PRESETS[0]}`, 'success', 'duitkarung'),
          U.btn(toRupiah(TOPUP_PRESETS[1]), `wallet_topup_amt_${TOPUP_PRESETS[1]}`, 'success', 'duitkarung'),
        ],
        [
          U.btn(toRupiah(TOPUP_PRESETS[2]), `wallet_topup_amt_${TOPUP_PRESETS[2]}`, 'primary', 'duitkarung'),
          U.btn(toRupiah(TOPUP_PRESETS[3]), `wallet_topup_amt_${TOPUP_PRESETS[3]}`, 'primary', 'duitkarung'),
        ],
        [U.btn('Nominal Lain', 'wallet_topup_custom', 'primary', 'catatan')],
        [U.btnBack('menu_wallet'), U.btnHome()],
      ],
    };

    return renderScreen(ctx, html, kb);
  });

  bot.action(/^wallet_topup_amt_(\d+)$/, async (ctx) => {
    const amount = Number(ctx.match[1]);
    if (!Number.isSafeInteger(amount) || amount < 1000) {
      await ctx.answerCbQuery('Nominal top-up tidak valid (min Rp 1.000).', { show_alert: true }).catch(() => {});
      return;
    }
    return payment.handlePayment(ctx, {
      type: 'topup_wallet',
      name: 'Top-Up Saldo Wallet',
      price: amount,
      topupAmount: amount,
    });
  });

  bot.action('wallet_topup_custom', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'wallet_topup_custom'))) return;
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from?.id;
    if (!userId) return;

    userState[userId] = { step: 'WAITING_WALLET_TOPUP_CUSTOM' };
    const html =
      U.rmJudul(pe('💵'), U.mb('TOP-UP NOMINAL LAIN')) +
      U.rmCatatan('Kirim nominal top-up dalam angka (minimal Rp 1.000), contoh: <code>15000</code>.');
    const kb = {
      inline_keyboard: [[U.btn('Batal', 'menu_wallet', 'danger', 'dilarang')]],
    };
    return renderScreen(ctx, html, kb);
  });

  bot.action('wallet_history', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const userId = ctx.from?.id;
    const history = userId ? walletRepo.getHistory(userId, 10) : [];

    const rows = history.length
      ? history.map((entry) => {
          const isDebit =
            entry.type === 'debit' ||
            entry.type === 'owner_debit' ||
            String(entry.id || '').startsWith('DBT-');
          const sign = isDebit ? '-' : '+';
          const badge = isDebit ? '🔴' : '🟢';
          const noteTxt = entry.note ? ` • ${U.esc(entry.note)}` : '';
          return [
            `${badge} <b>${U.esc(entry.type)}</b><br/><i>${U.esc(formatHistoryTime(entry.at))}</i>`,
            `<b>${sign}${U.esc(toRupiah(entry.amount))}</b>${noteTxt}<br/>Saldo Akhir: <b>${U.esc(toRupiah(entry.balanceAfter))}</b>`,
          ];
        })
      : [['-', 'Belum ada riwayat mutasi saldo.']];

    const html =
      U.rmJudul(pe('📜'), U.mb('RIWAYAT MUTASI WALLET')) +
      `<table bordered striped compact><tr><th>Tipe & Waktu</th><th>Nominal & Saldo</th></tr>${rows
        .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`)
        .join('')}</table>` +
      U.rmCatatan('Menampilkan maksimal 10 mutasi terakhir.');

    const kb = {
      inline_keyboard: [
        [U.btn('Top-Up Saldo', 'wallet_topup', 'success', 'plus')],
        [U.btnBack('menu_wallet'), U.btnHome()],
      ],
    };

    return renderScreen(ctx, html, kb);
  });

  // ───────── USER REFERRAL ─────────
  bot.command('referral', async (ctx) => showReferralMenu(ctx));

  bot.action('menu_referral', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showReferralMenu(ctx);
  });

  // ───────── OWNER GROWTH HUB ─────────
  bot.action('owner_growth_menu', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showOwnerGrowthMenu(ctx);
  });

  bot.action('owner_vouchers', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showOwnerVouchersMenu(ctx);
  });

  bot.action('owner_voucher_add', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_VOUCHER_CREATE' };

    const html =
      U.rmJudul(pe('➕'), U.mb('TAMBAH VOUCHER BARU')) +
      U.rmSorot(
        'Kirim format:\n<code>KODE|percent atau fixed|NILAI|MIN_ORDER|MAX_USES|HARI_AKTIF</code>\n\n' +
          'Contoh:\n<code>HEMAT10|percent|10|10000|50|7</code>\n' +
          '<code>POTONG5K|fixed|5000|20000|0|0</code>\n\n' +
          '<i>Isi 0 pada MIN_ORDER / MAX_USES / HARI_AKTIF jika tanpa batas.</i>'
      ) +
      U.rmCatatan('Tekan Batal jika ingin membatalkan.');

    const kb = {
      inline_keyboard: [[U.btn('Batal', 'owner_vouchers', 'danger', 'dilarang')]],
    };
    return renderScreen(ctx, html, kb);
  });

  bot.action(/^owner_voucher_del_(.+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const code = ctx.match[1];
    const res = await voucherRepo.deleteVoucher(code);
    await ctx
      .answerCbQuery(res.ok ? `✅ Voucher ${res.voucher?.code || code} dihapus` : '❌ Voucher tidak ditemukan')
      .catch(() => {});
    return showOwnerVouchersMenu(ctx);
  });

  bot.action('owner_wallet_adjust', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_WALLET_ADJUST' };

    const html =
      U.rmJudul(pe('💰'), U.mb('ATUR SALDO USER')) +
      U.rmSorot(
        'Kirim format:\n<code>USER_ID +/-NOMINAL Catatan</code>\n\n' +
          'Contoh tambah saldo:\n<code>123456789 +50000 Bonus</code>\n' +
          'Contoh potong saldo:\n<code>123456789 -10000 Koreksi</code>'
      ) +
      U.rmCatatan('Tekan Batal jika ingin membatalkan.');

    const kb = {
      inline_keyboard: [[U.btn('Batal', 'owner_growth_menu', 'danger', 'dilarang')]],
    };
    return renderScreen(ctx, html, kb);
  });

  bot.action('owner_referral_setting', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showOwnerReferralMenu(ctx);
  });

  bot.action('owner_referral_toggle', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    if (settingsRepo.get('referralEnabled') === undefined) {
      settingsRepo.set('referralEnabled', true);
    }
    const nextVal = settingsRepo.toggle('referralEnabled');
    await ctx.answerCbQuery(nextVal ? '✅ Referral diaktifkan' : '🚫 Referral dimatikan').catch(() => {});
    return showOwnerReferralMenu(ctx);
  });

  bot.action('owner_referral_percent', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_REFERRAL_PERCENT' };

    const html =
      U.rmJudul(pe('💸'), U.mb('UBAH KOMISI REFERRAL (%)')) +
      U.rmCatatan('Kirim persentase komisi baru (1 - 100), contoh: <code>5</code>.');
    const kb = {
      inline_keyboard: [[U.btn('Batal', 'owner_referral_setting', 'danger', 'dilarang')]],
    };
    return renderScreen(ctx, html, kb);
  });

  bot.action('owner_referral_min', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_REFERRAL_MIN' };

    const html =
      U.rmJudul(pe('🛒'), U.mb('UBAH MINIMAL ORDER REFERRAL')) +
      U.rmCatatan('Kirim nominal minimal order dalam Rupiah (angka >= 0), contoh: <code>10000</code>.');
    const kb = {
      inline_keyboard: [[U.btn('Batal', 'owner_referral_setting', 'danger', 'dilarang')]],
    };
    return renderScreen(ctx, html, kb);
  });

  // ───────── GROWTH TEXT INPUT STEPS ─────────
  bot.on('text', async (ctx, next) => {
    const userId = ctx.from?.id;
    if (!userId) return next();

    const trimmed = String(ctx.message?.text || '').trim();
    if (trimmed.startsWith('/')) return next();
    if (liveChatState[userId]?.step === 'WAITING_MESSAGE') return next();
    if (ownerReplyState[userId]?.step === 'WAITING_REPLY') return next();

    const step = userState[userId]?.step;
    if (!step) return next();

    if (GROWTH_USER_STEPS.has(step)) {
      if (!isPrivateChat(ctx)) return next();
      if (step === 'WAITING_WALLET_TOPUP_CUSTOM') {
        return handleWalletTopupCustomText(ctx, userId, trimmed);
      }
    }

    if (GROWTH_OWNER_STEPS.has(step)) {
      if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
      if (step === 'WAITING_VOUCHER_CREATE') return handleVoucherCreateText(ctx, userId, trimmed);
      if (step === 'WAITING_WALLET_ADJUST') return handleWalletAdjustText(ctx, userId, trimmed);
      if (step === 'WAITING_REFERRAL_PERCENT') return handleReferralPercentText(ctx, userId, trimmed);
      if (step === 'WAITING_REFERRAL_MIN') return handleReferralMinText(ctx, userId, trimmed);
    }

    return next();
  });
}

export default {
  registerGrowthHandlers,
  showWalletMenu,
  showReferralMenu,
  showOwnerGrowthMenu,
  showOwnerVouchersMenu,
  showOwnerReferralMenu,
};
