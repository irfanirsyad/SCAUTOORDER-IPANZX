'use strict';
// ═══════════════════════════════════════════════════════════════════════
// EMOJI REACTION otomatis di postingan channel (transaksi berhasil).
//
// Aturan Telegram: SATU bot hanya boleh memberi SATU reaction per pesan.
// Supaya terlihat ramai seperti contoh (🤩 ⚡ ❤️ 👍 🔥 🥰 👏 😁 🎉 💯), pakai beberapa bot:
//   - bot utama  -> 1 reaction
//   - config.reactionBots = [ "TOKEN_BOT_2", "TOKEN_BOT_3", ... ] -> masing-masing 1 reaction (emoji beda-beda)
// Syarat: semua bot reaction harus jadi ADMIN di channel, dan reaction di channel harus
// diizinkan (Channel > Edit > Reactions) untuk emoji yang dipakai.
// Tidak pernah melempar error (transaksi tidak boleh ikut gagal).
// ═══════════════════════════════════════════════════════════════════════
const config = require('../config');

const DEFAULT_EMOJIS = ['🤩', '⚡', '❤', '👍', '🔥', '🥰', '👏', '😁', '🎉', '💯'];

function cfg() {
  const r = config.reactions || {};
  return {
    enabled: r.enabled !== false,
    emojis: (Array.isArray(r.emojis) && r.emojis.length ? r.emojis : DEFAULT_EMOJIS).map((e) => String(e).replace(/\uFE0F/g, '')),
    minDelay: Number(r.minDelayMs) >= 0 ? Number(r.minDelayMs) : 1500,
    maxDelay: Number(r.maxDelayMs) >= 0 ? Number(r.maxDelayMs) : 6000,
  };
}
function shuffle(a) {
  const x = a.slice();
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; }
  return x;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reactWithToken(token, chatId, messageId, emoji) {
  const axios = require('axios');
  await axios.post(`https://api.telegram.org/bot${token}/setMessageReaction`, {
    chat_id: chatId, message_id: messageId, reaction: [{ type: 'emoji', emoji }], is_big: false,
  }, { timeout: 15000 });
}

// Dipanggil tanpa await: react(bot, "@channel", messageId)
async function react(bot, chatId, messageId) {
  try {
    const c = cfg();
    if (!c.enabled || !chatId || !messageId) return;
    const extra = (Array.isArray(config.reactionBots) ? config.reactionBots : []).map((t) => String(t || '').trim()).filter(Boolean);
    // satu emoji untuk tiap bot, tidak ada yang kembar selama emoji masih cukup
    const pool = shuffle(c.emojis);
    const pick = (i) => pool[i % pool.length];

    // bot utama
    try {
      await bot.telegram.callApi('setMessageReaction', {
        chat_id: chatId, message_id: messageId, reaction: [{ type: 'emoji', emoji: pick(0) }],
      });
    } catch (e) {
      console.error('[WARN] Reaction bot utama gagal:', e?.response?.description || e.message);
    }
    // bot tambahan
    for (let i = 0; i < extra.length; i++) {
      await sleep(c.minDelay + Math.random() * Math.max(0, c.maxDelay - c.minDelay));
      try { await reactWithToken(extra[i], chatId, messageId, pick(i + 1)); }
      catch (e) { console.error(`[WARN] Reaction bot #${i + 2} gagal:`, e?.response?.data?.description || e.message); }
    }
  } catch (e) { console.error('[WARN] reactions:', e.message); }
}

// Versi aman: tidak pernah melempar error (sync maupun async), boleh dipanggil tanpa await.
function fire(bot, chatId, messageId) {
  try { Promise.resolve(react(bot, chatId, messageId)).catch(() => {}); } catch (e) { /* abaikan */ }
}

module.exports = { react, fire, DEFAULT_EMOJIS };
