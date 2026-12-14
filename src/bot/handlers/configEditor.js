import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import config, {
  applyConfigOverride,
  resetConfigOverride,
  resetAllConfigOverrides,
} from '../../config/index.js';
import { isOwner, isPrivateChat, requireOwner } from '../../core/auth.js';
import { editMenuMessage, safeReply } from '../../core/bot.js';
import { userState } from '../../core/state.js';
import { ASSETS_DIR } from '../../storage/paths.js';
import {
  CONFIG_CATEGORIES,
  CONFIG_FIELDS,
  FORBIDDEN_KEYS,
  readOverrides,
  getConfigFieldValue,
  formatFieldValue,
  parseForceJoinChannelEntry,
  updateHargaVpsSpec,
} from '../../storage/repositories/configOverrideRepo.js';
import U from '../../ui/ui15.js';
import { toRupiah } from '../../utils/format.js';
import * as forceJoin from '../middlewares/forceJoin.js';

const VPS_TIERS = ['low', 'medium', 'high'];
const VPS_EDIT_SPECS = ['2c2', '4c2', '8c2', '8c4', '4c2_intel', '8c4_intel'];

const FORCE_JOIN_KEYS = new Set([
  'FORCE_JOIN_ENABLED',
  'FORCE_JOIN_EXEMPT_OWNER',
  'FORCE_JOIN_CHANNELS',
]);

function clearWaitingConfigState(userId) {
  if (!userId || !userState[userId]) return;
  if (String(userState[userId].step || '').startsWith('WAITING_CONFIG_')) {
    delete userState[userId];
  }
}

function renderScreen(ctx, html, kb) {
  if (ctx?.callbackQuery) {
    return editMenuMessage(ctx, html, {
      parse_mode: 'HTML',
      reply_markup: kb,
      noTyping: true,
    });
  }
  return safeReply(ctx, html, {
    parse_mode: 'HTML',
    reply_markup: kb,
  });
}

function chunkRows(items, perRow = 2) {
  const rows = [];
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(items.slice(i, i + perRow));
  }
  return rows;
}

function truncateText(text, max = 48) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

async function downloadTelegramPhoto(ctx, fileId, destAbsPath) {
  const link = await ctx.telegram.getFileLink(fileId);
  const fileUrl = typeof link === 'string' ? link : link?.href || String(link);
  const response = await axios.get(fileUrl, {
    responseType: 'arraybuffer',
    timeout: 20000,
  });
  fs.mkdirSync(path.dirname(destAbsPath), { recursive: true });
  fs.writeFileSync(destAbsPath, Buffer.from(response.data));
}

/**
 * Render the main Config Editor menu showing active override count and category buttons.
 * @param {import('telegraf').Context} ctx
 */
export async function showConfigEditorHome(ctx) {
  if (!await requireOwner(ctx)) return;
  clearWaitingConfigState(ctx.from?.id);

  const overrides = readOverrides();
  const activeKeys = Object.keys(overrides);

  const catSummaryRows = Object.values(CONFIG_CATEGORIES).map((cat) => {
    const countInCat = cat.keys.filter((k) => Object.hasOwn(overrides, k)).length;
    const badge = countInCat > 0 ? ` (${countInCat} override)` : '';
    return [`${cat.icon} ${U.esc(cat.label)}`, `${cat.keys.length} field${badge}`];
  });

  const html =
    U.rmJudul(U.ce('gear'), U.mb('EDITOR CONFIG LIVE')) +
    U.rmTabel([
      ['Override Aktif', `<b>${activeKeys.length}</b> key`],
      ['Mode Penerapan', '<b>LIVE</b> (tanpa restart bot)'],
      ['File .env', 'Aman — tidak diubah'],
      ...catSummaryRows,
    ]) +
    U.rmCatatan('Pilih kategori di bawah untuk mengubah konfigurasi bot secara langsung.');

  const categoryButtons = Object.values(CONFIG_CATEGORIES).map((cat) =>
    U.btn(`${cat.icon} ${cat.label}`, `cfg_cat_${cat.id}`, 'primary')
  );

  const kb = {
    inline_keyboard: [
      ...chunkRows(categoryButtons, 2),
      [
        U.btn('🔄 Reset Semua ke .env', 'cfg_reset_all_ask', 'danger'),
        U.btn('🔙 Kembali', 'menu_owner', 'primary'),
      ],
    ],
  };

  return renderScreen(ctx, html, kb);
}

