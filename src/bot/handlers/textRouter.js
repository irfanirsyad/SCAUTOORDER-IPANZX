import axios from 'axios';
import config, { setDoApiKeys } from '../../config/index.js';
import { safeReply, editStoredMessage } from '../../core/bot.js';
import { isOwner, isPrivateChat } from '../../core/auth.js';
import { userState, liveChatState, ownerReplyState } from '../../core/state.js';
import { toRupiah, escapeHtml, maskNumber } from '../../utils/format.js';
import { sendToOwner, forwardReplyToUser } from './livechat.js';
import { NOKTEL_CATS, NOKOSM_CATS, getRoles } from '../../services/delivery.js';
import { handlePayment, paymentAvail, applyVoucherToDraft } from '../../services/payment.js';
import { getDropletInfoByKey } from '../../services/digitalOcean.js';
import {
  discoverBotEgg,
  resetBotEggCheck,
  createPanelAccount,
  createPanelLegalAccount,
  createAdminAccount,
  checkOrderPanelStock,
} from '../../services/pterodactyl.js';
import {
  sendTestimoniKeChannel,
  updateTestimoniSelesai,
  testimoniTargets,
  notifyOwnerChannelFail,
  notifRestok,
  priceRange,
} from '../../services/testimoni.js';
import * as kipay from '../../services/kipay.js';
import * as doKeysRepo from '../../storage/repositories/doKeysRepo.js';
import * as gamesRepo from '../../storage/repositories/gamesRepo.js';
import { noktelRepo, nokosmRepo } from '../../storage/repositories/nokosRepo.js';
import * as panelRepo from '../../storage/repositories/panelRepo.js';
import * as settingsRepo from '../../storage/repositories/settingsRepo.js';
import * as storeRepo from '../../storage/repositories/storeRepo.js';
import { loadUsers } from '../../storage/repositories/usersRepo.js';
import * as voucherRepo from '../../storage/repositories/voucherRepo.js';
import * as walletRepo from '../../storage/repositories/walletRepo.js';
import { postRestokToChannel } from '../../ui/restokCard.js';
import { premiumEmoji } from '../../ui/emoji.js';
import U from '../../ui/ui15.js';

const MENU_BUTTON_LABELS = new Set([
  '📁  𝗦𝗰𝗿𝗶𝗽𝘁',
  '📱  𝗔𝗽𝗽𝘀',
  '📡  𝗣𝗮𝗻𝗲𝗹',
  '🛠  𝗧𝗼𝗼𝗹𝘀',
  '🌸  𝗢𝘄𝗻𝗲𝗿',
]);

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

const NOKOS_CONFIG = Object.freeze({
  noktel: {
    repo: noktelRepo,
    cats: NOKTEL_CATS,
    notifNamePrefix: 'NOKTEL',
    otpTitle: '🔐 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣 𝗧𝗘𝗟𝗘𝗚𝗥𝗔𝗠',
    otpBodyHint: 'Masukkan kode ini di Telegram. Kalau salah/expired, minta lagi.',
    doneCbPrefix: 'noktel_done_',
    reqCbPrefix: 'noktel_req_',
    backCb: 'owner_noktel',
  },
  nokosm: {
    repo: nokosmRepo,
    cats: NOKOSM_CATS,
    notifNamePrefix: 'NOKOS',
    otpTitle: '🔐 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣',
    otpBodyHint: 'Masukkan kode ini di aplikasi. Kalau salah/expired, minta lagi.',
    doneCbPrefix: 'nokosm_done_',
    reqCbPrefix: 'nokosm_req_',
    backCb: 'owner_nokosm',
  },
});

const escCP = (x) => String(x == null ? '' : x).replace(/[&<>]/g, '');
const isHttpUrl = (u) => /^https?:\/\/\S+$/i.test(String(u || '').trim());

function panelTable(title, rows) {
  const lines = rows
    .map(([a, b]) => `<b>${escapeHtml(a)}</b>\n${escapeHtml(b)}`)
    .join('\n\n');
  return `<blockquote><b>✦ ${escapeHtml(title)} ✦</b>\n\n${lines}</blockquote>`;
}

function isNokosAdmin(userId) {
  if (isOwner(userId)) return true;
  return Array.isArray(config.adminIds) && config.adminIds.map(String).includes(String(userId));
}

function parseNokosLines(text, cat) {
  const out = [];
  const errs = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|').map((x) => x.trim());
    if (parts.length < 2) {
      errs.push(`Format salah: "${line}"`);
      continue;
    }
    let num = parts[0].replace(/[\s\-().]/g, '');
    if (!/^\+?\d{8,15}$/.test(num)) {
      errs.push(`Nomor tidak valid: "${parts[0]}"`);
      continue;
    }
    if (num.startsWith('0')) num = `62${num.slice(1)}`;
    if (!num.startsWith('+')) num = `+${num}`;
    const price = Number(parts[1].replace(/[^\d]/g, ''));
    if (!Number.isSafeInteger(price) || price < 1) {
      errs.push(`Harga tidak valid: "${parts[1]}"`);
      continue;
    }
    const desc = parts.slice(2).join('|').trim();
    out.push({ number: num, price, desc: desc === '-' ? '' : desc, cat });
  }
  return { items: out, errs };
}

function parseRoleLines(text) {
  const roles = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|');
    if (parts.length < 2) {
      return {
        error: `Format salah di baris: "${line}"\nPakai Nama|Harga, contoh: Reseller|5000`,
      };
    }
    const name = parts[0].trim();
    const price = Number(parts.slice(1).join('').replace(/[^\d]/g, ''));
    if (name.length < 1 || name.length > 40) {
      return { error: `Nama role "${name}" harus 1–40 karakter.` };
    }
    if (!Number.isSafeInteger(price) || price < 1) {
      return { error: `Harga role "${name}" tidak valid.` };
    }
    roles.push({ name, price });
  }
  if (!roles.length) return { error: 'Daftar role kosong.' };
  return { roles };
}

function buildPaymentMenuView() {
  const av = paymentAvail();
  const key = kipay.cfg().key;
  const manualOn = settingsRepo.get('qrisManual') !== false;
  const autoOn = settingsRepo.get('qrisAuto') !== false;

  const html =
    U.rmJudul(U.ce('Qris'), U.mb('SETTING PAYMENT')) +
    U.rmTabel([
      [
        `${U.ce('Qris')} QRIS Manual`,
        manualOn
          ? av.manual
            ? `${U.ce('online')} Aktif`
            : `${U.ce('offline')} Aktif, tapi foto QRIS tidak ada`
          : `${U.ce('offline')} Dimatikan`,
      ],
      [
        `${U.ce('lightning')} QRIS Otomatis (KiPay)`,
        autoOn
          ? av.auto
            ? `${U.ce('online')} Aktif`
            : `${U.ce('offline')} Aktif, tapi apikey kosong`
          : `${U.ce('offline')} Dimatikan`,
      ],
      [
        `${U.ce('password')} Apikey KiPay`,
        key
          ? `<code>${U.esc(key.slice(0, 8))}…${U.esc(key.slice(-4))}</code>`
          : `${U.ce('offline')} Belum diisi`,
      ],
    ]) +
    U.rmLipat(
      `${U.ce('catatan')} <b>Cara kerja</b>`,
      'Pembeli memilih sendiri: <b>QRIS Manual</b> (kirim bukti, owner menekan Terima) atau <b>QRIS Otomatis</b> (KiPay, dicek otomatis & produk langsung terkirim).\nKalau hanya satu metode aktif, pembeli langsung diarahkan ke metode itu.\nGunakan apikey project <b>production</b> KiPay (apikey sandbox tidak mendeteksi pembayaran nyata).'
    ) +
    U.rmCatatan('Perubahan langsung berlaku.');

  const kb = {
    inline_keyboard: [
      [
        U.btn(
          `${manualOn ? '✓ ' : ''}QRIS Manual`,
          'toggle_qris_manual',
          manualOn ? 'success' : 'danger',
          'Qris'
        ),
        U.btn(
          `${autoOn ? '✓ ' : ''}QRIS Otomatis`,
          'toggle_qris_auto',
          autoOn ? 'success' : 'danger',
          'lightning'
        ),
      ],
      [
        U.btn('Isi Apikey KiPay', 'set_kipay_key', 'primary', 'password'),
        U.btn('Tes Buat QRIS', 'kipay_test', 'primary', 'refresh'),
      ],
      [U.btn('Simulasi Sandbox', 'kipay_sim_prompt', 'primary', 'lightning')],
      [U.btnBack('menu_setting', 'Kembali')],
    ],
  };

  return { html, kb };
}

