import { Markup } from 'telegraf';
import config from '../../config/index.js';
import { requireOwner } from '../../core/auth.js';
import { safeReply, editMenuMessage } from '../../core/bot.js';
import { userState, runtimeFlags } from '../../core/state.js';
import * as backup from '../../services/backup.js';
import { getAllDoKeyStatus, getApiKeys } from '../../services/digitalOcean.js';
import * as kipay from '../../services/kipay.js';
import { paymentAvail } from '../../services/payment.js';
import { testimoniTargets, notifyOwnerChannelFail } from '../../services/testimoni.js';
import * as settingsRepo from '../../storage/repositories/settingsRepo.js';
import { readDb, saveDb } from '../../storage/repositories/storeRepo.js';
import * as doKeysRepo from '../../storage/repositories/doKeysRepo.js';
import { readGamesDB, saveGamesDB } from '../../storage/repositories/gamesRepo.js';
import { readManualPayments } from '../../storage/repositories/manualPaymentsRepo.js';
import { noktelRepo, nokosmRepo } from '../../storage/repositories/nokosRepo.js';
import { clearPanelApi } from '../../storage/repositories/panelRepo.js';
import { loadUsers } from '../../storage/repositories/usersRepo.js';
import { readVpsOrders } from '../../storage/repositories/vpsRepo.js';
import U from '../../ui/ui15.js';
import { pe } from '../../ui/emoji.js';
import * as restokCard from '../../ui/restokCard.js';
import * as notifCard from '../../ui/notifCard.js';
import * as strukV16 from '../../ui/strukV16.js';
import * as startMedia from '../../ui/startMedia.js';
import { newTrxRef } from '../../ui/terms.js';
import { buildStartStats, sendRichStart } from '../../ui/richStart.js';
import { toRupiah, escapeHtml } from '../../utils/format.js';

const escCP = (x) => String(x == null ? '' : x).replace(/[&<>]/g, '');
const strukBcRunning = new Set();

function getRoles() {
  try {
    const db = readDb();
    if (!Array.isArray(db.roles)) {
      db.roles = Array.isArray(config.roles) ? JSON.parse(JSON.stringify(config.roles)) : [];
      saveDb(db);
    }
    return db.roles;
  } catch (err) {
    console.warn('[owner] Gagal membaca roles dari DB:', err?.message || err);
    return Array.isArray(config.roles) ? config.roles : [];
  }
}

/**
 * Parse role lines formatted as `Nama|Harga` (1 line per role).
 * @param {string} text
 * @returns {{ roles?: Array<{ name: string, price: number }>, error?: string }}
 */