/**
 * Render a category view listing all fields, formatted values, [override] badges, and edit buttons.
 * @param {import('telegraf').Context} ctx
 * @param {string} catId
 */
export async function showCategoryView(ctx, catId) {
  if (!await requireOwner(ctx)) return;
  clearWaitingConfigState(ctx.from?.id);

  const cat = CONFIG_CATEGORIES[catId];
  if (!cat) {
    await ctx.answerCbQuery('❌ Kategori config tidak ditemukan.', { show_alert: true }).catch(() => {});
    return showConfigEditorHome(ctx);
  }

  const overrides = readOverrides();
  const tableRows = cat.keys.map((key) => {
    const field = CONFIG_FIELDS[key];
    const formatted = truncateText(formatFieldValue(config, key), 54);
    const badge = Object.hasOwn(overrides, key) ? ' <code>[override]</code>' : '';
    return [`<b>${U.esc(field.label)}</b>\n<code>${U.esc(key)}</code>${badge}`, `<code>${U.esc(formatted)}</code>`];
  });

  const html =
    U.rmJudul(U.ce('gear'), U.mb(`${cat.icon} ${cat.label.toUpperCase()}`)) +
    U.rmTabel(tableRows) +
    U.rmCatatan('Tekan tombol field di bawah untuk mengubah atau reset nilai.');

  const editButtons = cat.keys.map((key) => {
    const field = CONFIG_FIELDS[key];
    const isBool = field.type === 'boolean';
    const currentBool = isBool ? Boolean(getConfigFieldValue(config, key)) : false;
    const label = isBool
      ? `${currentBool ? '🟢' : '🔴'} ${field.label}`
      : field.label;
    return U.btn(label, `cfg_edit_${key}`, isBool ? (currentBool ? 'success' : 'danger') : 'primary');
  });

  const rows = [];
  for (let i = 0; i < editButtons.length; i += 2) {
    const first = editButtons[i];
    const second = editButtons[i + 1];
    if (first.text.length > 26 || (second && second.text.length > 26)) {
      rows.push([first]);
      if (second) rows.push([second]);
    } else if (second) {
      rows.push([first, second]);
    } else {
      rows.push([first]);
    }
  }

  if (catId === 'api') {
    rows.push([
      U.btn('Isi Apikey KiPay', 'change_payment', 'primary', 'Qris'),
      U.btn('API Key DO', 'owner_do_keys', 'primary', 'password'),
    ]);
  }

  rows.push([U.btn('🔙 Kembali', 'owner_config_menu', 'primary')]);

  return renderScreen(ctx, html, { inline_keyboard: rows });
}

async function showForceJoinEditor(ctx) {
  if (!await requireOwner(ctx)) return;
  clearWaitingConfigState(ctx.from?.id);

  const overrides = readOverrides();
  const channels = getConfigFieldValue(config, 'FORCE_JOIN_CHANNELS');
  const list = Array.isArray(channels) ? channels : [];
  const badge = Object.hasOwn(overrides, 'FORCE_JOIN_CHANNELS') ? ' [override]' : '';

  const rows = list.map((ch, idx) => {
    const name = ch?.name || ch?.username || `Channel ${idx + 1}`;
    const target = ch?.username ? `@${String(ch.username).replace(/^@/, '')}` : ch?.id ?? '-';
    const url = ch?.url || '-';
    return [`#${idx + 1} ${U.esc(name)}`, `<code>${U.esc(String(target))}</code>\n${U.esc(truncateText(url, 40))}`];
  });

  if (rows.length === 0) {
    rows.push(['Daftar Channel', '<i>(kosong)</i>']);
  }

  const html =
    U.rmJudul(U.ce('anno1'), U.mb(`CHANNEL WAJIB JOIN${badge}`)) +
    U.rmTabel(rows) +
    U.rmCatatan('Tambah channel baru atau hapus channel per nomor index.');

  const delButtons = list.map((_, idx) => U.btn(`🗑 Hapus #${idx + 1}`, `cfg_fj_del_${idx}`, 'danger'));
  const kb = {
    inline_keyboard: [
      [U.btn('➕ Tambah Channel', 'cfg_fj_add', 'success')],
      ...chunkRows(delButtons, 2),
      [
        U.btn('🔄 Reset ke .env', 'cfg_reset_FORCE_JOIN_CHANNELS', 'danger'),
        U.btn('🔙 Kembali', 'cfg_cat_channel', 'primary'),
      ],
    ],
  };

  return renderScreen(ctx, html, kb);
}

