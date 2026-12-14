import fs from 'node:fs';
import path from 'node:path';
import config from '../../config/index.js';
import { ROOT_DIR } from '../../storage/paths.js';
import { getBotInstance, safeReply, editMenuMessage } from '../../core/bot.js';
import { requireOwner, requirePrivateChat } from '../../core/auth.js';
import { userState } from '../../core/state.js';
import * as storeRepo from '../../storage/repositories/storeRepo.js';
import * as panelRepo from '../../storage/repositories/panelRepo.js';
import {
  checkOrderPanelStock,
  createAdminAccount,
  createPanelAccount,
  fetchPanelEggs,
  getPanelConfig,
} from '../../services/pterodactyl.js';
import {
  handlePayment,
  startPayment,
  startKipayCharge,
  sendQrisCard,
  paymentAvail,
  showScreen,
  termsHtml,
  methodHtml,
  methodKeyboard,
  newTrxRef,
  paymentConfirmCaption,
} from '../../services/payment.js';
import {
  notifAdmin,
  notifyOwnerChannelFail,
  sendTestimoniKeChannel,
  testimoniTargets,
  updateTestimoniSelesai,
} from '../../services/testimoni.js';
import { postRestokToChannel } from '../../ui/restokCard.js';
import U from '../../ui/ui15.js';
import { buildButton } from '../../ui/emoji.js';
import { escapeHtml, toRupiah } from '../../utils/format.js';

export const orderPlans = [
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

export function panelTable(title, rows) {
  const esc = (v) =>
    String(v ?? '-')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const lines = rows.map(([a, b]) => `<b>${esc(a)}</b>\n${esc(b)}`).join('\n\n');
  return `<blockquote><b>✦ ${esc(title)} ✦</b>\n\n${lines}</blockquote>`;
}

function opDraft(o) {
  return {
    trx: o.trx,
    itemName: `Panel ${o.label}`,
    nominal: o.price,
    productData: { type: 'order_panel' },
  };
}

function autoServerName(o) {
  const fallbackPrefix = config.scriptPrefix || 'bot';
  let base = String(o.username || o.firstName || fallbackPrefix)
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 14);
  if (base.length < 3) base = `${fallbackPrefix}${base}`.slice(0, 14);
  return base + Math.floor(100 + Math.random() * 900);
}

function resolveTelegram(ctx) {
  return ctx?.telegram || getBotInstance()?.telegram || null;
}

function getManualQrisPath() {
  return path.resolve(ROOT_DIR, config.manualQrisPhoto || './assets/qris-manual.jpg');
}

export async function showOrderPanelTerms(ctx, id) {
  const o = panelRepo.readOrderPanelDB().orders[id];
  if (!o) {
    return editMenuMessage(
      ctx,
      panelTable('PESANAN TIDAK DITEMUKAN', [['Info', 'Silakan buat pesanan baru.']]),
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'KEMBALI', callback_data: 'order_panel' }]] } }
    );
  }
  const kb = {
    inline_keyboard: [
      [U.btn('Setuju & Lanjut', `orderpanel_terms_${id}`, 'success', 'done')],
      [U.btn('Batalkan', `orderpanel_cancel_${id}`, 'danger', 'dilarang')],
    ],
  };
  return showScreen(ctx, termsHtml(opDraft(o)), kb);
}

/**
 * Provision an order_panel server/admin account and persist delivery status atomically.
 * @param {string} id
 * @param {string} name
 */
export async function deliverOrderPanel(id, name) {
  const db0 = panelRepo.readOrderPanelDB();
  const o0 = db0.orders[id];
  if (!o0) {
    return { ok: false, reason: 'Pesanan tidak ditemukan' };
  }

  const fail = async (reason) => {
    const cleanReason = String(reason || 'Gagal').slice(0, 300);
    await panelRepo.updateOrderPanelDB((db) => {
      if (db.orders[id]) {
        db.orders[id].status = 'creation_failed';
        db.orders[id].createError = cleanReason;
      }
      return db;
    });
    return { ok: false, reason: cleanReason };
  };

  const c = getPanelConfig(false);
  if (
    !/^https:\/\//i.test(c.domain || '') ||
    !/^ptla_/i.test(c.apikey || '') ||
    !(Number(c.locationId) > 0)
  ) {
    return fail('API panel belum diatur lengkap (domain, PLTA, location)');
  }

  const stock = await checkOrderPanelStock(false);
  if (!stock.available) return fail(stock.reason);

  const plan = orderPlans.find((p) => p.key === o0.plan);
  if (!plan) return fail('Paket panel tidak valid');

  const ram = plan.admin ? 1024 * 1024 : plan.ram || 1024 * 1024;
  const disk = plan.admin ? 1024 * 1024 : plan.disk || 1024 * 1024;
  const cpu = plan.admin ? 0 : plan.cpu || 0;
  const created = plan.admin
    ? await createAdminAccount(name)
    : await createPanelAccount(name, ram, disk, cpu);

  if (!created.success) return fail(created.msg);

  await panelRepo.updateOrderPanelDB((db) => {
    if (db.orders[id]) {
      db.orders[id].status = 'delivered';
      db.orders[id].deliveredAt = new Date().toISOString();
      db.orders[id].serverName = name;
      db.delivered[id] = true;
    }
    return db;
  });

  return { ok: true, data: created.data };
}

