/**
 * telegrafCompat.js
 * ------------------------------------------------------------------
 * Compatibility layer supaya kode yang ditulis dengan gaya Telegraf
 * (`new Telegraf(token)`, `ctx.reply()`, `ctx.telegram.xxx()`, dst)
 * tetap bisa jalan tanpa diubah, tapi transport-nya sekarang pakai
 * library `node-telegram-bot-api`.
 *
 * Kenapa dibuat seperti ini (bukan nulis ulang xy.js/index.js)?
 * xy.js (~3700 baris) & index.js memakai ratusan pemanggilan gaya
 * ctx.reply / ctx.telegram.* — menulis ulang semuanya manual sangat
 * berisiko menimbulkan typo/salah urutan argumen. Dengan compat
 * layer ini, hanya baris `require('telegraf')` yang diganti,
 * sisanya (logic bisnis) tetap sama persis seperti semula.
 * ------------------------------------------------------------------
 */

// V4.x adalah REWRITE TOTAL - gak ada lagi class `TelegramBot`, gak ada lagi
// EventEmitter (`bot.on('message', ...)`), semua method di `Api` cuma nerima
// SATU parameter objek (`api.sendMessage({ chat_id, text })`), bukan argumen
// positional kayak V4 (`bot.sendMessage(chatId, text, extra)`).
//
// Daripada nulis ulang RATUSAN pemanggilan `bot.xxx(...)` gaya lama yang
// tersebar di file ini (createTelegramNamespace, buildContext, dst - persis
// alasan compat layer ini dibikin dari awal), kita bikin SATU adapter
// (`LegacyBotAdapter`) yang "mengaku" sebagai TelegramBot V4: dia extends
// EventEmitter (jadi `.on('message', ...)` tetap jalan) dan tiap method-nya
// masih nerima argumen positional persis kayak V4, tapi di dalemnya
// diterjemahkan ke pemanggilan `Api` V4 yang single-object.
// Efeknya: SISA FILE INI (di bawah baris ini) TIDAK PERLU DIUBAH SAMA SEKALI.
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { Api, InputFile, longPoll } = require('node-telegram-bot-api');
const { fromPath } = require('node-telegram-bot-api/node');
// Emoji premium {ID|emoji} di Rich Message - dikonversi otomatis di SATU titik
// (semua panggilan Bot API lewat this.api di bawah). Liat src/lib/richEmoji.js.
const { wrapApi } = require('./richEmoji');