async function showHargaVpsMenu(ctx) {
  if (!await requireOwner(ctx)) return;
  clearWaitingConfigState(ctx.from?.id);

  const overrides = readOverrides();
  const hargaVps = getConfigFieldValue(config, 'HARGA_VPS') || {};
  const badge = Object.hasOwn(overrides, 'HARGA_VPS') ? ' [override]' : '';

  const tierRows = VPS_TIERS.map((tier) => {
    const specs = hargaVps[tier] && typeof hargaVps[tier] === 'object' ? hargaVps[tier] : {};
    const entries = Object.entries(specs);
    const summary = entries.length
      ? entries.map(([s, p]) => `${s}: ${toRupiah(p)}`).join(' | ')
      : '(kosong)';
    return [`Tier ${tier.toUpperCase()}`, U.esc(truncateText(summary, 64))];
  });

  const html =
    U.rmJudul(U.ce('ram'), U.mb(`DAFTAR HARGA VPS${badge}`)) +
    U.rmTabel(tierRows) +
    U.rmCatatan('Pilih tier untuk edit per spek, atau paste JSON lengkap.');

  const kb = {
    inline_keyboard: [
      [
        U.btn('Low Tier', 'cfg_vps_tier_low', 'primary'),
        U.btn('Medium Tier', 'cfg_vps_tier_medium', 'primary'),
        U.btn('High Tier', 'cfg_vps_tier_high', 'primary'),
      ],
      [U.btn('📋 Paste JSON', 'cfg_vps_json', 'primary')],
      [
        U.btn('🔄 Reset', 'cfg_reset_HARGA_VPS', 'danger'),
        U.btn('🔙 Kembali', 'cfg_cat_pricing', 'primary'),
      ],
    ],
  };

  return renderScreen(ctx, html, kb);
}

async function showHargaVpsTierView(ctx, tier) {
  if (!await requireOwner(ctx)) return;
  clearWaitingConfigState(ctx.from?.id);

  const hargaVps = getConfigFieldValue(config, 'HARGA_VPS') || {};
  const tierObj = hargaVps[tier] && typeof hargaVps[tier] === 'object' ? hargaVps[tier] : {};
  const allSpecs = [...new Set([...VPS_EDIT_SPECS, ...Object.keys(tierObj)])];

  const tableRows = allSpecs.map((spec) => [
    `<code>${U.esc(spec)}</code>`,
    tierObj[spec] !== undefined ? `<b>${U.esc(toRupiah(tierObj[spec]))}</b>` : '<i>(belum diset)</i>',
  ]);

  const html =
    U.rmJudul(U.ce('ram'), U.mb(`HARGA VPS TIER ${tier.toUpperCase()}`)) +
    U.rmTabel(tableRows) +
    U.rmCatatan('Pilih spek di bawah untuk mengubah harga atau set semua spek sekaligus.');

  const specButtons = VPS_EDIT_SPECS.map((spec) =>
    U.btn(spec, `cfg_vps_spec_${tier}_${spec}`, 'primary')
  );

  const kb = {
    inline_keyboard: [
      ...chunkRows(specButtons, 2),
      [U.btn('⚡ Set Semua Spec Tier Ini', `cfg_vps_spec_${tier}_ALL`, 'success')],
      [U.btn('🔙 Pilih Tier', 'cfg_edit_HARGA_VPS', 'primary')],
    ],
  };

  return renderScreen(ctx, html, kb);
}

