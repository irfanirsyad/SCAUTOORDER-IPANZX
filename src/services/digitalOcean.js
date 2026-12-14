import axios from 'axios';
import config from '../config/index.js';
import * as vpsRepo from '../storage/repositories/vpsRepo.js';
import * as doKeysRepo from '../storage/repositories/doKeysRepo.js';
import { getBotInstance, editMenuMessage } from '../core/bot.js';
import { userState } from '../core/state.js';
import { toRupiah, escapeHtml } from '../utils/format.js';
import {
  sendTestimoniKeChannel,
  updateTestimoniSelesai,
  deleteTestimoniMessage,
  notifAdmin,
} from './testimoni.js';

const DO_API_BASE = 'https://api.digitalocean.com/v2';

const VPS_SIZE_MAP = Object.freeze({
  '2c2_regular': 's-2vcpu-2gb',
  '4c2_regular': 's-2vcpu-4gb',
  '8c4_regular': 's-4vcpu-8gb',
  '2c2_intel': 's-2vcpu-2gb-intel',
  '4c2_intel': 's-2vcpu-4gb-intel',
  '8c4_intel': 's-4vcpu-8gb-intel',
});

const PAKET_INFO = Object.freeze({
  low: { garansi: 1, replace: 1 },
  medium: { garansi: 3, replace: 2 },
  high: { garansi: 7, replace: 3 },
});

/**
 * Return the DigitalOcean API key pool (minimum 5 slots, matching legacy behavior).
 * Prefers persisted keys from `doKeysRepo` when present, falling back to `config.ApiDO`.
 * @returns {string[]}
 */
export function getApiKeys() {
  const repoKeys = doKeysRepo.readDoKeys();
  const source = repoKeys.length > 0
    ? repoKeys
    : (Array.isArray(config.ApiDO) ? config.ApiDO : []);
  const slotCount = Math.max(5, source.length);
  const result = [];
  for (let i = 0; i < slotCount; i += 1) {
    result.push(String(source[i] || ''));
  }
  return result;
}

export const getRawDoKeys = getApiKeys;

/**
 * Check whether a DigitalOcean API key slot has a usable non-placeholder token.
 * @param {string} key
 * @returns {boolean}
 */
export function isKeyFilled(key) {
  const trimmed = String(key ?? '').trim();
  return trimmed !== '' && trimmed !== '-';
}

/**
 * Query DigitalOcean API to inspect droplet count and account lock status for a single key.
 * @param {string} apiKey
 * @returns {Promise<{ count: number, locked: boolean }>}
 */
export async function getDropletInfoByKey(apiKey) {
  try {
    const res = await axios.get(`${DO_API_BASE}/droplets?per_page=200`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 15000,
      validateStatus: () => true,
    });

    if (res.status === 401 || res.status === 403) {
      console.warn(`DO Key #...${apiKey.slice(-8)} LOCKED/UNAUTHORIZED (HTTP ${res.status})`);
      return { count: 0, locked: true };
    }

    const accountRes = await axios.get(`${DO_API_BASE}/account`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 10000,
      validateStatus: () => true,
    });

    if (accountRes.status === 401 || accountRes.status === 403) {
      return { count: 0, locked: true };
    }

    const accountStatus = accountRes.data?.account?.status;
    if (accountStatus && accountStatus !== 'active') {
      console.warn(`DO Key ...${apiKey.slice(-8)} status akun: ${accountStatus} → dianggap locked`);
      return { count: 0, locked: true };
    }

    const count = res.data?.droplets?.length || 0;
    return { count, locked: false };
  } catch (err) {
    console.error(`Error checking DO key ...${String(apiKey).slice(-8)}:`, err.message);
    return { count: 0, locked: true };
  }
}

/**
 * Calculate total remaining droplet slots across all active, unlocked DO API keys.
 * Returns `null` if no valid active key is available.
 * @returns {Promise<number | null>}
 */
export async function getDropletCount() {
  const allKeys = getApiKeys();
  const maxPerKey = config.maxDropletPerKey || 10;
  let totalSisa = 0;
  let hasValidKey = false;

  for (let i = 0; i < allKeys.length; i += 1) {
    const key = allKeys[i];
    if (!isKeyFilled(key)) continue;

    const { count, locked } = await getDropletInfoByKey(key);
    if (locked) {
      console.log(`DO Key #${i + 1} dilewati (locked/error) — stok tidak dihitung`);
      continue;
    }

    hasValidKey = true;
    const sisa = Math.max(0, maxPerKey - count);
    totalSisa += sisa;
    console.log(`DO Key #${i + 1}: ${count} droplet terpakai, sisa ${sisa} slot`);
  }

  return hasValidKey ? totalSisa : null;
}