// V4: bare string bisa jadi path lokal, URL, ATAU file_id (ditebak sendiri
// sama library-nya). V4: bare string SELALU dianggap file_id/URL - bytes
// (path lokal/Buffer/stream) HARUS eksplisit lewat fromPath()/InputFile().
// Helper ini nebak jenis sumbernya biar kode lama yang masih kirim path
// lokal (mis. "./thumbnail.jpg") tetap jalan tanpa diubah.
function toInputFile(source) {
  if (source == null) return source;
  if (source instanceof InputFile) return source; // udah bener, biarin
  if (Buffer.isBuffer(source) || source instanceof Uint8Array) {
    return new InputFile(source);
  }
  if (typeof source === 'string') {
    if (/^https?:\/\//i.test(source)) return source; // URL -> pass as-is
    try {
      if (fs.existsSync(source)) return fromPath(source); // path lokal
    } catch (_) { /* fs.existsSync gak seharusnya throw, tapi jaga-jaga */ }
    return source; // bukan URL, bukan path yang ada -> anggap file_id
  }
  if (typeof source.pipe === 'function') {
    // Node stream lama (mis. fs.createReadStream) -> convert ke web stream.
    return new InputFile(Readable.toWeb(source));
  }
  return source; // udah bentuk lain yang gak dikenal, biarin lolos apa adanya
}

class LegacyBotAdapter extends EventEmitter {
  constructor(token) {
    super();
    this.token = token;
    this.api = wrapApi(new Api(token));
    this._pollAbort = null;
  }

  getMe() { return this.api.getMe(); }

  sendMessage(chatId, text, extra) {
    return this.api.sendMessage({ chat_id: chatId, text, ...(extra || {}) });
  }
  // Rich Messages (Bot API 10.1+ (blocks/media di InputRichMessage butuh 10.2+, tombol RichMessageButton butuh 10.3+)).
  sendRichMessage(chatId, richMessage, extra) {
    return this.api.sendRichMessage({ chat_id: chatId, rich_message: richMessage, ...(extra || {}) });
  }
  sendRichMessageDraft(chatId, draftId, richMessage, extra) {
    return this.api.sendRichMessageDraft({ chat_id: chatId, draft_id: draftId, rich_message: richMessage, ...(extra || {}) });
  }
  sendPhoto(chatId, photo, extra) {
    return this.api.sendPhoto({ chat_id: chatId, photo: toInputFile(photo), ...(extra || {}) });
  }
  sendDocument(chatId, doc, extra) {
    return this.api.sendDocument({ chat_id: chatId, document: toInputFile(doc), ...(extra || {}) });
  }
  sendVideo(chatId, video, extra) {
    return this.api.sendVideo({ chat_id: chatId, video: toInputFile(video), ...(extra || {}) });
  }
  sendAudio(chatId, audio, extra) {
    return this.api.sendAudio({ chat_id: chatId, audio: toInputFile(audio), ...(extra || {}) });
  }
  sendSticker(chatId, sticker, extra) {
    return this.api.sendSticker({ chat_id: chatId, sticker: toInputFile(sticker), ...(extra || {}) });
  }
  sendPoll(chatId, question, options, extra) {
    return this.api.sendPoll({ chat_id: chatId, question, options, ...(extra || {}) });
  }
  sendChatAction(chatId, action) {
    return this.api.sendChatAction({ chat_id: chatId, action });
  }
  setMessageReaction(chatId, messageId, extra) {
    return this.api.setMessageReaction({ chat_id: chatId, message_id: messageId, ...(extra || {}) });
  }
  deleteMessage(chatId, messageId) {
    return this.api.deleteMessage({ chat_id: chatId, message_id: messageId });
  }
  editMessageText(text, opts) {
    return this.api.editMessageText({ ...(opts || {}), text });
  }
  // Versi Rich (Bot API 10.1+ (blocks/media butuh 10.2+)) dari editMessageText di atas - dipake buat
  // ngedit pesan yang isinya (atau bakal jadi) Rich Message. `opts` di sini
  // JANGAN dikasih field `text` - `rich_message` yang jadi parameternya,
  // sama kayak sendRichMessage.
  editMessageTextRich(richMessage, opts) {
    return this.api.editMessageText({ ...(opts || {}), rich_message: richMessage });
  }
  editMessageCaption(caption, opts) {
    return this.api.editMessageCaption({ ...(opts || {}), caption });
  }
  editMessageReplyMarkup(replyMarkup, opts) {
    return this.api.editMessageReplyMarkup({ ...(opts || {}), reply_markup: replyMarkup });
  }
  getChat(chatId) { return this.api.getChat({ chat_id: chatId }); }
  getChatAdministrators(chatId) { return this.api.getChatAdministrators({ chat_id: chatId }); }
  getChatMember(chatId, userId) { return this.api.getChatMember({ chat_id: chatId, user_id: userId }); }
  getChatMemberCount(chatId) { return this.api.getChatMemberCount({ chat_id: chatId }); }
  getChatMembersCount(chatId) { return this.getChatMemberCount(chatId); } // alias lama
  getUserProfilePhotos(userId, extra) {
    return this.api.getUserProfilePhotos({ user_id: userId, ...(extra || {}) });
  }
  getFile(fileId) { return this.api.getFile({ file_id: fileId }); }
  // Pack emoji/stiker (dipake /idprem): getStickerSet = isi 1 pack utuh,
  // getCustomEmojiStickers = detail emoji premium dari ID-nya (ada set_name).
  getStickerSet(name) { return this.api.getStickerSet({ name }); }
  getCustomEmojiStickers(ids) { return this.api.getCustomEmojiStickers({ custom_emoji_ids: ids }); }
  restrictChatMember(chatId, userId, extra) {
    return this.api.restrictChatMember({ chat_id: chatId, user_id: userId, ...(extra || {}) });
  }
  promoteChatMember(chatId, userId, extra) {
    return this.api.promoteChatMember({ chat_id: chatId, user_id: userId, ...(extra || {}) });
  }
  setChatAdministratorCustomTitle(chatId, userId, customTitle) {
    return this.api.setChatAdministratorCustomTitle({ chat_id: chatId, user_id: userId, custom_title: customTitle });
  }
  banChatMember(chatId, userId, extra) {
    return this.api.banChatMember({ chat_id: chatId, user_id: userId, ...(extra || {}) });
  }
  kickChatMember(chatId, userId, extra) { return this.banChatMember(chatId, userId, extra); } // alias lama
  unbanChatMember(chatId, userId, extra) {
    return this.api.unbanChatMember({ chat_id: chatId, user_id: userId, ...(extra || {}) });
  }
  pinChatMessage(chatId, messageId, extra) {
    return this.api.pinChatMessage({ chat_id: chatId, message_id: messageId, ...(extra || {}) });
  }
  unpinChatMessage(chatId, messageId, extra) {
    return this.api.unpinChatMessage({ chat_id: chatId, message_id: messageId, ...(extra || {}) });
  }
  setChatPermissions(chatId, permissions, extra) {
    return this.api.setChatPermissions({ chat_id: chatId, permissions, ...(extra || {}) });
  }
  setChatPhoto(chatId, photo, extra) {
    return this.api.setChatPhoto({ chat_id: chatId, photo: toInputFile(photo), ...(extra || {}) });
  }
  setChatTitle(chatId, title, extra) {
    return this.api.setChatTitle({ chat_id: chatId, title, ...(extra || {}) });
  }
  setChatDescription(chatId, description, extra) {
    return this.api.setChatDescription({ chat_id: chatId, description, ...(extra || {}) });
  }
  createChatInviteLink(chatId, extra) {
    return this.api.createChatInviteLink({ chat_id: chatId, ...(extra || {}) });
  }
  exportChatInviteLink(chatId, extra) {
    return this.api.exportChatInviteLink({ chat_id: chatId, ...(extra || {}) });
  }
  answerCallbackQuery(callbackQueryId, extra) {
    return this.api.answerCallbackQuery({ callback_query_id: callbackQueryId, ...(extra || {}) });
  }
  answerInlineQuery(inlineQueryId, results, extra) {
    return this.api.answerInlineQuery({ inline_query_id: inlineQueryId, results, ...(extra || {}) });
  }

  // ── Polling: V4 gak punya method startPolling/stopPolling bawaan di Api
  // (itu tanggung jawab helper `longPoll`), jadi kita jalanin loop-nya
  // sendiri dan pancarin tiap jenis update sebagai event, PERSIS nama event
  // yang dipake `class Telegraf` di bawah (message/callback_query/dst) -
  // supaya `this._bot.on(...)` di situ gak perlu diubah sama sekali.
  async startPolling() {
    if (this._pollAbort) return; // udah jalan
    this._pollAbort = new AbortController();
    (async () => {
      try {
        for await (const update of longPoll(this.api, { timeout: 30 }, this._pollAbort.signal)) {
          try {
            if ('message' in update) this.emit('message', update.message);
            else if ('edited_message' in update) this.emit('edited_message', update.edited_message);
            else if ('channel_post' in update) this.emit('channel_post', update.channel_post);
            else if ('edited_channel_post' in update) this.emit('edited_channel_post', update.edited_channel_post);
            else if ('callback_query' in update) this.emit('callback_query', update.callback_query);
            else if ('inline_query' in update) this.emit('inline_query', update.inline_query);
            else if ('chosen_inline_result' in update) this.emit('chosen_inline_result', update.chosen_inline_result);
          } catch (handlerErr) {
            this.emit('polling_error', handlerErr);
          }
        }
      } catch (err) {
        if (err && err.name !== 'AbortError') this.emit('polling_error', err);
      }
    })();
  }

  stopPolling() {
    if (this._pollAbort) {
      this._pollAbort.abort();
      this._pollAbort = null;
    }
  }
}

// ═════════════════════════════════════════════════════════════════════
// KUNCI TOMBOL: default-nya, tombol inline cuma boleh dipencet sama
// orang yang mancing pesannya kekirim (yang ngerun command / yang lagi
// nge-klik menu itu). Kalau orang LAIN yang pencet, munculin alert
// mengambang di tengah layar dan JANGAN sampai ke handler aslinya.
//
// Pengecualian (dikasih tau lewat opsi tambahan pas ngirim/edit pesan):
//   - { shared: true }          -> siapa aja boleh mencet (dipake buat
//                                  tombol multiplayer/game, tombol yang
//                                  udah punya pengecekan+notif sendiri
//                                  di dalam handler-nya, atau tombol
//                                  publik kayak reveal di post channel).
//   - { allowedUsers: [id,...] } -> cuma id-id tertentu yang boleh
//                                  (dipake buat tombol 2 arah kayak
//                                  konfirmasi admin/owner).
// Kedua opsi ini BUKAN parameter asli Telegram, jadi otomatis disaring
// sebelum beneran dikirim ke API.
// ═════════════════════════════════════════════════════════════════════
const BUTTON_LOCK_DENIED_TEXT = 'ni tombol bukan buat lu kampunk😭👌🏻';
const MAX_BUTTON_LOCKS = 5000; // batas jaga-jaga biar map-nya gak bengkak selamanya

// Teks alert pas mode Private aktif & yang mencet BUKAN akun userbot-nya
// sendiri. Dipake sama gerbang "USERBOT_MODE" di bawah (lihat
// src/lib/userbotMode.js buat setting mode-nya).
const USERBOT_PRIVATE_MODE_DENIED_TEXT = 'kamu tidak punya akses untuk menggunakan tombol ini !';

const buttonLockMap = new Map();   // "chatId:messageId" -> { ownerId } | { allowedIds:Set } | { shared:true }
const buttonLockOrder = [];        // urutan insert, buat evict yang paling lama kalau kepenuhan

function lockKey(chatId, messageId) {
  return `${chatId}:${messageId}`;
}

function hasInlineButtons(extra) {
  return !!(extra && extra.reply_markup && Array.isArray(extra.reply_markup.inline_keyboard) && extra.reply_markup.inline_keyboard.length);
}

function wantsLockMeta(extra) {
  return !!(extra && (hasInlineButtons(extra) || extra.shared === true || Array.isArray(extra.allowedUsers)));
}

// Pisahin opsi kunci (shared/allowedUsers) dari opsi asli Telegram supaya
// gak ketembak ke API sebagai field yang gak dikenal.
function splitLockOptions(extra) {
  if (!extra || typeof extra !== 'object') return { clean: extra, shared: false, allowedUsers: null };
  const { shared, allowedUsers, ...clean } = extra;
  return { clean, shared: shared === true, allowedUsers: Array.isArray(allowedUsers) ? allowedUsers : null };
}

function setButtonLock(chatId, messageId, fromId, shared, allowedUsers) {
  if (chatId == null || messageId == null) return;
  let meta;
  if (shared) {
    meta = { shared: true };
  } else if (allowedUsers && allowedUsers.length) {
    meta = { allowedIds: new Set(allowedUsers.map(String)) };
  } else if (fromId != null) {
    meta = { ownerId: String(fromId) };
  } else {
    return; // gak ada info siapa pemiliknya -> gak usah dikunci
  }
  const key = lockKey(chatId, messageId);
  if (!buttonLockMap.has(key)) {
    buttonLockOrder.push(key);
    if (buttonLockOrder.length > MAX_BUTTON_LOCKS) {
      const oldest = buttonLockOrder.shift();
      buttonLockMap.delete(oldest);
    }
  }
  buttonLockMap.set(key, meta);
}

// Dipanggil abis kirim/edit pesan yang punya tombol (atau yang eksplisit
// dikasih opsi shared/allowedUsers). `target` bisa objek pesan asli
// (punya .chat.id & .message_id) atau { chatId, messageId } langsung.
function applyButtonLockFromSend(target, extraRaw, fromId) {
  if (!wantsLockMeta(extraRaw) || !target) return;
  const { shared, allowedUsers } = splitLockOptions(extraRaw);
  const chatId = target.chat ? target.chat.id : target.chatId;
  const messageId = target.chat ? target.message_id : target.messageId;
  setButtonLock(chatId, messageId, fromId, shared, allowedUsers);
}

function checkButtonLock(chatId, messageId, userId) {
  const meta = buttonLockMap.get(lockKey(chatId, messageId));
  if (!meta) return true; // gak dikunci sama sekali -> bebas
  if (meta.shared) return true;
  const uid = String(userId);
  if (meta.ownerId != null) return uid === meta.ownerId;
  if (meta.allowedIds) return meta.allowedIds.has(uid);
  return true;
}

// ═════════════════════════════════════════════════════════════════════
// GERBANG MODE USERBOT (Public/Private) - KHUSUS buat tombol yang nempel
// di pesan hasil "via @bot" (inline mode - .help, Menu Share, .listgc,
// .listcfd, konfirmasi .cfd, dst). Pesan jenis ini SELALU "dikirim" oleh
// akun userbot sendiri secara teknis (dia yang manggil
// GetInlineBotResults + SendInlineBotResult di MTProto).
//
// Multi-akun: setiap akun userbot punya mode & owner sendiri-sendiri,
// jadi gerbang ini WAJIB tau dulu "tombol ini punya akun userbot yang
// mana" - accountKey-nya diresolve dari `data` (callback_data) dengan 2
// cara, tergantung awalan command-nya:
//   - "cfdtarget|...|<token>" / "cfdsend|...|<token>" -> accountKey
//     diambil dari cfdPending (request yang belum dieksekusi).
//   - "cfdstop|<token>"                                -> accountKey
//     diambil dari cfdRunning (proses yang LAGI jalan).
//   - selain itu (userbotcmd|.., userbotmenu_*|.., mode_set|.., wm_set|..)
//     -> accountKey SELALU segmen PALING BELAKANG di callback_data.
// Kalau mode-nya "public" buat akun itu -> semua orang boleh, gak dicek
// lebih lanjut. Default akun BARU connect sekarang "private" (lihat
// userbotMode.js), jadi baris di bawah ini (getMode !== 'private') bakal
// lanjut ngecek owner buat akun yang belom di-set sama sekali.
// ═════════════════════════════════════════════════════════════════════
function resolveAccountKeyFromCallbackData(data) {
  const parts = String(data || '').split('|');
  const prefix = parts[0];

  if (prefix === 'cfdtarget' || prefix === 'cfdsend') {
    const token = parts[parts.length - 1];
    try {
      const { getPending } = require('../../userbot/cfdPending');
      const pendingReq = getPending(token);
      return pendingReq ? pendingReq.accountKey : null;
    } catch (_) {
      return null;
    }
  }

  if (prefix === 'cfdstop') {
    const token = parts[1];
    try {
      const { getRunAccountKey } = require('../../userbot/cfdRunning');
      return getRunAccountKey(token);
    } catch (_) {
      return null;
    }
  }

  // Default: accountKey = segmen paling belakang (userbotcmd|cmd|acc,
  // userbotmenu_owner|acc, mode_set|mode|acc, wm_set|val|acc, dst).
  return parts.length > 1 ? parts[parts.length - 1] : null;
}

function checkUserbotModeAccess(fromId, callbackData) {
  let getMode;
  try {
    ({ getMode } = require('../../userbot/userbotMode'));
  } catch (_) {
    return true; // modul belom ada/gagal ke-load -> jangan sampe ngunci semua orang
  }

  const accountKey = resolveAccountKeyFromCallbackData(callbackData);
  // Gak ketauan akun mana yang punya tombol ini (token expired/data aneh)
  // -> jangan sampe ngunci orang yang gak jelas salahnya di mana, biarin
  // lewat aja (handler aslinya yang nanti bakal bilang "token expired").
  if (!accountKey) return true;

  if (getMode(accountKey) !== 'private') return true;

  let getCachedUserbotOwnerId;
  try {
    ({ getCachedUserbotOwnerId } = require('../../userbot/userbotClient'));
  } catch (_) {
    return true;
  }

  const ownerId = getCachedUserbotOwnerId(accountKey);
  if (ownerId == null) return true; // ID owner belom ke-cache -> jangan sampe malah ngunci pemiliknya sendiri

  return String(fromId) === String(ownerId);
}


// ═════════════════════════════════════════════════════════════════════
// GERBANG ROLE UBOT - orang yang BELUM di-add (gak punya role apapun)
// gak boleh pakai tombol menu userbot (.help dkk). Begitu mencet:
//   1) muncul pop-up singkat,
//   2) bot kirim DM berisi TEKS BERJALAN (diketik pelan-pelan) + tombol
//      "Contact" (URL ke admin, bukan teks @username lagi).
// Kalau DM gagal (user belum pernah /start bot) -> pop-up penuh aja.
// ═════════════════════════════════════════════════════════════════════
const UBOT_GATED_PREFIX = /^(userbotmenu_|userbothelp_|uhm_|userbotcmd\||pin_next\||mode_set\||wm_set\|)/;
const UBOT_LOCK_LINES = [
  '🔒 <b>AKSES DITOLAK</b>',
  '',
  'Anda belum mempunyai akses role ubot.',
  'Silakan membeli akses role ubot ke admin agar mendapatkan akses bot setiap hari.',
];
const UBOT_LOCK_POPUP = 'Anda belum mempunyai akses role ubot. Silakan membeli akses role ubot ke admin agar mendapatkan akses bot setiap hari.';
const ubotLockLastSent = new Map(); // userId -> timestamp (anti spam DM)

function hasUbotAccess(fromId, callbackData) {
  try {
    const { isHeadOwnerId, hasAnyRole } = require('./auth');
    if (isHeadOwnerId(fromId) || hasAnyRole(fromId)) return true;
  } catch (_) {
    return true; // modul auth gagal ke-load -> jangan ngunci semua orang
  }
  // pemilik akun userbot-nya sendiri tetap boleh
  try {
    const accountKey = resolveAccountKeyFromCallbackData(callbackData);
    if (accountKey) {
      const { getCachedUserbotOwnerId } = require('../../userbot/userbotClient');
      const ownerId = getCachedUserbotOwnerId(accountKey);
      if (ownerId != null && String(ownerId) === String(fromId)) return true;
    }
  } catch (_) {}
  return false;
}

async function denyUbotAccess(botApi, cq) {
  const uid = cq.from.id;
  const now = Date.now();
  const last = ubotLockLastSent.get(String(uid)) || 0;
  let dmOk = false;
  if (now - last > 15000) {
    ubotLockLastSent.set(String(uid), now);
    try {
      const contactUrl = global.ownerContactUrl || 'https://t.me/ispanzxiorzy';
      const markup = { inline_keyboard: [[{ text: '☎ Contact', url: contactUrl }]] };
      const first = UBOT_LOCK_LINES[0];
      const sent = await botApi.sendMessage(uid, first, { parse_mode: 'HTML' });
      dmOk = true;
      // teks berjalan: ditambah per kata, jalan di belakang layar
      (async () => {
        try {
          const full = UBOT_LOCK_LINES.join('\n');
          const words = full.split(/(\s+)/);
          let cur = '';
          const step = Math.max(1, Math.ceil(words.length / 8));
          for (let i = 0; i < words.length; i += step) {
            cur += words.slice(i, i + step).join('');
            await new Promise((r) => setTimeout(r, 450));
            await botApi.editMessageText(cur.trim() || first, { chat_id: uid, message_id: sent.message_id, parse_mode: 'HTML' }).catch(() => {});
          }
          await botApi.editMessageText(full, { chat_id: uid, message_id: sent.message_id, parse_mode: 'HTML', reply_markup: markup }).catch(() => {});
        } catch (_) {}
      })();
    } catch (_) {
      dmOk = false;
    }
  } else {
    dmOk = true; // baru aja dikirimin, jangan spam
  }
  try {
    await botApi.answerCallbackQuery(cq.id, {
      text: dmOk ? '🔒 Anda belum punya akses role ubot. Cek chat bot untuk info & tombol Contact.' : UBOT_LOCK_POPUP,
      show_alert: true,
    });
  } catch (err) {
    console.error('❌ Gagal jawab callback_query (gerbang role ubot):', err.message);
  }
}

// Bungkus namespace `telegram` (dipake lewat ctx.telegram / xy.telegram)
// biar tiap kirim/edit pesan yang bawa tombol otomatis kekunci ke `fromId`
// (kecuali dibilang shared/allowedUsers lewat opsi extra).
function wrapTelegramForContext(telegramNs, fromId) {
  const wrapped = Object.create(telegramNs);

  wrapped.sendMessage = async (chatId, text, extra) => {
    const { clean } = splitLockOptions(extra);
    const sent = await telegramNs.sendMessage(chatId, text, clean);
    applyButtonLockFromSend(sent, extra, fromId);
    return sent;
  };
  wrapped.sendRichMessage = async (chatId, richMessage, extra) => {
    const { clean } = splitLockOptions(extra);
    const sent = await telegramNs.sendRichMessage(chatId, richMessage, clean);
    applyButtonLockFromSend(sent, extra, fromId);
    return sent;
  };
  wrapped.sendPhoto = async (chatId, photo, extra) => {
    const { clean } = splitLockOptions(extra);
    const sent = await telegramNs.sendPhoto(chatId, photo, clean);
    applyButtonLockFromSend(sent, extra, fromId);
    return sent;
  };
  wrapped.sendDocument = async (chatId, doc, extra) => {
    const { clean } = splitLockOptions(extra);
    const sent = await telegramNs.sendDocument(chatId, doc, clean);
    applyButtonLockFromSend(sent, extra, fromId);
    return sent;
  };
  wrapped.sendVideo = async (chatId, video, extra) => {
    const { clean } = splitLockOptions(extra);
    const sent = await telegramNs.sendVideo(chatId, video, clean);
    applyButtonLockFromSend(sent, extra, fromId);
    return sent;
  };
  wrapped.sendAudio = async (chatId, audio, extra) => {
    const { clean } = splitLockOptions(extra);
    const sent = await telegramNs.sendAudio(chatId, audio, clean);
    applyButtonLockFromSend(sent, extra, fromId);
    return sent;
  };
  wrapped.editMessageText = async (chatId, messageId, inlineMessageId, text, extra) => {
    const { clean } = splitLockOptions(extra);
    const result = await telegramNs.editMessageText(chatId, messageId, inlineMessageId, text, clean);
    if (wantsLockMeta(extra)) applyButtonLockFromSend({ chatId, messageId }, extra, fromId);
    return result;
  };
  wrapped.editMessageCaption = async (chatId, messageId, inlineMessageId, caption, extra) => {
    const { clean } = splitLockOptions(extra);
    const result = await telegramNs.editMessageCaption(chatId, messageId, inlineMessageId, caption, clean);
    if (wantsLockMeta(extra)) applyButtonLockFromSend({ chatId, messageId }, extra, fromId);
    return result;
  };

  return wrapped;
}

// Ambil "source" dari objek gaya Telegraf: { source: path|Buffer|url }
// node-telegram-bot-api cukup menerima path/Buffer/url langsung.
// `fileArg` bisa 3 bentuk:
//   1. `InputFile` ASLI (instance class dari node-telegram-bot-api, mis.
//      `new InputFile(buffer, filename)` kayak yang dipake `/backup` di
//      index.js) -> JANGAN DIBONGKAR SAMA SEKALI. Class ini nyimpen
//      `filename`-nya bareng data-nya, dan Api.send*() butuh instance
//      UTUH biar tau cara multipart-encode-nya bener.
//   2. Object gaya LAMA Telegraf `{ source: <Buffer/path>, filename }` -
//      di sini `source`-nya PERLU dibongkar (ini emang tujuan awal
//      fungsi ini dibikin).
//   3. Apa aja lainnya (Buffer mentah, path string, URL, file_id) ->
//      lolos apa adanya.
//
// BUG YANG PERNAH KEJADIAN & UDAH DIBENERIN DI SINI: kondisi lama cuma
// ngecek `'source' in fileArg` TANPA meduliin poin #1 - `InputFile`
// instance TERNYATA juga kena raba PUNYA property `.source` di dalemnya
// (implementasi internal library), jadi kena tebas kena unwrap ikut
// sama kayak object gaya Telegraf, PADAHAL harusnya EXPLICIT dibiarin
// utuh. Nilai `.source` yang kebongkar itu bukan representasi yang
// dimengerti Api.sendDocument() buat di-multipart-encode dengan benar -
// makanya dokumen yang keterima jadi RUSAK (bukan gara-gara isi zip-nya
// sendiri, simpleZip.js-nya udah bener). SATU-SATUNYA pemanggil yang
// pernah kena ini adalah "/backup" (satu-satunya kode yang bikin
// `InputFile` manual sebelum lewat sini), makanya bug ini gak ketauan
// dari fitur laen.
function extractSource(fileArg) {
  if (fileArg instanceof InputFile) return fileArg; // poin #1 - biarin utuh, JANGAN dibongkar
  if (fileArg && typeof fileArg === 'object' && 'source' in fileArg) {
    return fileArg.source;
  }
  return fileArg;
}

// Semua pesan dikirim dengan parse_mode HTML.
// Karena sebagian kode lama masih memakai sintaks Markdown (*bold*, _italic_,
// `code`, [link](url), ~strike~), sintaks tersebut otomatis dikonversi ke HTML
// sebelum dikirim. Jadi kode lama tetap jalan, sekaligus bisa memakai tag HTML
// langsung seperti <b>, <i>, <u>, <s>, <code>, <pre>, <a>, dst.

function escapeHtmlText(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToHtml(input) {
  if (input == null) return input;

  let text = String(input);
  const protectedParts = [];

  // Lindungi tag HTML yang memang sudah ditulis manual - TAPI cuma tag
  // yang BENERAN didukung Telegram (b/i/u/s/code/pre/a/dst), BUKAN
  // sembarang teks berbentuk "<kata>". Dulu regex-nya `/<\/?[a-zA-Z][^>]*>/g`
  // - kegampangan, jadi placeholder biasa di teks bantuan kayak
  // "/addrole <role>" atau "/delrole <user_id>" ikut ke-anggep "tag HTML
  // asli" (gak di-escape), terus lolos mentah ke Telegram dengan
  // parse_mode HTML - Telegram beneran nyoba parse "<role>" sebagai tag
  // sungguhan yang gak dikenal -> error "Unsupported start tag "role"".
  // Ini kejadian di /addrole, /delrole, dan tempat lain manapun yang
  // punya placeholder mirip di teks ber-parse_mode Markdown.
  const SUPPORTED_HTML_TAGS = 'b|strong|i|em|u|ins|s|strike|del|code|pre|a|span|tg-spoiler|tg-emoji|blockquote';
  const htmlTagRe = new RegExp(`<\\/?(?:${SUPPORTED_HTML_TAGS})(?:\\s[^>]*)?>`, 'gi');
  text = text.replace(htmlTagRe, (tag) => {
    const key = `\u0000HTML${protectedParts.length}\u0000`;
    protectedParts.push(tag);
    return key;
  });

  text = escapeHtmlText(text);

  // Markdown code block / inline code.
  text = text.replace(/```([\\s\\S]*?)```/g, (_, code) => `<pre>${code}</pre>`);
  text = text.replace(/`([^`\n]+)`/g, (_, code) => `<code>${code}</code>`);

  // Markdown links.
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');

  // Markdown formatting.
  text = text.replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, '$1<b>$2</b>');
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>');
  text = text.replace(/(^|[^\w])~([^~\n]+)~(?!\w)/g, '$1<s>$2</s>');

  // MarkdownV2 escape characters yang sudah tidak diperlukan setelah konversi.
  text = text.replace(/\\([_*~`[\]()])/g, '$1');

  // Pulihkan HTML manual.
  text = text.replace(/\u0000HTML(\d+)\u0000/g, (_, i) => protectedParts[Number(i)]);

  return text;
}