/**
 * Post panel delivery & transaction receipt cards to the configured testimoni channel. Never throws.
 */
export async function postPanelDeliveredToTestimoni(o, panelName) {
  try {
    const bot = getBotInstance();
    const who = o.username ? `@${o.username}` : o.firstName || o.userId;
    const targets = testimoniTargets();
    if (targets.length && bot) {
      const res = await postRestokToChannel(
        bot,
        targets,
        {
          kind: 'panel',
          botName: config.botName,
          rows: [
            ['Pembeli', String(who)],
            ['Paket', o.label],
            ['Jenis', o.plan === 'admin' ? 'Admin Panel Pterodactyl' : 'Panel Pterodactyl'],
            ['Nama Panel', panelName || o.serverName || '-'],
            ['Harga', toRupiah(o.price)],
            ['Status', 'Panel berhasil dikirim'],
          ],
        },
        config.ownerId
      );
      if (res.ok) console.log(`[SUCCESS] Kartu panel terkirim ke channel ${res.channel}`);
      else notifyOwnerChannelFail(res.error);
    }

    const full = o.firstName || o.userId;
    const testi = await sendTestimoniKeChannel(
      full,
      o.userId,
      `Panel ${o.label}`,
      o.price,
      who,
      [
        { label: 'Paket', value: o.label },
        { label: 'Jenis', value: 'Panel Pterodactyl' },
      ],
      {
        type: 'panel',
        qty: 1,
        __trx: o.trx,
        __method: o.method === 'auto' ? 'otomatis' : 'manual',
        __kode: Math.max(0, Number(o.total || 0) - Number(o.price || 0)),
        __total: Number(o.total || 0),
      }
    );
    await updateTestimoniSelesai(testi, full, o.userId, `Panel ${o.label}`, o.price);
  } catch (e) {
    console.error('[ERROR] Kartu panel/transaksi ke testimoni:', e.message);
  }
}

