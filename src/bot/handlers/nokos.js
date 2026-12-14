import config from '../../config/index.js';
import { getBotInstance, safeReply, editMenuMessage } from '../../core/bot.js';
import { getOwnerIdList, isOwner, requireOwner, requirePrivateChat } from '../../core/auth.js';
import { activeTransactions, userState } from '../../core/state.js';
import { noktelRepo, nokosmRepo } from '../../storage/repositories/nokosRepo.js';
import { handlePayment } from '../../services/payment.js';
import { notifRestok, priceRange } from '../../services/testimoni.js';
import { ce } from '../../ui/ui15.js';
import { toRupiah, maskNumber } from '../../utils/format.js';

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

const escCP = (x) => String(x == null ? '' : x).replace(/[&<>]/g, '');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function boldSans(str) {
  return Array.from(String(str ?? ''))
    .map((ch) => {
      const c = ch.codePointAt(0);
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d5d4 + c - 65);
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d5ee + c - 97);
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ec + c - 48);
      return ch;
    })
    .join('');
}

function maskBullets(n) {
  const s = String(n ?? '');
  if (s.length < 8) return s;
  return s.slice(0, 5) + '•'.repeat(Math.max(s.length - 7, 3)) + s.slice(-2);
}

function isNokosAdmin(id) {
  if (isOwner(id)) return true;
  return Array.isArray(config.adminIds) && config.adminIds.map(String).includes(String(id));
}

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

