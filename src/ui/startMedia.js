import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import config from '../config/index.js';
import { DB_PATHS, ROOT_DIR } from '../storage/paths.js';
import { readJsonSync, writeJsonAtomicSync } from '../storage/jsonStore.js';
import { isOwnerCtx } from '../core/auth.js';
import { userState } from '../core/state.js';

// ═══════════════════════════════════════════════════════════════════════
// START MEDIA — foto banner /start (assets/foto/top.jpg) + lagu /start (opsional).
// Foto diupload sekali ke Telegram untuk dapat file_id (cadangan kalau link foto Rich Message gagal).
// Owner bisa pasang lagu langsung dari Telegram:
//   kirim audio dengan caption /setaudio  |  /delaudio untuk menghapus.
// ═══════════════════════════════════════════════════════════════════════

const CACHE_FILE = DB_PATHS.startMedia;
const PHOTO_PATH = path.resolve(ROOT_DIR, (config.assets && config.assets.startTop) || './assets/foto/top.jpg');
const PHOTO_VERSION = 'rara-start-top';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAX_BYTES = 45 * 1024 * 1024;

let cache = null;
function loadCache() {
  if (cache) return cache;
  const raw = readJsonSync(CACHE_FILE, {});
  cache = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return cache;
}

function saveCache() {
  try {
    writeJsonAtomicSync(CACHE_FILE, loadCache());
  } catch (e) {
    console.error('⚠️ Gagal simpan cache media start:', e.message);
  }
}

/**
 * Upload foto lokal sekali -> simpan file_id
 */
export async function prepareStartAssets(telegram) {
  const c = loadCache();
  const chatId = config.ownerId;
  if (!chatId || !fs.existsSync(PHOTO_PATH)) return;
  const sig = `${PHOTO_VERSION}|${fs.statSync(PHOTO_PATH).size}`;
  if (c.photoSig === sig && c.photoId) return;
  try {
    const sent = await telegram.sendPhoto(
      chatId,
      { source: fs.createReadStream(PHOTO_PATH) },
      { disable_notification: true }
    );
    const photos = sent && sent.photo;
    const fileId = Array.isArray(photos) && photos.length ? photos[photos.length - 1].file_id : null;
    if (sent && sent.message_id) {
      telegram.deleteMessage(chatId, sent.message_id).catch(() => {});
    }
    if (fileId) {
      c.photoId = fileId;
      c.photoSig = sig;
      saveCache();
    }
  } catch (e) {
    console.error('⚠️ Upload foto start gagal:', e.message);
  }
}

export const getStartPhotoId = () => loadCache().photoId || null;
export const getStartPhotoPath = () => (fs.existsSync(PHOTO_PATH) ? PHOTO_PATH : null);

// ---- Lagu /start (opsional) ----
let audioRunning = null;

export function getStartAudioId() {
  const c = loadCache();
  return c.audioManual || c.audio || null;
}

export function getStartMedia() {
  return {
    photoId: getStartPhotoId(),
    photoPath: getStartPhotoPath(),
    audioId: getStartAudioId(),
  };
}