// ─── Sub-handler: Order Panel Delivery & API Setup ──────────────────────────

async function deliverOrderPanel(id, name) {
  const db = panelRepo.readOrderPanelDB();
  const o = db.orders[id];
  const fail = (reason) => {
    if (o) {
      o.status = 'creation_failed';
      o.createError = String(reason || 'Gagal').slice(0, 300);
      panelRepo.saveOrderPanelDB(db);
    }
    return { ok: false, reason: String(reason || 'Gagal').slice(0, 300) };
  };

  if (!o) return fail('Pesanan panel tidak ditemukan');

  const c = config.panel || {};
  if (!/^https:\/\//i.test(c.domain || '') || !/^ptla_/i.test(c.apikey || '') || !(Number(c.locationId) > 0)) {
    return fail('API panel belum diatur lengkap (domain, PLTA, location)');
  }

  const stock = await checkOrderPanelStock(false);
  if (!stock.available) return fail(stock.reason);

  const plan = ORDER_PLANS.find((p) => p.key === o.plan) || {
    ram: 1024 * 1024,
    disk: 1024 * 1024,
    cpu: 0,
    admin: false,
  };
  const ram = plan.admin ? 1024 * 1024 : (plan.ram ?? 1024 * 1024);
  const disk = plan.admin ? 1024 * 1024 : (plan.disk ?? 1024 * 1024);
  const cpu = plan.admin ? 0 : (plan.cpu ?? 0);

  const created = plan.admin
    ? await createAdminAccount(name, false)
    : await createPanelAccount(name, ram, disk, cpu);
  if (!created.success) return fail(created.msg);

  o.status = 'delivered';
  o.deliveredAt = new Date().toISOString();
  o.serverName = name;
  db.delivered[o.id] = true;
  panelRepo.saveOrderPanelDB(db);

  return { ok: true, data: created.data };
}

async function postPanelDeliveredToTestimoni(bot, o, panelName) {
  try {
    const who = o.username ? `@${o.username}` : o.firstName || o.userId;
    const targets = testimoniTargets();
    if (targets.length) {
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
      if (res.ok) {
        console.log(`[SUCCESS] Kartu panel terkirim ke channel ${res.channel}`);
      } else {
        notifyOwnerChannelFail(res.error, bot);
      }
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
    await updateTestimoniSelesai(testi, full, o.userId, `Panel ${o.label}`, o.price, { bot });
  } catch (err) {
    console.error('[ERROR] Kartu panel/transaksi ke testimoni:', err?.message || err);
  }
}

async function handleOrderPanelName(bot, ctx, userId, st, val) {
  const odb = panelRepo.readOrderPanelDB();
  const ord = odb.orders[st.orderId];
  if (!ord || ord.userId !== String(userId) || ord.status !== 'awaiting_panel_name') {
    delete userState[userId];
    return safeReply(ctx, 'Pesanan panel tidak ditemukan.', { parse_mode: 'HTML' });
  }
  if (!/^[A-Za-z0-9_-]{3,20}$/.test(val)) {
    return safeReply(
      ctx,
      'Nama panel harus 3-20 karakter, hanya huruf, angka, _ atau - . Silakan kirim ulang.',
      { parse_mode: 'HTML' }
    );
  }

  ord.serverName = val;
  ord.status = 'creating';
  panelRepo.saveOrderPanelDB(odb);
  delete userState[userId];

  const result = await deliverOrderPanel(ord.id, val);
  const freshDb = panelRepo.readOrderPanelDB();
  const latest = freshDb.orders[ord.id];
  if (!result.ok) {
    if (latest) {
      latest.status = 'creation_failed';
      latest.createError = result.reason;
      panelRepo.saveOrderPanelDB(freshDb);
    }
    return safeReply(
      ctx,
      panelTable('PANEL GAGAL DIBUAT', [
        ['Alasan', result.reason],
        ['Info', 'Admin akan menindaklanjuti pesanan ini'],
      ]),
      { parse_mode: 'HTML' }
    );
  }

  const d = result.data;
  await safeReply(
    ctx,
    panelTable('✅ PEMBAYARAN TELAH BERHASIL', [
      ['Paket', latest.label],
      ['Nama Panel', val],
      ['Login', d.login],
      ['Username', d.username],
      ['Password', d.password],
      ['Catatan', 'Simpan data login ini dengan baik.'],
      ['Ketentuan', 'No refund • No garansi resmi'],
    ]),
    { parse_mode: 'HTML' }
  );

  await bot.telegram
    .sendMessage(
      config.ownerId,
      panelTable('ORDER PANEL SELESAI', [
        ['Pembeli', latest.username ? `@${latest.username}` : latest.firstName],
        ['Paket', latest.label],
        ['Nama Panel', val],
        ['Status', 'Panel berhasil dibuat dan dikirim'],
      ]),
      { parse_mode: 'HTML' }
    )
    .catch(() => {});

  await postPanelDeliveredToTestimoni(bot, latest, val);
  return undefined;
}

async function handlePanelApiSetup(ctx, userId, st, val) {
  const cancelKb = { inline_keyboard: [[{ text: '❌ CANCEL', callback_data: 'panel_api_cancel' }]] };

  if (st.step === 'PANEL_API_DOMAIN') {
    if (!/^https:\/\//i.test(val)) {
      return safeReply(
        ctx,
        panelTable('DOMAIN TIDAK VALID', [['Format', 'Gunakan https://domain-panel']]),
        { parse_mode: 'HTML', reply_markup: cancelKb }
      );
    }
    st.domain = val.replace(/\/+$/, '');
    st.step = 'PANEL_API_PLTA';
    return safeReply(
      ctx,
      panelTable('ADD API KEY PANEL', [
        ['Tahap 2', 'Kirim Application API Key (PLTA)'],
        ['Domain', st.domain],
      ]),
      { parse_mode: 'HTML', reply_markup: cancelKb }
    );
  }

  if (st.step === 'PANEL_API_PLTA') {
    if (!/^ptla_[A-Za-z0-9]+/.test(val)) {
      return safeReply(
        ctx,
        panelTable('PLTA TIDAK VALID', [['Format', 'Application API Key harus diawali ptla_']]),
        { parse_mode: 'HTML', reply_markup: cancelKb }
      );
    }
    st.apikey = val;
    st.step = 'PANEL_API_PLTC';
    return safeReply(
      ctx,
      panelTable('ADD API KEY PANEL', [
        ['Tahap 3', 'Kirim Client API Key (PLTC)'],
        ['Domain', 'Tersimpan sementara'],
        ['PLTA', 'Diterima'],
      ]),
      { parse_mode: 'HTML', reply_markup: cancelKb }
    );
  }

  if (st.step === 'PANEL_API_PLTC') {
    if (!/^ptlc_[A-Za-z0-9]+/.test(val)) {
      return safeReply(
        ctx,
        panelTable('PLTC TIDAK VALID', [['Format', 'Client API Key harus diawali ptlc_']]),
        { parse_mode: 'HTML', reply_markup: cancelKb }
      );
    }

    const headers = { Authorization: `Bearer ${st.apikey}`, Accept: 'application/json' };
    try {
      const locations = await axios.get(`${st.domain}/api/application/locations`, {
        headers,
        timeout: 15000,
      });
      const best = await discoverBotEgg(st.domain, st.apikey);
      if (!best) throw new Error('Egg BOT (Node.js) tidak ditemukan di panel');

      const { nest, egg } = best;
      resetBotEggCheck();

      const loc = locations.data?.data?.[0]?.attributes;
      if (!loc) throw new Error('Location tidak ditemukan');

      const save = {
        domain: st.domain,
        apikey: st.apikey,
        clientKey: val,
        nestId: nest.id,
        eggId: egg.id,
        locationId: loc.id,
        startup: egg.startup || 'npm start',
        image: egg.docker_image || 'ghcr.io/parkervcp/yolks:nodejs_24',
      };

      panelRepo.savePanelApi(save);
      Object.assign(config.panel, save);
      delete userState[userId];

      return safeReply(
        ctx,
        panelTable('API PANEL BERHASIL DISIMPAN', [
          ['Domain', save.domain],
          ['Nest', `${nest.name} (#${nest.id})`],
          ['Egg', `${egg.name} (#${egg.id})`],
          ['Location', `${loc.short || loc.long} (#${loc.id})`],
          ['PLTC', 'Tersimpan'],
          ['Status', 'Validasi API berhasil'],
        ]),
        {
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [[{ text: 'KEMBALI KE OWNER', callback_data: 'menu_owner' }]] },
        }
      );
    } catch (e) {
      return safeReply(
        ctx,
        panelTable('VALIDASI PANEL GAGAL', [
          ['Alasan', e.response?.data?.errors?.[0]?.detail || e.message],
          ['Tindakan', 'Periksa domain, PLTA, PLTC, dan akses Application API'],
        ]),
        { parse_mode: 'HTML', reply_markup: cancelKb }
      );
    }
  }

  return undefined;
}

