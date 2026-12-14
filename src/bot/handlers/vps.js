import { Markup } from 'telegraf';
import config, { setDoApiKeys } from '../../config/index.js';
import { safeReply, editMenuMessage } from '../../core/bot.js';
import { requireOwner, requirePrivateChat } from '../../core/auth.js';
import { userState } from '../../core/state.js';
import * as vpsRepo from '../../storage/repositories/vpsRepo.js';
import * as doKeysRepo from '../../storage/repositories/doKeysRepo.js';
import {
  getDropletCount,
  getAllDoKeyStatus,
  getApiKeys,
  executeVpsRetry,
} from '../../services/digitalOcean.js';
import { handlePayment, startPayment } from '../../services/payment.js';
import U from '../../ui/ui15.js';
import { pe } from '../../ui/emoji.js';
import { escapeHtml, toRupiah } from '../../utils/format.js';

const OS_FAMILIES = [
  { name: 'Ubuntu', key: 'ubuntu' },
  { name: 'Debian', key: 'debian' },
  { name: 'CentOS Stream', key: 'centos' },
  { name: 'Fedora', key: 'fedora' },
  { name: 'AlmaLinux', key: 'almalinux' },
  { name: 'Rocky Linux', key: 'rocky' },
];

const OS_VERSIONS = {
  ubuntu: [
    { name: 'Ubuntu 22.04', slug: 'ubuntu-22-04-x64' },
    { name: 'Ubuntu 24.04', slug: 'ubuntu-24-04-x64' },
  ],
  debian: [
    { name: 'Debian 12', slug: 'debian-12-x64' },
    { name: 'Debian 13', slug: 'debian-13-x64' },
  ],
  centos: [{ name: 'CentOS Stream 9', slug: 'centos-stream-9-x64' }],
  fedora: [{ name: 'Fedora 42', slug: 'fedora-42-x64' }],
  almalinux: [
    { name: 'AlmaLinux 8', slug: 'almalinux-8-x64' },
    { name: 'AlmaLinux 9', slug: 'almalinux-9-x64' },
  ],
  rocky: [
    { name: 'Rocky Linux 8', slug: 'rockylinux-8-x64' },
    { name: 'Rocky Linux 9', slug: 'rockylinux-9-x64' },
  ],
};

const REGION_LIST = [
  { name: '𝗦𝗜𝗡𝗚𝗔𝗣𝗢𝗥𝗘', code: 'sgp1' },
  { name: '𝗦𝗬𝗗𝗡𝗘𝗬', code: 'syd1' },
  { name: '𝗡𝗘𝗪 𝗬𝗢𝗥𝗞', code: 'nyc3' },
  { name: '𝗦𝗔𝗡 𝗙𝗥𝗔𝗡𝗖𝗜𝗦𝗖𝗢', code: 'sfo3' },
  { name: '𝗔𝗠𝗦𝗧𝗘𝗥𝗗𝗔𝗠', code: 'ams3' },
  { name: '𝗟𝗢𝗡𝗗𝗢𝗡', code: 'lon1' },
  { name: '𝗙𝗥𝗔𝗡𝗞𝗙𝗨𝗥𝗧', code: 'fra1' },
  { name: '𝗕𝗔𝗡𝗚𝗟𝗢𝗥𝗘', code: 'blr1' },
  { name: '𝗧𝗢𝗥𝗢𝗡𝗧𝗢', code: 'tor1' },
];

const PAKET_INFO = {
  low: { garansi: '1 Hari', replace: '1x' },
  medium: { garansi: '3 Hari', replace: '2x' },
  high: { garansi: '7 Hari', replace: '3x' },
};

const SPEC_LIST = {
  '2c2': '2GB 2 VCPU | 60GB SSD | 3TB BW',
  '4c2': '4GB 2 VCPU | 80GB SSD | 4TB BW',
  '8c4': '8GB 4 VCPU | 160 GB SSD | 5TB BW',
};

const BACK_BTN_STYLE = { style: 'danger', icon_custom_emoji_id: '5352759161945867747' };

/**
 * Display DigitalOcean API key slot statuses to the bot owner.
 * @param {import('telegraf').Context} ctx
 */