function convertByParseMode(value, extra) {
  if (value == null) return value;
  const mode = String(extra?.parse_mode || extra?.parseMode || '').toLowerCase();
  if (mode === 'markdown' || mode === 'markdownv2') {
    return markdownToHtml(value);
  }
  return value;
}

function toHtmlExtra(extra, textKey) {
  const source = extra || {};
  const result = { ...source };

  if (textKey && result[textKey] != null) {
    result[textKey] = convertByParseMode(result[textKey], source);
  }
  if (result.caption != null) {
    result.caption = convertByParseMode(result.caption, source);
  }

  result.parse_mode = 'HTML';
  return result;
}

function createTelegramNamespace(bot, token) {
  const ns = {
    token,
    botInfo: null,

    getMe: () => bot.getMe(),

    // Semua pesan teks (termasuk ctx.telegram.sendMessage: relay Live Chat, notif owner, dst)
    // otomatis jadi Rich tabel; gagal / pakai reply keyboard -> teks biasa.
    sendMessage: async (chatId, text, extra) => {
      const html = convertByParseMode(text, extra);
      return (await sendAutoRich(bot, chatId, html, extra)) || bot.sendMessage(chatId, html, toHtmlExtra(extra));
    },
    // Rich Messages (Bot API 10.1+ - blocks berisi media (photo/video/dll) BUTUH 10.2+). richMessage = InputRichMessage, misal:
    //   { html: '<b>Judul</b>' }  ATAU  { blocks: [ { type: 'table', ... }, ... ] }
    // gak lewat convertByParseMode/toHtmlExtra karena formatnya beda total
    // sama parse_mode biasa (bukan string, tapi objek RichBlock/RichText).
    sendRichMessage: (chatId, richMessage, extra) => bot.sendRichMessage(chatId, richMessage, extra),
    sendRichMessageDraft: (chatId, draftId, richMessage, extra) => bot.sendRichMessageDraft(chatId, draftId, richMessage, extra),
    sendPhoto: (chatId, photo, extra) => bot.sendPhoto(chatId, extractSource(photo), toHtmlExtra(extra)),
    sendDocument: (chatId, doc, extra) => bot.sendDocument(chatId, extractSource(doc), toHtmlExtra(extra)),
    sendVideo: (chatId, video, extra) => bot.sendVideo(chatId, extractSource(video), toHtmlExtra(extra)),
    sendAudio: (chatId, audio, extra) => bot.sendAudio(chatId, extractSource(audio), toHtmlExtra(extra)),
    sendSticker: (chatId, sticker, extra) => bot.sendSticker(chatId, extractSource(sticker), extra),
    sendPoll: (chatId, question, options, extra) => bot.sendPoll(chatId, question, options, extra),
    sendChatAction: (chatId, action) => bot.sendChatAction(chatId, action),

    // Reaction emoji ke pesan tertentu (fitur "React" bawaan Telegram).
    // Cuma dukung emoji dari daftar reaction resmi Telegram - emoji dengan
    // varian skin-tone (mis. 👌🏻) TIDAK didukung, otomatis di-strip ke
    // versi dasarnya (👌) biar tetep diterima API.
    setMessageReaction: (chatId, messageId, emoji, extra) =>
      bot.setMessageReaction(chatId, messageId, {
        reaction: [{ type: 'emoji', emoji: String(emoji).replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '') }],
        ...(extra || {}),
      }),

    deleteMessage: (chatId, messageId) => bot.deleteMessage(chatId, messageId),

    editMessageText: async (chatId, messageId, inlineMessageId, text, extra) => {
      const html = convertByParseMode(text, extra);
      const target = { chat_id: chatId, message_id: messageId, ...(inlineMessageId ? { inline_message_id: inlineMessageId } : {}) };
      const ar = await autoRichEdit(bot, target, html, extra);
      if (ar) return ar;
      return bot.editMessageText(html, { ...target, ...toHtmlExtra(extra) });
    },
    // Rich Messages (Bot API 10.1+ (blocks/media butuh 10.2+)) - versi rich dari editMessageText di
    // atas. GAK lewat convertByParseMode/toHtmlExtra (sama alasannya kayak
    // sendRichMessage: richMessage itu objek blocks, bukan string HTML).
    editMessageTextRich: (chatId, messageId, inlineMessageId, richMessage, extra) =>
      bot.editMessageTextRich(richMessage, {
        chat_id: chatId,
        message_id: messageId,
        ...(inlineMessageId ? { inline_message_id: inlineMessageId } : {}),
        ...(extra || {})
      }),
    editMessageCaption: (chatId, messageId, inlineMessageId, caption, extra) =>
      bot.editMessageCaption(convertByParseMode(caption, extra), {
        chat_id: chatId,
        message_id: messageId,
        ...(inlineMessageId ? { inline_message_id: inlineMessageId } : {}),
        ...toHtmlExtra(extra)
      }),

    getChat: (chatId) => bot.getChat(chatId),
    getChatAdministrators: (chatId) => bot.getChatAdministrators(chatId),
    getChatMember: (chatId, userId) => bot.getChatMember(chatId, userId),
    getChatMembersCount: (chatId) =>
      bot.getChatMemberCount ? bot.getChatMemberCount(chatId) : bot.getChatMembersCount(chatId),
    getUserProfilePhotos: (userId, extra) => bot.getUserProfilePhotos(userId, extra),

    // Nempelin/ubah tombol inline di pesan yang udah kekirim, tanpa
    // nyentuh teks/media aslinya. Dipakai fitur auto button channel.
    editMessageReplyMarkup: (chatId, messageId, inlineMessageId, replyMarkup) =>
      bot.editMessageReplyMarkup(replyMarkup, {
        chat_id: chatId,
        message_id: messageId,
        ...(inlineMessageId ? { inline_message_id: inlineMessageId } : {})
      }),

    getFile: (fileId) => bot.getFile(fileId),
    getStickerSet: (name) => bot.getStickerSet(name),
    getCustomEmojiStickers: (ids) => bot.getCustomEmojiStickers(ids),
    // Telegraf mengembalikan objek URL (punya .href), bukan string biasa —
    // beberapa bagian kode lama (xy.js) memanggil `.href` pada hasilnya.
    getFileLink: async (fileId) => {
      const file = await bot.getFile(fileId);
      return new URL(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
    },

    restrictChatMember: (chatId, userId, extra) => bot.restrictChatMember(chatId, userId, extra),
    promoteChatMember: (chatId, userId, extra) => bot.promoteChatMember(chatId, userId, extra),
    // Label/badge yang nongol di sebelah nama admin di daftar member grup
    // (mis. "Moderator"). Cuma bisa diset SETELAH promoteChatMember,
    // endpoint-nya beda sendiri di Telegram Bot API. Max 16 karakter,
    // gak bisa dipake buat chat owner/creator.
    setChatAdministratorCustomTitle: (chatId, userId, customTitle) =>
      bot.setChatAdministratorCustomTitle(chatId, userId, customTitle),
    banChatMember: (chatId, userId, extra) =>
      bot.banChatMember ? bot.banChatMember(chatId, userId, extra) : bot.kickChatMember(chatId, userId, extra),
    kickChatMember: (chatId, userId, extra) =>
      bot.banChatMember ? bot.banChatMember(chatId, userId, extra) : bot.kickChatMember(chatId, userId, extra),
    unbanChatMember: (chatId, userId, extra) => bot.unbanChatMember(chatId, userId, extra),

    pinChatMessage: (chatId, messageId, extra) => bot.pinChatMessage(chatId, messageId, extra),
    unpinChatMessage: (chatId, messageId, extra) => bot.unpinChatMessage(chatId, messageId, extra),

    setChatPermissions: (chatId, permissions, extra) => bot.setChatPermissions(chatId, permissions, extra),
    setChatPhoto: (chatId, photo, extra) => bot.setChatPhoto(chatId, extractSource(photo), extra),
    setChatTitle: (chatId, title, extra) => bot.setChatTitle(chatId, title, extra),
    setChatDescription: (chatId, description, extra) => bot.setChatDescription(chatId, description, extra),

    createChatInviteLink: (chatId, extra) => bot.createChatInviteLink(chatId, extra),
    exportChatInviteLink: (chatId, extra) => bot.exportChatInviteLink(chatId, extra),

    answerCallbackQuery: (callbackQueryId, extra) => bot.answerCallbackQuery(callbackQueryId, extra),

    // Jawaban buat inline query (dipake pas ada yang ngetik "@botusername ..."
    // di kolom chat, ATAU pas userbot manggil messages.getInlineBotResults
    // lewat MTProto buat nampilin menu userbot dengan tombol beneran -
    // lihat src/lib/userbotMenu.js).
    answerInlineQuery: (inlineQueryId, results, extra) => bot.answerInlineQuery(inlineQueryId, results, extra)
  };
  return ns;
}