/**
 * Find the first active, unlocked DO API key with remaining droplet capacity.
 * @returns {Promise<string | null>}
 */
export async function findAvailableDOKey() {
  const allKeys = getApiKeys();
  const maxPerKey = config.maxDropletPerKey || 10;

  for (let i = 0; i < allKeys.length; i += 1) {
    const key = allKeys[i];
    if (!isKeyFilled(key)) {
      console.log(`DO Key #${i + 1} slot kosong, lanjut ke berikutnya...`);
      continue;
    }

    const { count, locked } = await getDropletInfoByKey(key);
    if (locked) {
      console.log(`DO Key #${i + 1} LOCKED, skip ke key #${i + 2}...`);
      continue;
    }

    if (count < maxPerKey) {
      console.log(`DO Key #${i + 1} DIPILIH ✓ (${count}/${maxPerKey} droplet terpakai)`);
      return key;
    }

    console.log(`DO Key #${i + 1} PENUH (${count}/${maxPerKey}), pindah ke key #${i + 2}...`);
  }

  console.error('Semua API key DigitalOcean sudah penuh atau locked!');
  return null;
}

export const getAvailableDoKey = findAvailableDOKey;

/**
 * Return status breakdown (`empty`, `locked`, `active`) for every key slot in the pool.
 * @returns {Promise<Array<{ index: number, key: string, status: string, count: number, sisa: number }>>}
 */
export async function getAllDoKeyStatus() {
  const allKeys = getApiKeys();
  const maxPerKey = config.maxDropletPerKey || 10;
  const result = [];

  for (let i = 0; i < allKeys.length; i += 1) {
    const rawKey = allKeys[i];
    if (!isKeyFilled(rawKey)) {
      result.push({ index: i + 1, key: '', status: 'empty', count: 0, sisa: 0 });
      continue;
    }

    const { count, locked } = await getDropletInfoByKey(rawKey);
    result.push({
      index: i + 1,
      key: rawKey,
      status: locked ? 'locked' : 'active',
      count: locked ? 0 : count,
      sisa: locked ? 0 : Math.max(0, maxPerKey - count),
    });
  }

  return result;
}

/**
 * Create a DigitalOcean VPS droplet, wait for IP allocation, and persist order metadata via `vpsRepo`.
 * @param {number | string} userId
 * @param {Record<string, any>} vpsData
 * @param {{ botUsername?: string }} [options]
 */