// ─── Sub-handler: Deduplicated Nokos (NOKTEL & NOKOSM) ──────────────────────

async function handleNokosText(bot, ctx, userId, state, text, meta) {
  const step = String(state.step || '');

  if (step.endsWith('_ADD') && isOwner(userId)) {
    const { items, errs } = parseNokosLines(text, state.cat);
    if (!items.length) {
      await safeReply(
        ctx,
        `❌ ${errs.join('\n') || 'Tidak ada data.'}\n\nCoba kirim lagi dengan format nomor|harga|deskripsi`
      );
      return true;
    }

    let added = 0;
    let dup = 0;
    const addedItems = [];
    let categoryStock = 0;

    await meta.repo.update((list) => {
      for (const x of items) {
        if (list.some((y) => y.number === x.number && y.status !== 'sold')) {
          dup += 1;
          continue;
        }
        const entry = {
          id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          cat: x.cat,
          number: x.number,
          price: x.price,
          desc: x.desc,
          status: 'available',
          createdAt: Date.now(),
        };
        list.push(entry);
        addedItems.push(entry);
        added += 1;
      }
      categoryStock = list.filter((x) => x.cat === state.cat && x.status === 'available').length;
      return list;
    });

    const c = meta.cats[state.cat] || { icon: '📱', label: String(state.cat || '-') };
    if (added > 0) {
      notifRestok(
        'restok',
        [
          ['Nama Produk', `${meta.notifNamePrefix} - ${c.label}`],
          ['Jumlah Ditambah', `${added} nomor`],
          ['Harga', priceRange(addedItems)],
          [
            'Nomor',
            addedItems.slice(0, 5).map((x) => maskNumber(x.number)).join(', ') +
              (added > 5 ? ` +${added - 5} lagi` : ''),
          ],
          ['Stok Kategori', `${categoryStock} nomor`],
        ],
        bot
      );
    }

    await safeReply(
      ctx,
      `<blockquote><b>✅ NOMOR DITAMBAHKAN</b>\n📨 Kirim nomor berikutnya, atau tekan <b>Selesai</b> kalau stok sudah habis ditambah.\n${c.icon} Kategori: ${escCP(c.label)}\n➕ Berhasil: ${added}${dup ? `\n♻️ Duplikat dilewati: ${dup}` : ''}${errs.length ? `\n⚠️ Gagal:\n${errs.map(escCP).join('\n')}` : ''}</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '✅ 𝗦𝗲𝗹𝗲𝘀𝗮𝗶', callback_data: meta.backCb, style: 'success' }]],
        },
      }
    );
    return true;
  }

  if ((step.endsWith('_SEND_CODE') || step.endsWith('_SEND_OTP')) && isNokosAdmin(userId)) {
    const code = text.trim();
    if (!code || code.length > 40) {
      await safeReply(ctx, 'Kode tidak valid, kirim ulang.');
      return true;
    }

    const it = meta.repo.read().find((x) => x.id === state.itemId);
    if (!it || !it.soldTo) {
      delete userState[userId];
      await safeReply(ctx, 'Data nomor tidak ditemukan.');
      return true;
    }

    try {
      await bot.telegram.sendMessage(
        it.soldTo,
        `<blockquote><b>${meta.otpTitle}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📞 Nomor : <code>${it.number}</code>\n🔑 Kode : <code>${escCP(code)}</code>\n\n🍂 ${meta.otpBodyHint}</blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: '✅  𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗟𝗼𝗴𝗶𝗻', callback_data: `${meta.doneCbPrefix}${it.id}`, style: 'primary' }],
              [{ text: '🔄  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗟𝗮𝗴𝗶', callback_data: `${meta.reqCbPrefix}${it.id}`, style: 'primary' }],
            ],
          },
        }
      );
      delete userState[userId];
      await safeReply(ctx, `✅ Kode terkirim ke pembeli (<code>${it.soldTo}</code>).`, {
        parse_mode: 'HTML',
      });
    } catch (e) {
      await safeReply(ctx, `❌ Gagal kirim ke pembeli: ${escCP(e.message)}`);
    }
    return true;
  }

  return false;
}

// ─── Sub-handler: Owner Role & Custom Product Builders ──────────────────────

async function handleAddRoleStep(ctx, userId, state, text) {
  if (state.step === 'ADD_ROLE_NAME') {
    if (text.trim().length < 2 || text.trim().length > 40) {
      return safeReply(ctx, 'Nama role 2–40 karakter. Coba lagi.');
    }
    state.name = text.trim();
    state.step = 'ADD_ROLE_GROUP';
    return safeReply(
      ctx,
      'Kirim nama grup dan link grup dengan format:\n<code>Nama Grup|https://t.me/linkgrup</code>\n\nKalau tidak pakai grup, kirim tanda -',
      { parse_mode: 'HTML' }
    );
  }

  if (state.step === 'ADD_ROLE_GROUP') {
    if (text.trim() === '-') {
      state.groupName = '';
      state.groupUrl = '';
    } else {
      const [gn, ...gu] = text.split('|');
      const url = gu.join('|').trim();
      if (!gn.trim() || !isHttpUrl(url)) {
        return safeReply(
          ctx,
          'Format salah. Contoh: <code>Grup VIP|https://t.me/xxxx</code> atau kirim -',
          { parse_mode: 'HTML' }
        );
      }
      state.groupName = gn.trim();
      state.groupUrl = url;
    }
    state.step = 'ADD_ROLE_TYPES';
    return safeReply(
      ctx,
      'Kirim jenis role, 1 baris = 1 jenis, format <code>Nama|Harga</code>\nContoh:\n<code>Reseller|5000\nPartner|10000</code>',
      { parse_mode: 'HTML' }
    );
  }

  if (state.step === 'ADD_ROLE_TYPES') {
    const parsed = parseRoleLines(text);
    if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi.`);
    await getRoles();
    await storeRepo.updateDb((db) => {
      if (!Array.isArray(db.roles)) db.roles = [];
      db.roles.push({
        name: state.name,
        groupName: state.groupName || '',
        groupUrl: state.groupUrl || '',
        types: parsed.roles,
      });
      return db;
    });
    const roleName = state.name;
    delete userState[userId];
    return safeReply(
      ctx,
      `✅ Role <b>${escCP(roleName)}</b> ditambahkan dengan ${parsed.roles.length} jenis.`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Role Layanan', callback_data: 'owner_roles', style: 'primary' }]],
        },
      }
    );
  }

  if (state.step === 'ADD_ROLE_TYPE_ADD') {
    const parsed = parseRoleLines(text);
    if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi.`);
    await getRoles();
    let roleName = '';
    let missing = false;
    await storeRepo.updateDb((db) => {
      const g = Array.isArray(db.roles) ? db.roles[state.index] : null;
      if (!g) {
        missing = true;
        return db;
      }
      g.types = [...(g.types || []), ...parsed.roles];
      roleName = g.name;
      return db;
    });
    const idx = state.index;
    delete userState[userId];
    if (missing) return safeReply(ctx, 'Role tidak ditemukan.');
    return safeReply(
      ctx,
      `✅ ${parsed.roles.length} jenis role ditambahkan ke <b>${escCP(roleName)}</b>.`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Lihat Role', callback_data: `owner_role_view_${idx}`, style: 'primary' }]],
        },
      }
    );
  }

  return undefined;
}