export async function showDoKeysMenu(ctx) {
  if (!(await requireOwner(ctx, '🚫 Bukan Owner!'))) return;
  await ctx.answerCbQuery().catch(() => {});

  const loadingMsg = await ctx
    .reply('<blockquote>⏳ <b>Mengecek status semua API Key DO...</b></blockquote>', { parse_mode: 'HTML' })
    .catch(() => null);

  let statusList = [];
  try {
    statusList = await getAllDoKeyStatus();
  } catch {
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
  let teks = '<blockquote><b>🔑 𝗦𝗘𝗧𝗧𝗜𝗡𝗚 𝗔𝗣𝗜 𝗞𝗘𝗬 𝗗𝗜𝗚𝗜𝗧𝗔𝗟𝗢𝗖𝗘𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━\n\n';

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

  teks += '📌 <i>Tekan tombol untuk ganti/isi API Key</i></blockquote>';

  const keyboard = statusList.map((s) => {
    let label = '';
    if (s.status === 'active') label = `🟢 Key #${s.index} (Sisa ${s.sisa})`;
    else if (s.status === 'locked') label = `🔴 Key #${s.index} (LOCKED - Ganti)`;
    else label = `⬜ Key #${s.index} (Kosong - Isi)`;
    return [Markup.button.callback(label, `do_set_key:${s.index}`)];
  });

  keyboard.push([Markup.button.callback('🔄 Refresh Status', 'owner_do_keys')]);
  keyboard.push([{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'owner_layanan', ...BACK_BTN_STYLE }]);

  return editMenuMessage(ctx, teks, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard(keyboard),
  });
}

function buildDeleteDoKeysView(note = null) {
  const keys = getApiKeys();
  const rows = [];
  keys.forEach((k, i) => {
    const trimmed = String(k || '').trim();
    if (trimmed && trimmed !== '-') {
      rows.push([U.btn(`Hapus Key #${i + 1} (...${trimmed.slice(-6)})`, `do_clear_ask:${i + 1}`, 'danger', 'dilarang')]);
    }
  });
  rows.push([U.btnBack('owner_layanan')]);
  const msg = note || (rows.length > 1 ? 'Pilih API Key DO yang mau dihapus.' : 'Belum ada API Key DO yang terisi.');
  const html = U.rmJudul(pe('🗑'), U.mb('DELETE API DO')) + U.rmCatatan(msg);
  return { html, kb: { inline_keyboard: rows } };
}