export async function prepareStartAudio(telegram) {
  const c = loadCache();
  const url = config.startAudioUrl;
  if (c.audioSource !== (url || '')) {
    delete c.audio;
    c.audioSource = url || '';
    saveCache();
  }
  if (c.audioManual || c.audio) return getStartAudioId();
  const chatId = config.ownerId;
  if (!url || !chatId) return null;
  if (audioRunning) return audioRunning;
  audioRunning = (async () => {
    try {
      let audioUrl = url;
      if (/tiktok\.com/i.test(url)) {
        const converted = await axios.get(
          `https://api-ralzz.vercel.app/download/ytmp3v2?apikey=${
            (config.apikeys && config.apikeys.ralzz) || 'ubot'
          }&url=${encodeURIComponent(url)}`,
          { timeout: 60000, headers: { 'User-Agent': UA }, validateStatus: () => true }
        );
        audioUrl = converted?.data?.result;
        if (typeof audioUrl !== 'string' || !/^https?:\/\//i.test(audioUrl)) {
          throw new Error('tautan TikTok gagal dikonversi menjadi URL MP3');
        }
      }
      const res = await axios.get(audioUrl, {
        responseType: 'arraybuffer',
        timeout: 60000,
        maxContentLength: MAX_BYTES,
        maxBodyLength: MAX_BYTES,
        headers: { 'User-Agent': UA },
        validateStatus: () => true,
      });
      if (res.status !== 200) throw new Error(`HTTP ${res.status} (link audio kadaluarsa?)`);
      const buf = Buffer.from(res.data);
      const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
      if (buf.length < 5 * 1024 || (contentType && !/(audio|mpeg|octet-stream)/.test(contentType))) {
        throw new Error('hasil unduhan bukan file audio MP3 yang valid');
      }
      const title = config.startAudioTitle || config.scriptName || config.botName || 'Auto Order';
      const sent = await telegram.sendAudio(
        chatId,
        { source: buf, filename: `${title}.mp3` },
        { title, performer: title, disable_notification: true }
      );
      if (sent && sent.message_id) {
        telegram.deleteMessage(chatId, sent.message_id).catch(() => {});
      }
      if (sent?.audio?.file_id) {
        c.audio = sent.audio.file_id;
        saveCache();
        console.log('✅ Lagu start siap');
        return c.audio;
      }
    } catch (e) {
      console.error('⚠️ Lagu start gagal:', e.message);
    }
    return null;
  })().finally(() => {
    const t = setTimeout(() => {
      audioRunning = null;
    }, 10 * 60 * 1000);
    if (typeof t.unref === 'function') t.unref();
  });
  return audioRunning;
}

export function setCustomAudio(fileId) {
  if (!fileId) return false;
  const c = loadCache();
  c.audioManual = String(fileId);
  saveCache();
  return true;
}

export function clearCustomAudio() {
  const c = loadCache();
  delete c.audioManual;
  delete c.audio;
  saveCache();
  return true;
}

export function install(bot) {
  bot.use(async (ctx, next) => {
    try {
      const msg = ctx.message;
      if (!msg || !isOwnerCtx(ctx)) return next();

      // Mode interaktif dari tombol "Set Audio Start" di Setting Bot
      const ownerId = ctx.from?.id;
      if (ownerId && userState[ownerId]?.step === 'WAITING_START_AUDIO') {
        const incomingAudio = msg.audio || msg.voice || (msg.document && /^audio\//i.test(msg.document.mime_type || '') ? msg.document : null);
        if (incomingAudio?.file_id) {
          setCustomAudio(incomingAudio.file_id);
          delete userState[ownerId];
          await ctx.reply('✅ Lagu /start berhasil diganti. Coba /start sekarang.', {
            reply_markup: {
              inline_keyboard: [[{ text: '🔙 Kembali ke Audio Start', callback_data: 'owner_audio_menu' }]],
            },
          });
          return;
        }
      }

      const text = String(msg.text || msg.caption || '').trim();
      const cmd = (text.split(/\s+/)[0] || '').toLowerCase().replace(/@.*$/, '');
      if (cmd === '/delaudio') {
        clearCustomAudio();
        await ctx.reply('✅ Lagu start dihapus.');
        return;
      }
      if (cmd === '/setaudio') {
        const a =
          msg.audio ||
          msg.voice ||
          (msg.reply_to_message && (msg.reply_to_message.audio || msg.reply_to_message.voice));
        if (!a || !a.file_id) {
          await ctx.reply('Kirim audio dengan caption /setaudio, atau reply ke audio lalu ketik /setaudio.');
          return;
        }
        setCustomAudio(a.file_id);
        await ctx.reply('✅ Lagu /start berhasil diganti. Coba /start sekarang.');
        return;
      }
    } catch (e) {
      console.error('setaudio error:', e.message);
    }
    return next();
  });
  return bot;
}

export default {
  prepareStartAssets,
  getStartPhotoId,
  getStartPhotoPath,
  prepareStartAudio,
  getStartAudioId,
  getStartMedia,
  setCustomAudio,
  clearCustomAudio,
  install,
};