async function handleCustomProductStep(bot, ctx, userId, state, text) {
  if (state.step === 'CUSTOM_PRODUCT_NAME') {
    if (text.trim().length < 2 || text.trim().length > 60) {
      return safeReply(ctx, 'Nama produk 2–60 karakter. Coba lagi.');
    }
    state.name = text.trim();
    state.step = 'CUSTOM_PRODUCT_URL';
    return safeReply(
      ctx,
      'Kirim link produk yang dikirim setelah pembayaran berhasil (https://...).\nKalau tidak ada link produk, kirim tanda -'
    );
  }

  if (state.step === 'CUSTOM_PRODUCT_URL') {
    const u = text.trim() === '-' ? '' : text.trim();
    if (u && !isHttpUrl(u)) {
      return safeReply(ctx, 'Link harus URL http:// atau https://, atau kirim - kalau tidak ada.');
    }
    state.url = u;
    state.step = 'CUSTOM_PRODUCT_GROUP';
    return safeReply(
      ctx,
      'Kirim link grup yang wajib di-join setelah pembelian.\nKalau tidak perlu grup, kirim tanda -'
    );
  }

  if (state.step === 'CUSTOM_PRODUCT_GROUP') {
    const g = text.trim() === '-' ? '' : text.trim();
    if (g && !isHttpUrl(g)) {
      return safeReply(ctx, 'Link grup harus URL http:// atau https://, atau kirim - jika tidak ada.');
    }
    if (!state.url && !g) {
      return safeReply(ctx, 'Minimal harus ada salah satu: link produk atau link grup. Kirim link grupnya.');
    }
    state.groupUrl = g;
    state.step = 'CUSTOM_PRODUCT_ROLES';
    return safeReply(
      ctx,
      'Kirim daftar role (opsional), 1 baris = 1 role, format Nama|Harga\nContoh:\nReseller|5000\nPartner|10000\n\nKalau produk tanpa role (langsung beli), kirim tanda -'
    );
  }

  if (state.step === 'CUSTOM_PRODUCT_ROLES') {
    if (text.trim() === '-') {
      state.roles = [];
      state.step = 'CUSTOM_PRODUCT_PRICE';
      return safeReply(ctx, 'Tanpa role. Kirim harga produk dalam angka. Contoh: 2000');
    }
    const parsed = parseRoleLines(text);
    if (parsed.error) {
      return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi, atau - kalau tanpa role.`);
    }
    state.roles = parsed.roles;
    state.price = Math.min(...parsed.roles.map((r) => r.price));
    state.step = 'CUSTOM_PRODUCT_DESC';
    return safeReply(
      ctx,
      `✅ ${parsed.roles.length} role tersimpan.\nKirim deskripsi produk, atau - jika tidak ada.`
    );
  }

  if (state.step === 'CUSTOM_PRODUCT_PRICE') {
    const price = Number(text.replace(/[^\d]/g, ''));
    if (!Number.isSafeInteger(price) || price < 1) {
      return safeReply(ctx, 'Harga tidak valid. Kirim angka, contoh: 2000');
    }
    state.price = price;
    state.step = 'CUSTOM_PRODUCT_DESC';
    return safeReply(ctx, 'Kirim deskripsi produk, atau - jika tidak ada.');
  }

  if (state.step === 'CUSTOM_PRODUCT_DESC') {
    const newProd = {
      id: `custom_${Date.now()}`,
      name: state.name,
      price: state.price,
      url: state.url || '',
      groupUrl: state.groupUrl || '',
      roles: state.roles || [],
      description: text.trim() === '-' ? '' : text.trim(),
      createdAt: Date.now(),
    };

    await storeRepo.updateDb((db) => {
      if (!Array.isArray(db.customProducts)) db.customProducts = [];
      db.customProducts.push(newProd);
      return db;
    });

    notifRestok(
      'baru',
      [
        ['Nama Produk', newProd.name],
        ['Harga', newProd.roles.length ? `Mulai ${toRupiah(newProd.price)}` : toRupiah(newProd.price)],
        ['ID Produk', newProd.id],
        ...(newProd.roles.length
          ? [['Pilihan Role', newProd.roles.map((r) => `${r.name} ${toRupiah(r.price)}`).join(' · ')]]
          : []),
        ['Deskripsi', newProd.description || '-'],
      ],
      bot
    );

    userState[userId] = { step: 'CUSTOM_PRODUCT_NAME' };
    return safeReply(
      ctx,
      `✅ Produk <b>${escCP(state.name)}</b> berhasil ditambahkan${state.roles.length ? ` dengan ${state.roles.length} role` : ` dengan harga ${toRupiah(state.price)}`}.\n\n📨 Kirim <b>nama produk berikutnya</b>, atau tekan <b>Selesai</b> kalau sudah.`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '✅ 𝗦𝗲𝗹𝗲𝘀𝗮𝗶', callback_data: 'owner_custom_products', style: 'success' }]],
        },
      }
    );
  }

  if (state.step === 'CUSTOM_PRODUCT_ROLE_ADD') {
    const parsed = parseRoleLines(text);
    if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi.`);
    let updatedProd = null;
    await storeRepo.updateDb((db) => {
      const prod = db.customProducts?.[state.index];
      if (!prod) return db;
      prod.roles = [...(prod.roles || []), ...parsed.roles];
      updatedProd = { ...prod };
      return db;
    });
    const idx = state.index;
    delete userState[userId];
    if (!updatedProd) return safeReply(ctx, 'Produk tidak ditemukan.');

    notifRestok(
      'restok',
      [
        ['Nama Produk', updatedProd.name],
        ['ID Produk', updatedProd.id || '-'],
        ['Role Baru', parsed.roles.map((r) => `${r.name} ${toRupiah(r.price)}`).join(' · ')],
        ['Total Role', String(updatedProd.roles.length)],
      ],
      bot
    );

    return safeReply(
      ctx,
      `✅ ${parsed.roles.length} role ditambahkan ke <b>${escCP(updatedProd.name)}</b>.`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Lihat Produk', callback_data: `owner_custom_view_${idx}`, style: 'primary' }]],
        },
      }
    );
  }

  return undefined;
}

// ─── Sub-handler: DigitalOcean API Key Input (Persists to doKeysRepo) ───────