export function parseRoleLines(text) {
  const roles = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split('|');
    if (parts.length < 2) {
      return { error: `Format salah di baris: "${line}"\nPakai Nama|Harga, contoh: Reseller|5000` };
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

/**
 * Render the main Owner Setting menu.
 * @param {import('telegraf').Context} ctx
 */
export async function showOwnerMenu(ctx) {
  if (!await requireOwner(ctx, '🚫 Kamu Bukan Owner Bot!')) return;
  const kb = {
    inline_keyboard: [
      [U.btn('Broadcast', 'owner_broadcast', 'primary', 'anno1'), U.btn('Voucher & Referral', 'owner_growth_menu', 'primary', 'crown')],
      [U.btn('Kelola Layanan', 'owner_layanan', 'success', 'building')],
      [U.btn('List VPS Orders', 'list_vps_orders', 'primary', 'ram'), U.btn('Manual Pay', 'manual_payments_menu', 'primary', 'card')],
      [U.btn('Setting Bot', 'menu_setting', 'primary', 'gear'), U.btn('Edit Config', 'owner_config_menu', 'primary', 'gear')],
      [U.btn('Backup DB', 'backup_database', 'primary', 'download')],
      [U.btnHome()],
    ],
  };
  const html = U.rmJudul(U.ce('gear'), U.mb('SETTING OWNER')) + U.rmCatatan('Pilih menu pengelolaan di bawah.');
  return editMenuMessage(ctx, html, { parse_mode: 'HTML', reply_markup: kb });
}

function buildSettingView() {
  const on = (v) => (v ? `${U.ce('online')} AKTIF` : `${U.ce('offline')} MATI`);
  const avail = paymentAvail();
  const paymentLabel = [avail.manual ? 'MANUAL' : '', avail.auto ? 'OTOMATIS' : ''].filter(Boolean).join(' + ') || 'TIDAK ADA';

  const html =
    U.rmJudul(U.ce('gear'), U.mb('SETTING BOT')) +
    U.rmTabel([
      [`${U.ce('Qris')} Payment`, `<b>${paymentLabel}</b>`],
      [`${U.ce('bel')} Notif User Start`, on(settingsRepo.get('notifStart'))],
      [`${U.ce('bel')} Notif Transaksi Berhasil`, on(settingsRepo.get('notifTransaksi'))],
      [`${U.ce('bel')} Notif Produk Ditambah`, on(settingsRepo.get('notifProduk'))],
      [`${U.ce('anno1')} Broadcast Restok ke User`, on(settingsRepo.get('broadcastRestok') !== false)],
      [`${U.ce('shield')} Mode Restok`, on(settingsRepo.get('restokMode'))],
    ]) +
    U.rmLipat(
      `${U.ce('catatan')} <b>Keterangan</b>`,
      'Semua notif dikirim ke channel dan <b>aktif otomatis</b>.\nMode Restok mengunci pembelian user sementara kamu menambah stok.'
    ) +
    U.rmCatatan('Tekan tombol untuk menyalakan / mematikan.');

  const t = (k, label, icon) =>
    U.btn(`${label}: ${settingsRepo.get(k) ? 'ON' : 'OFF'}`, `toggle_${k}`, settingsRepo.get(k) ? 'success' : 'danger', icon);

  const kb = {
    inline_keyboard: [
      [U.btn('Payment', 'change_payment', 'primary', 'Qris')],
      [t('notifStart', 'Notif Start', 'bel')],
      [t('notifTransaksi', 'Notif Transaksi', 'bel')],
      [t('notifProduk', 'Notif Produk', 'bel')],
      [
        U.btn(
          `Broadcast Restok: ${settingsRepo.get('broadcastRestok') !== false ? 'ON' : 'OFF'}`,
          'toggle_broadcastRestok',
          settingsRepo.get('broadcastRestok') !== false ? 'success' : 'danger',
          'anno1'
        ),
      ],
      [t('restokMode', 'Mode Restok', 'shield')],
      [
        U.btn('Audio Start', 'owner_audio_menu', 'primary', 'music'),
        U.btn('Tes Notif', 'owner_test_menu', 'primary', 'bel'),
      ],
      [U.btnBack('menu_owner')],
    ],
  };

  return { html, kb };
}

/**
 * Render the bot setting toggle view for the owner.
 * @param {import('telegraf').Context} ctx
 */
export async function showSettingView(ctx) {
  if (!await requireOwner(ctx)) return;
  const v = buildSettingView();
  return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
}

function showCustomProductOwnerMenu(ctx) {
  const db = readDb();
  const products = db.customProducts || [];
  const rows = products.map((p, i) => [
    {
      text: `🛍️ ${p.name} — ${p.roles && p.roles.length ? `${p.roles.length} role` : toRupiah(p.price)}`,
      callback_data: `owner_custom_view_${i}`,
      style: 'primary',
    },
  ]);
  rows.unshift([{ text: '➕ Tambah Produk Baru', callback_data: 'owner_custom_add', style: 'primary' }]);
  rows.push([{ text: '🔙 Kembali ke Owner', callback_data: 'menu_owner', style: 'primary' }]);
  return editMenuMessage(
    ctx,
    `<b>🛒 KELOLA PRODUK</b>\n\nProduk: ${products.length}\nProduk di sini otomatis muncul di <b>Menu Layanan</b>.\nPilih produk untuk lihat/edit/hapus, atau tambah produk baru.`,
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
  );
}

function paymentMenuView() {
  const av = paymentAvail();
  const key = kipay.cfg().key;
  const html =
    U.rmJudul(U.ce('Qris'), U.mb('SETTING PAYMENT')) +
    U.rmTabel([
      [
        `${U.ce('Qris')} QRIS Manual`,
        settingsRepo.get('qrisManual') !== false
          ? av.manual
            ? `${U.ce('online')} Aktif`
            : `${U.ce('offline')} Aktif, tapi foto QRIS tidak ada`
          : `${U.ce('offline')} Dimatikan`,
      ],
      [
        `${U.ce('lightning')} QRIS Otomatis (KiPay)`,
        settingsRepo.get('qrisAuto') !== false
          ? av.auto
            ? `${U.ce('online')} Aktif`
            : `${U.ce('offline')} Aktif, tapi apikey kosong`
          : `${U.ce('offline')} Dimatikan`,
      ],
      [
        `${U.ce('password')} Apikey KiPay`,
        key ? `<code>${U.esc(key.slice(0, 8))}…${U.esc(key.slice(-4))}</code>` : `${U.ce('offline')} Belum diisi`,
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
          (settingsRepo.get('qrisManual') !== false ? '✓ ' : '') + 'QRIS Manual',
          'toggle_qris_manual',
          settingsRepo.get('qrisManual') !== false ? 'success' : 'danger',
          'Qris'
        ),
        U.btn(
          (settingsRepo.get('qrisAuto') !== false ? '✓ ' : '') + 'QRIS Otomatis',
          'toggle_qris_auto',
          settingsRepo.get('qrisAuto') !== false ? 'success' : 'danger',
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

async function runKipayTest(ctx) {
  try {
    const q = await kipay.createTransaction(1000, 'TES-' + Date.now().toString().slice(-6));
    const png = q.qrString ? null : await kipay.getQrPng(q.trxId);
    const txt =
      `<blockquote><b>✅ KiPay berfungsi</b>\n\n` +
      `<b>trx_id:</b> <code>${escapeHtml(q.trxId)}</code>\n` +
      `<b>Mode:</b> ${escapeHtml(q.mode || '-')}\n` +
      `<b>Nominal:</b> ${toRupiah(q.requested)} + kode unik ${q.uniqueCode} = <b>${toRupiah(q.amount)}</b>\n` +
      `<b>QR:</b> ${q.qrString ? 'qr_string diterima' : png ? 'qr.png diterima' : 'TIDAK ada (cek project KiPay)'}\n` +
      `${q.mode === 'sandbox' ? '\n⚠️ Ini apikey SANDBOX. Klik tombol di bawah atau ketik /simqris ' + escapeHtml(q.trxId) : ''}</blockquote>`;
    const extra = { parse_mode: 'HTML' };
    if (q.mode === 'sandbox' && q.trxId) {
      extra.reply_markup = {
        inline_keyboard: [[U.btn('Simulasi Bayar Sekarang', `kipay_sim_now:${q.trxId}`, 'success', 'lightning')]],
      };
    }
    return safeReply(ctx, txt, extra);
  } catch (e) {
    return safeReply(
      ctx,
      `<blockquote><b>❌ KiPay GAGAL</b>\n\n<code>${escapeHtml(e.message)}</code>\n\nCek apikey (Setting Payment / .env) dan pastikan project KiPay aktif &amp; saldo cukup.</blockquote>`,
      { parse_mode: 'HTML' }
    );
  }
}

async function runSimQris(ctx, trxId) {
  const id = String(trxId || '').trim();
  if (!id) return safeReply(ctx, 'Format: /simqris TRX_ID', {});
  try {
    const r = await kipay.simulate(id);
    return safeReply(ctx, `✅ Simulasi bayar terkirim untuk <code>${escapeHtml(id)}</code>. Status: <b>${escapeHtml(r.status || 'OK')}</b>`, {
      parse_mode: 'HTML',
    });
  } catch (e) {
    return safeReply(ctx, '❌ ' + e.message, {});
  }
}

function buildAudioMenuView() {
  const audioId = startMedia.getStartAudioId();
  const statusText = audioId
    ? `${U.ce('online')} AKTIF (<code>${U.esc(String(audioId).slice(0, 12))}…</code>)`
    : `${U.ce('offline')} BELUM DIATUR`;
  const html =
    U.rmJudul(U.ce('music'), U.mb('AUDIO START')) +
    U.rmTabel([
      [`${U.ce('music')} Status Lagu /start`, statusText],
    ]) +
    U.rmCatatan('Tekan Set Audio untuk mengirim file audio/voice baru, atau Hapus Audio untuk mematikan.');
  const kb = {
    inline_keyboard: [
      [
        U.btn('Set Audio Start', 'owner_audio_set', 'success', 'plus'),
        U.btn('Hapus Audio', 'owner_audio_del', 'danger', 'dilarang'),
      ],
      [U.btnBack('menu_setting', 'Kembali')],
    ],
  };
  return { html, kb };
}

function buildTestMenuView() {
  const html =
    U.rmJudul(U.ce('bel'), U.mb('TES NOTIF & CHANNEL')) +
    U.rmTabel([
      [`${U.ce('anno1')} Tes Restok`, 'Kirim kartu restok contoh ke channel testimoni'],
      [`${U.ce('shield')} Tes Admin`, 'Kirim kartu notif admin contoh ke notifChannel'],
      [`${U.ce('catatan')} Tes Struk`, 'Kirim struk V16 contoh ke owner/channel'],
    ]) +
    U.rmCatatan('Pilih jenis tes untuk langsung mengirim pesan uji.');
  const kb = {
    inline_keyboard: [
      [U.btn('Tes Kartu Restok (/testrestok)', 'owner_run_testrestok', 'primary', 'anno1')],
      [U.btn('Tes Notif Admin (/testadmin)', 'owner_run_testadmin', 'primary', 'shield')],
      [U.btn('Tes Struk V16 (/testnotif)', 'owner_run_testnotif', 'primary', 'catatan')],
      [U.btnBack('menu_setting', 'Kembali')],
    ],
  };
  return { html, kb };
}

async function showDoKeysMenu(ctx) {
  await ctx.answerCbQuery().catch(() => {});

  const loadingMsg = await ctx
    .reply('<blockquote>⏳ <b>Mengecek status semua API Key DO...</b></blockquote>', { parse_mode: 'HTML' })
    .catch(() => null);

  let statusList = [];
  try {
    statusList = await getAllDoKeyStatus();
  } catch (err) {
    console.error('[owner] getAllDoKeyStatus error:', err?.message || err);
    statusList = Array.from({ length: 5 }, (_, i) => ({
      index: i + 1,
      key: '',
      status: 'empty',
      count: 0,
      sisa: 0,
    }));
  }

  if (loadingMsg) {
    await ctx.telegram.deleteMessage(ctx.chat.id, loadingMsg.message_id).catch(() => {});
  }

  const maxPerKey = config.maxDropletPerKey || 10;
  let teks = `<blockquote><b>🔑 𝗦𝗘𝗧𝗧𝗜𝗡𝗚 𝗔𝗣𝗜 𝗞𝗘𝗬 𝗗𝗜𝗚𝗜𝗧𝗔𝗟𝗢𝗖𝗘𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━\n\n`;

  for (const s of statusList) {
    let icon = '⬜';
    let statusTxt = 'Kosong';
    if (s.status === 'active') {
      icon = '🟢';
      statusTxt = `Aktif | ${s.count}/${maxPerKey} droplet | Sisa: ${s.sisa}`;
    } else if (s.status === 'locked') {
      icon = '🔴';
      statusTxt = 'LOCKED / Error';
    }
    const keyPreview = s.key ? `<code>...${escapeHtml(s.key.slice(-10))}</code>` : '<i>Belum diisi</i>';
    teks += `${icon} <b>Key #${s.index}:</b> ${keyPreview}\n└ ${statusTxt}\n\n`;
  }

  teks += `📌 <i>Tekan tombol untuk ganti/isi API Key</i></blockquote>`;

  const keyboard = statusList.map((s) => {
    let label = '';
    if (s.status === 'active') label = `🟢 Key #${s.index} (Sisa ${s.sisa})`;
    else if (s.status === 'locked') label = `🔴 Key #${s.index} (LOCKED - Ganti)`;
    else label = `⬜ Key #${s.index} (Kosong - Isi)`;
    return [Markup.button.callback(label, `do_set_key:${s.index}`)];
  });

  keyboard.push([Markup.button.callback('🔄 Refresh Status', 'owner_do_keys')]);
  keyboard.push([
    {
      text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
      callback_data: 'owner_layanan',
      style: 'danger',
      icon_custom_emoji_id: '5352759161945867747',
    },
  ]);

  return editMenuMessage(ctx, teks, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard(keyboard),
  });
}

function layananHub() {
  const db = readDb();
  let tg = 0;
  let wa = 0;
  try {
    tg = noktelRepo.read().filter((x) => x.status === 'available').length;
  } catch (err) {
    console.warn('[owner] gagal baca stok noktel:', err?.message || err);
  }
  try {
    wa = nokosmRepo.read().filter((x) => x.status === 'available').length;
  } catch (err) {
    console.warn('[owner] gagal baca stok nokosm:', err?.message || err);
  }

  const html =
    U.rmJudul(pe('🛍'), U.mb('KELOLA LAYANAN')) +
    U.rmTabel([
      [`${pe('🛒')} Produk Custom`, `<b>${(db.customProducts || []).length}</b> produk`],
      [`${pe('👑')} Role Layanan`, `<b>${getRoles().length}</b> role`],
      [`${pe('📝')} Script`, `<b>${(db.scripts || []).length}</b> script`],
      [`${pe('📱')} Apps Premium`, `<b>${(db.apps || []).length}</b> app`],
      [`${pe('✈')} Nomor Telegram`, `<b>${tg}</b> stok`],
      [`${pe('📱')} Nomor WhatsApp`, `<b>${wa}</b> stok`],
    ]) +
    U.rmCatatan('Pilih layanan, lalu tambah atau hapus produknya.');

  const kb = {
    inline_keyboard: [
      [U.btn('Add Script', 'add_script', 'success', 'plus'), U.btn('Delete Script', 'del_script', 'danger', 'dilarang')],
      [U.btn('Add Produk', 'owner_custom_add', 'success', 'plus'), U.btn('Delete Produk', 'owner_custom_delmenu', 'danger', 'dilarang')],
      [U.btn('Add API Panel', 'owner_panel_api', 'success', 'plus'), U.btn('Delete API Panel', 'owner_panel_del', 'danger', 'dilarang')],
      [U.btn('Add API DO', 'owner_do_keys', 'success', 'plus'), U.btn('Delete API DO', 'owner_do_del', 'danger', 'dilarang')],
      [U.btn('Add Nomor WhatsApp', 'owner_nokosm_addcat_wa', 'success', 'plus'), U.btn('Delete Nomor WhatsApp', 'owner_nokosm_list_wa', 'danger', 'dilarang')],
      [U.btn('Add Nomor Telegram', 'owner_noktel_add', 'success', 'plus'), U.btn('Delete Nomor Telegram', 'owner_noktel_stock', 'danger', 'dilarang')],
      [U.btn('Add App', 'add_app', 'success', 'plus'), U.btn('Delete App', 'del_app', 'danger', 'dilarang')],
      [U.btn('Produk Custom', 'owner_custom_products', 'primary', 'product'), U.btn('Role Layanan', 'owner_roles', 'primary', 'crown')],
      [U.btn('Stok Nomor Telegram', 'owner_noktel', 'primary', 'telegram'), U.btn('Stok Nomor WhatsApp', 'owner_nokosm', 'primary', 'product')],
      [U.btnBack('menu_owner')],
    ],
  };

  return { html, kb };
}

function delConfirm(ctx, judul, tabel, yesLabel, yesData, noData) {
  const html = U.rmJudul(pe('🗑'), U.mb(judul)) + U.rmTabel(tabel) + U.rmCatatan('Yakin? Tindakan ini tidak bisa dibatalkan.');
  const kb = {
    inline_keyboard: [[U.btn(yesLabel, yesData, 'danger', 'dilarang'), U.btn('Batal', noData, 'primary', 'refresh')]],
  };
  return editMenuMessage(ctx, html, { parse_mode: 'HTML', reply_markup: kb });
}

function rolesView() {
  const roles = getRoles();
  const body = roles.length
    ? roles
        .map(
          (r) =>
            `<tr><td>${pe('👑')} <b>${U.esc(r.name)}</b></td><td>${
              (r.types || []).map((t) => `${U.esc(t.name)} ${toRupiah(t.price)}`).join('<br/>') || '-'
            }</td></tr>`
        )
        .join('')
    : '<tr><td colspan="2">Belum ada role layanan.</td></tr>';
  const html = U.rmJudul(pe('👑'), U.mb('ROLE LAYANAN')) + `<table bordered striped compact><tr><th>Role</th><th>Jenis & Harga</th></tr>${body}</table>`;
  const rows = [[U.btn('Tambah Role Baru', 'owner_role_add', 'success', 'plus')]];
  roles.forEach((r, i) => rows.push([U.btn(`Kelola: ${r.name}`, `owner_role_view_${i}`, 'primary', 'crown')]));
  rows.push([U.btnBack('owner_layanan')]);
  return { html, kb: { inline_keyboard: rows } };
}

function roleViewScreen(ctx, i) {
  const g = getRoles()[i];
  if (!g) return ctx.answerCbQuery('Role tidak ditemukan', { show_alert: true }).catch(() => {});
  const types = g.types || [];
  const rows = [[{ text: '➕ Tambah Jenis Role', callback_data: `owner_role_addtype_${i}`, style: 'success' }]];
  types.forEach((t, j) =>
    rows.push([{ text: `🗑 Hapus: ${t.name} • ${toRupiah(t.price)}`, callback_data: `owner_role_deltype_${i}_${j}`, style: 'danger' }])
  );
  rows.push([{ text: '🗑 Hapus Role Ini', callback_data: `owner_role_del_${i}`, style: 'danger' }]);
  rows.push([{ text: '🔙 Kembali', callback_data: 'owner_roles', style: 'primary' }]);
  return editMenuMessage(
    ctx,
    `<b>${escCP(g.name)}</b>\nGrup: ${escCP(g.groupName || '-')}\nLink grup: ${escCP(g.groupUrl || '-')}\n\n<b>Jenis role:</b>\n${
      types.length ? types.map((t, j) => `${j + 1}. ${escCP(t.name)} — ${toRupiah(t.price)}`).join('\n') : 'Belum ada jenis role.'
    }`,
    { parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: rows } }
  );
}

/**
 * Register all owner commands and callback handlers on the Telegraf bot instance.
 * Every command and action enforces `requireOwner(ctx)`.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerOwnerHandlers(bot) {
  // ───────── OWNER TEST HELPERS & COMMANDS ─────────
  async function runTestRestok(ctx) {
    const targets = testimoniTargets();
    await ctx.reply('⏳ Tes notif produk baru ke: ' + (targets.join(', ') || '(testimoniChannel kosong)'));
    const res = await restokCard.postRestokToChannel(
      bot,
      targets,
      {
        kind: 'baru',
        botName: config.botName,
        rows: [
          ['Nama Produk', 'Produk Contoh'],
          ['Harga', toRupiah(15000)],
          ['ID Produk', 'custom_tes001'],
          ['Stok', '10'],
          ['Deskripsi', 'Ini pesan tes notifikasi produk baru'],
        ],
      },
      config.ownerId
    );
    return ctx.reply(
      res.ok
        ? `✅ Berhasil terkirim ke ${res.channel}`
        : `❌ Gagal: ${res.error}\n\nPastikan bot sudah jadi ADMIN di channel dan nama/ID channel di .env benar.`
    );
  }

  async function runTestAdmin(ctx) {
    await ctx.reply('⏳ Tes notif admin (kartu merah) ke: ' + (config.notifChannel || '(notifChannel kosong)'));
    const res = await notifCard.postNotifToChannel(bot, [config.notifChannel], {
      kind: 'bayar',
      botName: config.botName,
      rows: [
        ['User', 'Contoh User (123456789)'],
        ['Username', '@contoh_user'],
        ['Item', 'Produk Contoh'],
        ['Harga', toRupiah(15000)],
        ['Metode', 'QRIS OTOMATIS'],
      ],
    });
    return ctx.reply(
      res.ok
        ? `✅ Berhasil terkirim ke ${res.channel}`
        : `❌ Gagal: ${res.error}\n\nPastikan bot sudah jadi ADMIN di channel ${config.notifChannel}.`
    );
  }

  async function runTestNotif(ctx) {
    await ctx.reply('⏳ Tes kirim struk ke owner (foto + lipatan, tombol Broadcast).');
    const d = strukV16.buildData({
      trx: newTrxRef(),
      userId: '0',
      name: 'Contoh User',
      username: '@contoh_user',
      itemName: 'Tes Struk Transaksi',
      tipe: 'Produk Digital',
      details: [{ label: 'Catatan', value: 'Ini struk tes' }],
      qty: 1,
      nominal: 1000,
      kodeUnik: 0,
      total: 1000,
      metode: 'QRIS OTOMATIS',
    });
    const res = await strukV16.publish(bot, d, {
      onChannelFail: (err) => notifyOwnerChannelFail(err, bot),
    });
    const lines = res.results.map((r) => `${r.ok ? '✅' : '❌'} ${r.kind} ${r.id}${r.ok ? '' : ' — ' + r.error}`).join('\n');
    return ctx.reply(lines || 'Tidak ada tujuan.');
  }

  bot.command('testrestok', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    return runTestRestok(ctx);
  });

  bot.command('testadmin', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    return runTestAdmin(ctx);
  });

  bot.command('testnotif', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    return runTestNotif(ctx);
  });

  bot.command('tesqris', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    return runKipayTest(ctx);
  });

  bot.command('simqris', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const id = String(ctx.message?.text || '').split(/\s+/)[1];
    return runSimQris(ctx, id);
  });

  // ───────── OWNER SUB-MENUS: AUDIO START, TES NOTIF, SIMULASI SANDBOX ─────────
  bot.action('owner_audio_menu', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    if (userState[ctx.from.id]?.step === 'WAITING_START_AUDIO') delete userState[ctx.from.id];
    const v = buildAudioMenuView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('owner_audio_set', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_START_AUDIO' };
    return editMenuMessage(
      ctx,
      '<blockquote><b>🎵 SET AUDIO START</b>\n\nKirim file <b>Audio / Voice Note (MP3/OGG)</b> sekarang untuk dijadikan lagu sambutan <code>/start</code>.\n\n<i>Atau tekan Batal untuk kembali.</i></blockquote>',
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[U.btn('Batal', 'owner_audio_menu', 'danger', 'dilarang')]] } }
    );
  });

  bot.action('owner_audio_del', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    startMedia.clearCustomAudio();
    if (userState[ctx.from.id]?.step === 'WAITING_START_AUDIO') delete userState[ctx.from.id];
    await ctx.answerCbQuery('✅ Lagu /start dihapus.').catch(() => {});
    const v = buildAudioMenuView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('owner_test_menu', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const v = buildTestMenuView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('owner_run_testrestok', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery('⏳ Menjalankan tes restok...').catch(() => {});
    return runTestRestok(ctx);
  });

  bot.action('owner_run_testadmin', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery('⏳ Menjalankan tes notif admin...').catch(() => {});
    return runTestAdmin(ctx);
  });

  bot.action('owner_run_testnotif', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery('⏳ Menjalankan tes struk V16...').catch(() => {});
    return runTestNotif(ctx);
  });

  bot.action('kipay_sim_prompt', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_SIMQRIS_ID' };
    return editMenuMessage(
      ctx,
      '<blockquote><b>⚡ SIMULASI BAYAR SANDBOX</b>\n\nKirim <b>TRX_ID</b> KiPay sandbox yang ingin disimulasikan pembayarannya.\n\n<i>Tip: Klik "Tes Buat QRIS" dulu untuk dapat tombol simulasi 1-klik otomatis.</i></blockquote>',
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[U.btn('Batal', 'change_payment', 'danger', 'dilarang')]] } }
    );
  });

  bot.action(/^kipay_sim_now:(.+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery('⏳ Mensimulasikan pembayaran...').catch(() => {});
    return runSimQris(ctx, ctx.match[1]);
  });

  // ───────── MENU OWNER & SETTINGS ─────────
  bot.action('menu_owner', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const st = userState[ctx.from.id];
    if (st && (st.step === 'WAITING_SCRIPT_FILE' || st.step === 'WAITING_SCRIPT_DETAIL')) {
      delete userState[ctx.from.id];
    }
    return showOwnerMenu(ctx);
  });

  bot.action('menu_setting', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showSettingView(ctx);
  });

  bot.action(/^toggle_(notifStart|notifTransaksi|notifProduk|broadcastRestok|restokMode)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const key = ctx.match[1];
    if (key === 'broadcastRestok' && settingsRepo.get('broadcastRestok') === undefined) {
      settingsRepo.set('broadcastRestok', true);
    }
    const v0 = settingsRepo.toggle(key);
    await ctx.answerCbQuery(v0 ? 'Diaktifkan' : 'Dimatikan').catch(() => {});
    return showSettingView(ctx);
  });

  bot.action('toggle_restok', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const v0 = settingsRepo.toggle('restokMode');
    await ctx.answerCbQuery(v0 ? 'Mode Restok AKTIF' : 'Mode Restok NONAKTIF').catch(() => {});
    const stats = buildStartStats(ctx);
    const msgId = ctx.callbackQuery?.message?.message_id;
    try {
      await sendRichStart(ctx, stats, { edit: msgId });
    } catch (err) {
      console.error('[owner] toggle_restok sendRichStart error:', err?.message || err);
    }
  });

  // ───────── CUSTOM PRODUCTS CRUD ─────────
  bot.action('owner_custom_products', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    if (userState[ctx.from.id]?.step?.startsWith('CUSTOM_PRODUCT_')) {
      delete userState[ctx.from.id];
    }
    return showCustomProductOwnerMenu(ctx);
  });

  bot.action('owner_custom_add', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'CUSTOM_PRODUCT_NAME' };
    return editMenuMessage(ctx, '<b>➕ TAMBAH PRODUK BARU</b>\n\nKirim nama produk yang akan dijual.\nContoh: NOKTEL', {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'owner_custom_products', style: 'primary' }]] },
    });
  });

  bot.action(/^owner_custom_view_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const db = readDb();
    const i = Number(ctx.match[1]);
    const p = db.customProducts?.[i];
    if (!p) return ctx.answerCbQuery('Produk tidak ditemukan', { show_alert: true });
    await ctx.answerCbQuery().catch(() => {});
    const roles = p.roles || [];
    const roleTxt = roles.length
      ? roles.map((r, j) => `${j + 1}. ${escCP(r.name)} — ${toRupiah(r.price)}`).join('\n')
      : 'Tanpa role (langsung beli)';
    const rows = roles.map((r, j) => [
      { text: `🗑 Hapus role: ${r.name}`, callback_data: `owner_custom_delrole_${i}_${j}`, style: 'primary' },
    ]);
    rows.unshift([{ text: '➕ Tambah Role', callback_data: `owner_custom_addrole_${i}`, style: 'primary' }]);
    rows.push([{ text: '🗑 Hapus Produk', callback_data: `owner_custom_delete_${i}`, style: 'primary' }]);
    rows.push([{ text: '🔙 Kembali', callback_data: 'owner_custom_products', style: 'primary' }]);
    return editMenuMessage(
      ctx,
      `<b>${escCP(p.name)}</b>\nHarga: ${roles.length ? 'ikut role' : toRupiah(p.price)}\nLink produk: ${escCP(p.url) || 'Tidak ada'}\nLink grup: ${escCP(p.groupUrl) || 'Tidak ada'}\n\n<b>Role:</b>\n${roleTxt}\n\n${escCP(p.description)}`,
      {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: rows },
      }
    );
  });

  bot.action(/^owner_custom_addrole_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const i = Number(ctx.match[1]);
    const db = readDb();
    if (!db.customProducts?.[i]) return ctx.answerCbQuery('Produk tidak ditemukan', { show_alert: true });
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'CUSTOM_PRODUCT_ROLE_ADD', index: i };
    return editMenuMessage(
      ctx,
      `<b>➕ TAMBAH ROLE — ${escCP(db.customProducts[i].name)}</b>\n\nKirim role, 1 baris = 1 role, format <code>Nama|Harga</code>\nContoh:\n<code>Reseller|5000\nPartner|10000</code>`,
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: `owner_custom_view_${i}`, style: 'primary' }]] },
      }
    );
  });

  bot.action(/^owner_custom_delrole_(\d+)_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const db = readDb();
    const i = Number(ctx.match[1]);
    const j = Number(ctx.match[2]);
    const p = db.customProducts?.[i];
    if (!p || !p.roles?.[j]) return ctx.answerCbQuery('Role tidak ditemukan', { show_alert: true });
    p.roles.splice(j, 1);
    saveDb(db);
    await ctx.answerCbQuery('Role dihapus').catch(() => {});
    const pp = db.customProducts[i];
    if (!pp.roles.length && !(Number(pp.price) > 0)) {
      await ctx
        .reply(
          `⚠️ Produk <b>${escCP(pp.name)}</b> sekarang tanpa role dan belum punya harga. Tambah role baru atau hapus produknya.`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
    const roles = pp.roles || [];
    const rows = roles.map((r, k) => [
      { text: `🗑 Hapus role: ${r.name}`, callback_data: `owner_custom_delrole_${i}_${k}`, style: 'primary' },
    ]);
    rows.unshift([{ text: '➕ Tambah Role', callback_data: `owner_custom_addrole_${i}`, style: 'primary' }]);
    rows.push([{ text: '🗑 Hapus Produk', callback_data: `owner_custom_delete_${i}`, style: 'primary' }]);
    rows.push([{ text: '🔙 Kembali', callback_data: 'owner_custom_products', style: 'primary' }]);
    return editMenuMessage(ctx, `<b>${escCP(pp.name)}</b>\n✅ Role dihapus. Sisa role: ${roles.length}`, {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows },
    });
  });

  bot.action(/^owner_custom_delete_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const db = readDb();
    const i = Number(ctx.match[1]);
    if (!db.customProducts?.[i]) return ctx.answerCbQuery('Produk tidak ditemukan', { show_alert: true });
    db.customProducts.splice(i, 1);
    saveDb(db);
    await ctx.answerCbQuery('Produk dihapus').catch(() => {});
    return showCustomProductOwnerMenu(ctx);
  });

  // ───────── DELETE NUMBER, DO KEYS, VPS ORDERS, BACKUP, MANUAL PAY, PAYMENT SETTINGS ─────────
  bot.action('owner_delnum', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    let tg = 0;
    let wa = 0;
    try {
      tg = noktelRepo.read().filter((x) => x.status === 'available').length;
    } catch (err) {
      console.warn('[owner] gagal baca stok noktel:', err?.message || err);
    }
    try {
      wa = nokosmRepo.read().filter((x) => x.cat === 'wa' && x.status === 'available').length;
    } catch (err) {
      console.warn('[owner] gagal baca stok nokosm:', err?.message || err);
    }
    return editMenuMessage(
      ctx,
      `<blockquote><b>🗑 𝗗𝗘𝗟𝗘𝗧𝗘 𝗡𝗨𝗠𝗕𝗘𝗥</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n✈️ Nomor Telegram: ${tg} stok\n💬 Nomor WhatsApp: ${wa} stok\n\n🍂 Pilih jenis nomor yang ingin dihapus:</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✈️  𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿 𝗧𝗲𝗹𝗲𝗴𝗿𝗮𝗺', callback_data: 'owner_noktel_stock', style: 'primary' }],
            [{ text: '💬  𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿 𝗪𝗵𝗮𝘁𝘀𝗔𝗽𝗽', callback_data: 'owner_nokosm_list_wa', style: 'primary' }],
            [{ text: 'KEMBALI', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('owner_do_keys', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    return showDoKeysMenu(ctx);
  });

  bot.action(/^do_set_key:(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const keyIndex = parseInt(ctx.match[1], 10);
    userState[ctx.from.id] = { step: 'WAITING_DO_APIKEY', keyIndex };
    return editMenuMessage(
      ctx,
      `<blockquote>🔑 <b>GANTI API KEY DO #${keyIndex}</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Kirim API Key DigitalOcean baru untuk <b>Key #${keyIndex}</b>.\n\n` +
        `📌 Format: <code>dop_v1_xxxxxxxx...</code>\n\n` +
        `Kirim <code>-</code> (strip) untuk <b>mengosongkan</b> key ini.</blockquote>`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[{ text: '❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻', callback_data: 'owner_do_keys', style: 'primary' }]]),
      }
    );
  });

  bot.action('list_vps_orders', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    try {
      const vpsDB = readVpsOrders();
      if (!Array.isArray(vpsDB) || vpsDB.length === 0) {
        return safeReply(ctx, '<blockquote>📭 Belum ada data VPS yang terjual.</blockquote>', { parse_mode: 'HTML' });
      }

      let message = '<b>📋 DAFTAR ORDER VPS</b>\n\n';
      vpsDB.forEach((vps, i) => {
        message += `<b>${i + 1}. ${escapeHtml(vps.hostname)}</b>\n`;
        message += `<code>   User:</code> ${escapeHtml(vps.username)} (${escapeHtml(vps.userId)})\n`;
        message += `<code>   IP:</code> ${escapeHtml(vps.ip)}\n`;
        message += `<code>   Region:</code> ${escapeHtml(vps.region)}\n`;
        message += `<code>   DropletID:</code> <code>${escapeHtml(vps.dropletId)}</code>\n`;
        message += `<code>   Paket:</code> ${escapeHtml(vps.paket)}\n`;
        message += `<code>   Harga:</code> ${toRupiah(vps.harga)}\n`;
        message += `<code>   Tanggal:</code> ${escapeHtml(vps.created)}\n\n`;
      });

      return safeReply(ctx, message, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('𝗞𝗲𝗺𝗯𝗮𝗹𝗶', 'menu_owner')]]),
      });
    } catch (error) {
      console.error('Error reading VPS data:', error);
      return safeReply(ctx, '<blockquote>❌ Gagal membaca data VPS.</blockquote>', { parse_mode: 'HTML' });
    }
  });

  bot.action('backup_database', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery('⏳ Memproses Full Backup...', { show_alert: false }).catch(() => {});
    await safeReply(
      ctx,
      '<blockquote>📦 <b>Sedang mempacking seluruh Source Code & Database...</b>\n<i>Mohon tunggu, proses tergantung ukuran file.</i></blockquote>',
      { parse_mode: 'HTML' }
    );
    try {
      await backup.createAndSendFullBackup(bot, ctx.chat.id);
      await safeReply(ctx, '✅ <b>Backup SC Terkirim ke Owner!</b>', { parse_mode: 'HTML' }).catch(() => {});
    } catch (err) {
      console.error('[owner] backup_database error:', err?.message || err);
      await safeReply(ctx, '❌ Gagal membuat/mengirim backup.', { parse_mode: 'HTML' }).catch(() => {});
    }
  });

  bot.action('manual_payments_menu', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const payments = readManualPayments();
    const pendingCount = payments.filter((p) => p.status === 'pending').length;

    return safeReply(
      ctx,
      `<blockquote><b>🧾 𝗠𝗲𝗻𝘂 𝗣𝗮𝘆𝗺𝗲𝗻𝘁 𝗠𝗮𝗻𝘂𝗮𝗹</b>\n<b>𝖯𝖾𝗇𝖽𝗂𝗇𝗀:</b> ${pendingCount}</blockquote>`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('📋 𝗟𝗶𝘀𝘁 𝗣𝗲𝗻𝗱𝗶𝗻𝗴', 'list_pending_payments')],
          [Markup.button.callback('📜 𝗔𝗹𝗹 𝗣𝗮𝘆𝗺𝗲𝗻𝘁', 'list_all_payments')],
          [Markup.button.callback('𝗞𝗲𝗺𝗯𝗮𝗹𝗶', 'menu_owner')],
        ]),
      }
    );
  });

  bot.action('list_pending_payments', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const payments = readManualPayments();
    const pending = payments.filter((p) => p.status === 'pending');

    if (pending.length === 0) {
      await safeReply(ctx, '⏳ 𝗧𝗶𝗱𝗮𝗸 𝗔𝗱𝗮 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗬𝗮𝗻𝗴 𝗦𝗲𝗱𝗮𝗻𝗴 𝗣𝗲𝗻𝗱𝗶𝗻𝗴');
      return showOwnerMenu(ctx);
    }

    for (let i = 0; i < pending.length; i += 1) {
      const p = pending[i];
      const paymentId = p.id ?? payments.indexOf(p);
      const message =
        `<b>📋 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗣𝗲𝗻𝗱𝗶𝗻𝗴 #${i + 1}</b>\n\n` +
        `<b>👤 ${escapeHtml(p.userName || '-')} (${escapeHtml(p.userId)})</b>\n` +
        `<code>   𝗜𝘁𝗲𝗺 :</code> ${escapeHtml(p.itemName || '-')}\n` +
        `<code>   𝗔𝗺𝗼𝘂𝗻𝘁 :</code> ${toRupiah(p.amount)}\n` +
        `<code>   𝗧𝗶𝗺𝗲 :</code> ${new Date(p.timestamp).toLocaleString('id-ID')}`;

      const inlineKeyboard = [
        [
          {
            text: p.productData?.type === 'topup_saldo' ? '✅ Terima & Tambah Saldo' : '✅ Terima & Kirim Produk',
            callback_data: `approve_payment_${paymentId}`,
            style: 'success',
          },
          {
            text: '❌ Batalkan Transferan',
            callback_data: `reject_payment_${paymentId}`,
            style: 'danger',
          },
        ],
      ];
      if (i === pending.length - 1) {
        inlineKeyboard.push([Markup.button.callback('𝗞𝗲𝗺𝗯𝗮𝗹𝗶', 'manual_payments_menu')]);
      }

      await safeReply(ctx, message, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: inlineKeyboard },
      });
    }
  });

  bot.action('list_all_payments', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const payments = readManualPayments();

    if (payments.length === 0) {
      await safeReply(ctx, '❌ 𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗥𝗶𝘄𝗮𝘆𝗮𝘁 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗠𝗮𝗻𝘂𝗮𝗹.');
      return showOwnerMenu(ctx);
    }

    let message = '<b>📜 𝗕𝗲𝗿𝗶𝗸𝘂𝘁 𝗥𝗶𝘄𝗮𝘆𝗮𝘁 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗠𝗮𝗻𝘂𝗮𝗹</b>\n\n';
    payments.forEach((p, i) => {
      const st = String(p.status || '').toLowerCase();
      const statusEmoji = st === 'approved' ? '✅' : st === 'rejected' ? '❌' : '⏳';
      message += `<b>${i + 1}. ${statusEmoji} ${escapeHtml(p.userName || '-')}</b>\n`;
      message += `<code>   𝗜𝘁𝗲𝗺 :</code> ${escapeHtml(p.itemName || '-')}\n`;
      message += `<code>   𝗔𝗺𝗼𝘂𝗻𝘁 :</code> ${toRupiah(p.amount)}\n`;
      message += `<code>   𝗦𝘁𝗮𝘁𝘂𝘀 :</code> ${escapeHtml(p.status || '-')}\n`;
      message += `<code>   𝗧𝗶𝗺𝗲 :</code> ${new Date(p.timestamp).toLocaleString('id-ID')}\n\n`;
    });

    return safeReply(ctx, message, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('𝗞𝗲𝗺𝗯𝗮𝗹𝗶', 'manual_payments_menu')]]),
    });
  });

  bot.action('change_payment', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const v = paymentMenuView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action(/^toggle_qris_(manual|auto)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const k = ctx.match[1] === 'manual' ? 'qrisManual' : 'qrisAuto';
    const on = settingsRepo.toggle(k);
    await ctx
      .answerCbQuery(`${ctx.match[1] === 'manual' ? 'QRIS Manual' : 'QRIS Otomatis'} ${on ? 'AKTIF' : 'NONAKTIF'}`)
      .catch(() => {});
    const v = paymentMenuView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('set_kipay_key', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'SET_KIPAY_KEY' };
    return safeReply(
      ctx,
      '<blockquote>Kirim <b>API Key KiPay</b> (contoh <code>qpg_pub_xxxx</code>) atau link pembayaran KiPay-mu. Pesan akan dihapus otomatis.</blockquote>',
      { parse_mode: 'HTML' }
    );
  });

  bot.action('kipay_test', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery('Membuat QRIS tes...').catch(() => {});
    return runKipayTest(ctx);
  });

  bot.action('owner_panel', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    db.isPanelOpen = !db.isPanelOpen;
    saveDb(db);
    const status = db.isPanelOpen ? '🟢 𝗣𝗮𝗻𝗲𝗹 𝗢𝗻𝗹𝗶𝗻𝗲' : '🔴 𝗣𝗮𝗻𝗲𝗹 𝗢𝗳𝗳𝗹𝗶𝗻𝗲';
    return safeReply(ctx, `<b>🚀 𝗦𝘁𝗮𝘁𝘂𝘀 𝗣𝗮𝗻𝗲𝗹 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴 :</b> ${status}`, { parse_mode: 'HTML' });
  });

  bot.action('owner_panel_legal', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    db.isPanelLegalOpen = !db.isPanelLegalOpen;
    saveDb(db);
    const status = db.isPanelLegalOpen ? '🟢 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗢𝗻𝗹𝗶𝗻𝗲' : '🔴 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗢𝗳𝗳𝗹𝗶𝗻𝗲';
    return safeReply(ctx, `<b>🚀 𝗦𝘁𝗮𝘁𝘂𝘀 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴 :</b> ${status}`, { parse_mode: 'HTML' });
  });

  bot.action('owner_broadcast', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_BROADCAST' };
    return editMenuMessage(
      ctx,
      '📨 <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗧𝗲𝗸𝘀/𝗙𝗼𝘁𝗼 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁..</b>\n🍂 𝗧𝗲𝗸𝗮𝗻 𝗕𝘂𝘁𝘁𝗼𝗻 𝗗𝗶𝗯𝗮𝘄𝗮𝗵 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁', 'cancel_broadcast')]]),
      }
    );
  });

  bot.action('cancel_broadcast', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    if (userState[ctx.from.id]?.step === 'WAITING_BROADCAST') {
      delete userState[ctx.from.id];
      await safeReply(ctx, '❌ 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁 𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗗𝗶𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.');
      return showOwnerMenu(ctx);
    }
  });

  // ───────── GAME / SCRIPT / APP CRUD ─────────
  bot.action('add_game', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_GAME_TEXT' };
    return safeReply(
      ctx,
      '<blockquote><b>🎮 𝗔𝗗𝗗 𝗔𝗞𝗨𝗡 𝗚𝗔𝗠𝗘</b>\n\nKirim data dengan format:\n<code>nama game|game type|harga|deskripsi|link foto</code>\n\n<b>Contoh:</b>\n<code>Free Fire Akun Pro|freefire|50000|Akun pro skin lengkap|https://example.com/foto.jpg</code>\n\n<b>Game Type:</b> freefire, mobilelegends, roblox</blockquote>',
      { parse_mode: 'HTML' }
    );
  });

  bot.action('del_game', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const gamesDB = readGamesDB();
    if (gamesDB.length === 0) {
      return ctx.editMessageText(
        'Belum ada akun game.',
        Markup.inlineKeyboard([
          [
            {
              text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
              callback_data: 'menu_owner',
              style: 'danger',
              icon_custom_emoji_id: '5352759161945867747',
            },
          ],
        ])
      );
    }

    const buttons = gamesDB.map((game, i) => [Markup.button.callback(`❌ ${game.name} (${game.gameType})`, `delete_game_${i}`)]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_owner',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);
    return ctx.editMessageText('<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗔𝗸𝘂𝗻 𝗚𝗮𝗺𝗲 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗗𝗶𝗵𝗮𝗽𝘂𝘀 :</b></blockquote>', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  });

  bot.action(/^delete_game_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const gamesDB = readGamesDB();
    const game = gamesDB[idx];
    if (!game) {
      await ctx.answerCbQuery('❌ Game tidak ditemukan.').catch(() => {});
      return showOwnerMenu(ctx);
    }
    gamesDB.splice(idx, 1);
    saveGamesDB(gamesDB);
    await ctx.answerCbQuery(`✅ Game ${game?.name || 'Item'} berhasil dihapus.`).catch(() => {});
    return showOwnerMenu(ctx);
  });

  bot.action('list_games', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const gamesDB = readGamesDB();
    if (gamesDB.length === 0) return safeReply(ctx, 'Tidak ada akun game.');

    for (let i = 0; i < gamesDB.length; i += 1) {
      const game = gamesDB[i];
      const stock = game.accounts ? game.accounts.length : 0;
      const text = `<blockquote><b>🎮 ${escapeHtml(game.name)}</b>\n<b>├⌑ 🎮 𝖳𝗂𝗉𝖾 :</b> ${escapeHtml(game.gameType)}\n<b>├⌑ 💰 𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(game.price)}\n<b>├⌑ 📦 𝖲𝗍𝗈𝖼𝗄 :</b> ${stock}\n<b>└⌑ 📝 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂 :</b> ${escapeHtml(game.description || '')}</blockquote>`;
      const buttons = [
        [Markup.button.callback('📄 𝗟𝗶𝘀𝘁 𝗔𝗰𝗰𝗼𝘂𝗻𝘁', `list_game_accounts_${i}`)],
        [Markup.button.callback('➕ 𝗧𝗮𝗺𝗯𝗮𝗵 𝗔𝗸𝘂𝗻', `add_account_to_game_${i}`)],
      ];
      await safeReply(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
    }
  });

  bot.action(/^list_game_accounts_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const gamesDB = readGamesDB();
    const game = gamesDB[idx];
    if (!game) return ctx.answerCbQuery('❌ Game tidak ditemukan.');
    const accounts = game.accounts || [];
    let txt = `<b>📄 List Accounts - ${escapeHtml(game.name)}</b>\n<b>Stock:</b> ${accounts.length}\n\n`;
    if (!accounts.length) txt += '<i>Belum ada akun.</i>\n';
    accounts.forEach((a, i) => {
      txt += `<b>${i + 1}.</b> Email: ${escapeHtml(a.email)} | Pass: ${escapeHtml(a.password)}\n`;
    });
    await ctx.answerCbQuery().catch(() => {});
    return safeReply(ctx, txt, { parse_mode: 'HTML' });
  });

  bot.action(/^add_account_to_game_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const gamesDB = readGamesDB();
    if (!gamesDB[idx]) return ctx.answerCbQuery('❌ Game tidak ditemukan.');
    userState[ctx.from.id] = { step: 'WAITING_GAME_ACCOUNT', gameIndex: idx };
    await ctx.answerCbQuery().catch(() => {});
    return safeReply(
      ctx,
      '<blockquote><b>✏️ Kirim akun game dengan format:</b>\n<code>email|password|additional info</code>\n\n<b>Contoh:</b>\n<code>player123@gmail.com|password123|Level 100, Skin Pro</code></blockquote>',
      { parse_mode: 'HTML' }
    );
  });

  bot.action('add_script', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    userState[ctx.from.id] = { step: 'WAITING_SCRIPT_FILE', multi: true, added: 0 };
    await ctx.answerCbQuery().catch(() => {});
    return safeReply(
      ctx,
      `<blockquote><b>📥 𝗖𝗔𝗥𝗔 𝗠𝗘𝗡𝗔𝗠𝗕𝗔𝗛𝗞𝗔𝗡 𝗦𝗖𝗥𝗜𝗣𝗧</b>\n<b>├⌑ 𝖪𝗂𝗋𝗂𝗆 𝖥𝗂𝗅𝖾 𝖲𝖼𝗋𝗂𝗉𝗍 (𝖶𝖺𝗃𝗂𝖻 .𝗓𝗂𝗉)</b>\n<b>├⌑ 𝖫𝖺𝗅𝗎 𝗄𝗂𝗋𝗂𝗆 𝖭𝖺𝗆𝖺 | 𝖧𝖺𝗋𝗀𝖺 | 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂</b>\n<b>└⌑ 𝖡𝗈𝗍 𝗈𝗍𝗈𝗆𝖺𝗍𝗂𝗌 𝗆𝗂𝗇𝗍𝖺 𝗌𝖼𝗋𝗂𝗉𝗍 𝗯𝗲𝗿𝗶𝗸𝘂𝘁𝗻𝘆𝗮 𝗌𝖾𝗆𝗉𝖺𝗂 𝗄𝖺𝗆𝗎 𝗍𝖾𝗄𝖺𝗇 𝗦𝗘𝗟𝗘𝗦𝗔𝗜</b></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜', callback_data: 'add_script_done', style: 'success' }],
            [{ text: '🔙 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗻𝗮𝗺𝗯𝗮𝗵𝗸𝗮𝗻 𝗦𝗰𝗿𝗶𝗽𝘁', callback_data: 'menu_owner', style: 'danger' }],
          ],
        },
      }
    );
  });

  bot.action('add_script_done', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const st = userState[ctx.from.id];
    const added = st && st.added ? st.added : 0;
    if (st && (st.step === 'WAITING_SCRIPT_FILE' || st.step === 'WAITING_SCRIPT_DETAIL')) {
      delete userState[ctx.from.id];
    }
    const total = (readDb().scripts || []).length;
    return editMenuMessage(
      ctx,
      `<blockquote><b>✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜 𝗠𝗘𝗡𝗔𝗠𝗕𝗔𝗛 𝗦𝗖𝗥𝗜𝗣𝗧</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📦 Script ditambahkan: <b>${added}</b>\n📂 Total script di toko: <b>${total}</b>\n\n🍂 Semua script sudah muncul di tombol <b>ORDER SCRIPT</b>.</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '➕ 𝗧𝗮𝗺𝗯𝗮𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗟𝗮𝗴𝗶', callback_data: 'add_script', style: 'primary' }],
            [{ text: 'KEMBALI', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action('add_app', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_APP_TEXT' };
    return safeReply(
      ctx,
      '<blockquote><b>✏️ 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗗𝗲𝗻𝗴𝗮𝗻 𝗙𝗼𝗿𝗺𝗮𝘁 :</b>\n<code>└⌑ 𝖭𝖺𝗆𝖺 | 𝖧𝖺𝗋𝗀𝖺 | 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂</code>\n\n<b>🍂 𝖤𝗑𝖺𝗆𝗉𝗅𝖾 :</b>\n<code>𝖢𝖠𝖭𝖵𝖠 𝖯𝖱𝖮 | 𝟥𝟢𝟢𝟢 | 𝖠𝗄𝗌𝖾𝗌 𝖯𝗋𝖾𝗆𝗂𝗎𝗆 𝖠𝖼𝗍𝗂𝗏𝖾</code></blockquote>',
      { parse_mode: 'HTML' }
    );
  });

  bot.action('del_script', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    if (db.scripts.length === 0) {
      return ctx.editMessageText(
        'Belum ada produk script.',
        Markup.inlineKeyboard([
          [
            {
              text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
              callback_data: 'menu_owner',
              style: 'danger',
              icon_custom_emoji_id: '5352759161945867747',
            },
          ],
        ])
      );
    }

    const buttons = db.scripts.map((sc, i) => [Markup.button.callback(`❌ ${sc.nama}`, `delete_sc_${i}`)]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_owner',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);
    return ctx
      .editMessageText('<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗔𝗻𝗱𝗮 𝗛𝗮𝗽𝘂𝘀 :</b></blockquote>', {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard(buttons),
      })
      .catch(() =>
        safeReply(ctx, '<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗔𝗻𝗱𝗮 𝗛𝗮𝗽𝘂𝘀 :</b></blockquote>', {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard(buttons),
        })
      );
  });

  bot.action('del_app', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    if ((db.apps || []).length === 0) {
      return ctx.editMessageText(
        'Belum ada app.',
        Markup.inlineKeyboard([
          [
            {
              text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
              callback_data: 'menu_owner',
              style: 'danger',
              icon_custom_emoji_id: '5352759161945867747',
            },
          ],
        ])
      );
    }

    const buttons = db.apps.map((a, i) => [Markup.button.callback(`❌ ${a.nama}`, `delete_app_${i}`)]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_owner',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);
    return ctx.editMessageText('<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗗𝗶𝗵𝗮𝗽𝘂𝘀 :</b></blockquote>', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  });

  bot.action('list_apps', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    if ((db.apps || []).length === 0) return safeReply(ctx, 'Tidak ada app.');
    for (let i = 0; i < db.apps.length; i += 1) {
      const x = db.apps[i];
      const stock = (x.accounts || []).length;
      const text = `<blockquote><b>📱 ${escapeHtml(x.nama)}</b>\n<b>├⌑ 💰 𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(x.harga)}\n<b>└⌑ 📦 𝖲𝗍𝗈𝖼𝗄 :</b> ${stock}\n${escapeHtml(x.deskripsi || '')}</blockquote>`;
      const buttons = [[Markup.button.callback('📄 𝗟𝗶𝘀𝘁 𝗔𝗰𝗰𝗼𝘂𝗻𝘁', `list_accounts_${i}`)]];
      await safeReply(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
    }
  });

  // ───────── KELOLA LAYANAN HUB & DELETE CONFIRMATIONS ─────────
  bot.action('owner_layanan', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    if (/^ADD_ROLE_/.test(String(userState[ctx.from.id]?.step || ''))) {
      delete userState[ctx.from.id];
    }
    const v = layananHub();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('owner_custom_delmenu', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const products = readDb().customProducts || [];
    const rows = products.slice(0, 40).map((p, i) => [
      U.btn(`Hapus: ${String(p.name).slice(0, 30)}`, `owner_custom_delask_${i}`, 'danger', 'dilarang'),
    ]);
    rows.push([U.btnBack('owner_layanan')]);
    const html =
      U.rmJudul(pe('🗑'), U.mb('DELETE PRODUK')) +
      U.rmCatatan(products.length ? 'Pilih produk yang mau dihapus.' : 'Belum ada produk custom.');
    return editMenuMessage(ctx, html, { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } });
  });

  bot.action(/^owner_custom_delask_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const i = Number(ctx.match[1]);
    const p = (readDb().customProducts || [])[i];
    if (!p) return ctx.answerCbQuery('Produk tidak ditemukan', { show_alert: true }).catch(() => {});
    await ctx.answerCbQuery().catch(() => {});
    return delConfirm(
      ctx,
      'HAPUS PRODUK',
      [[`${pe('🛒')} Produk`, `<b>${escCP(p.name)}</b>`]],
      'Ya, hapus',
      `owner_custom_delete_${i}`,
      'owner_custom_delmenu'
    );
  });

  bot.action('owner_panel_del', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const dom = String(config.panel?.domain || '');
    if (!dom) {
      return editMenuMessage(
        ctx,
        U.rmJudul(pe('🗑'), U.mb('DELETE API PANEL')) + U.rmCatatan('API Panel belum diisi.'),
        { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[U.btnBack('owner_layanan')]] } }
      );
    }
    return delConfirm(
      ctx,
      'HAPUS API PANEL',
      [[`${pe('🔐')} Domain`, `<code>${escCP(dom)}</code>`]],
      'Ya, hapus',
      'owner_panel_delgo',
      'owner_layanan'
    );
  });

  bot.action('owner_panel_delgo', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    clearPanelApi();
    Object.assign(config.panel, { domain: '', apikey: '', clientKey: '', nestId: 0, eggId: 0, locationId: 0 });
    runtimeFlags.botEggChecked = false;
    await ctx.answerCbQuery('API Panel dihapus').catch(() => {});
    const v = layananHub();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('owner_do_del', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const keys = getApiKeys();
    const rows = [];
    keys.forEach((k, i) => {
      if (k && k.trim() !== '' && k.trim() !== '-') {
        rows.push([U.btn(`Hapus Key #${i + 1} (...${String(k).slice(-6)})`, `do_clear_ask:${i + 1}`, 'danger', 'dilarang')]);
      }
    });
    rows.push([U.btnBack('owner_layanan')]);
    const html =
      U.rmJudul(pe('🗑'), U.mb('DELETE API DO')) +
      U.rmCatatan(rows.length > 1 ? 'Pilih API Key DO yang mau dihapus.' : 'Belum ada API Key DO yang terisi.');
    return editMenuMessage(ctx, html, { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } });
  });

  bot.action(/^do_clear_ask:(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const n = Number(ctx.match[1]);
    const k = getApiKeys()[n - 1];
    if (!k || k.trim() === '' || k.trim() === '-') {
      return ctx.answerCbQuery('Key sudah kosong', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    return delConfirm(
      ctx,
      'HAPUS API KEY DO',
      [[`${pe('🔐')} Key #${n}`, `<code>...${escCP(String(k).slice(-8))}</code>`]],
      'Ya, hapus',
      `do_clear_go:${n}`,
      'owner_do_del'
    );
  });

  bot.action(/^do_clear_go:(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = Number(ctx.match[1]) - 1;
    const keys = getApiKeys();
    while (keys.length <= idx) keys.push('');
    keys[idx] = '';
    doKeysRepo.saveDoKeys(keys);
    config.ApiDO = [...keys];

    await ctx.answerCbQuery('API Key DO dihapus').catch(() => {});
    const rows = [];
    keys.forEach((k, i) => {
      if (k && k.trim() !== '' && k.trim() !== '-') {
        rows.push([U.btn(`Hapus Key #${i + 1} (...${String(k).slice(-6)})`, `do_clear_ask:${i + 1}`, 'danger', 'dilarang')]);
      }
    });
    rows.push([U.btnBack('owner_layanan')]);
    return editMenuMessage(
      ctx,
      U.rmJudul(pe('🗑'), U.mb('DELETE API DO')) + U.rmCatatan(`Key #${idx + 1} dihapus.`),
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  // ───────── ROLES CRUD ─────────
  bot.action('owner_roles', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    if (/^ADD_ROLE_/.test(String(userState[ctx.from.id]?.step || ''))) {
      delete userState[ctx.from.id];
    }
    const v = rolesView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action('owner_role_add', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'ADD_ROLE_NAME' };
    return editMenuMessage(
      ctx,
      '<b>➕ TAMBAH ROLE BARU</b>\n\nKirim nama role.\nContoh: <code>ROLE RESELLER</code>',
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'owner_roles', style: 'danger' }]] },
      }
    );
  });

  bot.action(/^owner_role_view_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return roleViewScreen(ctx, Number(ctx.match[1]));
  });

  bot.action(/^owner_role_addtype_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const i = Number(ctx.match[1]);
    if (!getRoles()[i]) return ctx.answerCbQuery('Role tidak ditemukan', { show_alert: true }).catch(() => {});
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'ADD_ROLE_TYPE_ADD', index: i };
    return editMenuMessage(
      ctx,
      `<b>➕ TAMBAH JENIS ROLE — ${escCP(getRoles()[i].name)}</b>\n\n1 baris = 1 jenis, format <code>Nama|Harga</code>\nContoh:\n<code>Reseller|5000\nPartner|10000</code>`,
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: `owner_role_view_${i}`, style: 'danger' }]] },
      }
    );
  });

  bot.action(/^owner_role_deltype_(\d+)_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    getRoles();
    const i = Number(ctx.match[1]);
    const j = Number(ctx.match[2]);
    const d2 = readDb();
    const g = d2.roles?.[i];
    if (!g || !g.types?.[j]) return ctx.answerCbQuery('Jenis role tidak ditemukan', { show_alert: true }).catch(() => {});
    d2.roles[i].types.splice(j, 1);
    saveDb(d2);
    await ctx.answerCbQuery('Jenis role dihapus').catch(() => {});
    return roleViewScreen(ctx, i);
  });

  bot.action(/^owner_role_del_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    getRoles();
    const d2 = readDb();
    const i = Number(ctx.match[1]);
    if (!d2.roles?.[i]) return ctx.answerCbQuery('Role tidak ditemukan', { show_alert: true }).catch(() => {});
    d2.roles.splice(i, 1);
    saveDb(d2);
    await ctx.answerCbQuery('Role dihapus').catch(() => {});
    const v = rolesView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  // ───────── SCRIPT / APP / ACCOUNT DELETE & LIST ─────────
  bot.action(/^delete_sc_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    try {
      const idx = parseInt(ctx.match[1], 10);
      const db = readDb();
      const sc = db.scripts[idx];

      if (!sc) {
        return ctx.answerCbQuery('❌ Script tidak ditemukan.');
      }

      db.scripts.splice(idx, 1);
      saveDb(db);

      await ctx.answerCbQuery('✅ Script berhasil dihapus!');
      return ctx
        .editMessageText(
          '✔️ Script berhasil dihapus.',
          Markup.inlineKeyboard([
            [
              {
                text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
                callback_data: 'menu_owner',
                style: 'danger',
                icon_custom_emoji_id: '5352759161945867747',
              },
            ],
          ])
        )
        .catch(() => safeReply(ctx, '✔️ Script berhasil dihapus.'));
    } catch (e) {
      console.error('delete_sc error:', e);
    }
  });

  bot.action(/^delete_app_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const db = readDb();
    const app = db.apps[idx];
    if (!app) {
      await ctx.answerCbQuery('❌ App tidak ditemukan.').catch(() => {});
      const v = layananHub();
      return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
    }
    db.apps.splice(idx, 1);
    saveDb(db);
    await ctx.answerCbQuery(`✅ App ${app?.nama || 'Item'} berhasil dihapus.`).catch(() => {});
    const v = layananHub();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action(/^list_accounts_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const db = readDb();
    const app = db.apps[idx];
    if (!app) return ctx.answerCbQuery('❌ App tidak ditemukan.');
    const accounts = app.accounts || [];
    let txt = `<b>📄 List Accounts - ${escapeHtml(app.nama)}</b>\n<b>Stock:</b> ${accounts.length}\n\n`;
    if (!accounts.length) txt += '<i>Belum ada akun.</i>\n';
    accounts.forEach((a, i) => {
      txt += `<b>${i + 1}.</b> ${escapeHtml(a.user)} | ${escapeHtml(a.pass)} | ${escapeHtml(a.link)} | ${escapeHtml(a.desc || '-')}\n`;
    });
    await ctx.answerCbQuery().catch(() => {});
    return safeReply(ctx, txt, { parse_mode: 'HTML' });
  });

  bot.action('owner_add_account', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    if (!db.apps || db.apps.length === 0) {
      return safeReply(
        ctx,
        '<blockquote>❌ <b>Belum ada app yang terdaftar.</b> Tambahkan app terlebih dahulu.</blockquote>',
        { parse_mode: 'HTML' }
      );
    }
    const buttons = db.apps.map((a, i) => [
      Markup.button.callback(`${a.nama} (${(a.accounts || []).length} stok)`, `owner_add_account_to_${i}`),
    ]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_owner',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);
    return safeReply(ctx, '<blockquote><b>Pilih aplikasi untuk menambah akun:</b></blockquote>', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  });

  bot.action(/^owner_add_account_to_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const db = readDb();
    if (!db.apps[idx]) return ctx.answerCbQuery('❌ App tidak ditemukan.');
    userState[ctx.from.id] = { step: 'WAITING_ADD_ACCOUNT', appIndex: idx };
    await ctx.answerCbQuery().catch(() => {});
    return safeReply(
      ctx,
      '<blockquote><b>✏️ Kirim akun dengan format:</b>\n<code>username|password|link akses|deskripsi</code></blockquote>',
      { parse_mode: 'HTML' }
    );
  });

  bot.action('owner_del_account', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const db = readDb();
    if (!db.apps || db.apps.length === 0) {
      return safeReply(ctx, '<blockquote>❌ <b>Belum ada app yang terdaftar.</b></blockquote>', { parse_mode: 'HTML' });
    }
    const buttons = db.apps.map((a, i) => [
      Markup.button.callback(`${a.nama} (${(a.accounts || []).length} stok)`, `owner_del_account_choose_${i}`),
    ]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_owner',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);
    return safeReply(ctx, '<blockquote><b>Pilih aplikasi untuk menghapus akun:</b></blockquote>', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  });

  bot.action(/^owner_del_account_choose_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = parseInt(ctx.match[1], 10);
    const db = readDb();
    const app = db.apps[idx];
    if (!app) return ctx.answerCbQuery('❌ App tidak ditemukan.');
    const accounts = app.accounts || [];
    await ctx.answerCbQuery().catch(() => {});
    if (!accounts.length) {
      return safeReply(ctx, '<blockquote>❌ <b>Tidak ada akun pada aplikasi ini.</b></blockquote>', { parse_mode: 'HTML' });
    }
    const buttons = accounts.map((acc, i) => [
      Markup.button.callback(`🗑 ${i + 1}. ${acc.user} - ${acc.desc || '-'}`, `owner_delete_acc_${idx}_${i}`),
    ]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: 'menu_owner',
        style: 'danger',
        icon_custom_emoji_id: '5352759161945867747',
      },
    ]);
    return safeReply(ctx, `<blockquote><b>Pilih akun yang ingin dihapus dari ${escapeHtml(app.nama)}:</b></blockquote>`, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard(buttons),
    });
  });

  bot.action(/^owner_delete_acc_(\d+)_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const appIndex = parseInt(ctx.match[1], 10);
    const accIndex = parseInt(ctx.match[2], 10);
    const db = readDb();
    const app = db.apps[appIndex];
    if (!app) return ctx.answerCbQuery('❌ App tidak ditemukan.');
    if (!app.accounts || !app.accounts[accIndex]) return ctx.answerCbQuery('❌ Akun tidak ditemukan.');
    const removed = app.accounts.splice(accIndex, 1);
    saveDb(db);
    await ctx.answerCbQuery('✅ Akun dihapus.').catch(() => {});
    return safeReply(
      ctx,
      `<blockquote><b>✅ Akun ${escapeHtml(removed[0].user)} telah dihapus dari ${escapeHtml(app.nama)}</b></blockquote>`,
      { parse_mode: 'HTML' }
    );
  });

  // ───────── STRUK REPOST & BROADCAST ─────────
  bot.action(/^struk_repost_(.+)$/, async (ctx) => {
    if (!await requireOwner(ctx, 'Khusus owner')) return;
    const d = strukV16.getStruk(ctx.match[1]);
    if (!d) return ctx.answerCbQuery('Struk tidak ditemukan', { show_alert: true }).catch(() => {});
    await ctx.answerCbQuery('Repost ke channel...').catch(() => {});
    const res = await strukV16.publish(bot, d, {
      only: 'channel',
      onChannelFail: (err) => notifyOwnerChannelFail(err, bot),
    });
    const ok = res.results.filter((r) => r.ok).length;
    return ctx
      .reply(ok ? `✅ Struk ${d.trx} di-repost ke ${ok} channel.` : '❌ Repost gagal. Cek bot sudah admin di channel.')
      .catch(() => {});
  });

  bot.action(/^struk_bc_(.+)$/, async (ctx) => {
    if (!await requireOwner(ctx, 'Khusus owner')) return;
    const trx = ctx.match[1];
    if (!strukV16.getStruk(trx)) return ctx.answerCbQuery('Struk tidak ditemukan', { show_alert: true }).catch(() => {});
    const total = loadUsers().length;
    await ctx.answerCbQuery().catch(() => {});
    const kb = {
      inline_keyboard: [
        [U.btn(`Broadcast ke ${total} user`, `struk_bcgo_${trx}`, 'success', 'done'), U.btn('Batal', `struk_bcno_${trx}`, 'danger', 'dilarang')],
      ],
    };
    return ctx.editMessageReplyMarkup(kb).catch(() => {});
  });

  bot.action(/^struk_bcno_(.+)$/, async (ctx) => {
    if (!await requireOwner(ctx, 'Khusus owner')) return;
    const d = strukV16.getStruk(ctx.match[1]);
    await ctx.answerCbQuery('Dibatalkan').catch(() => {});
    if (d) return ctx.editMessageReplyMarkup(strukV16.keyboard(bot, d, 'owner')).catch(() => {});
  });

  bot.action(/^struk_bcgo_(.+)$/, async (ctx) => {
    if (!await requireOwner(ctx, 'Khusus owner')) return;
    const d = strukV16.getStruk(ctx.match[1]);
    if (!d) return ctx.answerCbQuery('Struk tidak ditemukan', { show_alert: true }).catch(() => {});
    if (strukBcRunning.has(d.trx)) return ctx.answerCbQuery('Broadcast sedang berjalan', { show_alert: true }).catch(() => {});
    strukBcRunning.add(d.trx);
    await ctx.answerCbQuery('Broadcast dimulai...').catch(() => {});
    ctx.editMessageReplyMarkup(strukV16.keyboard(bot, d, 'owner')).catch(() => {});
    const users = loadUsers();
    const info = await ctx.reply(`📨 Broadcast struk ${d.trx} ke ${users.length} user dimulai...`).catch(() => null);
    try {
      const r = await strukV16.broadcast(bot, d, users, {
        onProgress: (done, total) => {
          if (info) {
            bot.telegram
              .editMessageText(info.chat.id, info.message_id, undefined, `📨 Broadcast struk ${d.trx}: ${done}/${total}...`)
              .catch(() => {});
          }
        },
      });
      const text = `✅ Broadcast struk ${d.trx} selesai.\nTerkirim: ${r.ok} • Gagal: ${r.fail} (user yang memblokir bot)`;
      if (info) {
        bot.telegram
          .editMessageText(info.chat.id, info.message_id, undefined, text)
          .catch(() => ctx.reply(text).catch(() => {}));
      } else {
        ctx.reply(text).catch(() => {});
      }
    } catch (e) {
      console.error('[struk] broadcast error:', e.message);
      ctx.reply('❌ Broadcast gagal: ' + e.message).catch(() => {});
    } finally {
      strukBcRunning.delete(d.trx);
    }
  });
}

export default {
  showOwnerMenu,
  showSettingView,
  parseRoleLines,
  registerOwnerHandlers,
};