function parseNumberLines(text, cat) {
  const out = [];
  const errs = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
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

function resolveTelegram(bot, ctx) {
  return ctx?.telegram || bot?.telegram || getBotInstance()?.telegram || null;
}

const textHandlers = new Map();

/**
 * Register all user, OTP, and owner callbacks for a single virtual number kind (`noktel` or `nokosm`).
 * Uses atomic `repo.hold()`, `repo.release()`, and `repo.update()` for concurrency safety.
 * @param {import('telegraf').Telegraf} bot
 * @param {{
 *   prefix: string,
 *   title: string,
 *   cats: Record<string, { label: string, icon: string, style: string }>,
 *   repo: ReturnType<import('../../storage/repositories/nokosRepo.js').createNokosRepo>,
 *   txType: string,
 * }} opts
 */
export function registerVirtualNumberKind(bot, { prefix, title, cats, repo, txType }) {
  if (!prefix || !cats || !repo || !txType) {
    throw new Error('registerVirtualNumberKind requires prefix, cats, repo, and txType');
  }

  const isTel = prefix === 'noktel';
  const stepPrefix = prefix.toUpperCase();
  const itemIcon = isTel ? '📱' : '📲';
  const shortBrand = isTel ? 'NOKTEL' : 'NOKOS';
  const catKeys = Object.keys(cats);
  const catPattern = catKeys.map(escapeRegex).join('|');

  const menuHeader = title || (isTel ? '📱 𝗡𝗢𝗞𝗧𝗘𝗟 — 𝗡𝗢𝗞𝗢𝗦 𝗧𝗘𝗟𝗘𝗚𝗥𝗔𝗠' : '📲 𝗡𝗢𝗞𝗢𝗦 — 𝗡𝗢𝗠𝗢𝗥 𝗩𝗜𝗥𝗧𝗨𝗔𝗟');
  const detailHeader = isTel ? '📱 𝗗𝗘𝗧𝗔𝗜𝗟 𝗡𝗢𝗞𝗧𝗘𝗟' : '📲 𝗗𝗘𝗧𝗔𝗜𝗟 𝗡𝗢𝗞𝗢𝗦';
  const ownerHeader = isTel ? '📱 𝗢𝗪𝗡𝗘𝗥 — 𝗡𝗢𝗞𝗧𝗘𝗟' : '📲 𝗢𝗪𝗡𝗘𝗥 — 𝗡𝗢𝗞𝗢𝗦';
  const addHeader = isTel ? '➕ 𝗔𝗗𝗗 𝗡𝗢𝗠𝗢𝗥 𝗡𝗢𝗞𝗧𝗘𝗟' : '➕ 𝗔𝗗𝗗 𝗡𝗢𝗠𝗢𝗥 𝗡𝗢𝗞𝗢𝗦';
  const stockHeader = isTel ? '📋 𝗦𝗧𝗢𝗞 𝗡𝗢𝗞𝗧𝗘𝗟' : '📋 𝗦𝗧𝗢𝗞 𝗡𝗢𝗞𝗢𝗦';
  const addExample = isTel
    ? '+6281234567890|15000|Umur 2 tahun, aman'
    : '+6281234567890|15000|Fresh, belum pernah dipakai';
  const otpReqAdminHeader = isTel
    ? '📩 𝗣𝗘𝗥𝗠𝗜𝗡𝗧𝗔𝗔𝗡 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣'
    : '📩 𝗣𝗘𝗥𝗠𝗜𝗡𝗧𝗔𝗔𝗡 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣 (𝗡𝗢𝗞𝗢𝗦)';
  const otpBuyerHeader = isTel ? '🔐 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣 𝗧𝗘𝗟𝗘𝗚𝗥𝗔𝗠' : '🔐 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣';
  const otpBuyerFooter = isTel
    ? '🍂 Masukkan kode ini di Telegram. Kalau salah/expired, minta lagi.'
    : '🍂 Masukkan kode ini di aplikasi. Kalau salah/expired, minta lagi.';

  async function showUserMenu(ctx) {
    const list = repo.read();
    const rows = Object.entries(cats).map(([k, c]) => {
      const n = list.filter((x) => x.cat === k && repo.isFree(x, ctx.from.id)).length;
      return [{ text: `${c.icon}  ${boldSans(c.label)} (${n})`, callback_data: `${prefix}_cat_${k}_0`, style: c.style }];
    });
    rows.push([{ text: 'KEMBALI', callback_data: 'menu_order_number', style: 'primary' }]);
    return editMenuMessage(
      ctx,
      `<blockquote><b>${menuHeader}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Semua nomor sudah <b>diverifikasi owner</b>.\n🍂 Silahkan pilih kategori nomor:</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  }

  function showOwnerMenu(ctx) {
    const list = repo.read();
    const stat = Object.entries(cats)
      .map(([k, c]) => `${c.icon} ${c.label}: ${list.filter((x) => x.cat === k && x.status === 'available').length} stok`)
      .join('\n');
    const sold = list.filter((x) => x.status === 'sold').length;
    return editMenuMessage(
      ctx,
      `<blockquote><b>${ownerHeader}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n${stat}\n✅ Terjual: ${sold}</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '➕  𝗔𝗱𝗱 𝗡𝗼𝗺𝗼𝗿', callback_data: `owner_${prefix}_add`, style: 'primary' }],
            [{ text: '📋  𝗦𝘁𝗼𝗸 / 𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿', callback_data: `owner_${prefix}_stock`, style: 'primary' }],
            [{ text: 'KEMBALI', callback_data: 'menu_owner', style: 'primary' }],
          ],
        },
      }
    );
  }

  function buildOwnerListMarkup(items) {
    const rows = items.map((it) => [
      { text: `🗑 ${it.number} • ${toRupiah(it.price)}`, callback_data: `owner_${prefix}_del_${it.id}`, style: 'primary' },
    ]);
    rows.push([{ text: 'KEMBALI', callback_data: `owner_${prefix}_stock`, style: 'primary' }]);
    return rows;
  }

  // ───────── MENU USER ─────────

  bot.action(`menu_${prefix}`, async (ctx) => {
    if (!(await requirePrivateChat(ctx, `menu_${prefix}`))) return;
    await ctx.answerCbQuery().catch(() => {});
    return showUserMenu(ctx);
  });

  bot.action(new RegExp(`^${escapeRegex(prefix)}_cat_(${catPattern})_(\\d+)$`), async (ctx) => {
    if (!(await requirePrivateChat(ctx, `${prefix}_cat`))) return;
    await ctx.answerCbQuery().catch(() => {});
    const cat = ctx.match[1];
    const page = Number(ctx.match[2]);
    const PER = 8;
    const c = cats[cat];
    const items = repo.read().filter((x) => x.cat === cat && repo.isFree(x, ctx.from.id));
    const pages = Math.max(1, Math.ceil(items.length / PER));
    const pg = Math.min(page, pages - 1);
    const rows = items.slice(pg * PER, pg * PER + PER).map((it) => [
      {
        text: `${itemIcon} ${maskBullets(it.number)} • ${toRupiah(it.price)}`,
        callback_data: `${prefix}_item_${it.id}`,
        style: c.style,
      },
    ]);
    const nav = [];
    if (pg > 0) nav.push({ text: '⬅️ Prev', callback_data: `${prefix}_cat_${cat}_${pg - 1}`, style: 'primary' });
    if (pg < pages - 1) nav.push({ text: 'Next ➡️', callback_data: `${prefix}_cat_${cat}_${pg + 1}`, style: 'primary' });
    if (nav.length) rows.push(nav);
    rows.push([{ text: 'KEMBALI', callback_data: `menu_${prefix}`, style: 'primary' }]);
    const body = items.length
      ? `🍂 Pilih nomor yang ingin dibeli:\n📄 Halaman ${pg + 1}/${pages}`
      : `${ce('warning')} <b>STOK KOSONG</b>\nBelum ada nomor tersedia di kategori ini. Silakan cek lagi nanti.`;
    return editMenuMessage(
      ctx,
      `<blockquote><b>${c.icon} ${boldSans(c.label)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n${body}</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  bot.action(new RegExp(`^${escapeRegex(prefix)}_item_(\\w+)$`), async (ctx) => {
    if (!(await requirePrivateChat(ctx, `${prefix}_item`))) return;
    const it = repo.read().find((x) => x.id === ctx.match[1]);
    if (!it || !repo.isFree(it, ctx.from.id)) {
      return ctx.answerCbQuery('Nomor sudah tidak tersedia', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    const c = cats[it.cat];
    return editMenuMessage(
      ctx,
      `<blockquote><b>${detailHeader}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${maskBullets(it.number)}</code>\n💰 Harga : ${toRupiah(it.price)}${it.desc ? `\n📝 ${escCP(it.desc)}` : ''}\n\n🍂 <i>Setelah bayar, nomor lengkap dikirim otomatis. Kode OTP dikirim admin lewat bot ini saat kamu login.</i></blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴', callback_data: `${prefix}_pay_${it.id}`, style: 'primary' }],
            [{ text: 'KEMBALI', callback_data: `${prefix}_cat_${it.cat}_0`, style: 'primary' }],
          ],
        },
      }
    );
  });

  bot.action(new RegExp(`^${escapeRegex(prefix)}_pay_(\\w+)$`), async (ctx) => {
    if (!(await requirePrivateChat(ctx, `${prefix}_pay`))) return;
    const userId = ctx.from.id;
    if (activeTransactions[userId]) {
      return ctx.answerCbQuery('Ada transaksi pending. Ketik /cancel dulu.', { show_alert: true }).catch(() => {});
    }

    const held = await repo.hold(ctx.match[1], userId);
    if (!held.ok || !held.item) {
      return ctx.answerCbQuery('Nomor sudah tidak tersedia', { show_alert: true }).catch(() => {});
    }

    const it2 = held.item;
    await ctx.answerCbQuery().catch(() => {});
    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore if message was already deleted
    }

    const c = cats[it2.cat];
    try {
      await handlePayment(ctx, it2.price, `${shortBrand} ${c.label} ${maskBullets(it2.number)}`, {
        type: txType,
        itemId: it2.id,
        cat: it2.cat,
        price: it2.price,
      });
    } catch (err) {
      await repo.release(userId).catch((relErr) => {
        console.error(`[${prefix}] release after handlePayment failure error:`, relErr.message);
      });
      throw err;
    }
  });

  // ───────── MINTA / KIRIM KODE OTP ─────────

  bot.action(new RegExp(`^${escapeRegex(prefix)}_req_(\\w+)$`), async (ctx) => {
    let outcome = { status: 'not_found', item: null };
    const now = Date.now();

    await repo.update((list) => {
      const cur = list.find((x) => x.id === ctx.match[1]);
      if (!cur || String(cur.soldTo) !== String(ctx.from.id)) {
        outcome = { status: 'not_owner', item: null };
        return list;
      }
      if (cur.reqAt && now - cur.reqAt < 15000) {
        outcome = { status: 'cooldown', item: null };
        return list;
      }
      cur.reqAt = now;
      outcome = { status: 'ok', item: { ...cur } };
      return list;
    });

    if (outcome.status === 'not_owner') {
      return ctx.answerCbQuery('Nomor ini bukan milikmu', { show_alert: true }).catch(() => {});
    }
    if (outcome.status === 'cooldown') {
      return ctx
        .answerCbQuery('Tunggu sebentar, permintaan sebelumnya masih diproses.', { show_alert: true })
        .catch(() => {});
    }

    await ctx.answerCbQuery('✅ Permintaan dikirim ke admin. Tunggu kodenya ya.', { show_alert: true }).catch(() => {});
    const it = outcome.item;
    const name = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();
    const tg = resolveTelegram(bot, ctx);
    if (!tg) return;

    for (const adminId of getNokosAdminIds()) {
      await tg
        .sendMessage(
          adminId,
          `<blockquote><b>${otpReqAdminHeader}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 Pembeli : ${escCP(name)} ${ctx.from.username ? `(@${escCP(ctx.from.username)})` : ''}\n📞 Nomor : <code>${it.number}</code>\n\n🍂 Login ke nomor ini, lalu tekan tombol dan kirim kode yang masuk.</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '✉️  𝗞𝗶𝗿𝗶𝗺 𝗞𝗼𝗱𝗲 𝗞𝗲 𝗣𝗲𝗺𝗯𝗲𝗹𝗶', callback_data: `${prefix}_send_${it.id}`, style: 'primary' }],
              ],
            },
          }
        )
        .catch(() => {});
    }
  });

  bot.action(new RegExp(`^${escapeRegex(prefix)}_send_(\\w+)$`), async (ctx) => {
    if (!isNokosAdmin(ctx.from.id)) {
      return ctx.answerCbQuery('Khusus admin', { show_alert: true }).catch(() => {});
    }
    const it = repo.read().find((x) => x.id === ctx.match[1]);
    if (!it || !it.soldTo) {
      return ctx.answerCbQuery('Data tidak ditemukan', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery().catch(() => {});
    userState[ctx.from.id] = { step: `${stepPrefix}_SEND_CODE`, itemId: it.id };
    await safeReply(
      ctx,
      `<blockquote><b>✉️ KIRIM KODE OTP</b>\n📞 Nomor : <code>${it.number}</code>\n\nKetik kode yang masuk (angka saja). Bot langsung meneruskan ke pembeli.</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Batal', callback_data: `${prefix}_admin_cancel`, style: 'primary' }]],
        },
      }
    );
  });

  bot.action(`${prefix}_admin_cancel`, async (ctx) => {
    if (userState[ctx.from.id]?.step?.startsWith(`${stepPrefix}_`)) {
      delete userState[ctx.from.id];
    }
    await ctx.answerCbQuery('Dibatalkan').catch(() => {});
    try {
      await ctx.deleteMessage();
    } catch {
      // Ignore delete error
    }
  });

  bot.action(new RegExp(`^${escapeRegex(prefix)}_done_(\\w+)$`), async (ctx) => {
    const it = repo.read().find((x) => x.id === ctx.match[1]);
    if (!it || String(it.soldTo) !== String(ctx.from.id)) {
      return ctx.answerCbQuery('Bukan nomor milikmu', { show_alert: true }).catch(() => {});
    }
    await ctx.answerCbQuery('Terima kasih! 🍂').catch(() => {});
    try {
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
    } catch {
      // Ignore if message markup cannot be edited
    }
    const tg = resolveTelegram(bot, ctx);
    if (!tg) return;
    for (const adminId of getNokosAdminIds()) {
      await tg
        .sendMessage(
          adminId,
          `<blockquote>✅ Pembeli <code>${ctx.from.id}</code> berhasil login ke <code>${it.number}</code>.</blockquote>`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
  });

  // ───────── MENU OWNER ─────────

  bot.action(`owner_${prefix}`, async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    if (userState[ctx.from.id]?.step?.startsWith(`${stepPrefix}_`)) {
      delete userState[ctx.from.id];
    }
    return showOwnerMenu(ctx);
  });

  bot.action(`owner_${prefix}_add`, async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    const rows = Object.entries(cats).map(([k, c]) => [
      { text: `${c.icon}  ${boldSans(c.label)}`, callback_data: `owner_${prefix}_addcat_${k}`, style: c.style },
    ]);
    rows.push([{ text: 'KEMBALI', callback_data: `owner_${prefix}`, style: 'primary' }]);
    return editMenuMessage(
      ctx,
      `<blockquote><b>${addHeader}</b>\nNomor mau ditambahkan ke kategori yang mana?</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  bot.action(new RegExp(`^owner_${escapeRegex(prefix)}_addcat_(${catPattern})$`), async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    const cat = ctx.match[1];
    const c = cats[cat];
    userState[ctx.from.id] = { step: `${stepPrefix}_ADD`, cat };
    return editMenuMessage(
      ctx,
      `<blockquote><b>➕ ADD NOMOR — ${c.icon} ${escCP(c.label)}</b>\n\nKirim nomor dengan format:\n<code>nomor|harga|deskripsi</code>\n\nContoh:\n<code>${addExample}</code>\n\n1 baris = 1 nomor (boleh banyak baris sekaligus). Deskripsi boleh dikosongkan / diisi -</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '❌ Batal', callback_data: `owner_${prefix}`, style: 'primary' }]],
        },
      }
    );
  });

  bot.action(`owner_${prefix}_stock`, async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    const list = repo.read();
    const rows = Object.entries(cats).map(([k, c]) => [
      {
        text: `${c.icon}  ${boldSans(c.label)} (${list.filter((x) => x.cat === k && x.status === 'available').length})`,
        callback_data: `owner_${prefix}_list_${k}`,
        style: c.style,
      },
    ]);
    rows.push([{ text: 'KEMBALI', callback_data: `owner_${prefix}`, style: 'primary' }]);
    return editMenuMessage(
      ctx,
      `<blockquote><b>${stockHeader}</b>\nPilih kategori:</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  bot.action(new RegExp(`^owner_${escapeRegex(prefix)}_list_(${catPattern})$`), async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    const cat = ctx.match[1];
    const c = cats[cat];
    const items = repo.read().filter((x) => x.cat === cat && x.status === 'available').slice(0, 40);
    const rows = buildOwnerListMarkup(items);
    return editMenuMessage(
      ctx,
      `<blockquote><b>${c.icon} ${escCP(c.label)}</b>\n${items.length ? 'Tekan nomor untuk menghapus:' : 'Stok kosong.'}</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  bot.action(new RegExp(`^owner_${escapeRegex(prefix)}_del_(\\w+)$`), async (ctx) => {
    if (!(await requireOwner(ctx))) return;

    let deleted = false;
    let cat = null;
    let remaining = [];

    await repo.update((list) => {
      const idx = list.findIndex((x) => x.id === ctx.match[1] && x.status === 'available');
      if (idx < 0) return list;
      cat = list[idx].cat;
      list.splice(idx, 1);
      deleted = true;
      remaining = list.filter((x) => x.cat === cat && x.status === 'available').slice(0, 40);
      return list;
    });

    if (!deleted) {
      return ctx.answerCbQuery('Nomor tidak ditemukan / sudah terjual', { show_alert: true }).catch(() => {});
    }

    await ctx.answerCbQuery('Nomor dihapus').catch(() => {});
    const c = cats[cat];
    const rows = buildOwnerListMarkup(remaining);
    return editMenuMessage(
      ctx,
      `<blockquote><b>${c.icon} ${escCP(c.label)}</b>\n✅ Dihapus. ${remaining.length ? 'Tekan nomor untuk menghapus:' : 'Stok kosong.'}</blockquote>`,
      { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } }
    );
  });

  // ───────── INPUT TEKS OWNER/ADMIN ─────────

  async function handleText(ctx) {
    const userId = ctx.from?.id;
    const state = userState[userId];
    if (!state || !String(state.step || '').startsWith(`${stepPrefix}_`) || ctx.chat?.type !== 'private') {
      return false;
    }

    const text = String(ctx.message?.text ?? '');
    if (text.trim().startsWith('/')) return false;

    if (state.step === `${stepPrefix}_ADD` && isOwner(userId)) {
      const { items, errs } = parseNumberLines(text, state.cat);
      if (!items.length) {
        await safeReply(
          ctx,
          `❌ ${errs.join('\n') || 'Tidak ada data.'}\n\nCoba kirim lagi dengan format nomor|harga|deskripsi`
        );
        return true;
      }

      let added = 0;
      let dup = 0;
      let addedItems = [];
      let catStockCount = 0;
      const cat = state.cat;

      await repo.update((list) => {
        for (const x of items) {
          if (list.some((y) => y.number === x.number && y.status !== 'sold')) {
            dup += 1;
            continue;
          }
          const created = {
            id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            cat: x.cat,
            number: x.number,
            price: x.price,
            desc: x.desc,
            status: 'available',
            createdAt: Date.now(),
          };
          list.push(created);
          addedItems.push(created);
          added += 1;
        }
        catStockCount = list.filter((x) => x.cat === cat && x.status === 'available').length;
        return list;
      });

      const c = cats[cat];
      if (added > 0) {
        notifRestok('restok', [
          ['Nama Produk', `${shortBrand} - ${c.label}`],
          ['Jumlah Ditambah', `${added} nomor`],
          ['Harga', priceRange(addedItems)],
          [
            'Nomor',
            addedItems
              .slice(0, 5)
              .map((x) => maskNumber(x.number))
              .join(', ') + (added > 5 ? ` +${added - 5} lagi` : ''),
          ],
          ['Stok Kategori', `${catStockCount} nomor`],
        ]);
      }

      await safeReply(
        ctx,
        `<blockquote><b>✅ NOMOR DITAMBAHKAN</b>\n📨 Kirim nomor berikutnya, atau tekan <b>Selesai</b> kalau stok sudah habis ditambah.\n${c.icon} Kategori: ${escCP(c.label)}\n➕ Berhasil: ${added}${dup ? `\n♻️ Duplikat dilewati: ${dup}` : ''}${errs.length ? `\n⚠️ Gagal:\n${errs.map(escCP).join('\n')}` : ''}</blockquote>`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[{ text: '✅ 𝗦𝗲𝗹𝗲𝘀𝗮𝗶', callback_data: `owner_${prefix}`, style: 'success' }]],
          },
        }
      );
      return true;
    }

    if (state.step === `${stepPrefix}_SEND_CODE` && isNokosAdmin(userId)) {
      const code = text.trim();
      if (!code || code.length > 40) {
        await safeReply(ctx, 'Kode tidak valid, kirim ulang.');
        return true;
      }
      const it = repo.read().find((x) => x.id === state.itemId);
      if (!it || !it.soldTo) {
        delete userState[userId];
        await safeReply(ctx, 'Data nomor tidak ditemukan.');
        return true;
      }
      const tg = resolveTelegram(bot, ctx);
      try {
        await tg.sendMessage(
          it.soldTo,
          `<blockquote><b>${otpBuyerHeader}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📞 Nomor : <code>${it.number}</code>\n🔑 Kode : <code>${escCP(code)}</code>\n\n${otpBuyerFooter}</blockquote>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [{ text: '✅  𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗟𝗼𝗴𝗶𝗻', callback_data: `${prefix}_done_${it.id}`, style: 'primary' }],
                [{ text: '🔄  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗟𝗮𝗴𝗶', callback_data: `${prefix}_req_${it.id}`, style: 'primary' }],
              ],
            },
          }
        );
        delete userState[userId];
        await safeReply(ctx, `✅ Kode terkirim ke pembeli (<code>${it.soldTo}</code>).`, { parse_mode: 'HTML' });
      } catch (e) {
        await safeReply(ctx, `❌ Gagal kirim ke pembeli: ${escCP(e.message)}`);
      }
      return true;
    }

    return false;
  }

  textHandlers.set(stepPrefix, handleText);

  return {
    showUserMenu,
    showOwnerMenu,
    handleText,
  };
}

/**
 * Dispatch text input for `NOKTEL_*` or `NOKOSM_*` userState steps.
 * Returns `true` if handled, `false` otherwise.
 */
export async function handleNokosText(ctx) {
  const step = String(userState[ctx.from?.id]?.step || '');
  for (const [stepPrefix, handler] of textHandlers.entries()) {
    if (step.startsWith(`${stepPrefix}_`)) {
      return handler(ctx);
    }
  }
  return false;
}

export async function handleNoktelText(ctx) {
  const handler = textHandlers.get('NOKTEL');
  return handler ? handler(ctx) : false;
}

export async function handleNokosmText(ctx) {
  const handler = textHandlers.get('NOKOSM');
  return handler ? handler(ctx) : false;
}

/**
 * Register NOKTEL and NOKOSM virtual number handlers onto the Telegraf bot.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerNokosHandlers(bot) {
  registerVirtualNumberKind(bot, {
    prefix: 'noktel',
    title: '📱 𝗡𝗢𝗞𝗧𝗘𝗟 — 𝗡𝗢𝗞𝗢𝗦 𝗧𝗘𝗟𝗘𝗚𝗥𝗔𝗠',
    cats: NOKTEL_CATS,
    repo: noktelRepo,
    txType: 'noktel',
  });

  registerVirtualNumberKind(bot, {
    prefix: 'nokosm',
    title: '📲 𝗡𝗢𝗞𝗢𝗦 — 𝗡𝗢𝗠𝗢𝗥 𝗩𝗜𝗥𝗧𝗨𝗔𝗟',
    cats: NOKOSM_CATS,
    repo: nokosmRepo,
    txType: 'nokosm',
  });

  bot.on('text', async (ctx, next) => {
    if (await handleNokosText(ctx)) return;
    return next();
  });
}

export default registerNokosHandlers;