async function handleDoApiKeyStep(ctx, userId, state, text) {
  const { keyIndex } = state;
  delete userState[userId];

  const newKey = text.trim();
  const idx = keyIndex - 1;
  const repoKeys = doKeysRepo.readDoKeys();
  const baseKeys = repoKeys.length > 0
    ? repoKeys
    : Array.isArray(config.ApiDO)
      ? config.ApiDO
      : [];
  const nextKeys = baseKeys.map((k) => String(k ?? ''));
  while (nextKeys.length < Math.max(5, keyIndex)) nextKeys.push('');

  if (newKey === '-') {
    nextKeys[idx] = '';
    doKeysRepo.saveDoKeys(nextKeys);
    setDoApiKeys(nextKeys);

    return safeReply(ctx, `<blockquote>✅ <b>Key #${keyIndex} berhasil dikosongkan!</b></blockquote>`, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '🔑 Kembali ke Setting DO', callback_data: 'owner_do_keys' }]],
      },
    });
  }

  if (!newKey.startsWith('dop_v1_') && !newKey.startsWith('dop_v2_')) {
    userState[userId] = { step: 'WAITING_DO_APIKEY', keyIndex };
    return safeReply(
      ctx,
      '<blockquote>❌ <b>Format API Key tidak valid!</b>\nHarus diawali <code>dop_v1_...</code>\n\nCoba lagi atau kirim <code>-</code> untuk mengosongkan.</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻', callback_data: 'owner_do_keys', style: 'primary' }]],
        },
      }
    );
  }

  const testMsg = await safeReply(ctx, '<blockquote>⏳ <b>Mengecek API Key...</b></blockquote>', {
    parse_mode: 'HTML',
  });
  const { locked, count } = await getDropletInfoByKey(newKey);
  if (testMsg) {
    await ctx.telegram.deleteMessage(ctx.chat.id, testMsg.message_id).catch(() => {});
  }

  if (locked) {
    userState[userId] = { step: 'WAITING_DO_APIKEY', keyIndex };
    return safeReply(
      ctx,
      '<blockquote>🔴 <b>API Key TIDAK VALID / LOCKED!</b>\n\nKey yang kamu masukkan tidak bisa digunakan (unauthorized/suspended).\n\nCoba masukkan key yang lain.</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻', callback_data: 'owner_do_keys', style: 'primary' }]],
        },
      }
    );
  }

  nextKeys[idx] = newKey;
  doKeysRepo.saveDoKeys(nextKeys);
  setDoApiKeys(nextKeys);

  const maxPerKey = config.maxDropletPerKey || 10;
  return safeReply(
    ctx,
    `<blockquote>✅ <b>API Key DO #${keyIndex} berhasil disimpan!</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
      `🟢 <b>Status:</b> Aktif\n` +
      `📦 <b>Droplet:</b> ${count}/${maxPerKey}\n` +
      `💾 <b>Sisa Slot:</b> ${Math.max(0, maxPerKey - count)}\n\n` +
      `Key tersimpan di runtime & database/do_keys.json.</blockquote>`,
    {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🔑 Lihat Semua Key DO', callback_data: 'owner_do_keys' },
            { text: '🔙 Owner Menu', callback_data: 'menu_owner' },
          ],
        ],
      },
    }
  );
}

// ─── Sub-handler: Games, Scripts, Apps, Panel Usernames, Broadcast ──────────

async function handleWaitingGameText(bot, ctx, userId, text) {
  const parts = text.split('|').map((x) => x.trim());
  if (parts.length !== 5) {
    return safeReply(
      ctx,
      '<blockquote>❌ Format salah! Gunakan: nama game|game type|harga|deskripsi|link foto</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
      }
    );
  }

  const [name, gameType, priceStr, description, photoLink] = parts;
  const price = parseInt(priceStr, 10);
  if (Number.isNaN(price) || price <= 0) {
    return safeReply(ctx, '<blockquote>❌ Harga harus angka positif!</blockquote>', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
    });
  }

  const validGameTypes = ['freefire', 'mobilelegends', 'roblox'];
  if (!validGameTypes.includes(gameType.toLowerCase())) {
    return safeReply(
      ctx,
      '<blockquote>❌ Game type tidak valid! Pilih: freefire, mobilelegends, roblox</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
      }
    );
  }

  try {
    const newGame = {
      id: `game_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
      name,
      gameType: gameType.toLowerCase(),
      price,
      description,
      photoLink,
      accounts: [],
      createdAt: new Date().toISOString(),
    };
    let idx = 0;
    await gamesRepo.updateGamesDB((gamesDB) => {
      gamesDB.push(newGame);
      idx = gamesDB.length - 1;
      return gamesDB;
    });

    notifRestok(
      'baru',
      [
        ['Nama Produk', name],
        ['Kategori', `Akun Game - ${gameType.toLowerCase()}`],
        ['Harga', toRupiah(price)],
        ['ID Produk', newGame.id],
        ['Deskripsi', description || '-'],
      ],
      bot
    );

    await safeReply(
      ctx,
      `<blockquote><b>✅ Game berhasil ditambahkan!</b>\n<b>🎮 ${escapeHtml(name)}</b>\n<b>Tipe:</b> ${escapeHtml(gameType)}\n<b>Harga:</b> ${toRupiah(price)}\n<b>Deskripsi:</b> ${escapeHtml(description)}\n<b>Stock:</b> 0\n\n</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '➕ Tambah Akun ke Game ini', callback_data: `add_account_to_game_${idx}` }],
            [{ text: '🎮 List Games', callback_data: 'list_games' }],
            [{ text: '🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  } catch (e) {
    console.error('[textRouter] WAITING_GAME_TEXT error:', e);
    await safeReply(ctx, '❌ Gagal menyimpan data game ke database.');
  }

  delete userState[userId];
  return undefined;
}

async function handleWaitingGameAccount(bot, ctx, userId, st, text) {
  const parts = text.split('|').map((x) => x.trim());
  if (parts.length < 2) {
    return safeReply(ctx, '<blockquote>❌ Format salah! Minimal: email|password</blockquote>', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
    });
  }

  const [email, password, additionalInfo = ''] = parts;
  try {
    let targetGame = null;
    let stockNow = 0;
    await gamesRepo.updateGamesDB((gamesDB) => {
      const game = gamesDB[st.gameIndex];
      if (!game) return gamesDB;
      game.accounts = game.accounts || [];
      game.accounts.push({
        email,
        password,
        additionalInfo,
        addedAt: new Date().toISOString(),
      });
      stockNow = game.accounts.length;
      targetGame = { ...game };
      return gamesDB;
    });

    if (!targetGame) {
      delete userState[userId];
      return safeReply(ctx, '❌ Game tidak ditemukan / sudah dihapus.');
    }

    notifRestok(
      'restok',
      [
        ['Nama Produk', targetGame.name],
        ['Kategori', `Akun Game - ${targetGame.gameType}`],
        ['Harga', toRupiah(targetGame.price)],
        ['ID Produk', targetGame.id || '-'],
        ['Jumlah Ditambah', '1 akun'],
        ['Stok Sekarang', String(stockNow)],
      ],
      bot
    );

    await safeReply(
      ctx,
      `<blockquote><b>✅ Akun game berhasil ditambahkan!</b>\n<b>🎮 Game:</b> ${escapeHtml(targetGame.name)}\n<b>📧 Email:</b> ${escapeHtml(email)}\n<b>🔑 Password:</b> ${escapeHtml(password)}\n<b>📝 Info:</b> ${escapeHtml(additionalInfo || '-')}\n<b>📦 Stock sekarang:</b> ${stockNow}\n\n</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '➕ Tambah lagi', callback_data: `add_account_to_game_${st.gameIndex}` }],
            [{ text: '🎮 List Games', callback_data: 'list_games' }],
            [{ text: '🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  } catch (e) {
    console.error('[textRouter] WAITING_GAME_ACCOUNT error:', e);
    await safeReply(ctx, '❌ Gagal menambahkan akun game ke database.');
  }

  delete userState[userId];
  return undefined;
}

async function handleRetryPanelUsername(bot, ctx, userId, stPanel, text, isLegal) {
  const editPromptPanel = async (msgText, extra = {}) => {
    if (stPanel.chatId && stPanel.promptMsgId) {
      await editStoredMessage(bot, stPanel.chatId, stPanel.promptMsgId, msgText, extra);
    } else {
      await bot.telegram.sendMessage(ctx.chat.id, premiumEmoji(msgText), {
        parse_mode: 'HTML',
        ...extra,
      });
    }
  };

  if (!/^[a-zA-Z0-9]+$/.test(text)) {
    await editPromptPanel(
      '<blockquote><b>Username Tidak Valid!</b>\n\nUsername hanya boleh huruf & angka, tanpa spasi.\n\nSilakan ketik username baru:</blockquote>',
      { reply_markup: { inline_keyboard: [[{ text: 'Batalkan', callback_data: 'back_home' }]] } }
    );
    return;
  }

  await editPromptPanel(
    `<blockquote><b>Mencoba membuat panel dengan username: ${escapeHtml(text)}...</b></blockquote>`,
    { reply_markup: { inline_keyboard: [] } }
  );

  const createFn = isLegal ? createPanelLegalAccount : createPanelAccount;
  const retryResPanel = await createFn(
    text,
    stPanel.ram,
    stPanel.disk,
    stPanel.cpu,
    stPanel.eggId,
    stPanel.dockerImage,
    stPanel.startupCmd
  );

  if (retryResPanel.success) {
    delete userState[userId];
    const d = retryResPanel.data;
    const title = isLegal ? 'PANEL LEGAL BERHASIL DIBUAT' : 'PANEL BERHASIL DIBUAT';
    const labelPrefix = isLegal ? 'Panel Legal' : 'Panel';
    await editPromptPanel(
      `<blockquote><b>✅ PEMBAYARAN TELAH BERHASIL</b>\n\n<b>${title}</b>\n\n<b>User:</b> ${escapeHtml(text)}\n<b>ID:</b> <code>${escapeHtml(d.username)}</code>\n<b>PW:</b> <code>${escapeHtml(d.password)}</code>\n<b>Login:</b> ${escapeHtml(d.login)}</blockquote>`,
      { reply_markup: { inline_keyboard: [] } }
    );
    if (stPanel.testimoniResult && stPanel.userNameFull) {
      await updateTestimoniSelesai(
        stPanel.testimoniResult,
        stPanel.userNameFull,
        userId,
        `${labelPrefix} ${stPanel.ram === 0 ? 'Unlimited' : `${stPanel.ram / 1024}GB`}`,
        stPanel.price,
        { bot }
      );
    }
  } else if (retryResPanel.emailTaken) {
    await editPromptPanel(
      `<blockquote><b>Username <code>${escapeHtml(text)}</code> Juga Sudah Digunakan!</b>\n\nSilakan ketik username lain:</blockquote>`,
      { reply_markup: { inline_keyboard: [[{ text: 'Batalkan', callback_data: 'back_home' }]] } }
    );
  } else {
    delete userState[userId];
    await editPromptPanel(`<blockquote><b>Gagal:</b> ${escapeHtml(retryResPanel.msg)}</blockquote>`, {
      reply_markup: { inline_keyboard: [[{ text: 'Kembali', callback_data: 'back_home' }]] },
    });
  }
}