// Balasan teks bot utama otomatis jadi Rich Message bertabel (judul + tabel Info | Detail).
// Gagal / terlalu panjang / pakai reply keyboard -> otomatis balik ke teks biasa.
// Matiin: global.botRichAll = false di settings.js.
// Versi EDIT dari sendAutoRich: edit pesan teks -> Rich tabel. Gagal -> null (balik ke edit teks biasa).
async function autoRichEdit(bot, targetOptions, html, clean) {
  try {
    if (global.botRichAll === false || typeof html !== 'string' || !html.trim()) return null;
    const rr = require('../../userbot/userbotRichReply');
    const blocks = rr.buildResultBlocks(html, { title: 'ℹ️ INFO' });
    if (!blocks) return null;
    const extra = { ...targetOptions };
    if (clean && clean.reply_markup !== undefined) extra.reply_markup = clean.reply_markup;
    const res = await bot.editMessageTextRich({ blocks }, extra);
    return res || true;
  } catch (err) {
    const m = String((err && err.message) || err);
    if (/message is not modified/i.test(m)) return true;
    console.error('[auto-rich edit] balik ke teks biasa:', m);
    return null;
  }
}

async function sendAutoRich(bot, chatId, html, clean) {
  try {
    if (global.botRichAll === false || typeof html !== 'string' || !html.trim()) return null;
    const rm = clean && clean.reply_markup;
    if (rm && (rm.remove_keyboard || rm.force_reply)) return null;
    const rr = require('../../userbot/userbotRichReply');
    const blocks = rr.buildResultBlocks(html, { title: 'ℹ️ INFO' });
    if (!blocks) return null;
    const extra = {};
    for (const k of ['reply_markup', 'reply_to_message_id', 'reply_parameters', 'disable_notification', 'protect_content', 'message_thread_id']) {
      if (clean && clean[k] !== undefined) extra[k] = clean[k];
    }
    const sent = await bot.sendRichMessage(chatId, { blocks }, extra);
    return sent || { message_id: undefined };
  } catch (err) {
    console.error('[auto-rich] balik ke teks biasa:', err.message);
    return null;
  }
}