async function showAlbumEditor(ctx) {
  if (!await requireOwner(ctx)) return;
  clearWaitingConfigState(ctx.from?.id);

  const overrides = readOverrides();
  const album = getConfigFieldValue(config, 'ASSET_ALBUM');
  const list = Array.isArray(album) ? album : [];
  const badge = Object.hasOwn(overrides, 'ASSET_ALBUM') ? ' [override]' : '';

  const rows = list.map((item, idx) => [
    `#${idx + 1}`,
    `<code>${U.esc(truncateText(item, 56))}</code>`,
  ]);

  if (rows.length === 0) {
    rows.push(['Daftar Album', '<i>(kosong)</i>']);
  }

  const html =
    U.rmJudul(U.ce('product'), U.mb(`ASSET ALBUM /START${badge}`)) +
    U.rmTabel(rows) +
    U.rmCatatan('Tambah foto (upload langsung atau kirim URL/path) atau hapus item.');

  const delButtons = list.map((_, idx) => U.btn(`🗑 Hapus #${idx + 1}`, `cfg_album_del_${idx}`, 'danger'));
  const kb = {
    inline_keyboard: [
      [U.btn('➕ Tambah Foto (Upload / URL)', 'cfg_album_add', 'success')],
      ...chunkRows(delButtons, 2),
      [
        U.btn('🔄 Reset ke .env', 'cfg_reset_ASSET_ALBUM', 'danger'),
        U.btn('🔙 Kembali', 'cfg_cat_media', 'primary'),
      ],
    ],
  };

  return renderScreen(ctx, html, kb);
}

function buildValuePromptView(field) {
  const current = formatFieldValue(config, field.key);
  const clearHint =
    field.type === 'number'
      ? 'Kirim angka bulat >= 0.'
      : 'Kirim <code>-</code> atau <code>kosong</code> untuk mengosongkan.';
  const photoHint = field.type === 'photo'
    ? '\n📸 Kamu bisa <b>kirim Foto langsung</b> atau kirim URL/path lokal.'
    : '';
  const secretHint = field.secret
    ? '\n🔐 <i>Pesan nilai rahasia yang kamu kirim akan otomatis dihapus.</i>'
    : '';

  const html =
    U.rmJudul(U.ce('gear'), U.mb(`EDIT ${field.label.toUpperCase()}`)) +
    U.rmTabel([
      ['Key', `<code>${U.esc(field.key)}</code>`],
      ['Nilai Saat Ini', `<code>${U.esc(truncateText(current, 72))}</code>`],
      ['Panduan', `${U.esc(field.hint)}${photoHint}${secretHint}\n${clearHint}`],
    ]) +
    U.rmCatatan('Kirim nilai baru di chat sekarang, atau klik Batal.');

  const kb = {
    inline_keyboard: [
      [
        U.btn('🔄 Reset ke .env', `cfg_reset_${field.key}`, 'danger'),
        U.btn('❌ Batal', `cfg_cat_${field.category}`, 'primary'),
      ],
    ],
  };

  return { html, kb };
}

