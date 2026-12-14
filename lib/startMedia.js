// ═══════════════════════════════════════════════════════════════════════
// START MEDIA — foto banner /start (assets/foto/top.jpg) + lagu /start (opsional).
// Foto diupload sekali ke Telegram untuk dapat file_id (cadangan kalau link foto Rich Message gagal).
// Owner bisa pasang lagu langsung dari Telegram:
//   kirim audio dengan caption /setaudio  |  /delaudio untuk menghapus.
// ═══════════════════════════════════════════════════════════════════════
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const config = require("../config");

const CACHE_FILE = path.join(__dirname, "..", "database", "start_media.json");
const PHOTO_PATH = path.resolve(__dirname, "..", (config.assets && config.assets.startTop) || "./assets/foto/top.jpg");
const PHOTO_VERSION = "rara-start-top";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_BYTES = 45 * 1024 * 1024;

let cache = null;
function loadCache() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) || {}; } catch (e) { cache = {}; }
  return cache;
}
function saveCache() {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));
  } catch (e) { console.error("⚠️ Gagal simpan cache media start:", e.message); }
}

// Upload foto lokal sekali -> simpan file_id
async function prepareStartAssets(telegram) {
  const c = loadCache();
  const chatId = config.ownerId;
  if (!chatId || !fs.existsSync(PHOTO_PATH)) return;
  const sig = `${PHOTO_VERSION}|${fs.statSync(PHOTO_PATH).size}`;
  if (c.photoSig === sig && c.photoId) return;
  try {
    const sent = await telegram.sendPhoto(chatId, { source: fs.createReadStream(PHOTO_PATH) }, { disable_notification: true });
    const photos = sent && sent.photo;
    const fileId = Array.isArray(photos) && photos.length ? photos[photos.length - 1].file_id : null;
    if (sent && sent.message_id) telegram.deleteMessage(chatId, sent.message_id).catch(() => {});
    if (fileId) { c.photoId = fileId; c.photoSig = sig; saveCache(); }
  } catch (e) { console.error("⚠️ Upload foto start gagal:", e.message); }
}
const getStartPhotoId = () => loadCache().photoId || null;
const getStartPhotoPath = () => (fs.existsSync(PHOTO_PATH) ? PHOTO_PATH : null);

// ---- Lagu /start (opsional) ----
let audioRunning = null;
function getStartAudioId() {
  const c = loadCache();
  return c.audioManual || c.audio || null;
}
async function prepareStartAudio(telegram) {
  const c = loadCache();
  const url = config.startAudioUrl;
  if (c.audioSource !== (url || "")) { delete c.audio; c.audioSource = url || ""; saveCache(); }
  if (c.audioManual || c.audio) return getStartAudioId();
  const chatId = config.ownerId;
  if (!url || !chatId) return null;
  if (audioRunning) return audioRunning;
  audioRunning = (async () => {
    try {
      let audioUrl = url;
      if (/tiktok\.com/i.test(url)) {
        const converted = await axios.get(`https://api-ralzz.vercel.app/download/ytmp3v2?apikey=${config.apikeys && config.apikeys.ralzz || "ubot"}&url=${encodeURIComponent(url)}`, { timeout: 60000, headers: { "User-Agent": UA }, validateStatus: () => true });
        audioUrl = converted?.data?.result;
        if (typeof audioUrl !== "string" || !/^https?:\/\//i.test(audioUrl)) throw new Error("tautan TikTok gagal dikonversi menjadi URL MP3");
      }
      const res = await axios.get(audioUrl, { responseType: "arraybuffer", timeout: 60000, maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES, headers: { "User-Agent": UA }, validateStatus: () => true });
      if (res.status !== 200) throw new Error("HTTP " + res.status + " (link audio kadaluarsa?)");
      const buf = Buffer.from(res.data);
      const contentType = String(res.headers?.["content-type"] || "").toLowerCase();
      if (buf.length < 5 * 1024 || (contentType && !/(audio|mpeg|octet-stream)/.test(contentType))) throw new Error("hasil unduhan bukan file audio MP3 yang valid");
      const title = config.startAudioTitle || "RARA AUTO ORDER";
      const sent = await telegram.sendAudio(chatId, { source: buf, filename: title + ".mp3" }, { title, performer: title, disable_notification: true });
      if (sent && sent.message_id) telegram.deleteMessage(chatId, sent.message_id).catch(() => {});
      if (sent?.audio?.file_id) { c.audio = sent.audio.file_id; saveCache(); console.log("✅ Lagu start siap"); return c.audio; }
    } catch (e) { console.error("⚠️ Lagu start gagal:", e.message); }
    return null;
  })().finally(() => { setTimeout(() => { audioRunning = null; }, 10 * 60 * 1000); });
  return audioRunning;
}

function install(bot) {
  bot.use(async (ctx, next) => {
    try {
      const msg = ctx.message;
      if (!msg || !ctx.from || Number(ctx.from.id) !== Number(config.ownerId)) return next();
      const text = String(msg.text || msg.caption || "").trim();
      const cmd = (text.split(/\s+/)[0] || "").toLowerCase().replace(/@.*$/, "");
      if (cmd === "/delaudio") {
        const c = loadCache(); delete c.audioManual; delete c.audio; saveCache();
        await ctx.reply("✅ Lagu start dihapus.");
        return;
      }
      if (cmd === "/setaudio") {
        const a = msg.audio || msg.voice || (msg.reply_to_message && (msg.reply_to_message.audio || msg.reply_to_message.voice));
        if (!a || !a.file_id) { await ctx.reply("Kirim audio dengan caption /setaudio, atau reply ke audio lalu ketik /setaudio."); return; }
        const c = loadCache(); c.audioManual = a.file_id; saveCache();
        await ctx.reply("✅ Lagu /start berhasil diganti. Coba /start sekarang.");
        return;
      }
    } catch (e) { console.error("setaudio error:", e.message); }
    return next();
  });
  return bot;
}

module.exports = { prepareStartAssets, getStartPhotoId, getStartPhotoPath, prepareStartAudio, getStartAudioId, install };