async function handlePanelUsernameSelection(ctx, userId, text, isLegal) {
  if (!/^[a-zA-Z0-9]+$/.test(text)) {
    return ctx.reply('<blockquote>⚠️ <b>Username hanya boleh huruf & angka!</b></blockquote>', {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'back_home', style: 'primary' }]],
      },
    });
  }

  const username = text;
  delete userState[userId].step;

  const priceCfg = isLegal ? config.hargaPanelLegal : config.hargaPanel;
  const hargaGb = Number(priceCfg?.perGB || 0);
  const hargaUnli = Number(priceCfg?.unlimited || 0);
  const cbPrefix = isLegal ? 'pay_panellegal' : 'pay_panel';
  const titleText = isLegal
    ? `📡 𝗣𝗶𝗹𝗶𝗵 𝗦𝗽𝗲𝘀𝗶𝗳𝗶𝗸𝗮𝘀𝗶 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 ${username}`
    : `📡 𝗣𝗶𝗹𝗶𝗵 𝗦𝗽𝗲𝘀𝗶𝗳𝗶𝗸𝗮𝘀𝗶 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 ${username}`;

  const listRam = [];
  for (let gb = 1; gb <= 10; gb += 1) {
    const ramMB = gb * 1024;
    const price = gb * hargaGb;
    listRam.push({ label: `${gb}GB - ${toRupiah(price)}`, ram: ramMB, price });
  }
  listRam.push({ label: `UNLIMITED (${toRupiah(hargaUnli)})`, ram: 0, price: hargaUnli });

  const buttons = listRam.map((p) => [
    { text: p.label, callback_data: `${cbPrefix}_${p.ram}_${p.price}_${username}` },
  ]);
  buttons.push([{ text: '🔙 𝗕𝗮𝘁𝗮𝗹', callback_data: 'back_home', style: 'primary' }]);

  return ctx.reply(`<blockquote><b>${escapeHtml(titleText)}</b></blockquote>`, {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: buttons },
  });
}