/**
 * Register all Live Config Editor callback actions and owner photo/text input listeners.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerConfigEditorHandlers(bot) {
  bot.action('owner_config_menu', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showConfigEditorHome(ctx);
  });

  bot.action(/^cfg_cat_([a-z]+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showCategoryView(ctx, ctx.match[1]);
  });

  bot.action(/^cfg_edit_([A-Z0-9_]+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const key = ctx.match[1];
    const field = CONFIG_FIELDS[key];
    if (!field || FORBIDDEN_KEYS.has(key)) {
      await ctx.answerCbQuery('❌ Field config tidak diizinkan atau tidak dikenal.', { show_alert: true }).catch(() => {});
      return;
    }

    if (field.type === 'boolean') {
      const current = Boolean(getConfigFieldValue(config, key));
      const nextVal = !current;
      await applyConfigOverride(key, nextVal);
      if (FORCE_JOIN_KEYS.has(key)) {
        forceJoin.clearCache();
      }
      await ctx
        .answerCbQuery(`✅ ${field.label}: ${nextVal ? 'AKTIF' : 'NONAKTIF'}`)
        .catch(() => {});
      return showCategoryView(ctx, field.category);
    }

    await ctx.answerCbQuery().catch(() => {});

    if (field.type === 'force_join_channels') {
      return showForceJoinEditor(ctx);
    }
    if (field.type === 'harga_vps') {
      return showHargaVpsMenu(ctx);
    }
    if (field.type === 'album') {
      return showAlbumEditor(ctx);
    }

    userState[ctx.from.id] = {
      step: 'WAITING_CONFIG_VALUE',
      key,
      catId: field.category,
      isPhoto: field.type === 'photo',
      isSecret: Boolean(field.secret),
    };

    const { html, kb } = buildValuePromptView(field);
    return renderScreen(ctx, html, kb);
  });

  // ───────── FORCE JOIN SUB-MENU ─────────
  bot.action('cfg_fj_add', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_CONFIG_FJ_ADD' };

    const html =
      U.rmJudul(U.ce('anno1'), U.mb('TAMBAH CHANNEL WAJIB JOIN')) +
      U.rmTabel([
        ['Format 1', '<code>@username</code>'],
        ['Format 2', '<code>Nama Channel|@username</code>'],
        ['Format 3', '<code>Nama|-1001234567890|https://t.me/+invite</code>'],
        ['Format 4', '<code>{"name":"CH","id":-100123,"url":"https://t.me/+abc"}</code>'],
      ]) +
      U.rmCatatan('Kirim data channel sekarang, atau tekan Batal.');

    return renderScreen(ctx, html, {
      inline_keyboard: [[U.btn('❌ Batal', 'cfg_edit_FORCE_JOIN_CHANNELS', 'danger')]],
    });
  });

  bot.action(/^cfg_fj_del_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = Number.parseInt(ctx.match[1], 10);
    const current = Array.isArray(config.forceJoin?.channels)
      ? [...config.forceJoin.channels]
      : [];

    if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
      await ctx.answerCbQuery('❌ Channel tidak ditemukan.', { show_alert: true }).catch(() => {});
      return showForceJoinEditor(ctx);
    }

    current.splice(idx, 1);
    await applyConfigOverride('FORCE_JOIN_CHANNELS', current);
    forceJoin.clearCache();
    await ctx.answerCbQuery(`🗑 Channel #${idx + 1} dihapus.`).catch(() => {});
    return showForceJoinEditor(ctx);
  });

  // ───────── HARGA VPS SUB-MENU ─────────
  bot.action(/^cfg_vps_tier_(low|medium|high)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    return showHargaVpsTierView(ctx, ctx.match[1]);
  });

  bot.action(/^cfg_vps_spec_(low|medium|high)_([a-z0-9_]+|ALL)$/i, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const tier = ctx.match[1].toLowerCase();
    const rawSpec = ctx.match[2];
    const spec = rawSpec.toUpperCase() === 'ALL' ? 'all' : rawSpec;

    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = {
      step: 'WAITING_CONFIG_VPS_PRICE',
      tier,
      spec,
    };

    const labelSpec = spec === 'all' ? 'SEMUA SPEC' : spec;
    const html =
      U.rmJudul(U.ce('ram'), U.mb(`SET HARGA VPS ${tier.toUpperCase()} — ${labelSpec.toUpperCase()}`)) +
      U.rmCatatan('Kirim harga baru dalam angka Rupiah (contoh: <code>25000</code>).');

    return renderScreen(ctx, html, {
      inline_keyboard: [[U.btn('❌ Batal', `cfg_vps_tier_${tier}`, 'danger')]],
    });
  });

  bot.action('cfg_vps_json', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = {
      step: 'WAITING_CONFIG_VALUE',
      key: 'HARGA_VPS',
      catId: 'pricing',
      isPhoto: false,
      isSecret: false,
    };

    const currentJson = JSON.stringify(getConfigFieldValue(config, 'HARGA_VPS') || {}, null, 2);
    const html =
      U.rmJudul(U.ce('ram'), U.mb('PASTE JSON HARGA VPS')) +
      `<blockquote><pre>${U.esc(truncateText(currentJson, 600))}</pre></blockquote>` +
      U.rmCatatan('Kirim object JSON harga VPS baru sekarang.');

    return renderScreen(ctx, html, {
      inline_keyboard: [[U.btn('❌ Batal', 'cfg_edit_HARGA_VPS', 'danger')]],
    });
  });

  // ───────── ALBUM SUB-MENU ─────────
  bot.action('cfg_album_add', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: 'WAITING_CONFIG_ALBUM_ADD' };

    const html =
      U.rmJudul(U.ce('product'), U.mb('TAMBAH FOTO ALBUM /START')) +
      U.rmCatatan('Kirim <b>Foto langsung</b> di chat, atau kirim URL/path lokal (pisahkan baris jika lebih dari satu).');

    return renderScreen(ctx, html, {
      inline_keyboard: [[U.btn('❌ Batal', 'cfg_edit_ASSET_ALBUM', 'danger')]],
    });
  });

  bot.action(/^cfg_album_del_(\d+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const idx = Number.parseInt(ctx.match[1], 10);
    const current = Array.isArray(config.assets?.album)
      ? [...config.assets.album]
      : [];

    if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
      await ctx.answerCbQuery('❌ Item album tidak ditemukan.', { show_alert: true }).catch(() => {});
      return showAlbumEditor(ctx);
    }

    current.splice(idx, 1);
    await applyConfigOverride('ASSET_ALBUM', current);
    await ctx.answerCbQuery(`🗑 Foto #${idx + 1} dihapus dari album.`).catch(() => {});
    return showAlbumEditor(ctx);
  });

  // ───────── RESET ACTIONS ─────────
  bot.action('cfg_reset_all_ask', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    await ctx.answerCbQuery().catch(() => {});
    const count = Object.keys(readOverrides()).length;

    const html =
      U.rmJudul(U.ce('warning'), U.mb('KONFIRMASI RESET SEMUA CONFIG')) +
      U.rmTabel([
        ['Override Aktif', `<b>${count}</b> key`],
        ['Dampak', 'Semua key kembali ke nilai awal <code>.env</code>.'],
      ]) +
      U.rmCatatan('Tekan Ya untuk menghapus seluruh override.');

    return renderScreen(ctx, html, {
      inline_keyboard: [
        [
          U.btn('✅ Ya, Reset Semua', 'cfg_reset_all_go', 'danger'),
          U.btn('❌ Batal', 'owner_config_menu', 'primary'),
        ],
      ],
    });
  });

  bot.action('cfg_reset_all_go', async (ctx) => {
    if (!await requireOwner(ctx)) return;
    clearWaitingConfigState(ctx.from?.id);
    await resetAllConfigOverrides();
    forceJoin.clearCache();
    await ctx.answerCbQuery('✅ Semua config dikembalikan ke .env').catch(() => {});
    return showConfigEditorHome(ctx);
  });

  bot.action(/^cfg_reset_([A-Z0-9_]+)$/, async (ctx) => {
    if (!await requireOwner(ctx)) return;
    const key = ctx.match[1];
    const field = CONFIG_FIELDS[key];
    if (!field || FORBIDDEN_KEYS.has(key)) {
      await ctx.answerCbQuery('❌ Key config tidak dikenal.', { show_alert: true }).catch(() => {});
      return;
    }

    clearWaitingConfigState(ctx.from?.id);
    await resetConfigOverride(key);
    if (FORCE_JOIN_KEYS.has(key)) {
      forceJoin.clearCache();
    }
    await ctx.answerCbQuery(`✅ ${key} dikembalikan ke .env`).catch(() => {});
    return showCategoryView(ctx, field.category);
  });

  // ───────── OWNER PHOTO LISTENER ─────────
  bot.on('photo', async (ctx, next) => {
    const userId = ctx.from?.id;
    if (!userId || !isOwner(userId)) return next();
    if (ctx.chat && !isPrivateChat(ctx)) return next();

    const state = userState[userId];
    if (!state || !state.step) return next();

    if (state.step === 'WAITING_CONFIG_VALUE' && state.isPhoto) {
      const photos = ctx.message?.photo || [];
      const fileId = photos[photos.length - 1]?.file_id;
      if (!fileId) {
        await safeReply(ctx, '❌ Foto tidak ditemukan. Silakan kirim ulang.');
        return;
      }

      try {
        const isManualQris = state.key === 'MANUAL_QRIS_PHOTO';
        const relPath = isManualQris
          ? './assets/qris-manual.jpg'
          : `./assets/foto/custom_${state.key.toLowerCase()}.jpg`;
        const absPath = isManualQris
          ? path.join(ASSETS_DIR, 'qris-manual.jpg')
          : path.join(ASSETS_DIR, 'foto', `custom_${state.key.toLowerCase()}.jpg`);

        await downloadTelegramPhoto(ctx, fileId, absPath);
        await applyConfigOverride(state.key, relPath);
        const catId = state.catId;
        const savedKey = state.key;
        delete userState[userId];

        return safeReply(
          ctx,
          `<blockquote>✅ <b>${U.esc(savedKey)}</b> berhasil diperbarui!\nFile tersimpan: <code>${U.esc(relPath)}</code></blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('🔙 Kembali ke Kategori', `cfg_cat_${catId}`, 'primary')]],
            },
          }
        );
      } catch (err) {
        console.error('[configEditor] Gagal simpan foto config:', err?.message || err);
        return safeReply(
          ctx,
          `<blockquote>❌ Gagal mengunduh/menyimpan foto: ${U.esc(err?.message || 'error')}</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', `cfg_cat_${state.catId}`, 'danger')]],
            },
          }
        );
      }
    }

    if (state.step === 'WAITING_CONFIG_ALBUM_ADD') {
      const photos = ctx.message?.photo || [];
      const fileId = photos[photos.length - 1]?.file_id;
      if (!fileId) {
        await safeReply(ctx, '❌ Foto tidak ditemukan. Silakan kirim ulang.');
        return;
      }

      try {
        const filename = `custom_album_${Date.now()}.jpg`;
        const relPath = `./assets/foto/${filename}`;
        const absPath = path.join(ASSETS_DIR, 'foto', filename);

        await downloadTelegramPhoto(ctx, fileId, absPath);
        const nextAlbum = Array.isArray(config.assets?.album) ? [...config.assets.album] : [];
        nextAlbum.push(relPath);
        await applyConfigOverride('ASSET_ALBUM', nextAlbum);
        delete userState[userId];

        return safeReply(
          ctx,
          `<blockquote>✅ Foto berhasil ditambahkan ke <b>ASSET_ALBUM</b>!\nTotal item: <b>${nextAlbum.length}</b></blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  U.btn('🖼️ Kelola Album', 'cfg_edit_ASSET_ALBUM', 'primary'),
                  U.btn('🔙 Kategori Media', 'cfg_cat_media', 'primary'),
                ],
              ],
            },
          }
        );
      } catch (err) {
        console.error('[configEditor] Gagal simpan foto album:', err?.message || err);
        return safeReply(
          ctx,
          `<blockquote>❌ Gagal menyimpan foto album: ${U.esc(err?.message || 'error')}</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', 'cfg_edit_ASSET_ALBUM', 'danger')]],
            },
          }
        );
      }
    }

    return next();
  });

  // ───────── OWNER TEXT LISTENER ─────────
  bot.on('text', async (ctx, next) => {
    const userId = ctx.from?.id;
    if (!userId || !isOwner(userId)) return next();
    if (ctx.chat && !isPrivateChat(ctx)) return next();

    const trimmed = String(ctx.message?.text || '').trim();
    if (trimmed.startsWith('/')) return next();

    const state = userState[userId];
    if (!state || !state.step || !String(state.step).startsWith('WAITING_CONFIG_')) {
      return next();
    }

    if (state.step === 'WAITING_CONFIG_VALUE') {
      if (state.isSecret && typeof ctx.deleteMessage === 'function') {
        ctx.deleteMessage().catch(() => {});
      }

      const field = CONFIG_FIELDS[state.key];
      if (!field || FORBIDDEN_KEYS.has(state.key)) {
        delete userState[userId];
        return next();
      }

      const isClearable = field.type === 'string' || field.type === 'url' || field.type === 'photo';
      const valueToApply =
        isClearable && (trimmed === '-' || trimmed.toLowerCase() === 'kosong') ? '' : trimmed;

      try {
        await applyConfigOverride(state.key, valueToApply);
        if (FORCE_JOIN_KEYS.has(state.key)) {
          forceJoin.clearCache();
        }
        const catId = state.catId;
        const savedKey = state.key;
        delete userState[userId];

        const displayVal = formatFieldValue(config, savedKey);
        return safeReply(
          ctx,
          `<blockquote>✅ <b>${U.esc(savedKey)}</b> berhasil disimpan LIVE!\nNilai baru: <code>${U.esc(truncateText(displayVal, 100))}</code></blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  U.btn('🔙 Kembali ke Kategori', `cfg_cat_${catId}`, 'primary'),
                  U.btn('⚙️ Menu Config', 'owner_config_menu', 'primary'),
                ],
              ],
            },
          }
        );
      } catch (err) {
        return safeReply(
          ctx,
          `<blockquote>❌ Nilai tidak valid: ${U.esc(err?.message || 'periksa format input')}\nSilakan kirim ulang atau tekan Batal.</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', `cfg_cat_${state.catId}`, 'danger')]],
            },
          }
        );
      }
    }

    if (state.step === 'WAITING_CONFIG_FJ_ADD') {
      const parsed = parseForceJoinChannelEntry(trimmed);
      if (!parsed) {
        return safeReply(
          ctx,
          '<blockquote>❌ Format channel tidak valid.\nGunakan: <code>@username</code>, <code>Nama|@username</code>, atau <code>Nama|-100123|https://t.me/+invite</code>.</blockquote>',
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', 'cfg_edit_FORCE_JOIN_CHANNELS', 'danger')]],
            },
          }
        );
      }

      const nextChannels = Array.isArray(config.forceJoin?.channels)
        ? [...config.forceJoin.channels]
        : [];
      nextChannels.push(parsed);
      await applyConfigOverride('FORCE_JOIN_CHANNELS', nextChannels);
      forceJoin.clearCache();
      delete userState[userId];

      return safeReply(
        ctx,
        `<blockquote>✅ Channel ditambahkan: <b>${U.esc(parsed.name || parsed.username || String(parsed.id))}</b>\nTotal channel: <b>${nextChannels.length}</b></blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                U.btn('📢 Kelola Channel', 'cfg_edit_FORCE_JOIN_CHANNELS', 'primary'),
                U.btn('🔙 Kategori Channel', 'cfg_cat_channel', 'primary'),
              ],
            ],
          },
        }
      );
    }

    if (state.step === 'WAITING_CONFIG_VPS_PRICE') {
      if (!/^\d+$/.test(trimmed)) {
        return safeReply(
          ctx,
          '<blockquote>❌ Harga harus berupa angka bulat >= 0 (contoh: <code>25000</code>).</blockquote>',
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', `cfg_vps_tier_${state.tier}`, 'danger')]],
            },
          }
        );
      }

      try {
        const nextHargaVps = updateHargaVpsSpec(
          config.hargaVPS,
          state.tier,
          state.spec,
          Number(trimmed)
        );
        await applyConfigOverride('HARGA_VPS', nextHargaVps);
        const tier = state.tier;
        const specLabel = state.spec === 'all' ? 'semua spek' : state.spec;
        delete userState[userId];

        return safeReply(
          ctx,
          `<blockquote>✅ Harga VPS <b>${U.esc(tier.toUpperCase())} (${U.esc(specLabel)})</b> diubah menjadi <b>${U.esc(toRupiah(Number(trimmed)))}</b>!</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  U.btn(`🖥️ Edit Tier ${tier.toUpperCase()}`, `cfg_vps_tier_${tier}`, 'primary'),
                  U.btn('💰 Daftar Harga VPS', 'cfg_edit_HARGA_VPS', 'primary'),
                ],
              ],
            },
          }
        );
      } catch (err) {
        return safeReply(
          ctx,
          `<blockquote>❌ Gagal update harga VPS: ${U.esc(err?.message || 'error')}</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', `cfg_vps_tier_${state.tier}`, 'danger')]],
            },
          }
        );
      }
    }

    if (state.step === 'WAITING_CONFIG_ALBUM_ADD') {
      const entries = trimmed
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter((s) => s && s !== '-');

      if (!entries.length) {
        return safeReply(
          ctx,
          '<blockquote>❌ Kirim URL/path gambar yang valid atau upload foto langsung.</blockquote>',
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[U.btn('❌ Batal', 'cfg_edit_ASSET_ALBUM', 'danger')]],
            },
          }
        );
      }

      const nextAlbum = Array.isArray(config.assets?.album) ? [...config.assets.album] : [];
      nextAlbum.push(...entries);
      await applyConfigOverride('ASSET_ALBUM', nextAlbum);
      delete userState[userId];

      return safeReply(
        ctx,
        `<blockquote>✅ ${entries.length} item ditambahkan ke <b>ASSET_ALBUM</b>!\nTotal item: <b>${nextAlbum.length}</b></blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                U.btn('🖼️ Kelola Album', 'cfg_edit_ASSET_ALBUM', 'primary'),
                U.btn('🔙 Kategori Media', 'cfg_cat_media', 'primary'),
              ],
            ],
          },
        }
      );
    }

    return next();
  });
}

export default {
  registerConfigEditorHandlers,
  showConfigEditorHome,
  showCategoryView,
};