/**
 * Register all VPS configurator, retry, order listing, and DigitalOcean API key management handlers.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerVpsHandlers(bot) {
  // Reference startPayment for parity awareness
  void startPayment;

  // ───────── VPS BUYER CONFIGURATOR ─────────

  bot.action('buyvps_start', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_start'))) return;
    await ctx.answerCbQuery().catch(() => {});

    const lowPrice = config.hargaVPS?.low?.['2c2'] || 0;
    const medPrice = config.hargaVPS?.medium?.['2c2'] || 0;
    const highPrice = config.hargaVPS?.high?.['2c2'] || 0;

    return editMenuMessage(
      ctx,
      `<blockquote><b>🛒 𝗞𝗔𝗧𝗔𝗟𝗢𝗚 𝗩𝗣𝗦 𝗗𝗜𝗚𝗜𝗧𝗔𝗟 𝗢𝗖𝗘𝗔𝗡</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━
📦 𝗦𝗧𝗢𝗞 𝗩𝗣𝗦 𝗦𝗘𝗞𝗔𝗥𝗔𝗡𝗚 𝗧𝗘𝗥𝗦𝗘𝗗𝗜𝗔! 
⚙️ 𝗣𝗜𝗟𝗜𝗛 𝗧𝗬𝗣𝗘 𝗩𝗣𝗦 𝗬𝗔𝗡𝗚 𝗧𝗘𝗥𝗦𝗘𝗗𝗜𝗔 :

<b>🟢 𝗩𝗣𝗦 𝗟𝗢𝗪</b>
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Vps Error: 7 𝖧𝖺𝗋𝗂
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Suspend: 1 Hari
├✧ 𝖱𝖾𝗉𝗅𝖺𝖼𝖾 : 𝟣×
└✧ 𝖧𝖺𝗋𝗀𝖺 𝖬𝗎𝗅𝖺𝗂 𝖣𝖺𝗋𝗂 : ${toRupiah(lowPrice)}
━━━━━━━━━━━━━━━━━━━━━━━━━

<b>🟡 𝗩𝗣𝗦 𝗠𝗘𝗗𝗜𝗨𝗠</b>
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Vps Error: 14 𝖧𝖺𝗋𝗂
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Suspend: 3 𝖧𝖺𝗋𝗂
├✧ 𝖱𝖾𝗉𝗅𝖺𝖼𝖾 : 𝟤×
└✧ 𝖧𝖺𝗋𝗀𝖺 𝖬𝗎𝗅𝖺𝗂 𝖣𝖺𝗋𝗂 : ${toRupiah(medPrice)}
━━━━━━━━━━━━━━━━━━━━━━━━━

<b>🔴 𝗩𝗣𝗦 𝗛𝗜𝗚𝗛</b>
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Vps Error: 21 𝖧𝖺𝗋𝗂
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Suspend: 𝟩 𝖧𝖺𝗋𝗂
├✧ 𝖱𝖾𝗉𝗅𝖺𝖼𝖾 : 𝟥× 
└✧ 𝖧𝖺𝗋𝗀𝖺 𝖬𝗎𝗅𝖺𝗂 𝖣𝖺𝗋𝗂 : ${toRupiah(highPrice)}
━━━━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝗦𝗜𝗟𝗔𝗛𝗞𝗔𝗡 𝗣𝗜𝗟𝗜𝗛 𝗞𝗔𝗧𝗔𝗟𝗢𝗚 
𝗩𝗣𝗦 𝗬𝗔𝗡𝗚 𝗧𝗘𝗥𝗦𝗘𝗗𝗜𝗔 :</b></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🟢  𝗩𝗣𝗦 𝗟𝗢𝗪', callback_data: 'buyvps_pkg:low', style: 'primary' }],
            [{ text: '🟡  𝗩𝗣𝗦 𝗠𝗘𝗗𝗜𝗨𝗠', callback_data: 'buyvps_pkg:medium', style: 'primary' }],
            [{ text: '🔴  𝗩𝗣𝗦 𝗛𝗜𝗚𝗛', callback_data: 'buyvps_pkg:high', style: 'primary' }],
            [{ text: '🔙  𝗞𝗘𝗠𝗕𝗔𝗟𝗜', callback_data: 'shop_menu', style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action(/buyvps_pkg:(low|medium|high)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_pkg'))) return;
    await ctx.answerCbQuery().catch(() => {});

    const paket = ctx.match[1];
    const userId = ctx.from.id;
    const sisaVPS = await getDropletCount();

    if (sisaVPS === null || sisaVPS <= 0) {
      return editMenuMessage(
        ctx,
        `<blockquote>🚫 𝗦𝗧𝗢𝗞 𝗩𝗣𝗦 𝗦𝗨𝗗𝗔𝗛 𝗛𝗔𝗕𝗜𝗦! 
━━━━━━━━━━━━━━━━━━━━
📨 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗛𝘂𝗯𝘂𝗻𝗴𝗶 𝗢𝘄𝗻𝗲𝗿
𝗨𝗻𝘁𝘂𝗸 𝗦𝗲𝗴𝗲𝗿𝗮 𝗥𝗲𝘀𝘁𝗼𝗰𝗸 𝗩𝗣𝗦.</blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'buyvps_start', ...BACK_BTN_STYLE }]],
          },
        }
      );
    }

    if (!userState[userId]) userState[userId] = {};
    userState[userId].vpsData = { paket };

    const dataHarga = config.hargaVPS?.[paket] || {};
    const listRam = [
      { id: 1, label: '2GB 2 CPU | 60GB SSD | 3TB BW', plan: '2c2' },
      { id: 2, label: '4GB 2 CPU | 80GB SSD | 4TB BW', plan: '4c2' },
      { id: 3, label: '8GB 4 CPU | 160GB SSD | 5TB BW', plan: '8c4' },
    ].map((x) => ({
      ...x,
      harga: dataHarga[x.plan] || 0,
      hargaIntel: dataHarga[`${x.plan}_intel`] || 0,
    }));

    let teks = '🖥️ <b>PILIH SPESIFIKASI VPS</b>\n──────────────────────────\n\n';
    for (const item of listRam) {
      teks +=
        `<b>${item.id}.</b> ${item.label}\n` +
        `├ 💻 <b>Regular</b>  : <b>Rp ${item.harga.toLocaleString('id-ID')}</b>\n` +
        (item.hargaIntel ? `├ ⚡ <b>Intel Prem</b>: <b>Rp ${item.hargaIntel.toLocaleString('id-ID')}</b>\n` : '') +
        `──────────────────────────\n`;
    }
    teks += `\n✅ <b>STOK TERSEDIA : ${sisaVPS} VPS</b>`;

    const keyboard = listRam.map((v) => [
      { text: `${v.id}. ${v.label.split('|')[0].trim()}`, callback_data: `buyvps_ram:${v.plan}` },
    ]);
    keyboard.push([{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: 'buyvps_start', ...BACK_BTN_STYLE }]);

    return editMenuMessage(ctx, teks, { reply_markup: { inline_keyboard: keyboard } });
  });

  bot.action(/buyvps_ram:(.+)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_ram'))) return;
    await ctx.answerCbQuery().catch(() => {});

    const plan = ctx.match[1];
    const userId = ctx.from.id;
    if (userState[userId]?.vpsData) {
      userState[userId].vpsData.plan = plan;
    }

    const paket = userState[userId]?.vpsData?.paket || 'low';
    return editMenuMessage(
      ctx,
      `💾 <b>Spesifikasi</b>: ${escapeHtml(plan)}\n\n🖥️ <b>Pilih Tipe CPU:</b>\n\n` +
        `• <b>Regular</b> : CPU default DigitalOcean\n` +
        `• <b>Intel Premium</b> : Intel Xeon, performa lebih tinggi`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '💻 Regular', callback_data: 'buyvps_cpu:regular' }],
            [{ text: '⚡ Intel Premium', callback_data: 'buyvps_cpu:intel' }],
            [{ text: '🔙 Kembali', callback_data: `buyvps_pkg:${paket}`, ...BACK_BTN_STYLE }],
          ],
        },
      }
    );
  });

  bot.action(/buyvps_cpu:(.+)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_cpu'))) return;
    await ctx.answerCbQuery().catch(() => {});

    const cpuType = ctx.match[1];
    const userId = ctx.from.id;
    if (userState[userId]?.vpsData) {
      userState[userId].vpsData.cpu = cpuType;
    }

    const plan = userState[userId]?.vpsData?.plan || '';
    const keyboard = OS_FAMILIES.map((os) => [{ text: os.name, callback_data: `buyvps_osfamily:${os.key}` }]);
    keyboard.push([{ text: '🔙 Kembali', callback_data: `buyvps_ram:${plan}`, ...BACK_BTN_STYLE }]);

    return editMenuMessage(ctx, `💾 <b>Spesifikasi</b>: ${escapeHtml(plan)}\n\nPilih <b>OS Family</b>:`, {
      reply_markup: { inline_keyboard: keyboard },
    });
  });

  bot.action(/buyvps_osfamily:(.+)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_osfamily'))) return;
    await ctx.answerCbQuery().catch(() => {});

    const osKey = ctx.match[1];
    const userId = ctx.from.id;
    if (userState[userId]?.vpsData) {
      userState[userId].vpsData.osFamily = osKey;
    }

    const versionList = OS_VERSIONS[osKey] || [];
    const keyboard = versionList.map((v) => [{ text: v.name, callback_data: `buyvps_os:${v.slug}` }]);
    keyboard.push([
      {
        text: '🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: `buyvps_ram:${userState[userId]?.vpsData?.plan || '2c2'}`,
        ...BACK_BTN_STYLE,
      },
    ]);

    return editMenuMessage(
      ctx,
      `🖥️ <b>OS Dipilih</b>: ${escapeHtml(osKey.toUpperCase())}\n\nPilih <b>Versi OS</b>:`,
      { reply_markup: { inline_keyboard: keyboard } }
    );
  });

  bot.action(/buyvps_os:(.+)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_os'))) return;
    await ctx.answerCbQuery().catch(() => {});

    const osSlug = ctx.match[1];
    const userId = ctx.from.id;
    if (userState[userId]?.vpsData) {
      userState[userId].vpsData.os = osSlug;
      userState[userId].vpsData.regionList = REGION_LIST;
    }

    let text = '📍 <b>PILIH REGION VPS</b>\n\n';
    REGION_LIST.forEach((r, i) => {
      text += `${i + 1}. ${r.name}\n`;
    });

    const buttons = REGION_LIST.map((r, i) => [
      { text: `${i + 1}. ${r.name}`, callback_data: `buyvps_region:${r.code}`, style: 'primary' },
    ]);
    buttons.push([
      {
        text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶',
        callback_data: `buyvps_osfamily:${userState[userId]?.vpsData?.osFamily || 'ubuntu'}`,
        ...BACK_BTN_STYLE,
      },
    ]);

    return editMenuMessage(ctx, text, { reply_markup: { inline_keyboard: buttons } });
  });

  bot.action(/buyvps_region:(.+)/, async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_region'))) return;

    const region = ctx.match[1];
    const userId = ctx.from.id;
    if (!userState[userId]?.vpsData) {
      return ctx.answerCbQuery('❌ Session VPS tidak ditemukan!', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});

    const vpsData = userState[userId].vpsData;
    vpsData.region = region;

    const paket = vpsData.paket;
    const plan = vpsData.plan;
    const cpuKey = vpsData.cpu === 'intel' ? `${plan}_intel` : plan;
    const hargaRaw = config.hargaVPS?.[paket]?.[cpuKey] || config.hargaVPS?.[paket]?.[plan] || 0;

    vpsData.harga = hargaRaw;
    vpsData.username = ctx.from.username || ctx.from.first_name;

    const paketMeta = PAKET_INFO[paket] || { garansi: '-', replace: '-' };
    const cpuLabel = vpsData.cpu === 'intel' ? 'Intel Premium' : 'Regular';
    const labelSpec = SPEC_LIST[plan] || '-';
    const harga = `Rp ${hargaRaw.toLocaleString('id-ID')}`;

    return editMenuMessage(
      ctx,
      `✅ <b>KONFIRMASI PEMESANAN VPS</b>
━━━━━━━━━━━━━━━━━━━━━━

📦 <b>Paket</b>: ${escapeHtml(paket.toUpperCase())}
💸 <b>Harga</b>: <b>${harga}</b>

🛡️ <b>Garansi</b>: ${paketMeta.garansi}
♻️ <b>Replace</b>: ${paketMeta.replace}

🖥️ <b>Spesifikasi</b>
• ${labelSpec}
• CPU/RAM Code: <b>${escapeHtml(plan)}</b>
• Tipe CPU: <b>${cpuLabel}</b>

🧩 <b>OS Family</b>: ${escapeHtml(String(vpsData.osFamily || '-').toUpperCase())}
🖥️ <b>OS Version</b>: ${escapeHtml(vpsData.os)}
🌍 <b>Region</b>: ${escapeHtml(region)}

━━━━━━━━━━━━━━━━━━━━━━`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '💰 𝗢𝗿𝗱𝗲𝗿 𝗩𝗽𝘀 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', callback_data: 'buyvps_pay_qris', style: 'primary' }],
            [{ text: '𝗞𝗲𝗺𝗯𝗮𝗹𝗶', callback_data: `buyvps_os:${vpsData.os}`, ...BACK_BTN_STYLE }],
          ],
        },
      }
    );
  });

  bot.action('buyvps_pay_qris', async (ctx) => {
    if (!(await requirePrivateChat(ctx, 'buyvps_pay_qris'))) return;
    const userId = ctx.from.id;
    if (!userState[userId]?.vpsData) {
      return ctx.answerCbQuery('❌ 𝗗𝗮𝘁𝗮 𝗩𝗽𝘀 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻!', { show_alert: true }).catch(() => {});
    }

    const vpsData = userState[userId].vpsData;
    const nominal = vpsData.harga;
    const itemName = `VPS ${String(vpsData.paket).toUpperCase()} - ${vpsData.plan} - ${vpsData.region}`;

    return handlePayment(ctx, nominal, itemName, {
      type: 'vps',
      vpsData,
    });
  });

  // ───────── VPS RETRY FLOW ─────────

  bot.action(/vps_retry_region:(\d+)/, async (ctx) => {
    const userId = ctx.from.id;
    const retry = userState[userId]?.vpsRetry;
    if (!retry) {
      return ctx.answerCbQuery('❌ Session retry tidak ditemukan! Hubungi admin.', { show_alert: true }).catch(() => {});
    }

    const failedRegion = retry.failedRegion || null;
    const filteredRegions = REGION_LIST.filter((r) => r.code !== failedRegion);
    const buttons = filteredRegions.map((r, i) => [
      { text: `${i + 1}. ${r.name}`, callback_data: `vps_retry_set_region:${r.code}` },
    ]);
    const filterNote = failedRegion
      ? `\n⚠️ Region <b>${escapeHtml(failedRegion.toUpperCase())}</b> dihapus karena tidak tersedia.`
      : '';

    await editMenuMessage(
      ctx,
      `<blockquote>🌍 <b>PILIH ULANG REGION VPS</b>\n\n✅ Pembayaran sudah diterima. Pilih region baru:${filterNote}</blockquote>`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    return ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/vps_retry_set_region:(.+)/, async (ctx) => {
    const userId = ctx.from.id;
    const newRegion = ctx.match[1];
    const retry = userState[userId]?.vpsRetry;
    if (!retry) {
      return ctx.answerCbQuery('❌ Session retry tidak ditemukan!', { show_alert: true }).catch(() => {});
    }

    retry.productData.vpsData.region = newRegion;
    await ctx.answerCbQuery().catch(() => {});
    return executeVpsRetry(ctx, userId, retry);
  });

  bot.action(/vps_retry_osfamily:(\d+)/, async (ctx) => {
    const userId = ctx.from.id;
    const retry = userState[userId]?.vpsRetry;
    if (!retry) {
      return ctx.answerCbQuery('❌ Session retry tidak ditemukan! Hubungi admin.', { show_alert: true }).catch(() => {});
    }

    const failedOsFamily = retry.failedOsFamily || null;
    const filteredOs = OS_FAMILIES.filter((os) => os.key !== failedOsFamily);
    const keyboard = filteredOs.map((os) => [{ text: os.name, callback_data: `vps_retry_osver:${os.key}` }]);
    const filterNote = failedOsFamily
      ? `\n⚠️ OS <b>${escapeHtml(failedOsFamily.toUpperCase())}</b> dihapus karena tidak tersedia.`
      : '';

    await editMenuMessage(
      ctx,
      `<blockquote>💿 <b>PILIH ULANG OS FAMILY</b>\n\n✅ Pembayaran sudah diterima. Pilih OS baru:${filterNote}</blockquote>`,
      { reply_markup: { inline_keyboard: keyboard } }
    );
    return ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/vps_retry_osver:(.+)/, async (ctx) => {
    const userId = ctx.from.id;
    const osKey = ctx.match[1];
    const retry = userState[userId]?.vpsRetry;
    if (!retry) {
      return ctx.answerCbQuery('❌ Session retry tidak ditemukan!', { show_alert: true }).catch(() => {});
    }

    const failedOsSlug = retry.failedOsSlug || null;
    const versions = (OS_VERSIONS[osKey] || []).filter((v) => v.slug !== failedOsSlug);
    const keyboard = versions.map((v) => [{ text: v.name, callback_data: `vps_retry_set_os:${osKey}:${v.slug}` }]);
    const filterNote =
      failedOsSlug && (OS_VERSIONS[osKey] || []).some((v) => v.slug === failedOsSlug)
        ? `\n⚠️ Versi <b>${escapeHtml(failedOsSlug)}</b> dihapus karena tidak tersedia.`
        : '';
    keyboard.push([{ text: '🔙 Kembali ke OS Family', callback_data: `vps_retry_osfamily:${userId}`, style: 'primary' }]);

    await editMenuMessage(
      ctx,
      `<blockquote>🖥️ OS Family: <b>${escapeHtml(osKey.toUpperCase())}</b>\n\nPilih versi OS:${filterNote}</blockquote>`,
      { reply_markup: { inline_keyboard: keyboard } }
    );
    return ctx.answerCbQuery().catch(() => {});
  });

  bot.action(/vps_retry_set_os:([^:]+):(.+)/, async (ctx) => {
    const userId = ctx.from.id;
    const osKey = ctx.match[1];
    const osSlug = ctx.match[2];
    const retry = userState[userId]?.vpsRetry;
    if (!retry) {
      return ctx.answerCbQuery('❌ Session retry tidak ditemukan!', { show_alert: true }).catch(() => {});
    }

    retry.productData.vpsData.osFamily = osKey;
    retry.productData.vpsData.os = osSlug;
    await ctx.answerCbQuery().catch(() => {});
    return executeVpsRetry(ctx, userId, retry);
  });

  // ───────── OWNER VPS ORDERS & DO KEYS ─────────

  bot.action('list_vps_orders', async (ctx) => {
    if (!(await requireOwner(ctx, '❌ Hanya owner yang boleh melihat order VPS!'))) return;
    await ctx.answerCbQuery().catch(() => {});

    try {
      const vpsDB = vpsRepo.readVpsOrders();
      if (!Array.isArray(vpsDB) || vpsDB.length === 0) {
        return safeReply(ctx, '<blockquote>📭 Belum ada data VPS yang terjual.</blockquote>', {
          parse_mode: 'HTML',
        });
      }

      const chunks = [];
      let current = '<b>📋 DAFTAR ORDER VPS</b>\n\n';
      vpsDB.forEach((vps, i) => {
        const entry =
          `<b>${i + 1}. ${escapeHtml(vps.hostname || '-')}</b>\n` +
          `<code>   User:</code> ${escapeHtml(vps.username || '-')} (${escapeHtml(vps.userId)})\n` +
          `<code>   IP:</code> ${escapeHtml(vps.ip || '-')}\n` +
          `<code>   Region:</code> ${escapeHtml(vps.region || '-')}\n` +
          `<code>   DropletID:</code> <code>${escapeHtml(vps.dropletId)}</code>\n` +
          `<code>   Paket:</code> ${escapeHtml(vps.paket || '-')}\n` +
          `<code>   Harga:</code> ${toRupiah(vps.harga)}\n` +
          `<code>   Tanggal:</code> ${escapeHtml(vps.created || '-')}\n\n`;

        if (current.length + entry.length > 3800) {
          chunks.push(current);
          current = entry;
        } else {
          current += entry;
        }
      });
      if (current) chunks.push(current);

      const kb = Markup.inlineKeyboard([[Markup.button.callback('𝗞𝗲𝗺𝗯𝗮𝗹𝗶', 'menu_owner')]]);
      for (let idx = 0; idx < chunks.length; idx += 1) {
        const isLast = idx === chunks.length - 1;
        await safeReply(ctx, chunks[idx], {
          parse_mode: 'HTML',
          ...(isLast ? kb : {}),
        });
      }
    } catch (error) {
      console.error('Error reading VPS data:', error);
      return safeReply(ctx, '<blockquote>❌ Gagal membaca data VPS.</blockquote>', {
        parse_mode: 'HTML',
      });
    }
  });

  bot.action('owner_do_keys', showDoKeysMenu);

  bot.action(/do_set_key:(\d+)/, async (ctx) => {
    if (!(await requireOwner(ctx, '🚫 Bukan Owner!'))) return;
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

  bot.action('owner_do_del', async (ctx) => {
    if (!(await requireOwner(ctx, '❌ Bukan Owner!'))) return;
    await ctx.answerCbQuery().catch(() => {});
    const v = buildDeleteDoKeysView();
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });

  bot.action(/^do_clear_ask:(\d+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, '❌ Bukan Owner!'))) return;
    const n = Number(ctx.match[1]);
    const keys = getApiKeys();
    const k = keys[n - 1];
    if (!k || String(k).trim() === '' || String(k).trim() === '-') {
      return ctx.answerCbQuery('Key sudah kosong', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    const html =
      U.rmJudul(pe('🗑'), U.mb('HAPUS API KEY DO')) +
      U.rmTabel([[`${pe('🔐')} Key #${n}`, `<code>...${escapeHtml(String(k).slice(-8))}</code>`]]) +
      U.rmCatatan('Yakin? Tindakan ini tidak bisa dibatalkan.');
    const kb = {
      inline_keyboard: [
        [U.btn('Ya, hapus', `do_clear_go:${n}`, 'danger', 'dilarang'), U.btn('Batal', 'owner_do_del', 'primary', 'refresh')],
      ],
    };
    return editMenuMessage(ctx, html, { parse_mode: 'HTML', reply_markup: kb });
  });

  bot.action(/^do_clear_go:(\d+)$/, async (ctx) => {
    if (!(await requireOwner(ctx, '❌ Bukan Owner!'))) return;
    const idx = Number(ctx.match[1]) - 1;
    if (!Number.isInteger(idx) || idx < 0) {
      return ctx.answerCbQuery('Slot key tidak valid', { show_alert: true }).catch(() => {});
    }

    const keys = getApiKeys();
    while (keys.length <= idx) keys.push('');
    keys[idx] = '';
    await doKeysRepo.addDoKey('', idx);
    setDoApiKeys(keys);

    await ctx.answerCbQuery('API Key DO dihapus').catch(() => {});
    const v = buildDeleteDoKeysView(`Key #${idx + 1} dihapus.`);
    return editMenuMessage(ctx, v.html, { parse_mode: 'HTML', reply_markup: v.kb });
  });
}

export default registerVpsHandlers;