export async function createVPSDroplet(userId, vpsData, options = {}) {
  try {
    const apiDO = await findAvailableDOKey();
    if (!apiDO) {
      return {
        success: false,
        msg: 'Stok VPS habis! Semua API key DigitalOcean sudah penuh. Hubungi owner untuk restock.',
      };
    }

    const cpu = String(vpsData.cpu || 'regular').toLowerCase();
    const size = VPS_SIZE_MAP[`${vpsData.plan}_${cpu}`];
    if (!size) {
      return { success: false, msg: 'PLAN VPS TIDAK VALID!' };
    }

    const hostname = 'RexyHost';
    const password = `${config.CostumPassVps || ''}${Math.random().toString(36).slice(-10)}`;

    const payload = {
      name: hostname,
      region: vpsData.region,
      size,
      image: vpsData.os,
      ipv6: true,
      backups: false,
      tags: ['order-BuyVPS'],
      user_data: `#cloud-config\npassword: ${password}\nchpasswd: { expire: False }`,
    };

    console.log('Creating VPS with payload:', JSON.stringify(payload, null, 2));

    const resp = await axios.post(`${DO_API_BASE}/droplets`, payload, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiDO}`,
      },
      timeout: 30000,
    });

    if (resp.status !== 202) {
      return { success: false, msg: 'Gagal membuat VPS: ' + JSON.stringify(resp.data) };
    }

    const dropletId = resp.data.droplet.id;
    console.log(`VPS Created - ID: ${dropletId}, Hostname: ${hostname}`);

    await new Promise((resolve) => setTimeout(resolve, 60000));

    const cek = await axios.get(`${DO_API_BASE}/droplets/${dropletId}`, {
      headers: { Authorization: `Bearer ${apiDO}` },
      timeout: 10000,
    });

    const dropletInfo = cek.data?.droplet;
    const ip = dropletInfo?.networks?.v4?.[0]?.ip_address || 'N/A';
    console.log(`VPS IP: ${ip}`);

    const created = new Date().toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const paketMeta = PAKET_INFO[vpsData.paket] || { garansi: 7, replace: 1 };
    const botUsername = options.botUsername || getBotInstance()?.botInfo?.username || '';

    const newVpsData = {
      userId,
      username: vpsData.username || '-',
      hostname,
      ip,
      password,
      region: vpsData.region,
      osFamily: vpsData.osFamily,
      os: vpsData.os,
      paket: vpsData.paket,
      plan: vpsData.plan,
      cpu: vpsData.cpu || 'regular',
      garansi: paketMeta.garansi,
      replace: paketMeta.replace,
      harga: vpsData.harga,
      dropletId,
      created,
      penjual: botUsername,
    };

    await vpsRepo.addVpsOrder(newVpsData);

    return {
      success: true,
      data: {
        hostname,
        ip,
        password,
        dropletId,
        region: vpsData.region,
        os: vpsData.os,
        plan: vpsData.plan,
        garansi: paketMeta.garansi,
        replace: paketMeta.replace,
        created,
      },
    };
  } catch (error) {
    console.error('Error creating VPS:', error);
    return {
      success: false,
      msg: error.response?.data?.message || error.message || 'Unknown error',
    };
  }
}

/**
 * Re-attempt VPS droplet creation after user changes region or OS in a retry session.
 * @param {import('telegraf').Context} ctx
 * @param {number | string} userId
 * @param {Record<string, any>} retry
 */
export async function executeVpsRetry(ctx, userId, retry) {
  const { productData, testimoniResult, userNameFull } = retry;
  const username = ctx.from?.username || ctx.from?.first_name || '-';
  const paket = productData.vpsData.paket;
  const paketMeta = PAKET_INFO[paket] || { garansi: 1, replace: 1 };
  const bot = getBotInstance();
  const botUsername = bot?.botInfo?.username || ctx.botInfo?.username || '';
  const tg = ctx.telegram || bot?.telegram;

  const loadingMsg = await ctx.reply(
    `<blockquote>⏳ <b>Sedang membuat VPS DigitalOcean...</b>\nProses membutuhkan waktu ±60 detik.</blockquote>`,
    { parse_mode: 'HTML' }
  );

  try {
    const result = await createVPSDroplet(userId, productData.vpsData, { botUsername });
    try {
      await ctx.deleteMessage(loadingMsg.message_id);
    } catch {
      // Ignore if loading message was already deleted
    }

    if (result.success) {
      const data = result.data;
      const detailVPS =
        `<blockquote>✅ <b>𝗩𝗣𝗦 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗨𝗔𝗧!</b></blockquote>\n\n` +
        `<blockquote>🖥️ <b>𝗕𝗘𝗥𝗜𝗞𝗨𝗧 𝗗𝗘𝗧𝗔𝗜𝗟 𝗩𝗣𝗦</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `<b>🌐 𝖨𝖯 𝖠𝖣𝖣𝖱𝖤𝖲𝖲:</b> <code>${data.ip}</code>\n` +
        `<b>🆔 𝖴𝖲𝖤𝖱𝖭𝖠𝖬𝖤 :</b> <code>root</code>\n` +
        `<b>🔐 𝖯𝖠𝖲𝖲𝖶𝖮𝖱𝖣 :</b> <code>${data.password}</code>\n` +
        `<b>🔢 ID DROPLET:</b> <code>${data.dropletId}</code>\n` +
        `<b>🧩 𝖧𝖮𝖲𝖳𝖭𝖠𝖬𝖤 :</b> ${data.hostname}\n` +
        `<b>🌍 𝖱𝖤𝖦𝖨𝖮𝖭 :</b> ${data.region.toUpperCase()}\n` +
        `<b>💿 𝖮𝖲 :</b> ${data.os.toUpperCase()}</blockquote>\n\n` +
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
        `• Jika ada masalah, silakan hubungi admin</blockquote>`,
        { parse_mode: 'HTML' }
      );

      if (testimoniResult) {
        await deleteTestimoniMessage(testimoniResult);
      }

      const detailsForTesti = [
        { label: 'Paket', value: paket.toUpperCase() },
        { label: 'Spesifikasi', value: productData.vpsData.plan },
        { label: 'Region', value: data.region.toUpperCase() },
        { label: 'OS', value: data.os.toUpperCase() },
        { label: 'Garansi', value: `${paketMeta.garansi} Hari` },
      ];

      const newTestimoni = await sendTestimoniKeChannel(
        userNameFull,
        userId,
        `VPS ${paket.toUpperCase()} - ${productData.vpsData.plan}`,
        productData.vpsData.harga,
        username,
        detailsForTesti,
        productData
      );
      if (newTestimoni) {
        await updateTestimoniSelesai(
          newTestimoni,
          userNameFull,
          userId,
          `VPS ${paket.toUpperCase()} - ${productData.vpsData.plan}`,
          productData.vpsData.harga
        );
      }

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
          `🌍 <b>𝖱𝖾𝗀𝗂𝗈𝗇 :</b> ${data.region.toUpperCase()}\n` +
          `💿 <b>𝖮𝖲 :</b> ${data.os.toUpperCase()}\n` +
          `🕒 <b>𝖶𝖺𝗄𝗍𝗎 :</b> ${new Date().toLocaleString('id-ID')}\n\n` +
          `🎉 <b>𝖳𝗋𝖺𝗇𝗌𝖺𝗄𝗌𝗂 𝖲𝗎𝖼𝖼𝖾𝗌𝗌𝖿𝗎𝗅!</b>\n` +
          `🖥️ <b>VPS TERSISA :</b> ${sisaVPSDisplay}`;
        if (config.testimoniChannel && tg) {
          await tg.sendMessage(config.testimoniChannel, testiText, {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '🛒 𝗢𝗿𝗱𝗲𝗿 𝗩𝗣𝗦', url: `https://t.me/${botUsername}?start=shop` }]],
            },
          });
        }
      } catch (chanErr) {
        console.warn('[VPS] Gagal kirim info VPS ke testimoniChannel:', chanErr.message);
      }

      if (userState[userId]) {
        delete userState[userId].vpsRetry;
        if (userState[userId].vpsData) delete userState[userId].vpsData;
      }
      return;
    }

    const errMsg = result.msg || '';
    const isRetryable = /region.*full|unavailable.*region|region.*unavailable|does not support|invalid.*image|image.*not.*found|os.*not.*found|invalid.*slug|not.*valid.*image/i.test(errMsg);

    if (isRetryable) {
      const newIsRegionFull = /region.*full|unavailable.*region|region.*unavailable|does not support/i.test(errMsg);
      const newIsOsError = /invalid.*image|image.*not.*found|os.*not.*found|invalid.*slug|not.*valid.*image/i.test(errMsg);
      if (newIsRegionFull && retry.productData.vpsData.region) {
        retry.failedRegion = retry.productData.vpsData.region;
      }
      if (newIsOsError) {
        if (retry.productData.vpsData.osFamily) retry.failedOsFamily = retry.productData.vpsData.osFamily;
        if (retry.productData.vpsData.os) retry.failedOsSlug = retry.productData.vpsData.os;
      }

      const retryButtonsAgain = [];
      if (newIsRegionFull) {
        retryButtonsAgain.push([{ text: '🌍 Ganti Region', callback_data: `vps_retry_region:${userId}`, style: 'primary' }]);
      }
      if (newIsOsError) {
        retryButtonsAgain.push([{ text: '💿 Pilih Ulang OS / Versi OS', callback_data: `vps_retry_osfamily:${userId}`, style: 'primary' }]);
      }
      retryButtonsAgain.push([{ text: '📞 Hubungi Admin', url: `https://t.me/${config.ownerUsername || config.ownerLink || 'owner'}`, style: 'primary' }]);

      await editMenuMessage(
        ctx,
        `<blockquote>⚠️ <b>MASIH GAGAL</b>\n\n❌ <b>Error:</b> ${errMsg}\n\n✅ Pembayaran sudah diterima. Silakan coba opsi lain:</blockquote>`,
        { reply_markup: { inline_keyboard: retryButtonsAgain } }
      );
    } else {
      await editMenuMessage(
        ctx,
        `<blockquote>⚠️ <b>TRANSAKSI GAGAL</b>\n\n❌ <b>Error:</b> ${errMsg}\n\nMaaf, terjadi kesalahan. Silakan hubungi admin.</blockquote>`,
        {
          reply_markup: {
            inline_keyboard: [[{ text: '📞 Hubungi Admin', url: `https://t.me/${config.ownerUsername || config.ownerLink || 'owner'}`, style: 'primary' }]],
          },
        }
      );
      if (userState[userId]) {
        delete userState[userId].vpsRetry;
        if (userState[userId].vpsData) delete userState[userId].vpsData;
      }
    }

    notifAdmin('error', [
      ['Jenis', 'Retry VPS gagal'],
      ['User', String(username)],
      ['Paket', String(paket)],
      ['Error', String(errMsg)],
    ]);
  } catch (err) {
    try {
      await ctx.deleteMessage(loadingMsg.message_id);
    } catch {
      // Ignore if loading message already deleted
    }
    await editMenuMessage(
      ctx,
      `<blockquote>❌ <b>Error sistem saat retry VPS:</b> ${err.message}</blockquote>`,
      {}
    );
  }
}

export const _executeVpsRetry = executeVpsRetry;