export async function finishOrderPanel(ctx, id, fresh) {
  let serverName = null;
  await panelRepo.updateOrderPanelDB((db) => {
    const o0 = db.orders[id];
    if (o0) {
      if (fresh || !o0.serverName) {
        o0.serverName = autoServerName(o0);
      }
      serverName = o0.serverName;
    }
    return db;
  });

  const r = await deliverOrderPanel(id, serverName);
  const o = panelRepo.readOrderPanelDB().orders[id];
  if (!o) return;

  const tg = resolveTelegram(ctx);
  const editOwner = (txt, kb) =>
    ctx
      .editMessageCaption(txt, {
        parse_mode: 'HTML',
        ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}),
      })
      .catch(() => {});
  const who = o.username ? `@${o.username}` : o.firstName || o.userId;

  if (!r.ok) {
    await editOwner(
      `<blockquote><b>⚠️ PEMBAYARAN DITERIMA, PANEL GAGAL DIBUAT</b>\n\n<b>👤 Username:</b> ${escapeHtml(who)}\n<b>📦 Paket:</b> ${escapeHtml(o.label)}\n<b>❗ Alasan:</b> ${escapeHtml(r.reason)}</blockquote>`,
      [[{ text: '🔁 Coba Buat Lagi', callback_data: `orderpanel_retry_${id}`, style: 'primary' }]]
    );
    if (tg) {
      await tg
        .sendMessage(
          o.userId,
          panelTable('PEMBAYARAN DITERIMA', [
            ['Paket', o.label],
            ['Status', 'Pembayaran diterima, panel sedang diproses admin'],
            ['Info', 'Admin akan menyelesaikan pesananmu sebentar lagi'],
          ]),
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
    return;
  }

  const d = r.data;
  if (tg) {
    await tg
      .sendMessage(
        o.userId,
        panelTable('✅ PEMBAYARAN TELAH BERHASIL', [
          ['Paket', o.label],
          ['Nama Server', serverName],
          ['Login', d.login],
          ['Username', d.username],
          ['Password', d.password],
          ['Catatan', '📝 Simpan panel sebaik mungkin. Data panel dikirim 1x dan tidak dapat diminta ulang.'],
          ['Ketentuan', 'No refund • No garansi resmi'],
        ]),
        { parse_mode: 'HTML', disable_web_page_preview: true }
      )
      .catch((e) => console.error('[ERROR] Kirim panel ke pembeli:', e.message));
  }

  await editOwner(
    `<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n<b>👤 Username:</b> ${escapeHtml(who)}\n<b>📦 Paket:</b> ${escapeHtml(o.label)}\n<b>💰 Harga:</b> ${toRupiah(o.price)}\n<b>Status:</b> Panel dibuat & dikirim ke pembeli</blockquote>`
  );
  await postPanelDeliveredToTestimoni(o, serverName);
}

/**
 * Build paginated egg selection inline keyboard (2 columns, 8 eggs per page).
 * @param {Array<{ id: number, name: string }>} eggs
 * @param {number} page
 * @param {string} prefix
 * @param {string} cancelCb
 */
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
    row.push(buildButton(`🥚 ${globalIdx + 1}. ${e1.name}`, `${prefix}${e1.id}`));

    if (pageEggs[i + 1]) {
      const e2 = pageEggs[i + 1];
      row.push(buildButton(`🥚 ${globalIdx + 2}. ${e2.name}`, `${prefix}${e2.id}`));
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

function registerEggPicker(bot, { actionPrefix, eggPrefix, stateStep, fetchType, title, productType, labelPrefix }) {
  bot.action(new RegExp(`^${actionPrefix}_(\\d+)_(\\d+)_(.+)$`), async (ctx) => {
    if (!(await requirePrivateChat(ctx, actionPrefix))) return;
    const ram = parseInt(ctx.match[1], 10);
    const price = parseInt(ctx.match[2], 10);
    const username = ctx.match[3];

    await ctx.answerCbQuery('Mengambil daftar egg...').catch(() => {});
    const eggs = await fetchPanelEggs(fetchType);

    if (!eggs || eggs.length === 0) {
      return handlePayment(
        ctx,
        price,
        `${labelPrefix} ${ram === 0 ? 'Unlimited' : `${ram / 1024}GB`}`,
        {
          type: productType,
          username,
          ram,
          price,
          eggId: null,
          dockerImage: null,
          startupCmd: null,
        }
      );
    }

    userState[ctx.from.id] = { step: stateStep, ram, price, username, eggs, page: 0 };
    const keyboard = buildEggKeyboard(eggs, 0, eggPrefix, 'back_home');
    return editMenuMessage(
      ctx,
      `<blockquote><b>${title}</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>Username :</b> <code>${escapeHtml(username)}</code>\n📊 <b>RAM :</b> ${ram === 0 ? 'Unlimited' : `${ram / 1024}GB`}\n📦 <b>Total Egg :</b> ${eggs.length} tersedia\n━━━━━━━━━━━━━━━━━━━━\n<i>Pilih egg yang ingin digunakan :</i></blockquote>`,
      { reply_markup: { inline_keyboard: keyboard } }
    );
  });

  bot.action(new RegExp(`^${eggPrefix}page_(\\d+)$`), async (ctx) => {
    const userId = ctx.from.id;
    const page = parseInt(ctx.match[1], 10);
    const state = userState[userId];
    if (!state || state.step !== stateStep) {
      return ctx.answerCbQuery('Sesi kadaluarsa.').catch(() => {});
    }
    state.page = page;
    const { username, ram, eggs } = state;
    const totalPages = Math.ceil(eggs.length / 8);
    const keyboard = buildEggKeyboard(eggs, page, eggPrefix, 'back_home');
    await ctx.answerCbQuery().catch(() => {});
    return editMenuMessage(
      ctx,
      `<blockquote><b>${title}</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>Username :</b> <code>${escapeHtml(username)}</code>\n📊 <b>RAM :</b> ${ram === 0 ? 'Unlimited' : `${ram / 1024}GB`}\n📦 <b>Total Egg :</b> ${eggs.length} tersedia  •  📄 Halaman ${page + 1}/${totalPages}\n━━━━━━━━━━━━━━━━━━━━\n<i>Pilih egg yang ingin digunakan :</i></blockquote>`,
      { reply_markup: { inline_keyboard: keyboard } }
    );
  });

  bot.action(new RegExp(`^${eggPrefix}(\\d+)$`), async (ctx) => {
    if (!(await requirePrivateChat(ctx, eggPrefix))) return;
    const userId = ctx.from.id;
    const eggId = parseInt(ctx.match[1], 10);
    if (Number.isNaN(eggId)) return;

    const state = userState[userId];
    if (!state || state.step !== stateStep) {
      return ctx.answerCbQuery('Sesi kadaluarsa, silakan ulangi.').catch(() => {});
    }

    const { ram, price, username, eggs } = state;
    const selectedEgg = eggs.find((e) => e.id === eggId);
    delete userState[userId];

    await ctx.answerCbQuery(`Egg: ${selectedEgg ? selectedEgg.name : eggId}`).catch(() => {});
    await editMenuMessage(
      ctx,
      `<blockquote><b>⏳ Memproses Pesanan...</b>\n<b>Egg:</b> ${escapeHtml(selectedEgg ? selectedEgg.name : String(eggId))}\n<b>Username:</b> ${escapeHtml(username)}\n<b>RAM:</b> ${ram === 0 ? 'Unlimited' : `${ram / 1024}GB`}</blockquote>`,
      { reply_markup: { inline_keyboard: [] } }
    );

    return handlePayment(
      ctx,
      price,
      `${labelPrefix} ${ram === 0 ? 'Unlimited' : `${ram / 1024}GB`}`,
      {
        type: productType,
        username,
        ram,
        price,
        eggId: selectedEgg ? selectedEgg.id : null,
        dockerImage: selectedEgg ? selectedEgg.docker_image : null,
        startupCmd: selectedEgg ? selectedEgg.startup : null,
      }
    );
  });
}

/**
 * Register all Order Panel, Panel, Panel Legal, Admin Panel, Egg Picker, and Owner Panel API handlers.
 * Note: imports `startPayment` from payment.js to support direct payment orchestration when needed.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerPanelHandlers(bot) {
  // Reference startPayment for callers/parity awareness
  void startPayment;

  async function orderPanelAuto(ctx, id) {
    if (!(await requirePrivateChat(ctx, 'orderpanel_auto'))) return;
    const uid = ctx.from.id;
    const o = panelRepo.readOrderPanelDB().orders[id];
    if (!o || o.userId !== String(uid) || o.status !== 'choosing_payment') {
      return ctx.answerCbQuery('Pesanan tidak valid', { show_alert: true }).catch(() => {});
    }

    await ctx.answerCbQuery().catch(() => {});
    await panelRepo.updateOrderPanelDB((db) => {
      if (db.orders[id]) {
        db.orders[id].status = 'awaiting_payment';
        db.orders[id].method = 'auto';
        db.orders[id].methodLabel = 'QRIS OTOMATIS';
      }
      return db;
    });
    await ctx.deleteMessage().catch(() => {});

    const r = await startKipayCharge(ctx, {
      nominal: o.price,
      itemName: o.label,
      trx: o.trx,
      cancelData: `orderpanel_cancel_${id}`,
      stillValid: () => {
        const x = panelRepo.readOrderPanelDB().orders[id];
        return Boolean(x && x.status === 'awaiting_payment');
      },
      onPaid: async (q) => {
        let updated = null;
        await panelRepo.updateOrderPanelDB((d2) => {
          const x = d2.orders[id];
          if (!x || x.status !== 'awaiting_payment') return d2;
          x.status = 'awaiting_panel_name';
          x.total = q.amount;
          x.paymentNotifiedAt = new Date().toISOString();
          updated = { ...x };
          return d2;
        });
        if (!updated) return;

        userState[uid] = { step: 'ORDER_PANEL_NAME', orderId: id };
        notifAdmin('bayar', [
          ['User', `${updated.firstName || '-'} (${uid})`],
          ['Username', updated.username ? `@${updated.username}` : '-'],
          ['Item', `Panel ${updated.label}`],
          ['Harga', toRupiah(updated.price)],
          ['Metode', 'QRIS OTOMATIS'],
          ['Ref', updated.trx],
        ]);
        const tg = resolveTelegram(ctx);
        if (tg) {
          await tg
            .sendMessage(
              uid,
              `<blockquote><b>✅ PEMBAYARAN DITERIMA OTOMATIS</b>\n\n📦 Paket: <b>${escapeHtml(updated.label)}</b>\n🧾 Ref: <code>${escapeHtml(updated.trx)}</code>\n\nSilakan kirim <b>nama panel</b> yang ingin digunakan (username panel). Setelah nama diterima, panel dibuat dan detail login dikirim otomatis.</blockquote>`,
              { parse_mode: 'HTML' }
            )
            .catch(() => {});
        }
      },
    });

    if (!r.ok) {
      await panelRepo.updateOrderPanelDB((d3) => {
        if (d3.orders[id]) d3.orders[id].status = 'choosing_payment';
        return d3;
      });
      if (paymentAvail().manual) {
        await safeReply(ctx, '<blockquote>⚠️ <b>QRIS otomatis sedang gangguan.</b> Dialihkan ke QRIS manual.</blockquote>', {
          parse_mode: 'HTML',
        });
        return orderPanelMethodHandler(ctx, id, 'manual');
      }
      return safeReply(
        ctx,
        '<blockquote>❌ <b>QRIS otomatis gagal dibuat.</b> Coba lagi sebentar atau hubungi owner.</blockquote>',
        { parse_mode: 'HTML' }
      );
    }
  }

  async function orderPanelMethodHandler(ctx, explicitId = null, explicitMethod = null) {
    if (!(await requirePrivateChat(ctx, 'orderpanel_method'))) return;
    const id = explicitId ?? ctx.match?.[1];
    const method = explicitMethod ?? ctx.match?.[2];
    const o = panelRepo.readOrderPanelDB().orders[id];
    if (!o || o.userId !== String(ctx.from.id) || o.status !== 'choosing_payment') {
      return ctx.answerCbQuery('Pesanan tidak valid', { show_alert: true }).catch(() => {});
    }

    await ctx.answerCbQuery().catch(() => {});
    const total = o.price + 1 + Math.floor(Math.random() * 99);
    const methodNames = { manual: 'QRIS MANUAL' };
    if (method !== 'manual') {
      return ctx.reply('Metode pembayaran tidak tersedia.');
    }

    const manualPath = getManualQrisPath();
    if (!fs.existsSync(manualPath)) {
      return ctx.reply('QRIS manual tidak ditemukan. Periksa file QRIS di assets.');
    }

    await panelRepo.updateOrderPanelDB((db) => {
      if (db.orders[id]) {
        db.orders[id].method = method;
        db.orders[id].methodLabel = methodNames[method];
        db.orders[id].total = total;
        db.orders[id].status = 'awaiting_payment';
        db.orders[id].paymentId = '';
      }
      return db;
    });

    userState[ctx.from.id] = { step: 'ORDER_PANEL_PROOF', orderId: id };
    try {
      await ctx.deleteMessage().catch(() => {});
      await sendQrisCard(ctx, {
        itemName: o.label,
        nominal: o.price,
        kode: total - o.price,
        total,
        mode: 'manual',
        keyboard: {
          inline_keyboard: [[U.btn('Batalkan', `orderpanel_cancel_${id}`, 'danger', 'dilarang')]],
        },
      });
    } catch (e) {
      console.error('Gagal mengirim tagihan order panel:', e.message);
    }
  }

  // ───────── ORDER PANEL FLOW ─────────

  bot.action('order_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'order_panel'))) return;
    await ctx.answerCbQuery().catch(() => {});
    const stock = await checkOrderPanelStock(false);
    const rows = stock.available
      ? orderPlans.map((p) => [
          {
            text: `${p.label} • ${toRupiah(p.price)}`,
            callback_data: `orderpanel_pick_${p.key}`,
            style: 'primary',
          },
        ])
      : [];
    rows.push([{ text: '❌ CANCEL', callback_data: 'back_home', style: 'danger' }]);
    const details = [
      ['Stok', stock.available ? `TERSEDIA • ${stock.free} allocation kosong` : 'RESTOCK • belum tersedia'],
      ['Keterangan', stock.available ? 'Paket dapat dipesan sekarang' : stock.reason],
      ['Paket RAM', '1 GB sampai 10 GB • Rp500'],
      ['Unlimited', 'Rp1.000'],
      ['Admin Panel', 'Rp2.000'],
      ['Pembayaran', 'QRIS • verifikasi manual admin'],
      ['Pengiriman', 'Kredensial panel dikirim satu kali'],
    ];
    return editMenuMessage(ctx, panelTable('PILIH RAM PANEL SESUAI KEBUTUHAN ANDA', details), {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
  });

  bot.action(/^orderpanel_pick_(ram\d+|unli|admin)$/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'orderpanel_pick'))) return;
    const plan = orderPlans.find((p) => p.key === ctx.match[1]);
    if (!plan) {
      return ctx.answerCbQuery('Paket tidak ditemukan', { show_alert: true }).catch(() => {});
    }

    const stock = await checkOrderPanelStock(false);
    if (!stock.available) {
      await ctx.answerCbQuery('RESTOCK: stok panel belum tersedia', { show_alert: true }).catch(() => {});
      return editMenuMessage(
        ctx,
        panelTable('📦 PANEL RESTOCK', [
          ['Status', 'RESTOCK'],
          ['Keterangan', stock.reason],
          ['Informasi', 'Silakan cek kembali nanti'],
        ]),
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: '🔄 CEK STOK LAGI', callback_data: 'order_panel' }],
              [{ text: 'KEMBALI', callback_data: 'back_home' }],
            ],
          },
        }
      );
    }

    await ctx.answerCbQuery().catch(() => {});
    const id = `RP${Date.now()}${ctx.from.id}`;
    await panelRepo.updateOrderPanelDB((db) => {
      db.orders[id] = {
        id,
        userId: String(ctx.from.id),
        username: ctx.from.username || '',
        firstName: ctx.from.first_name || '',
        plan: plan.key,
        label: plan.label,
        price: plan.price,
        status: 'choosing_payment',
        trx: newTrxRef(),
        createdAt: new Date().toISOString(),
      };
      return db;
    });

    return showOrderPanelTerms(ctx, id);
  });

  bot.action(/^orderpanel_terms_(.+)$/, async (ctx) => {
    const id = ctx.match[1];
    const o = panelRepo.readOrderPanelDB().orders[id];
    if (!o || o.userId !== String(ctx.from.id) || o.status !== 'choosing_payment') {
      return ctx.answerCbQuery('Pesanan tidak valid', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    const av = paymentAvail();
    if (!av.manual && !av.auto) {
      return showScreen(ctx, '<blockquote>❌ <b>Metode pembayaran belum tersedia.</b> Hubungi owner.</blockquote>', {
        inline_keyboard: [[U.btnHome()]],
      });
    }
    if (av.manual && !av.auto) {
      return orderPanelMethodHandler(ctx, id, 'manual');
    }
    if (av.auto && !av.manual) {
      return orderPanelAuto(ctx, id);
    }
    const kb = methodKeyboard(av, `orderpanel_cancel_${id}`);
    kb.inline_keyboard.forEach((row) =>
      row.forEach((b) => {
        if (b.callback_data === 'trx_pay_auto') b.callback_data = `orderpanel_auto_${id}`;
        if (b.callback_data === 'trx_pay_manual') b.callback_data = `orderpanel_method_${id}_manual`;
      })
    );
    return showScreen(ctx, methodHtml(opDraft(o), av), kb);
  });

  bot.action(/^orderpanel_auto_(.+)$/, (ctx) => orderPanelAuto(ctx, ctx.match[1]));
  bot.action(/^orderpanel_method_(.+)_(manual)$/, (ctx) => orderPanelMethodHandler(ctx));

  bot.action(/^orderpanel_cancel_(.+)$/, async (ctx) => {
    const id = ctx.match[1];
    let allowed = false;
    await panelRepo.updateOrderPanelDB((db) => {
      const o = db.orders[id];
      if (
        o &&
        o.userId === String(ctx.from.id) &&
        ['awaiting_payment', 'choosing_payment'].includes(o.status)
      ) {
        o.status = 'cancelled';
        allowed = true;
      }
      return db;
    });

    if (!allowed) {
      return ctx
        .answerCbQuery('Pesanan yang sudah dikonfirmasi tidak dapat dibatalkan dari tombol ini', { show_alert: true })
        .catch(() => {});
    }

    delete userState[ctx.from.id];
    await ctx.answerCbQuery('Pesanan dibatalkan').catch(() => {});
    return editMenuMessage(
      ctx,
      panelTable('PESANAN DIBATALKAN', [
        ['Status', 'Cancelled'],
        ['Info', 'Silakan buat pesanan baru jika diperlukan'],
      ]),
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: 'KEMBALI', callback_data: 'order_panel' }]] },
      }
    );
  });

  bot.action(/^orderpanel_paid_(.+)$/, async (ctx) => {
    const id = ctx.match[1];
    const o = panelRepo.readOrderPanelDB().orders[id];
    if (!o || o.userId !== String(ctx.from.id) || o.status !== 'awaiting_payment') {
      return ctx.answerCbQuery('Pesanan tidak valid', { show_alert: true }).catch(() => {});
    }
    if (!o.proofPhotoId) {
      return ctx
        .answerCbQuery('Kirim foto bukti transfer dulu, baru tekan SUDAH TRANSFER', { show_alert: true })
        .catch(() => {});
    }

    const uname = o.username ? `@${o.username}` : o.firstName || '-';
    const tg = resolveTelegram(ctx);
    try {
      await tg.sendPhoto(config.ownerId, o.proofPhotoId, {
        caption: paymentConfirmCaption({
          username: uname,
          harga: o.total || o.price,
          produkId: `PANEL-${String(o.plan).toUpperCase()}`,
          ts: Date.now(),
        }),
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Terima & Kirim Produk', callback_data: `orderpanel_approve_${id}`, style: 'success' },
              { text: '❌ Batalkan Transferan', callback_data: `orderpanel_reject_${id}`, style: 'danger' },
            ],
          ],
        },
      });
    } catch (e) {
      console.error('[ERROR] Kirim bukti ke admin gagal:', e.message);
      return ctx.answerCbQuery('Gagal mengirim bukti ke admin, coba lagi', { show_alert: true }).catch(() => {});
    }

    await panelRepo.updateOrderPanelDB((db) => {
      if (db.orders[id]) {
        db.orders[id].status = 'waiting_admin';
        db.orders[id].paymentNotifiedAt = new Date().toISOString();
      }
      return db;
    });
    delete userState[ctx.from.id];
    await ctx.answerCbQuery('Bukti transfer dikirim ke admin').catch(() => {});
    return editMenuMessage(
      ctx,
      panelTable('PEMBAYARAN MENUNGGU VERIFIKASI', [
        ['Paket', o.label],
        ['Total', toRupiah(o.total || o.price)],
        ['Status', 'Bukti transfer sudah dikirim ke admin'],
        ['Berikutnya', 'Panel dikirim otomatis setelah admin menerima pembayaran'],
      ]),
      { parse_mode: 'HTML' }
    );
  });

  bot.action(/^orderpanel_approve_(.+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, 'Khusus owner'))) return;
    const id = ctx.match[1];
    let approvedOrder = null;

    await panelRepo.updateOrderPanelDB((db) => {
      const o = db.orders[id];
      if (o && o.status === 'waiting_admin') {
        o.status = 'awaiting_panel_name';
        approvedOrder = { ...o };
      }
      return db;
    });

    if (!approvedOrder) {
      return ctx.answerCbQuery('Status pesanan berubah', { show_alert: true }).catch(() => {});
    }

    userState[approvedOrder.userId] = { step: 'ORDER_PANEL_NAME', orderId: id };
    await ctx.answerCbQuery('Pembayaran diterima').catch(() => {});
    const tg = resolveTelegram(ctx);
    if (tg) {
      await tg
        .sendMessage(
          approvedOrder.userId,
          `<blockquote><b>✅ PEMBAYARAN DIKONFIRMASI</b>\n\n📦 Paket: <b>${escapeHtml(approvedOrder.label)}</b>\n\nSilakan kirim <b>nama panel</b> yang ingin digunakan (username panel). Setelah nama diterima, panel akan dibuat dan detail login dikirim otomatis.</blockquote>`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
    const who = approvedOrder.username ? `@${approvedOrder.username}` : approvedOrder.firstName;
    return ctx
      .editMessageCaption(
        `<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n<b>👤 Username:</b> ${escapeHtml(who)}\n<b>📦 Paket:</b> ${escapeHtml(approvedOrder.label)}\n<b>Status:</b> Menunggu nama panel dari pembeli</blockquote>`,
        { parse_mode: 'HTML' }
      )
      .catch(() => {});
  });

  bot.action(/^orderpanel_retry_(.+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, 'Khusus owner'))) return;
    const id = ctx.match[1];
    let retryOrder = null;

    await panelRepo.updateOrderPanelDB((db) => {
      const o = db.orders[id];
      if (o && o.status === 'creation_failed') {
        o.status = 'awaiting_panel_name';
        retryOrder = { ...o };
      }
      return db;
    });

    if (!retryOrder) {
      return ctx.answerCbQuery('Status pesanan berubah', { show_alert: true }).catch(() => {});
    }

    userState[retryOrder.userId] = { step: 'ORDER_PANEL_NAME', orderId: id };
    await ctx.answerCbQuery('Menunggu nama panel').catch(() => {});
    const tg = resolveTelegram(ctx);
    if (tg) {
      await tg
        .sendMessage(
          retryOrder.userId,
          `<blockquote><b>Silakan kirim nama panel</b> untuk melanjutkan pembuatan paket ${escapeHtml(retryOrder.label)}.</blockquote>`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
    return ctx
      .editMessageCaption(
        `<blockquote><b>MENUNGGU NAMA PANEL</b>\n\n<b>📦 Paket:</b> ${escapeHtml(retryOrder.label)}</blockquote>`,
        { parse_mode: 'HTML' }
      )
      .catch(() => {});
  });

  bot.action(/^orderpanel_reject_(.+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, 'Khusus owner'))) return;
    const id = ctx.match[1];
    let rejectedOrder = null;

    await panelRepo.updateOrderPanelDB((db) => {
      const o = db.orders[id];
      if (o && o.status === 'waiting_admin') {
        o.status = 'rejected';
        rejectedOrder = { ...o };
      }
      return db;
    });

    if (!rejectedOrder) {
      return ctx.answerCbQuery('Status pesanan berubah', { show_alert: true }).catch(() => {});
    }

    const tg = resolveTelegram(ctx);
    if (tg) {
      await tg
        .sendMessage(
          rejectedOrder.userId,
          panelTable('TRANSFERAN DIBATALKAN', [
            ['Order', rejectedOrder.id],
            ['Status', 'Dibatalkan admin / transferan belum ditemukan'],
            ['Tindakan', 'Hubungi owner jika pembayaran sudah dilakukan'],
          ]),
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
    await ctx.answerCbQuery('Transferan dibatalkan').catch(() => {});
    return ctx
      .editMessageCaption(
        `<blockquote><b>❌ TRANSFERAN DIBATALKAN</b>\n\n<b>📦 Paket:</b> ${escapeHtml(rejectedOrder.label)}\n<b>Order:</b> ${escapeHtml(rejectedOrder.id)}</blockquote>`,
        { parse_mode: 'HTML' }
      )
      .catch(() => {});
  });

  // ───────── PANEL, PANEL LEGAL & ADMIN PANEL MENUS ─────────

  bot.action('menu_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'menu_panel'))) return;
    const db = storeRepo.readDb();
    if (!db.isPanelOpen) {
      return editMenuMessage(
        ctx,
        '<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'back_home', style: 'danger', icon_custom_emoji_id: '5352759161945867747' }],
            ],
          },
        }
      );
    }

    userState[ctx.from.id] = { step: 'WAITING_USERNAME_PANEL' };
    return editMenuMessage(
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
      return editMenuMessage(
        ctx,
        '<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'back_home', style: 'danger', icon_custom_emoji_id: '5352759161945867747' }],
            ],
          },
        }
      );
    }

    userState[ctx.from.id] = { step: 'WAITING_USERNAME_PANEL_LEGAL' };
    return editMenuMessage(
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

  bot.action('buy_admin_panel', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buy_admin_panel'))) return;
    const db = storeRepo.readDb();
    if (!db.isPanelOpen) {
      return editMenuMessage(
        ctx,
        '<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'back_home', style: 'danger', icon_custom_emoji_id: '5352759161945867747' }],
            ],
          },
        }
      );
    }

    userState[ctx.from.id] = { step: 'WAITING_USERNAME_ADMIN_PANEL' };
    return editMenuMessage(
      ctx,
      `<b>🛠️ 𝗕𝗘𝗟𝗜 𝗔𝗗𝗠𝗜𝗡 𝗣𝗔𝗡𝗘𝗟</b>\n\n` +
        `Harga: <b>${toRupiah(config.hargaAdminPanel)}</b>\n` +
        `Benefit: Akun Root Admin (Full Akses)\n\n` +
        `<i>Silahkan Kirim Username Untuk Akun Admin Kamu (Min 5 Huruf)...</i>`,
      {
        reply_markup: {
          inline_keyboard: [[{ text: '❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿', callback_data: 'shop_menu', style: 'primary' }]],
        },
      }
    );
  });

  // ───────── EGG PICKER (PANEL & PANEL LEGAL) ─────────

  registerEggPicker(bot, {
    actionPrefix: 'pay_panellegal',
    eggPrefix: 'egg_panellegal_',
    stateStep: 'WAITING_EGG_PANEL_LEGAL',
    fetchType: 'legal',
    title: '🪺 PILIH EGG — PANEL LEGAL',
    productType: 'panel_legal',
    labelPrefix: 'Panel Legal',
  });

  registerEggPicker(bot, {
    actionPrefix: 'pay_panel',
    eggPrefix: 'egg_panel_',
    stateStep: 'WAITING_EGG_PANEL',
    fetchType: 'biasa',
    title: '🪺 PILIH EGG — PANEL',
    productType: 'panel',
    labelPrefix: 'Panel',
  });

  bot.action('noop', (ctx) => ctx.answerCbQuery().catch(() => {}));

  // ───────── OWNER PANEL API SETUP ─────────

  bot.action('owner_panel_api', async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'PANEL_API_DOMAIN' };
    return editMenuMessage(
      ctx,
      panelTable('ADD API KEY PANEL', [
        ['Tahap 1', 'Kirim domain panel aktif (https://...)'],
        ['Tahap 2', 'Kirim PLTA'],
        ['Tahap 3', 'Kirim PLTC'],
        ['Keamanan', 'Data disimpan di database/panel_api.json'],
        ['Cancel', 'Tombol Cancel tersedia di setiap tahap'],
      ]),
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ CANCEL', callback_data: 'panel_api_cancel', style: 'danger' }]],
        },
      }
    );
  });

  bot.action('panel_api_cancel', async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    delete userState[ctx.from.id];
    await ctx.answerCbQuery('Pengaturan dibatalkan').catch(() => {});
    return editMenuMessage(
      ctx,
      panelTable('ADD API KEY DIBATALKAN', [['Status', 'Tidak ada perubahan yang disimpan']]),
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: 'KEMBALI', callback_data: 'owner_layanan' }]] },
      }
    );
  });
}

export default registerPanelHandlers;