function buildContext(tg, msg, callbackQuery) {
  const bot = tg._bot;
  // callbackQuery.message BISA gak ada sama sekali - itu kejadian normal
  // buat tombol yang nempel di pesan hasil INLINE MODE (sendInlineBotResult,
  // kayak "Menu Share"): Telegram cuma ngasih `inline_message_id` di
  // callback_query-nya, bukan chat/message_id biasa. `chat` jadi null di
  // kasus itu - method ctx yang butuh chat.id (reply, dll) emang gak
  // berlaku buat callback jenis ini, tapi ctx sendiri gak boleh crash pas
  // dibuat cuma gara-gara itu (dulu `callbackQuery.message.chat` bikin
  // TypeError kalau messagenya gak ada).
  const chat = callbackQuery ? (callbackQuery.message ? callbackQuery.message.chat : null) : msg.chat;
  const from = callbackQuery ? callbackQuery.from : msg.from;

  const ctx = {
    telegram: wrapTelegramForContext(tg.telegram, from.id),
    botInfo: tg.botInfo,
    message: msg,
    chat,
    from,
    callbackQuery: callbackQuery || undefined,

    reply: async (text, extra) => {
      const { clean } = splitLockOptions(extra);
      const html = convertByParseMode(text, clean);
      const sent = (await sendAutoRich(bot, chat.id, html, clean)) || await bot.sendMessage(chat.id, html, toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithMarkdown: async (text, extra) => {
      const { clean } = splitLockOptions(extra);
      const htmlMd = convertByParseMode(text, { ...(clean || {}), parse_mode: 'Markdown' });
      const sent = (await sendAutoRich(bot, chat.id, htmlMd, clean)) || await bot.sendMessage(chat.id, htmlMd, toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithMarkdownV2: async (text, extra) => {
      const { clean } = splitLockOptions(extra);
      const htmlV2 = convertByParseMode(text, { ...(clean || {}), parse_mode: 'MarkdownV2' });
      const sent = (await sendAutoRich(bot, chat.id, htmlV2, clean)) || await bot.sendMessage(chat.id, htmlV2, toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithHTML: async (text, extra) => {
      const { clean } = splitLockOptions(extra);
      const sent = (await sendAutoRich(bot, chat.id, text, clean)) || await bot.sendMessage(chat.id, text, toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithRichMessage: async (richMessage, extra) => {
      const { clean } = splitLockOptions(extra);
      if (clean && typeof clean === 'object') { delete clean.noTyping; delete clean.keepEdit; }
      // efek mengetik (draft) dulu, baru pesan final - di chat pribadi saja
      try {
        const typing = require('./richTyping');
        if (typing.enabled(chat.type) && !(extra && extra.noTyping)) await typing.typeDraft(bot, chat.id, richMessage);
      } catch (_) { /* animasi gagal = lanjut kirim biasa */ }
      // Grup: kirim tahap pertama, lalu edit bertahap di pesan yang sama sampai versi final + tombol.
      try {
        const typing = require('./richTyping');
        if (typing.enabledGroup(chat.type) && !(extra && extra.noTyping)) {
          const stages = typing.groupStages(richMessage);
          if (stages.length > 1) {
            const { reply_markup: _rm, ...cleanNoMarkup } = clean || {};
            const first = await bot.sendRichMessage(chat.id, stages[0], cleanNoMarkup);
            const target = { chat_id: chat.id, message_id: first.message_id };
            try {
              await typing.editStaged(bot, target, richMessage, clean, true);
              applyButtonLockFromSend(first, extra, from.id);
              return first;
            } catch (stageErr) {
              // edit final gagal -> kirim versi final baru, hapus pesan setengah jadi
              const finalMsg = await bot.sendRichMessage(chat.id, richMessage, clean);
              bot.deleteMessage(chat.id, first.message_id).catch(() => {});
              applyButtonLockFromSend(finalMsg, extra, from.id);
              return finalMsg;
            }
          }
        }
      } catch (groupErr) {
        console.error('⚠️ [typing grup] gagal, kirim biasa:', groupErr.message);
      }
      const sent = await bot.sendRichMessage(chat.id, richMessage, clean);
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithPhoto: async (photo, extra) => {
      const { clean } = splitLockOptions(extra);
      const sent = await bot.sendPhoto(chat.id, extractSource(photo), toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithDocument: async (doc, extra) => {
      const { clean } = splitLockOptions(extra);
      const sent = await bot.sendDocument(chat.id, extractSource(doc), toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithVideo: async (video, extra) => {
      const { clean } = splitLockOptions(extra);
      const sent = await bot.sendVideo(chat.id, extractSource(video), toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithAudio: async (audio, extra) => {
      const { clean } = splitLockOptions(extra);
      const sent = await bot.sendAudio(chat.id, extractSource(audio), toHtmlExtra(clean));
      applyButtonLockFromSend(sent, extra, from.id);
      return sent;
    },
    replyWithSticker: (sticker, extra) => bot.sendSticker(chat.id, extractSource(sticker), extra),

    deleteMessage: (messageId) => bot.deleteMessage(chat.id, messageId || msg.message_id),
    restrictChatMember: (userId, extra) => bot.restrictChatMember(chat.id, userId, extra),
    getChatAdministrators: () => bot.getChatAdministrators(chat.id),
    getChatMember: (userId) => bot.getChatMember(chat.id, userId),

    answerCbQuery: (textOrId, opts) => {
      if (!callbackQuery) return Promise.resolve();
      const params = {};
      if (opts && typeof opts === 'object') {
        if (opts.text) params.text = opts.text;
        else if (typeof textOrId === 'string' && textOrId !== callbackQuery.id) params.text = textOrId;
        if (opts.show_alert !== undefined) params.show_alert = opts.show_alert;
        if (opts.url) params.url = opts.url;
        if (opts.cache_time !== undefined) params.cache_time = opts.cache_time;
      } else if (typeof textOrId === 'string' && textOrId !== callbackQuery.id) {
        params.text = textOrId;
      }
      return bot.answerCallbackQuery(callbackQuery.id, params);
    },

    // Dulu fungsi ini upload ulang foto tiap ganti menu (editMessageMedia
    // asli), padahal di semua pemanggilnya (store.js, index.js) foto yang
    // dipakai SELALU thumbnailPath yang sama - gak pernah beneran ganti.
    // Upload ulang tiap navigasi menu itu mubazir dan lebih gampang gagal
    // (network/timeout) dibanding sekadar edit teks, dan tiap kali gagal
    // ujung-ujungnya kepental ke fallback kirim pesan baru -> spam.
    //
    // Sekarang cukup 1 langkah utama:
    //   editMessageCaption + editMessageReplyMarkup (gak ada upload sama
    //   sekali, medianya dibiarin apa adanya).
    // Fallback cuma ada 1, buat jaga-jaga kalau pesan yang mau diedit
    // ternyata bukan pesan bergambar (mis. pesan teks biasa) sehingga
    // editMessageCaption gak bisa dipakai -> baru hapus & kirim foto baru.
    editMessageMedia: async (media, extra = {}) => {
      if (!callbackQuery) throw new Error('editMessageMedia hanya berlaku untuk callback_query');
      const chatId = callbackQuery.message.chat.id;
      const messageId = callbackQuery.message.message_id;
      const { clean } = splitLockOptions(extra);
      const caption = convertByParseMode(media.caption, clean);
      const parse_mode = 'HTML';
      const replyMarkup = clean.reply_markup;

      // Kalau errornya "message is not modified", bukan kegagalan - isi
      // pesan emang udah persis sama (mis. user tap menu yang sama dua
      // kali). Anggap sukses diem-diem, jangan lanjut ke fallback apapun.
      const isNotModified = (err) =>
        /message is not modified/i.test(err && err.message || '');

      const originalHasPhoto = !!(callbackQuery.message.photo && callbackQuery.message.photo.length);

      const relock = (finalChatId, finalMessageId) => {
        if (wantsLockMeta(extra)) applyButtonLockFromSend({ chatId: finalChatId, messageId: finalMessageId }, extra, from.id);
      };

      if (originalHasPhoto) {
        try {
          await bot.editMessageCaption(caption, {
            chat_id: chatId,
            message_id: messageId,
            parse_mode
          });
          const result = await bot.editMessageReplyMarkup(
            { inline_keyboard: replyMarkup ? replyMarkup.inline_keyboard : [] },
            { chat_id: chatId, message_id: messageId }
          );
          relock(chatId, messageId);
          return result;
        } catch (captionErr) {
          if (isNotModified(captionErr)) return null;
          console.error('⚠️ [editMessageMedia] Edit caption gagal, terpaksa kirim pesan baru:', captionErr.message);
        }
      }

      // Sampai sini berarti pesan aslinya emang gak ada foto, atau edit
      // caption di atas gagal beneran (bukan "not modified").
      const mediaSource = extractSource(media.media);
      try {
        await bot.deleteMessage(chatId, messageId);
      } catch (_) {}
      const sent = await bot.sendPhoto(chatId, mediaSource, {
        caption,
        parse_mode,
        reply_markup: replyMarkup
      });
      relock(sent.chat.id, sent.message_id);
      return sent;
    },

    editMessageText: async (text, extra) => {
      if (!callbackQuery) return Promise.reject(new Error('editMessageText hanya berlaku untuk callback_query'));
      const { clean } = splitLockOptions(extra);

      // Dua kemungkinan sumber pesan yang mau di-edit:
      // 1. callback_query.message ada (tombol nempel di pesan biasa) -> edit
      //    lewat chat_id + message_id kayak biasa.
      // 2. callback_query.message GAK ada, cuma inline_message_id (tombol
      //    nempel di pesan hasil INLINE MODE, kayak "Menu Share") -> edit
      //    lewat inline_message_id doang, Telegram gak butuh chat_id/
      //    message_id sama sekali buat kasus ini (bahkan gak dikasih tau).
      let targetOptions;
      if (callbackQuery.message) {
        targetOptions = { chat_id: callbackQuery.message.chat.id, message_id: callbackQuery.message.message_id };
      } else if (callbackQuery.inline_message_id) {
        targetOptions = { inline_message_id: callbackQuery.inline_message_id };
      } else {
        return Promise.reject(new Error('callback_query ini gak punya message ataupun inline_message_id.'));
      }

      const htmlText = convertByParseMode(text, clean);
      let result = await autoRichEdit(bot, targetOptions, htmlText, clean);
      if (!result) {
        result = await bot.editMessageText(htmlText, {
          ...targetOptions,
          ...toHtmlExtra(clean)
        });
      }

      if (callbackQuery.message && wantsLockMeta(extra)) {
        applyButtonLockFromSend(targetOptions.chat_id ? { chatId: targetOptions.chat_id, messageId: targetOptions.message_id } : {}, extra, from.id);
      }
      return result;
    },

    // Versi Rich Message (Bot API 10.1+ (blocks/media butuh 10.2+)) dari editMessageText persis di
    // atas - dipake buat ngedit pesan menu userbot (.help/Owner/Tools/
    // Menu Share/.mode/.wm/.cfd) yang sekarang dikirim sebagai Rich
    // Message lewat inline mode (lihat main-menu/index.js). `richMessage`
    // = objek `{ blocks: [...] }` / `{ html: '...' }`, BUKAN string HTML.
    editMessageTextRich: async (richMessage, extra) => {
      if (!callbackQuery) return Promise.reject(new Error('editMessageTextRich hanya berlaku untuk callback_query'));
      const { clean } = splitLockOptions(extra);
      if (clean && typeof clean === 'object') { delete clean.noTyping; delete clean.keepEdit; }

      let targetOptions;
      if (callbackQuery.message) {
        targetOptions = { chat_id: callbackQuery.message.chat.id, message_id: callbackQuery.message.message_id };
      } else if (callbackQuery.inline_message_id) {
        targetOptions = { inline_message_id: callbackQuery.inline_message_id };
      } else {
        return Promise.reject(new Error('callback_query ini gak punya message ataupun inline_message_id.'));
      }

      // Tombol yang diklik -> pesan baru muncul dengan efek mengetik (bukan sekadar berganti isi),
      // pesan lama dihapus. Kalau gagal (mis. pesan terlalu lama), jatuh ke edit biasa di bawah.
      try {
        const typing = require('./richTyping');
        const cm = callbackQuery.message;
        if (cm && typing.enabled(cm.chat && cm.chat.type) && !(extra && (extra.noTyping || extra.keepEdit))) {
          await typing.typeDraft(bot, cm.chat.id, richMessage);
          const sentNew = await bot.sendRichMessage(cm.chat.id, richMessage, { ...(clean || {}) });
          bot.deleteMessage(cm.chat.id, cm.message_id).catch(() => {});
          if (wantsLockMeta(extra)) applyButtonLockFromSend(sentNew, extra, from.id);
          return sentNew;
        }
      } catch (typingErr) {
        console.error('⚠️ [typing] kirim ulang gagal, pakai edit biasa:', typingErr.message);
      }

      // Grup: isi pesan BERGANTI di tempat dengan efek mengetik bertahap (tidak dihapus & kirim ulang).
      try {
        const typing = require('./richTyping');
        const cm2 = callbackQuery.message;
        if (cm2 && typing.enabledGroup(cm2.chat && cm2.chat.type) && !(extra && extra.noTyping)) {
          const res = await typing.editStaged(bot, targetOptions, richMessage, clean, false);
          if (wantsLockMeta(extra)) applyButtonLockFromSend({ chatId: targetOptions.chat_id, messageId: targetOptions.message_id }, extra, from.id);
          return res;
        }
      } catch (groupErr) {
        console.error('⚠️ [typing grup] edit bertahap gagal, pakai edit biasa:', groupErr.message);
      }

      const result = await bot.editMessageTextRich(richMessage, {
        ...targetOptions,
        ...(clean || {})
      });

      if (callbackQuery.message && wantsLockMeta(extra)) {
        applyButtonLockFromSend(targetOptions.chat_id ? { chatId: targetOptions.chat_id, messageId: targetOptions.message_id } : {}, extra, from.id);
      }
      return result;
    },

    // Sama kayak editMessageText persis di atas, tapi buat pesan yang
    // isinya MEDIA (foto/video/dll) - pesan kayak gitu gak punya "text",
    // yang bisa diedit cuma "caption"-nya. Kalau maksa pake
    // editMessageText ke pesan foto, Telegram bakal nolak errornya.
    // Dipake misalnya buat toggle menu ".help" (foto) <-> "Menu Share"
    // (masih pesan foto yang sama, cuma caption & tombolnya yang ganti).
    editMessageCaption: async (caption, extra) => {
      if (!callbackQuery) return Promise.reject(new Error('editMessageCaption hanya berlaku untuk callback_query'));
      const { clean } = splitLockOptions(extra);

      let targetOptions;
      if (callbackQuery.message) {
        targetOptions = { chat_id: callbackQuery.message.chat.id, message_id: callbackQuery.message.message_id };
      } else if (callbackQuery.inline_message_id) {
        targetOptions = { inline_message_id: callbackQuery.inline_message_id };
      } else {
        return Promise.reject(new Error('callback_query ini gak punya message ataupun inline_message_id.'));
      }

      const result = await bot.editMessageCaption(convertByParseMode(caption, clean), {
        ...targetOptions,
        ...toHtmlExtra(clean)
      });

      if (callbackQuery.message && wantsLockMeta(extra)) {
        applyButtonLockFromSend(targetOptions.chat_id ? { chatId: targetOptions.chat_id, messageId: targetOptions.message_id } : {}, extra, from.id);
      }
      return result;
    }
  };

  return ctx;
}

class Telegraf {
  constructor(token) {
    this.token = token;
    this._bot = new LegacyBotAdapter(token);
    this.telegram = createTelegramNamespace(this._bot, token);
    this.botInfo = null;
    this._messageHandlers = []; // { filter(msg), handler(ctx) }
    this._callbackQueryHandlers = []; // { match(data), handler(ctx) }
    this._callbackQueryObservers = []; // async fn(cq) - dipanggil (& di-await) SEBELUM handler tombol manapun, TANPA ngelewatin/nelen handler-nya (dipake animasi disko .help biar berhenti dulu sebelum handler ngedit pesannya)
    this._channelPostHandlers = []; // handler(msg, telegram) - pesan yang dikirim LANGSUNG di channel (bukan lewat PV bot)
    this._inlineQueryHandlers = []; // handler(query, telegram) - dipake buat inline mode / menu userbot via @bot
    this._chosenInlineResultHandlers = []; // handler(result, telegram) - fire pas Telegram confirm inline result udah kekirim jadi pesan beneran (butuh Inline Feedback aktif di BotFather)
    this._messageObservers = []; // fn(msg) - dipanggil untuk SETIAP pesan masuk (tidak menghentikan handler lain). Dipakai mencatat pengguna bot.
    this._launched = false;
  }

  // Observer pesan: dipanggil sebelum handler command/pesan manapun
  onMessage(fn) {
    if (typeof fn === 'function') this._messageObservers.push(fn);
  }

  start(handler) {
    this.command('start', handler);
  }

  command(cmd, handler) {
    const name = String(cmd).toLowerCase();
    this._messageHandlers.push({
      filter: (msg) => {
        if (!msg.text) return false;
        const first = msg.text.trim().split(/\s+/)[0];
        if (!first.startsWith('/')) return false;
        const cmdName = first.slice(1).split('@')[0].toLowerCase();
        return cmdName === name;
      },
      handler
    });
  }

  // Observer callback_query: fn(cq) dipanggil & DI-AWAIT sebelum handler
  // bot.action() jalan (setelah gerbang kunci tombol/mode lolos). Beda sama
  // bot.action - observer GAK nyegat/ngabisin event, handler tetep jalan.
  onCallbackQuery(fn) {
    if (typeof fn === 'function') this._callbackQueryObservers.push(fn);
  }

  action(trigger, handler) {
    const triggers = Array.isArray(trigger) ? trigger : [trigger];
    this._callbackQueryHandlers.push({
      // Balikin hasil match REGEX-nya (array, ada .match[1] dkk buat capture
      // group) kalau triggernya RegExp, atau `true` doang kalau triggernya
      // string biasa (gak ada capture group). Balikin `null` kalau gak match
      // sama sekali. Ini PENTING - sebelumnya cuma balikin boolean lewat
      // .test(), jadi ctx.match selalu undefined pas dipake di handler
      // (mis. ctx.match[1] di index.js) -> TypeError.
      match: (data) => {
        for (const t of triggers) {
          if (t instanceof RegExp) {
            const m = data.match(t);
            if (m) return m;
          } else if (t === data) {
            return true;
          }
        }
        return null;
      },
      handler
    });
  }

  // Daftar handler buat pesan yang dikirim langsung di channel (channel_post).
  // Beda sama on('message', ...) karena update jenis ini gak lewat 'message'.
  onChannelPost(handler) {
    this._channelPostHandlers.push(handler);
  }

  on(event, handler) {
    if (event === 'callback_query') {
      this._callbackQueryHandlers.push({ match: () => true, handler });
      return;
    }
    if (event === 'inline_query') {
      this._inlineQueryHandlers.push(handler);
      return;
    }
    if (event === 'chosen_inline_result') {
      this._chosenInlineResultHandlers.push(handler);
      return;
    }
    const filters = {
      message: () => true,
      sticker: (msg) => !!msg.sticker,
      new_chat_members: (msg) => !!msg.new_chat_members,
      left_chat_member: (msg) => !!msg.left_chat_member,
      photo: (msg) => !!msg.photo,
      document: (msg) => !!msg.document,
      video: (msg) => !!msg.video,
      voice: (msg) => !!msg.voice,
      audio: (msg) => !!msg.audio
    };
    const filter = filters[event] || (() => false);
    this._messageHandlers.push({ filter, handler });
  }

  async launch() {
    const me = await this._bot.getMe();
    this.botInfo = me;
    this.telegram.botInfo = me;
    // username bot yang dipasang -> dipakai tulisan "Rich render via @..." di menu
    try { if (me && me.username) global.botUsername = me.username; } catch (_) {}

    this._bot.on('message', async (msg) => {
      for (const o of this._messageObservers) {
        try { o(msg); } catch (_) { /* observer tidak boleh menghentikan pesan */ }
      }
      const ctx = buildContext(this, msg, null);
      for (const h of this._messageHandlers) {
        try {
          if (h.filter(msg)) {
            await h.handler(ctx);
            return;
          }
        } catch (err) {
          console.error('❌ Error saat memproses pesan:', err);
          return;
        }
      }
    });

    this._bot.on('callback_query', async (cq) => {
      // ═══ GERBANG KUNCI TOMBOL (pesan BIASA, chat_id+message_id) ═══
      const lockChatId = cq.message ? cq.message.chat.id : null;
      const lockMessageId = cq.message ? cq.message.message_id : null;
      if (lockChatId != null && lockMessageId != null && !checkButtonLock(lockChatId, lockMessageId, cq.from.id)) {
        try {
          await this._bot.answerCallbackQuery(cq.id, {
            text: BUTTON_LOCK_DENIED_TEXT,
            show_alert: true
          });
        } catch (err) {
          console.error('❌ Gagal jawab callback_query (tombol terkunci):', err.message);
        }
        return;
      }

      // ═══ GERBANG MODE USERBOT (pesan "via @bot"/INLINE, cuma inline_message_id) ═══
      // Pesan biasa (dicek di atas) gak kena gerbang ini, dan sebaliknya.
      if (!cq.message && cq.inline_message_id && !checkUserbotModeAccess(cq.from.id, cq.data)) {
        try {
          await this._bot.answerCallbackQuery(cq.id, {
            text: USERBOT_PRIVATE_MODE_DENIED_TEXT,
            show_alert: true
          });
        } catch (err) {
          console.error('❌ Gagal jawab callback_query (mode private):', err.message);
        }
        return;
      }

      // ═══ GERBANG ROLE UBOT (tombol menu userbot via inline) ═══
      if (!cq.message && cq.inline_message_id && UBOT_GATED_PREFIX.test(String(cq.data || '')) && !hasUbotAccess(cq.from.id, cq.data)) {
        await denyUbotAccess(this._bot, cq);
        return;
      }

      for (const obs of this._callbackQueryObservers) {
        try {
          await obs(cq);
        } catch (err) {
          console.error('❌ Error di observer callback_query (dilewatin):', err.message);
        }
      }

      const ctx = buildContext(this, cq.message, cq);
      const data = cq.data || '';
      for (const h of this._callbackQueryHandlers) {
        try {
          const m = h.match(data);
          if (m) {
            // Kalau match-nya berupa array (hasil String.match() dari
            // RegExp trigger), tempelin ke ctx.match biar handler bisa
            // baca capture group-nya (ctx.match[1], dst) kayak di Telegraf
            // asli. Kalau cuma `true` (trigger string biasa), ctx.match
            // gak diisi array beneran.
            ctx.match = Array.isArray(m) ? m : undefined;
            await h.handler(ctx);
            return;
          }
        } catch (err) {
          console.error('❌ Error saat memproses callback_query:', err);
          return;
        }
      }
    });

    this._bot.on('inline_query', async (query) => {
      for (const h of this._inlineQueryHandlers) {
        try {
          await h(query, this.telegram);
        } catch (err) {
          console.error('❌ Error saat memproses inline_query:', err);
        }
      }
    });

    // Fire SETELAH Telegram beneran ngirim pesan hasil inline (bukan pas
    // dijawab doang) - inline_message_id-nya BARU kebaca di sini. Butuh
    // "Inline Feedback" aktif di @BotFather (Bot Settings -> Inline
    // Feedback -> set 100%), kalau belum event ini gak pernah nyala.
    this._bot.on('chosen_inline_result', async (result) => {
      for (const h of this._chosenInlineResultHandlers) {
        try {
          await h(result, this.telegram);
        } catch (err) {
          console.error('❌ Error saat memproses chosen_inline_result:', err);
        }
      }
    });

    this._bot.on('polling_error', (err) => {
      console.error('⚠️ Polling error:', err.message);
    });

    this._bot.on('channel_post', async (msg) => {
      for (const h of this._channelPostHandlers) {
        try {
          await h(msg, this.telegram);
        } catch (err) {
          console.error('❌ Error saat memproses channel_post:', err);
        }
      }
    });

    await this._bot.startPolling();
    this._launched = true;
  }

  stop(signal) {
    if (this._launched) {
      this._bot.stopPolling();
      this._launched = false;
    }
  }
}

const Markup = {
  button: {
    callback: (text, data, style, iconCustomEmojiId) => ({
      text,
      callback_data: data,
      ...(style ? { style } : {}),
      ...(iconCustomEmojiId ? { icon_custom_emoji_id: iconCustomEmojiId } : {})
    }),
    url: (text, url) => ({ text, url })
  },
  inlineKeyboard: (buttons) => ({ reply_markup: { inline_keyboard: buttons } })
};

module.exports = { Telegraf, Markup, InputFile };