async function handleWaitingScriptDetail(bot, ctx, userId, state, text) {
  const parts = text.split('|').map((x) => x.trim());
  if (parts.length !== 3) {
    return safeReply(
      ctx,
      '<blockquote>❌ Format detail salah! Gunakan: Nama | Harga (angka) | Deskripsi</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
      }
    );
  }

  const [nama, hargaStr, deskripsi] = parts;
  const harga = parseInt(hargaStr, 10);
  if (Number.isNaN(harga) || harga <= 0) {
    return safeReply(ctx, '<blockquote>❌ Harga harus angka positif!</blockquote>', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
    });
  }

  let keepLoop = false;
  let nextAdded = state.added || 0;
  try {
    let totalScripts = 0;
    await storeRepo.updateDb((db) => {
      if (!Array.isArray(db.scripts)) db.scripts = [];
      db.scripts.push({
        nama,
        harga,
        deskripsi,
        file_id: state.file_id,
        fileName: state.temp_fileName,
      });
      totalScripts = db.scripts.length;
      return db;
    });

    notifRestok(
      'baru',
      [
        ['Nama Produk', nama],
        ['Kategori', 'Script'],
        ['Harga', toRupiah(harga)],
        ['ID Produk', `SC-${String(totalScripts).padStart(3, '0')}`],
        ['File', state.temp_fileName],
        ['Deskripsi', deskripsi || '-'],
      ],
      bot
    );

    keepLoop = !!state.multi;
    nextAdded = (state.added || 0) + 1;

    if (keepLoop) {
      await safeReply(
        ctx,
        `<blockquote><b>✅ Sukses Menambah Script!</b>\n\n<b>📂 Nama:</b> <code>${escapeHtml(nama)}</code>\n<b>💰 Harga:</b> <code>${toRupiah(harga)}</code>\n<b>📄 File:</b> <code>${escapeHtml(state.temp_fileName)}</code>\n\n<b>➕ Kirim file .zip script berikutnya</b>\n<i>Kalau sudah tidak ada script lagi, tekan tombol SELESAI di bawah.</i></blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: '✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜', callback_data: 'add_script_done', style: 'success' }]],
          },
        }
      );
    } else {
      await safeReply(
        ctx,
        `<blockquote><b>✅ Sukses Menambah Script!</b>\n\n<b>📂 Nama:</b> <code>${escapeHtml(nama)}</code>\n<b>💰 Harga:</b> <code>${toRupiah(harga)}</code>\n<b>📄 File:</b> <code>${escapeHtml(state.temp_fileName)}</code>\n\n</blockquote>`,
        { parse_mode: 'HTML' }
      );
    }
  } catch (e) {
    console.error('[textRouter] WAITING_SCRIPT_DETAIL error:', e);
    await safeReply(ctx, '❌ Gagal menyimpan data script ke database.');
  }

  if (keepLoop) {
    userState[userId] = { step: 'WAITING_SCRIPT_FILE', multi: true, added: nextAdded };
  } else {
    delete userState[userId];
  }
  return undefined;
}

async function handleWaitingAppText(bot, ctx, userId, text) {
  const parts = text.split('|').map((x) => x.trim());
  if (parts.length !== 3) {
    return safeReply(ctx, '<blockquote>❌ Format salah! Gunakan: Nama | Harga | Deskripsi</blockquote>', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
    });
  }

  const [nama, hargaStr, deskripsi] = parts;
  const harga = parseInt(hargaStr, 10);
  if (Number.isNaN(harga) || harga <= 0) {
    return safeReply(ctx, '<blockquote>❌ Harga harus angka positif!</blockquote>', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
    });
  }

  try {
    let idx = 0;
    await storeRepo.updateDb((db) => {
      if (!Array.isArray(db.apps)) db.apps = [];
      db.apps.push({ nama, harga, deskripsi, accounts: [] });
      idx = db.apps.length - 1;
      return db;
    });

    notifRestok(
      'baru',
      [
        ['Nama Produk', nama],
        ['Kategori', 'App Premium'],
        ['Harga', toRupiah(harga)],
        ['ID Produk', `APP-${String(idx + 1).padStart(3, '0')}`],
        ['Deskripsi', deskripsi || '-'],
      ],
      bot
    );

    await safeReply(
      ctx,
      `<blockquote><b>✅ App Premium ditambahkan!</b>\n<b>📱 ${escapeHtml(nama)}</b>\n<b>Stock:</b> 0\n\n</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '📄 List Account', callback_data: `list_accounts_${idx}` }],
            [{ text: '🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  } catch (e) {
    console.error('[textRouter] WAITING_APP_TEXT error:', e);
    await safeReply(ctx, '❌ Gagal menyimpan data app ke database.');
  }

  delete userState[userId];
  return undefined;
}

async function handleWaitingAddAccount(bot, ctx, userId, st, text) {
  const parts = text.split('|').map((x) => x.trim());
  if (parts.length !== 4) {
    return safeReply(
      ctx,
      '<blockquote>❌ Format salah! Gunakan: username|password|link akses|deskripsi</blockquote>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'menu_owner', style: 'primary' }]] },
      }
    );
  }

  const [usernameA, passwordA, linkA, descA] = parts;
  try {
    let targetApp = null;
    let stockNow = 0;
    await storeRepo.updateDb((db) => {
      const app = db.apps?.[st.appIndex];
      if (!app) return db;
      app.accounts = app.accounts || [];
      app.accounts.push({ user: usernameA, pass: passwordA, link: linkA, desc: descA });
      stockNow = app.accounts.length;
      targetApp = { ...app };
      return db;
    });

    if (!targetApp) {
      delete userState[userId];
      return safeReply(ctx, '❌ App tidak ditemukan / sudah dihapus.');
    }

    notifRestok(
      'restok',
      [
        ['Nama Produk', targetApp.nama],
        ['Kategori', 'App Premium'],
        ['Harga', toRupiah(targetApp.harga)],
        ['ID Produk', `APP-${String(st.appIndex + 1).padStart(3, '0')}`],
        ['Jumlah Ditambah', '1 akun'],
        ['Stok Sekarang', String(stockNow)],
      ],
      bot
    );

    await safeReply(
      ctx,
      `<blockquote><b>✅ Akun ditambahkan!</b>\n<b>Stock sekarang:</b> ${stockNow}\n\n</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '➕ Tambah lagi', callback_data: 'owner_add_account' }],
            [{ text: '📃 List App Premium', callback_data: 'list_apps' }],
            [{ text: '🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  } catch (e) {
    console.error('[textRouter] WAITING_ADD_ACCOUNT error:', e);
    await safeReply(ctx, '❌ Gagal menambahkan akun ke database.');
  }

  delete userState[userId];
  return undefined;
}

async function handleWaitingBroadcast(bot, ctx, userId) {
  const users = loadUsers();
  let sent = 0;
  for (const uid of users) {
    try {
      await bot.telegram.forwardMessage(uid, ctx.chat.id, ctx.message.message_id);
      sent += 1;
    } catch {
      // Skip blocked/unreachable recipients
    }
  }
  delete userState[userId];
  return safeReply(
    ctx,
    `<blockquote>📢 <b>Broadcast selesai!</b> <b>Terkirim:</b> ${sent}</blockquote>`,
    { parse_mode: 'HTML' }
  );
}

// ─── Unified Router Entrypoint ──────────────────────────────────────────────

/**
 * Register the unified `bot.on('text')` state-machine router covering live chat,
 * owner replies, order panel setup, and all `userState` conversational flows.
 * Always delegates to `next()` when text is not consumed by any active state.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerTextRouter(bot) {
  bot.on('text', async (ctx, next) => {
    const userId = ctx.from?.id;
    if (!userId) return next();

    const text = ctx.message?.text || '';
    const trimmed = String(text).trim();

    if (trimmed.startsWith('/')) {
      return next();
    }

    // 1. Live chat user -> owner
    if (liveChatState[userId]?.step === 'WAITING_MESSAGE') {
      delete liveChatState[userId];
      await sendToOwner(bot, ctx, text);
      return undefined;
    }

    // 2. Owner reply -> user
    if (ownerReplyState[userId]?.step === 'WAITING_REPLY') {
      const target = ownerReplyState[userId].target;
      delete ownerReplyState[userId];
      await forwardReplyToUser(bot, ctx, target, 'text', text);
      return undefined;
    }

    // 3 & 4. Conversational userState flows
    const state = userState[userId];
    if (!state || !state.step) {
      return next();
    }

    const step = String(state.step);

    // 3. Order panel name & panel API setup
    if (step === 'ORDER_PANEL_NAME') {
      return handleOrderPanelName(bot, ctx, userId, state, trimmed);
    }

    if (step === 'PANEL_API_DOMAIN' || step === 'PANEL_API_PLTA' || step === 'PANEL_API_PLTC') {
      if (!isOwner(userId)) return next();
      return handlePanelApiSetup(ctx, userId, state, trimmed);
    }

    if (step === 'ORDER_PANEL_PROOF' || step === 'PAYMENT_MANUAL_PENDING') {
      return next();
    }

    // 4a. Nokos Telegram / Manual (private chat)
    if (step.startsWith('NOKTEL_')) {
      if (isPrivateChat(ctx) && await handleNokosText(bot, ctx, userId, state, text, NOKOS_CONFIG.noktel)) {
        return undefined;
      }
    }

    if (step.startsWith('NOKOSM_')) {
      if (isPrivateChat(ctx) && await handleNokosText(bot, ctx, userId, state, text, NOKOS_CONFIG.nokosm)) {
        return undefined;
      }
    }

    // 4b. Role & Custom Product builders (owner + private chat)
    if (isOwner(userId) && isPrivateChat(ctx) && step.startsWith('ADD_ROLE_')) {
      return handleAddRoleStep(ctx, userId, state, text);
    }

    if (isOwner(userId) && isPrivateChat(ctx) && step.startsWith('CUSTOM_PRODUCT_')) {
      return handleCustomProductStep(bot, ctx, userId, state, text);
    }

    // Pass through main reply-keyboard menu triggers
    if (MENU_BUTTON_LABELS.has(text)) {
      return next();
    }

    // 4c. Remaining userState steps
    switch (step) {
      case 'WAITING_DO_APIKEY':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleDoApiKeyStep(ctx, userId, state, text);

      case 'WAITING_GAME_TEXT':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleWaitingGameText(bot, ctx, userId, text);

      case 'WAITING_GAME_ACCOUNT':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleWaitingGameAccount(bot, ctx, userId, state, text);

      case 'WAITING_USERNAME_ADMIN_PANEL': {
        if (!isPrivateChat(ctx)) return next();
        if (!/^[a-zA-Z0-9]+$/.test(text)) {
          return ctx.reply('<blockquote>⚠️ <b>Username hanya boleh huruf & angka!</b></blockquote>', {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '❌ Batalkan', callback_data: 'shop_menu', style: 'primary' }]],
            },
          });
        }
        const username = text;
        delete userState[userId].step;
        const harga = config.hargaAdminPanel;
        await handlePayment(ctx, harga, `Admin Panel (${username})`, {
          type: 'admin_panel',
          username,
          price: harga,
        });
        return undefined;
      }

      case 'SET_KIPAY_KEY': {
        if (!isOwner(userId)) return next();
        let val = trimmed;
        const match = val.match(/\/pay\/([^/?#\s]+)/);
        if (match) val = match[1];
        delete userState[userId];
        await ctx.deleteMessage().catch(() => {});
        if (!/^[A-Za-z0-9_\-]{10,}$/.test(val)) {
          return safeReply(ctx, '<blockquote>❌ Apikey tidak valid.</blockquote>', { parse_mode: 'HTML' });
        }
        settingsRepo.set('kipayApiKey', val);
        const view = buildPaymentMenuView();
        await safeReply(ctx, '<blockquote>✅ Apikey KiPay tersimpan.</blockquote>', { parse_mode: 'HTML' });
        return ctx.reply(view.html, { parse_mode: 'HTML', reply_markup: view.kb });
      }

      case 'WAITING_SIMQRIS_ID': {
        if (!isOwner(userId)) return next();
        const trxId = trimmed.split(/\s+/)[0];
        delete userState[userId];
        if (!trxId) {
          return safeReply(ctx, '<blockquote>❌ TRX_ID kosong.</blockquote>', { parse_mode: 'HTML' });
        }
        try {
          const r = await kipay.simulate(trxId);
          return safeReply(
            ctx,
            `<blockquote>✅ Simulasi bayar terkirim untuk <code>${escapeHtml(trxId)}</code>.\nStatus: <b>${escapeHtml(r.status || 'OK')}</b></blockquote>`,
            { parse_mode: 'HTML' }
          );
        } catch (e) {
          return safeReply(ctx, `<blockquote>❌ ${escapeHtml(e.message)}</blockquote>`, { parse_mode: 'HTML' });
        }
      }

      case 'WAITING_START_AUDIO': {
        if (!isOwner(userId)) return next();
        return safeReply(
          ctx,
          '<blockquote>🎵 Silakan kirim file <b>Audio / Voice Note (MP3/OGG)</b>, bukan teks biasa. Tekan tombol Batal jika ingin membatalkan.</blockquote>',
          { parse_mode: 'HTML' }
        );
      }

      case 'WAITING_RETRY_USERNAME_PANEL':
      case 'WAITING_USERNAME_RETRY':
        if (!isPrivateChat(ctx)) return next();
        return handleRetryPanelUsername(bot, ctx, userId, state, text, Boolean(state.isLegal));

      case 'WAITING_RETRY_USERNAME_PANEL_LEGAL':
        if (!isPrivateChat(ctx)) return next();
        return handleRetryPanelUsername(bot, ctx, userId, state, text, true);

      case 'WAITING_USERNAME_PANEL_LEGAL':
        if (!isPrivateChat(ctx)) return next();
        return handlePanelUsernameSelection(ctx, userId, text, true);

      case 'WAITING_USERNAME_PANEL':
        if (!isPrivateChat(ctx)) return next();
        return handlePanelUsernameSelection(ctx, userId, text, false);

      case 'WAITING_SCRIPT_DETAIL':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleWaitingScriptDetail(bot, ctx, userId, state, text);

      case 'WAITING_APP_TEXT':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleWaitingAppText(bot, ctx, userId, text);

      case 'WAITING_ADD_ACCOUNT':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleWaitingAddAccount(bot, ctx, userId, state, text);

      case 'WAITING_BROADCAST':
        if (!isOwner(userId) || !isPrivateChat(ctx)) return next();
        return handleWaitingBroadcast(bot, ctx, userId);

      case 'WAITING_VOUCHER_INPUT': {
        if (!isPrivateChat(ctx)) return next();
        delete userState[userId];
        return applyVoucherToDraft(ctx, trimmed);
      }

      case 'WAITING_WALLET_TOPUP_CUSTOM': {
        if (!isPrivateChat(ctx)) return next();
        const digits = trimmed.replace(/[^\d]/g, '');
        const amount = digits ? Number(digits) : NaN;
        if (!Number.isSafeInteger(amount) || amount < 1000 || amount > 50000000) {
          return safeReply(
            ctx,
            `<blockquote>❌ <b>Nominal top-up tidak valid.</b>\n\nMasukkan nominal antara <b>${escapeHtml(toRupiah(1000))}</b> – <b>${escapeHtml(toRupiah(50000000))}</b>.\nContoh: <code>25000</code></blockquote>`,
            { parse_mode: 'HTML' }
          );
        }
        delete userState[userId];
        return handlePayment(ctx, amount, 'Top-Up Saldo Wallet', {
          type: 'topup_wallet',
          name: 'Top-Up Saldo Wallet',
          price: amount,
          topupAmount: amount,
        });
      }

      case 'WAITING_VOUCHER_CREATE': {
        if (!isOwner(userId)) return next();
        const parts = trimmed.split('|').map((p) => p.trim());
        if (parts.length < 3) {
          return safeReply(
            ctx,
            '<blockquote>❌ Format voucher tidak valid.\n\nGunakan format:\n<code>KODE|TYPE|VALUE|MIN_ORDER|MAX_USES|DAYS</code>\nContoh: <code>HEMAT10|percent|10|20000|50|7</code>\nMinimal 3 bagian: <code>KODE|percent/fixed|VALUE</code></blockquote>',
            { parse_mode: 'HTML' }
          );
        }

        const [rawCode, rawType, rawValue, rawMinOrder = '', rawMaxUses = '', rawDays = ''] = parts;
        const code = rawCode.toUpperCase();
        const type = rawType.toLowerCase();
        const value = Number(rawValue);
        const minOrder = rawMinOrder === '' ? 0 : Number(rawMinOrder);
        const maxUses = rawMaxUses === '' ? 0 : Number(rawMaxUses);
        const days = rawDays === '' ? 0 : Number(rawDays);

        if (!/^[A-Za-z0-9_-]{2,24}$/.test(code)) {
          return safeReply(
            ctx,
            '<blockquote>❌ Kode voucher harus 2–24 karakter (huruf, angka, <code>_</code>, atau <code>-</code>).</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        if (type !== 'percent' && type !== 'fixed') {
          return safeReply(
            ctx,
            '<blockquote>❌ Tipe voucher harus <code>percent</code> atau <code>fixed</code>.</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        if (!Number.isFinite(value) || value <= 0 || (type === 'percent' && value > 100)) {
          return safeReply(
            ctx,
            '<blockquote>❌ Nilai diskon tidak valid. Gunakan angka &gt; 0 (maksimal 100 untuk <code>percent</code>).</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        if (
          !Number.isInteger(minOrder) || minOrder < 0 ||
          !Number.isInteger(maxUses) || maxUses < 0 ||
          !Number.isFinite(days) || days < 0
        ) {
          return safeReply(
            ctx,
            '<blockquote>❌ <code>MIN_ORDER</code>, <code>MAX_USES</code>, dan <code>DAYS</code> harus angka &gt;= 0.</blockquote>',
            { parse_mode: 'HTML' }
          );
        }

        const expiresAt = days > 0 ? Date.now() + Math.floor(days * 86400000) : null;
        const res = await voucherRepo.createVoucher({
          code,
          type,
          value,
          minOrder,
          maxUses,
          expiresAt,
        });

        if (!res?.ok) {
          const reasonMsg = res?.reason === 'ALREADY_EXISTS'
            ? `Kode voucher <code>${escapeHtml(code)}</code> sudah terdaftar.`
            : `Gagal membuat voucher (${escapeHtml(res?.reason || 'UNKNOWN')}).`;
          return safeReply(ctx, `<blockquote>❌ ${reasonMsg}</blockquote>`, {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '🎟 Lihat Voucher', callback_data: 'owner_vouchers' }]],
            },
          });
        }

        delete userState[userId];
        const v = res.voucher;
        const discText = v.type === 'percent' ? `${v.value}%` : toRupiah(v.value);
        const minText = v.minOrder > 0 ? toRupiah(v.minOrder) : 'Tanpa minimal';
        const maxText = v.maxUses > 0 ? `${v.maxUses}x` : 'Unlimited';
        const expText = v.expiresAt ? `${days} hari` : 'Selamanya';

        return safeReply(
          ctx,
          `<blockquote>✅ <b>Voucher berhasil dibuat!</b>\n\n` +
            `<b>Kode:</b> <code>${escapeHtml(v.code)}</code>\n` +
            `<b>Diskon:</b> ${escapeHtml(discText)}\n` +
            `<b>Min. Order:</b> ${escapeHtml(minText)}\n` +
            `<b>Maks. Pakai:</b> ${escapeHtml(maxText)}\n` +
            `<b>Masa Aktif:</b> ${escapeHtml(expText)}</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '🎟 Lihat Voucher', callback_data: 'owner_vouchers' }]],
            },
          }
        );
      }

      case 'WAITING_WALLET_ADJUST': {
        if (!isOwner(userId)) return next();
        const match = trimmed.match(/^(\d+)\s+([+-]?\d+)(?:\s+([\s\S]+))?$/);
        if (!match) {
          return safeReply(
            ctx,
            '<blockquote>❌ Format tidak valid.\n\nGunakan format: <code>USER_ID +/-NOMINAL [catatan]</code>\nContoh:\n<code>123456 +50000 Bonus</code>\n<code>123456 -10000 Koreksi</code></blockquote>',
            { parse_mode: 'HTML' }
          );
        }

        const targetId = match[1];
        const delta = Number(match[2]);
        const note = (match[3] || '').trim();

        if (!Number.isSafeInteger(delta) || delta === 0) {
          return safeReply(
            ctx,
            '<blockquote>❌ Nominal penyesuaian harus bilangan bulat selain 0.</blockquote>',
            { parse_mode: 'HTML' }
          );
        }

        const res = await walletRepo.adjustByOwner(targetId, delta, note);
        if (!res?.ok) {
          return safeReply(
            ctx,
            `<blockquote>❌ Gagal menyesuaikan saldo (${escapeHtml(res?.reason || 'UNKNOWN')}).</blockquote>`,
            { parse_mode: 'HTML' }
          );
        }

        delete userState[userId];
        const applied = res.appliedDelta;
        const deltaSign = applied >= 0 ? '+' : '-';
        const deltaText = `${deltaSign}${toRupiah(Math.abs(applied))}`;

        if (applied !== 0) {
          try {
            const userTitle = applied > 0 ? '💰 <b>Saldo Wallet Ditambahkan</b>' : '💸 <b>Saldo Wallet Disesuaikan</b>';
            const noteLine = note ? `\n<b>Catatan:</b> ${escapeHtml(note)}` : '';
            await bot.telegram.sendMessage(
              targetId,
              `<blockquote>${userTitle}\n\n<b>Perubahan:</b> ${escapeHtml(deltaText)}\n<b>Saldo Sekarang:</b> ${escapeHtml(toRupiah(res.balance))}${noteLine}</blockquote>`,
              { parse_mode: 'HTML' }
            );
          } catch (err) {
            console.warn('[textRouter] gagal kirim notif wallet adjust:', err?.message || err);
          }
        }

        return safeReply(
          ctx,
          `<blockquote>✅ <b>Saldo wallet berhasil disesuaikan.</b>\n\n` +
            `<b>User ID:</b> <code>${escapeHtml(targetId)}</code>\n` +
            `<b>Perubahan:</b> ${escapeHtml(deltaText)}\n` +
            `<b>Saldo Akhir:</b> ${escapeHtml(toRupiah(res.balance))}` +
            `${note ? `\n<b>Catatan:</b> ${escapeHtml(note)}` : ''}</blockquote>`,
          { parse_mode: 'HTML' }
        );
      }

      case 'WAITING_REFERRAL_PERCENT': {
        if (!isOwner(userId)) return next();
        if (!/^\d+$/.test(trimmed)) {
          return safeReply(
            ctx,
            '<blockquote>❌ Persentase komisi harus angka bulat <b>1–50</b> (%).</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        const pct = Number(trimmed);
        if (!Number.isInteger(pct) || pct < 1 || pct > 50) {
          return safeReply(
            ctx,
            '<blockquote>❌ Persentase komisi referral harus antara <b>1%</b> sampai <b>50%</b>.</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        settingsRepo.set('referralPercent', pct);
        delete userState[userId];
        return safeReply(
          ctx,
          `<blockquote>✅ Persentase komisi referral diatur menjadi <b>${pct}%</b>.</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '🎁 Setting Referral', callback_data: 'owner_referral_setting' }]],
            },
          }
        );
      }

      case 'WAITING_REFERRAL_MIN': {
        if (!isOwner(userId)) return next();
        const raw = trimmed.replace(/[.,_\s]/g, '');
        if (!/^\d+$/.test(raw)) {
          return safeReply(
            ctx,
            '<blockquote>❌ Minimal order harus berupa angka bulat &gt;= 0.</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        const minOrder = Number(raw);
        if (!Number.isSafeInteger(minOrder) || minOrder < 0) {
          return safeReply(
            ctx,
            '<blockquote>❌ Minimal order tidak valid (harus &gt;= 0).</blockquote>',
            { parse_mode: 'HTML' }
          );
        }
        settingsRepo.set('referralMinOrder', minOrder);
        delete userState[userId];
        return safeReply(
          ctx,
          `<blockquote>✅ Minimal order referral diatur menjadi <b>${escapeHtml(toRupiah(minOrder))}</b>.</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '🎁 Setting Referral', callback_data: 'owner_referral_setting' }]],
            },
          }
        );
      }

      default:
        return next();
    }
  });
}

export default registerTextRouter;
