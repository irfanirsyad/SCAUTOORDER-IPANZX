const { Telegraf, Markup, session } = require("telegraf");
const axios = require("axios");
const chalk = require("chalk");
const fs = require("fs");
const path = require("path");
const qs = require("querystring");
const FormData = require("form-data");
const archiver = require("archiver");
const readline = require("readline");
const QRCode = require("qrcode");
const { createCanvas, loadImage } = require("canvas");
const config = require("./config");
const { Run, startBot } = require("./run");
const { toRupiah } = require("./lib/payment");
const { premiumEmoji, tgEmoji, buildButton, getFirstEmoji, emojiIds } = require("./emojiPremium"); 
// ========== DATABASE GAMES ==========
const GAMES_DB = "./database/games.json";

function readGamesDB() {
  if (!fs.existsSync(GAMES_DB)) {
    fs.writeFileSync(GAMES_DB, JSON.stringify([], null, 2));
  }
  return JSON.parse(fs.readFileSync(GAMES_DB));
}

function saveGamesDB(data) {
  fs.writeFileSync(GAMES_DB, JSON.stringify(data, null, 2));
}
// ========== END DATABASE GAMES ==========

function isPrivateChat(ctx) {
  return ctx.chat.type === 'private';
}

// foto profil user (Buffer) untuk kartu notif start. Null kalau user menyembunyikan foto / gagal.
async function getUserAvatar(userId) {
  try {
    const res = await bot.telegram.getUserProfilePhotos(userId, 0, 1);
    const sizes = res?.photos?.[0];
    if (!sizes || !sizes.length) return null;
    const best = sizes[sizes.length - 1];
    const link = await bot.telegram.getFileLink(best.file_id);
    const r = await axios.get(String(link), { responseType: "arraybuffer", timeout: 15000 });
    return Buffer.from(r.data);
  } catch (e) { return null; }
}

// Kartu profil user -> NOTIF CHANNEL: foto profil, nama, @username, ID, member ke-N, status, kapan start, dll.
async function sendUserStartCard(user, isNew, status, meta) {
  const username = user.username ? `@${user.username}` : "-"
  const name = `${user.first_name || ""} ${user.last_name || ""}`.trim() || "-"
  const users = loadUsers()
  const um = require("./lib/userMeta")
  const memberNo = Math.max(1, users.indexOf(user.id) + 1)
  const avatar = await getUserAvatar(user.id)
  notifAdmin("user", [
    ["User ID", String(user.id)],
    ["Username", username],
    ["Bahasa", String(user.language_code || "-").toUpperCase()],
    ["Telegram Premium", user.is_premium ? "Ya" : "Tidak"],
    ["Pertama Start", (isNew || meta.known) ? um.wibFull(meta.first) : "Sebelum pencatatan"],
    ["Start Terakhir", meta.prevLast ? um.wibFull(meta.prevLast) : "Baru pertama kali"],
    ["Status", status],
  ], { name, username, avatar, memberNo, totalUsers: users.length, startCount: meta.count || 0, isNew, status })
}

async function notifyOwnerNewUser(user) {
  try {
    const meta = require("./lib/userMeta").touch(user.id, false)
    await sendUserStartCard(user, true, "User baru terdaftar", meta)
  } catch (e) {
    console.log(e)
  }
}

function notifyOwnerStart(user) {
  try {
    const meta = require("./lib/userMeta").touch(user.id, true)
    // user yang baru saja terdaftar sudah dapat kartu "user baru" -> jangan kirim kartu kembar
    if (meta.count === 1 && meta.known && Date.now() - meta.first < 20000) return
    const status = !meta.known ? "User lama (mulai dicatat)" : (meta.count <= 1 ? "Start pertama kali" : `Start ke-${meta.count} (user lama)`)
    sendUserStartCard(user, meta.known && meta.count <= 1, status, meta).catch((e) => console.log(e))
  } catch (e) { console.log(e) }
}

async function requirePrivateChat(ctx, actionName) {
  if (!isPrivateChat(ctx)) {
    await ctx.answerCbQuery("❌ Perintah ini hanya bisa digunakan di Private Chat!", { show_alert: true });
    
    try {
      await ctx.reply("🚫 𝗙𝗜𝗧𝗨𝗥 𝗧𝗜𝗗𝗔𝗞 𝗕𝗜𝗦𝗔 𝗗𝗜𝗚𝗨𝗡𝗔𝗞𝗔𝗡!\n━━━━━━━━━━━━━━━━━━━━❍\n🚀 𝗛𝗮𝗻𝘆𝗮 𝗕𝗶𝘀𝗮 𝗗𝗶𝗴𝘂𝗻𝗮𝗸𝗮𝗻 𝗗𝗶\n𝗣𝗿𝗶𝘃𝗮𝘁𝗲 𝗖𝗵𝗮𝘁 𝗕𝗼𝘁!:", {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🌸 𝗖𝗵𝗮𝘁 𝗕𝗼𝘁 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", url: `https://t.me/${bot.botInfo.username}` }]
          ]
        }
      });
    } catch (e) {}
    
    return false;
  }
  return true;
}

// Kartu QRIS yang MUDAH DI-SCAN / dibayar:
//  • QR digambar langsung dari matriks modul dengan ukuran piksel BULAT (tanpa resize / blur),
//  • latar putih polos + quiet zone 4 modul (syarat scanner e-wallet / m-banking), tidak ada hiasan yang menempel di QR,
//  • nominal tampil persis sama dengan yang harus dibayar (nominal + kode unik).
async function generateQrisPremium(qrString, amount, label = "QRIS PAYMENT", opts = {}) {
  const qr = QRCode.create(String(qrString), { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const bit = (r, c) => (typeof qr.modules.get === "function" ? qr.modules.get(r, c) : qr.modules.data[r * n + c]);
  const quiet = 4;
  const scale = Math.max(4, Math.floor(640 / (n + quiet * 2)));
  const qrPx = (n + quiet * 2) * scale;
  const W = Math.max(900, qrPx + 140);
  const H = 190 + qrPx + 330 + (opts.sandbox ? 90 : 0);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const store = String(config.botName || "AUTO ORDER RARA").toUpperCase();

  ctx.fillStyle = "#eaf2ff"; ctx.fillRect(0, 0, W, H);
  // header biru
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, "#0b3d91"); g.addColorStop(1, "#1976f2");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 150);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff"; ctx.font = "bold 46px Sans"; ctx.fillText(store, W / 2, 70);
  ctx.fillStyle = "#cfe6ff"; ctx.font = "bold 28px Sans"; ctx.fillText(label, W / 2, 116);

  // kotak putih + QR
  const bx = Math.floor((W - qrPx) / 2), by = 190;
  ctx.fillStyle = "#ffffff"; ctx.fillRect(bx, by, qrPx, qrPx);
  ctx.fillStyle = "#000000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (bit(r, c)) ctx.fillRect(bx + (c + quiet) * scale, by + (r + quiet) * scale, scale, scale);
  }

  let y = by + qrPx + 70;
  ctx.fillStyle = "#4a6aa8"; ctx.font = "bold 28px Sans"; ctx.fillText("TOTAL BAYAR", W / 2, y);
  y += 78;
  ctx.fillStyle = "#0a1f4d"; ctx.font = "bold 76px Sans"; ctx.fillText(toRupiah(amount), W / 2, y);
  y += 56;
  ctx.fillStyle = "#4a6aa8"; ctx.font = "26px Sans"; ctx.fillText("Bayar PERSIS sesuai nominal di atas (sudah termasuk kode unik)", W / 2, y);
  y += 40;
  ctx.fillText("Scan dengan DANA / OVO / GoPay / ShopeePay / m-banking", W / 2, y);
  if (opts.sandbox) {
    y += 40;
    ctx.fillStyle = "#d62839"; ctx.fillRect(40, y, W - 80, 64);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 28px Sans";
    ctx.fillText("MODE SANDBOX - TIDAK BISA DIBAYAR NYATA", W / 2, y + 42);
  }
  return canvas.toBuffer("image/png");
}

const bot = new Telegraf(config.botToken);
bot.use(session());
require("./lib/richButtons").install(bot);
require("./lib/imgHost").init(bot.telegram);
require("./lib/startMedia").install(bot);

function enhanceKeyboard(markup) {
  // Jangan mengubah label tombol: emoji biasa (🎐 💳 🌊 💭 🌐)
  // harus tetap berada di dalam teks tombol, bukan dipindah ke custom icon.
  return markup;
}
function enhanceExtra(extra) {
  if (!extra || typeof extra !== "object") return extra;
  return extra.reply_markup
    ? { ...extra, reply_markup: enhanceKeyboard(extra.reply_markup) }
    : extra;
}

bot.use(async (ctx, next) => {
  const originalReply = ctx.reply?.bind(ctx);
  if (originalReply) {
    ctx.reply = async (text, extra = {}) => {
      const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
      const finalText = isHtml && typeof text === "string" ? premiumEmoji(text) : text;
      return originalReply(finalText, enhanceExtra(extra));
    };
  }

  const originalReplyWithPhoto = ctx.replyWithPhoto?.bind(ctx);
  if (originalReplyWithPhoto) {
    ctx.replyWithPhoto = async (photo, extra = {}) => {
      const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
      if (isHtml && typeof extra.caption === "string") {
        extra = { ...extra, caption: premiumEmoji(extra.caption) };
      }
      return originalReplyWithPhoto(photo, enhanceExtra(extra));
    };
  }

  const originalReplyWithAudio = ctx.replyWithAudio?.bind(ctx);
  if (originalReplyWithAudio) {
    ctx.replyWithAudio = async (audio, extra = {}) => {
      const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
      if (isHtml && typeof extra.caption === "string") {
        extra = { ...extra, caption: premiumEmoji(extra.caption) };
      }
      return originalReplyWithAudio(audio, extra);
    };
  }

  const originalReplyWithDocument = ctx.replyWithDocument?.bind(ctx);
  if (originalReplyWithDocument) {
    ctx.replyWithDocument = async (doc, extra = {}) => {
      const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
      if (isHtml && typeof extra.caption === "string") {
        extra = { ...extra, caption: premiumEmoji(extra.caption) };
      }
      return originalReplyWithDocument(doc, extra);
    };
  }

  return next();
});

// ───────── WAJIB JOIN CHANNEL (user non-admin harus join dulu sebelum pakai bot) ─────────
const forceJoin = require("./lib/forceJoin");
bot.action("fj_check", async (ctx) => {
  const r = await forceJoin.check(ctx.telegram, ctx.from.id, { force: true });
  if (r.ok) {
    await ctx.answerCbQuery("✅ Verifikasi berhasil, selamat datang!").catch(() => {});
    try { await ctx.deleteMessage(); } catch (e) {}
    return sendStartMenu(ctx);
  }
  await ctx.answerCbQuery("❌ Kamu belum join semua channel. Join dulu lalu tekan Check Status.", { show_alert: true }).catch(() => {});
  try { await ctx.deleteMessage(); } catch (e) {}
  return forceJoin.sendJoinScreen(ctx, r);
});

const _origSendMsg = bot.telegram.sendMessage.bind(bot.telegram);
bot.telegram.sendMessage = function(chatId, text, extra = {}) {
  const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
  const finalText = isHtml && typeof text === "string" ? premiumEmoji(text) : text;
  return _origSendMsg(chatId, finalText, enhanceExtra(extra));
};

const _origSendPhoto = bot.telegram.sendPhoto.bind(bot.telegram);
bot.telegram.sendPhoto = function(chatId, photo, extra = {}) {
  const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
  if (isHtml && typeof extra.caption === "string") {
    extra = { ...extra, caption: premiumEmoji(extra.caption) };
  }
  return _origSendPhoto(chatId, photo, enhanceExtra(extra));
};

const _origEditMsg = bot.telegram.editMessageText.bind(bot.telegram);
bot.telegram.editMessageText = function(chatId, msgId, inlineMsgId, text, extra = {}) {
  const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
  const finalText = isHtml && typeof text === "string" ? premiumEmoji(text) : text;
  return _origEditMsg(chatId, msgId, inlineMsgId, finalText, enhanceExtra(extra));
};

const _origEditCaption = bot.telegram.editMessageCaption.bind(bot.telegram);
bot.telegram.editMessageCaption = function(chatId, msgId, inlineMsgId, caption, extra = {}) {
  const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
  const finalCaption = isHtml && typeof caption === "string" ? premiumEmoji(caption) : caption;
  return _origEditCaption(chatId, msgId, inlineMsgId, finalCaption, enhanceExtra(extra));
};

const globalNokos = {
  cachedServices: [],
  cachedCountries: {},
  lastServicePhoto: {},
  activeOrders: {}
};

function getRawDoKeys() {
  const keys = config.ApiDO || [];
  const result = [];
  for (let i = 0; i < 5; i++) {
    result.push(keys[i] || "");
  }
  return result;
}

function isKeyFilled(key) {
  return key && key.trim() !== "" && key.trim() !== "-";
}

async function getDropletInfoByKey(apiKey) {
  try {
    const res = await axios.get("https://api.digitalocean.com/v2/droplets?per_page=200", {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 15000,
      validateStatus: () => true
    });

    if (res.status === 401 || res.status === 403) {
      console.warn(`DO Key #...${apiKey.slice(-8)} LOCKED/UNAUTHORIZED (HTTP ${res.status})`);
      return { count: 0, locked: true };
    }

    const accountRes = await axios.get("https://api.digitalocean.com/v2/account", {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 10000,
      validateStatus: () => true
    });

    if (accountRes.status === 401 || accountRes.status === 403) {
      return { count: 0, locked: true };
    }

    const accountStatus = accountRes.data?.account?.status;
    if (accountStatus && accountStatus !== "active") {
      console.warn(`DO Key ...${apiKey.slice(-8)} status akun: ${accountStatus} → dianggap locked`);
      return { count: 0, locked: true };
    }

    const count = res.data.droplets?.length || 0;
    return { count, locked: false };
  } catch (e) {
    console.error(`Error checking DO key ...${apiKey.slice(-8)}:`, e.message);
    return { count: 0, locked: true };
  }
}

async function getDropletCount() {
  const allKeys = getRawDoKeys();
  const maxPerKey = config.maxDropletPerKey || 10;
  let totalSisa = 0;
  let adaKeyValid = false;

  for (let i = 0; i < allKeys.length; i++) {
    const key = allKeys[i];
    if (!isKeyFilled(key)) continue;

    const { count, locked } = await getDropletInfoByKey(key);
    if (locked) {
      console.log(`DO Key #${i + 1} dilewati (locked/error) — stok tidak dihitung`);
      continue;
    }
    adaKeyValid = true;
    const sisa = Math.max(0, maxPerKey - count);
    totalSisa += sisa;
    console.log(`DO Key #${i + 1}: ${count} droplet terpakai, sisa ${sisa} slot`);
  }

  if (!adaKeyValid) return null;
  return totalSisa;
}

async function getAvailableDoKey() {
  const allKeys = getRawDoKeys(); 
  const maxPerKey = config.maxDropletPerKey || 10;

  for (let i = 0; i < allKeys.length; i++) {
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

  console.error("Semua API key DigitalOcean sudah penuh atau locked!");
  return null;
}

async function getAllDoKeyStatus() {
  const allKeys = getRawDoKeys();
  const maxPerKey = config.maxDropletPerKey || 10;
  const result = [];

  for (let i = 0; i < allKeys.length; i++) {
    const rawKey = allKeys[i];

    if (!isKeyFilled(rawKey)) {
      result.push({ index: i + 1, key: "", status: "empty", count: 0, sisa: 0 });
      continue;
    }

    const { count, locked } = await getDropletInfoByKey(rawKey);
    result.push({
      index: i + 1,
      key: rawKey,
      status: locked ? "locked" : "active",
      count: locked ? 0 : count,
      sisa: locked ? 0 : Math.max(0, maxPerKey - count)
    });
  }

  return result;
}

async function createVPSDroplet(userId, vpsData) {
  try {
    const apiDO = await getAvailableDoKey();
    if (!apiDO) {
      return { success: false, msg: "Stok VPS habis! Semua API key DigitalOcean sudah penuh. Hubungi owner untuk restock." };
    }

    const cpu = (vpsData.cpu || "regular").toLowerCase();
    const sizeMap = {
      "2c2_regular": "s-2vcpu-2gb",
      "4c2_regular": "s-2vcpu-4gb",
      "8c4_regular": "s-4vcpu-8gb",
      "2c2_intel":   "s-2vcpu-2gb-intel",
      "4c2_intel":   "s-2vcpu-4gb-intel",
      "8c4_intel":   "s-4vcpu-8gb-intel"
    };

    const size = sizeMap[`${vpsData.plan}_${cpu}`];
    if (!size) {
      return { success: false, msg: "PLAN VPS TIDAK VALID!" };
    }

    const osShort = (vpsData.osFamily || "ubuntu").toLowerCase();
    const regionShort = (vpsData.region || "sgp1").toLowerCase();
    const planShort = (vpsData.plan || "2c2").toLowerCase();
    const urut = String(Math.floor(Math.random() * 90) + 10);
    const hostname = `RexyHost`;
    const password = `${config.CostumPassVps}` + Math.random().toString(36).slice(-10);

    const payload = {
      name: hostname,
      region: vpsData.region,
      size: size,
      image: vpsData.os,
      ipv6: true,
      backups: false,
      tags: ["order-BuyVPS"],
      user_data: `#cloud-config
password: ${password}
chpasswd: { expire: False }`
    };

    console.log("Creating VPS with payload:", JSON.stringify(payload, null, 2));

    const resp = await axios.post("https://api.digitalocean.com/v2/droplets", payload, {
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiDO}`
      },
      timeout: 30000
    });

    if (resp.status !== 202) {
      return { success: false, msg: "Gagal membuat VPS: " + JSON.stringify(resp.data) };
    }

    const dropletId = resp.data.droplet.id;
    console.log(`VPS Created - ID: ${dropletId}, Hostname: ${hostname}`);

    await new Promise(r => setTimeout(r, 60000));

    const cek = await axios.get(`https://api.digitalocean.com/v2/droplets/${dropletId}`, {
      headers: { "Authorization": `Bearer ${apiDO}` },
      timeout: 10000
    });

    const dropletInfo = cek.data.droplet;
    const ip = dropletInfo?.networks?.v4?.[0]?.ip_address || "N/A";
    
    console.log(`VPS IP: ${ip}`);

    const vpsFolder = "./database";
    const vpsPath = `${vpsFolder}/data_vps.json`;

    if (!fs.existsSync(vpsFolder)) {
      fs.mkdirSync(vpsFolder, { recursive: true });
    }

    if (!fs.existsSync(vpsPath)) {
      fs.writeFileSync(vpsPath, JSON.stringify([], null, 2));
    }

    let vpsDB = [];
    try {
      vpsDB = JSON.parse(fs.readFileSync(vpsPath));
      if (!Array.isArray(vpsDB)) vpsDB = [];
    } catch (err) {
      vpsDB = [];
    }

    const created = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });

    const paketInfo = {
      low: { garansi: 1, replace: 1 },
      medium: { garansi: 3, replace: 2 },
      high: { garansi: 7, replace: 3 }
    };

    const newVpsData = {
      userId: userId,
      username: vpsData.username || "-",
      hostname: hostname,
      ip: ip,
      password: password,
      region: vpsData.region,
      osFamily: vpsData.osFamily,
      os: vpsData.os,
      paket: vpsData.paket,
      plan: vpsData.plan,
      cpu: vpsData.cpu || "regular",
      garansi: paketInfo[vpsData.paket]?.garansi || 7,
      replace: paketInfo[vpsData.paket]?.replace || 1,
      harga: vpsData.harga,
      dropletId: dropletId,
      created: created,
      penjual: bot.botInfo.username
    };

    vpsDB.push(newVpsData);
    fs.writeFileSync(vpsPath, JSON.stringify(vpsDB, null, 2));

    return {
      success: true,
      data: {
        hostname,
        ip,
        password,
        dropletId: dropletId,
        region: vpsData.region,
        os: vpsData.os,
        plan: vpsData.plan,
        garansi: paketInfo[vpsData.paket]?.garansi || 7,
        replace: paketInfo[vpsData.paket]?.replace || 1,
        created
      }
    };

  } catch (error) {
    console.error("Error creating VPS:", error);
    return { 
      success: false, 
      msg: error.response?.data?.message || error.message || "Unknown error" 
    };
  }
}



// Kirim pesan menu BARU dengan efek mengetik bertahap (dipakai kalau pesan lama tidak bisa diedit,
// mis. pesan /start yang berupa Rich Message). Tombol muncul paling akhir seperti menu /start.
async function sendMenuTyped(ctx, finalText, extra) {
  const typing = require("./lib/richTyping");
  const oldMsg = ctx.callbackQuery && ctx.callbackQuery.message;
  if (!typing.enabled(ctx.chat && ctx.chat.type)) return null;
  const stages = typing.htmlStages(finalText);
  if (!stages.length) return null;
  const { reply_markup: _rm, ...plain } = extra || {};
  let first;
  try { first = await ctx.reply(stages[0], plain); } catch (e) { return null; }
  if (!first) return null;
  if (oldMsg) { try { await ctx.deleteMessage(); } catch (e) {} }
  const delay = Math.max(250, Number(typing.cfg().delayMs) || 350);
  try {
    for (let i = 1; i < stages.length; i += 1) {
      await typing.wait(delay);
      try { await ctx.telegram.editMessageText(ctx.chat.id, first.message_id, undefined, stages[i], plain); }
      catch (e) { if (!typing.isNotModified(e)) break; }
    }
    await typing.wait(delay);
    await ctx.telegram.editMessageText(ctx.chat.id, first.message_id, undefined, finalText, extra);
  } catch (e) {
    if (!typing.isNotModified(e)) {
      // edit akhir gagal -> kirim versi final baru, hapus yang setengah jadi
      try { const fin = await ctx.reply(finalText, extra); ctx.telegram.deleteMessage(ctx.chat.id, first.message_id).catch(() => {}); return fin; } catch (e2) {}
    }
  }
  return first;
}

async function editMenuMessage(ctx, text, keyboard) {
  const finalText = premiumEmoji(text);
  const extra = enhanceExtra({ ...keyboard, parse_mode: "HTML" });
  const typing = require("./lib/richTyping");
  const cbMsg = ctx.callbackQuery && ctx.callbackQuery.message;
  const canType = typing.enabled(ctx.chat && ctx.chat.type) && !(keyboard && keyboard.noTyping);
  if (extra && extra.noTyping) delete extra.noTyping;
  try {
    // Pesan teks biasa -> diedit bertahap di tempat (teks mengetik, tombol muncul di akhir).
    if (canType && cbMsg && typeof cbMsg.text === "string" && !cbMsg.caption) {
      await typing.editTyped(ctx.telegram, ctx.chat.id, cbMsg.message_id, finalText, extra);
    } else {
      await ctx.editMessageText(finalText, extra);
    }
  } catch (e) {
    if (typing.isNotModified(e)) return null;
    try {
      // Pesan lama tidak bisa diedit (foto/rich) -> kirim baru dengan efek mengetik.
      if (canType) {
        const typed = await sendMenuTyped(ctx, finalText, extra);
        if (typed) return typed;
      }
      const newMsg = await safeReply(ctx, finalText, extra);
      
      try {
        if (ctx.callbackQuery) {
          await ctx.deleteMessage();
        }
      } catch (err) {}
      
      return newMsg;
    } catch (replyErr) {
      console.error("Edit menu error:", replyErr);
      return null;
    }
  }
}

async function editStoredMessage(bot, chatId, msgId, text, extra = {}) {
  const finalText = premiumEmoji(text);
  try {
    await bot.telegram.editMessageText(chatId, msgId, undefined, finalText, { parse_mode: "HTML", ...extra });
  } catch (e) {
    
    await bot.telegram.sendMessage(chatId, finalText, { parse_mode: "HTML", ...extra });
  }
}

async function editMenuMessageWithPhoto(ctx, photo, caption, keyboard) {
  const finalCaption = premiumEmoji(caption);
  const enhancedKeyboard = enhanceExtra({ parse_mode: "HTML", ...keyboard });
  try {
    await ctx.editMessageMedia({
      type: 'photo',
      media: photo,
      caption: finalCaption,
      parse_mode: 'HTML'
    }, enhancedKeyboard);
  } catch (e) {
    try {
      try {
        if (ctx.callbackQuery) {
          await ctx.deleteMessage();
        }
      } catch (err) {}
      
      await ctx.replyWithPhoto(photo, {
        caption: finalCaption,
        parse_mode: "HTML",
        ...keyboard
      });
    } catch (replyErr) {
      console.error("Edit menu with photo error:", replyErr);
      return null;
    }
  }
}

async function safeSend(method, chatId, ...args) {
  try {
    return await bot.telegram[method](chatId, ...args);
  } catch (err) {
    const m = err?.response?.description || err?.description || err?.message || String(err);
    if (typeof m === 'string' && (m.toLowerCase().includes('user is deactivated') || m.toLowerCase().includes('bot was blocked') || m.toLowerCase().includes('blocked'))) {
      return null;
    }
    throw err;
  }
}

async function safeReply(ctx, text, extra = {}) {
  try {
    const isHtml = extra?.parse_mode === "HTML" || extra?.parse_mode === "html";
    const finalText = isHtml ? premiumEmoji(text) : text;
    return await ctx.reply(finalText, extra);
  } catch (err) {
    const m = err?.response?.description || err?.description || err?.message || String(err);
    if (typeof m === 'string' && (m.toLowerCase().includes('user is deactivated') || m.toLowerCase().includes('bot was blocked') || m.toLowerCase().includes('blocked'))) {
      return null;
    }
    throw err;
  }
}

const USERS_DB = "./users.json";
const DB_PATH = path.join(__dirname, "database.json");
const MANUAL_PAYMENTS_DB = "./manual_payments.json";
const activeTransactions = {};
const userState = {};
const liveChatState = {};
const ownerReplyState = {};

let botStartTime = Date.now();

const TESTIMONI_CHANNEL = config.testimoniChannel || "";

async function createAndSendFullBackup(ctx = null, isAuto = false) {
  const timestamp = new Date().toLocaleString("id-ID", { 
    timeZone: "Asia/Jakarta" 
  }).replace(/[\/:]/g, '-').replace(/, /g, '_');
  
  const backupName = `${config.botName || 'Bot'}_${timestamp}.zip`;
  const backupPath = path.join(__dirname, backupName);
  const output = fs.createWriteStream(backupPath);
  const archive = archiver('zip', { zlib: { level: 9 } });

  console.log(`[BACKUP] Memulai proses zip full SC...`);

  return new Promise((resolve, reject) => {
    output.on('close', async () => {
      console.log(`[BACKUP] Selesai. Size: ${(archive.pointer() / 1024 / 1024).toFixed(2)} MB`);
      
      try {
        const caption = isAuto 
          ? `♻️ <b>AUTO BACKUP SC</b>\n📅 ${timestamp}`
          : `📦 <b>BACKUP SOURCE CODE</b>\n📅 ${timestamp}`;

        await bot.telegram.sendDocument(config.ownerId, {
          source: backupPath,
          filename: backupName
        }, { caption: caption, parse_mode: "HTML" });

        fs.unlinkSync(backupPath);
        if (ctx) await ctx.reply("✅ <b>Backup SC Terkirim ke Owner!</b>", { parse_mode: "HTML" });
        resolve(true);
      } catch (err) {
        console.error("[BACKUP FAIL]", err);
        if (ctx) await ctx.reply("❌ Gagal kirim backup.");
        if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
        reject(err);
      }
    });

    archive.on('error', (err) => reject(err));
    archive.pipe(output);

    archive.glob('**/*', {
      cwd: __dirname,
      ignore: [
        'node_modules/**',
        '.git/**',
        'session.json',
        '*.zip',
        'backups/**'
      ]
    });

    archive.finalize();
  });
}

async function generateLocalQr(qrString) {
  try {
    return await QRCode.toBuffer(qrString, {
      type: 'png',
      width: 800,           
      margin: 4,            
      errorCorrectionLevel: 'M',  
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });
  } catch (err) {
    console.error("QR Generate Error:", err);
    return null;
  }
}

function createReceipt(input = {}) {
  const sanitize = v => String(v ?? "").replace(/[<>]/g, "").trim()
  const rupiah = n => "Rp " + Number(n).toLocaleString("id-ID")

  const dashed = (ctx, x1, x2, y) => {
    ctx.save()
    ctx.setLineDash([6, 8])
    ctx.lineWidth = 2
    ctx.strokeStyle = "#bdbdbd"
    ctx.beginPath()
    ctx.moveTo(x1, y)
    ctx.lineTo(x2, y)
    ctx.stroke()
    ctx.restore()
  }

  const wrap = (ctx, text, maxWidth) => {
    const words = String(text || "").split(/\s+/)
    const lines = []
    let line = ""
    for (const w of words) {
      const t = line ? line + " " + w : w
      if (ctx.measureText(t).width <= maxWidth) line = t
      else { if (line) lines.push(line); line = w }
    }
    if (line) lines.push(line)
    return lines
  }

  const drawBarcode = (ctx, x, y, w, h) => {
    ctx.fillStyle = "#fff"
    ctx.fillRect(x, y, w, h)
    ctx.fillStyle = "#111"
    const bars = 120
    const gap = w / bars
    for (let i = 0; i < bars; i++) {
      const tall = (i % 9 === 0 || i % 13 === 0) ? 0.92 : 0.62
      const bw = (i % 5 === 0) ? 3 : 2
      const bh = h * tall
      ctx.fillRect(x + i * gap, y + (h - bh) / 2, bw, bh)
    }
  }

  const now = new Date()
  const tanggal = sanitize(input.tanggal || now.toLocaleDateString("id-ID"))
  const jam = sanitize(input.jam || now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }))

  const nominal = Number(input.nominal || 0)
  const fee = Number(input.fee ?? 0)
  const total = nominal + fee

  const data = {
    trx: sanitize(input.trx || ("TRX-" + Date.now().toString().slice(-8))),
    status: sanitize(input.status || "BERHASIL"),
    metode: sanitize(input.metode || "QRIS OTOMATIS"),
    username: sanitize(input.username || "User"),
    userId: sanitize(input.userId || "-"),
    item: sanitize(input.item || "-"),
    productLabel: sanitize(input.productLabel || ""),
    nominal, fee, total, tanggal, jam
  }

  const details = Array.isArray(input.details) ? input.details.map(d => ({
    label: sanitize(d.label),
    value: sanitize(d.value)
  })) : []

  const detailSectionH = details.length > 0 ? (60 + 42 + details.length * 36 + 20) : 0
  const W = 980, H = 1300 + detailSectionH
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext("2d")

  ctx.fillStyle = "#f2f2f2"
  ctx.fillRect(0, 0, W, H)

  const cardX = 60, cardY = 50, cardW = W - 120, cardH = H - 100, r = 26
  ctx.fillStyle = "#ffffff"
  ctx.beginPath()
  ctx.moveTo(cardX + r, cardY)
  ctx.lineTo(cardX + cardW - r, cardY)
  ctx.quadraticCurveTo(cardX + cardW, cardY, cardX + cardW, cardY + r)
  ctx.lineTo(cardX + cardW, cardY + cardH - r)
  ctx.quadraticCurveTo(cardX + cardW, cardY + cardH, cardX + cardW - r, cardY + cardH)
  ctx.lineTo(cardX + r, cardY + cardH)
  ctx.quadraticCurveTo(cardX, cardY + cardH, cardX, cardY + cardH - r)
  ctx.lineTo(cardX, cardY + r)
  ctx.quadraticCurveTo(cardX, cardY, cardX + r, cardY)
  ctx.closePath()
  ctx.fill()

  const pad = 54
  const L = cardX + pad, R = cardX + cardW - pad
  const colLabel = L, colMid = L + 250, colRight = R
  let y = cardY + 70

  ctx.textAlign = "center"
  ctx.fillStyle = "#111"
  ctx.font = "bold 52px serif"
  ctx.fillText("VERO - PEDIA", cardX + cardW / 2, y)
  y += 46

  ctx.font = "700 20px monospace"
  ctx.fillStyle = "#222"
  ctx.fillText("STRUK TRANSAKSI" + (data.productLabel ? " " + data.productLabel.toUpperCase() : ""), cardX + cardW / 2, y)
  y += 34

  dashed(ctx, L, R, y); y += 52

  ctx.font = "700 18px monospace"
  ctx.fillStyle = "#111"

  const kv = (label, value) => {
    ctx.textAlign = "left";  ctx.fillText(label, colLabel, y)
    ctx.textAlign = "right"; ctx.fillText(value, colRight, y)
    y += 34
  }

  kv("NO TRX", data.trx)
  kv("STATUS", data.status)
  kv("TANGGAL", data.tanggal)
  kv("JAM", data.jam)

  y += 10; dashed(ctx, L, R, y); y += 50

  ctx.textAlign = "left"
  ctx.font = "bold 20px monospace"
  ctx.fillStyle = "#111"
  ctx.fillText("INFORMASI PEMBELI", colLabel, y)
  y += 42

  ctx.font = "700 18px monospace"
  ctx.textAlign = "left"
  ctx.fillText("• Username", colLabel, y)
  ctx.fillText(data.username, colMid, y)
  y += 36

  ctx.fillText("• User ID", colLabel, y)
  ctx.fillText(data.userId, colMid, y)
  y += 42

  y += 6; dashed(ctx, L, R, y); y += 50

  ctx.font = "bold 20px monospace"
  ctx.fillText("ITEM", colLabel, y)
  y += 42

  ctx.font = "700 18px monospace"
  ctx.fillText("• Nama", colLabel, y)
  const iLines = wrap(ctx, data.item, (colRight - colMid) - 10)
  ctx.fillText(iLines[0] || "-", colMid, y)
  y += 36
  if (iLines[1]) { ctx.fillText(iLines[1], colMid, y); y += 36 }

  y += 10; dashed(ctx, L, R, y); y += 50

  // ========== DETAIL PRODUK ==========
  if (details.length > 0) {
    ctx.textAlign = "left"
    ctx.font = "bold 20px monospace"
    ctx.fillStyle = "#111"
    ctx.fillText("DETAIL PRODUK", colLabel, y)
    y += 42

    ctx.font = "700 18px monospace"
    for (const d of details) {
      ctx.textAlign = "left"
      ctx.fillText("• " + d.label, colLabel, y)
      ctx.fillText(d.value, colMid, y)
      y += 36
    }

    y += 20; dashed(ctx, L, R, y); y += 50
  }
  // ========== END DETAIL PRODUK ==========

  ctx.font = "bold 20px monospace"
  ctx.fillText("INFORMASI TRANSAKSI", colLabel, y)
  y += 42

  ctx.font = "700 18px monospace"

  const moneyRow = (left, amt) => {
    ctx.textAlign = "left";  ctx.fillText("• " + left, colLabel, y)
    ctx.fillText(amt, colMid, y)
    ctx.textAlign = "right"; ctx.fillText(amt, colRight, y)
    y += 36
  }

  moneyRow("Nominal", rupiah(data.nominal))
  if (data.fee > 0) moneyRow("Biaya Admin", rupiah(data.fee))
  moneyRow("Total Bayar", rupiah(data.total))

  y += 10; dashed(ctx, L, R, y); y += 46

  ctx.font = "700 18px monospace"
  ctx.textAlign = "left"
  ctx.fillText("Metode", colLabel, y)
  ctx.fillText(data.metode, colMid, y)
  ctx.textAlign = "right"; ctx.fillText(data.trx, colRight, y)
  y += 36

  ctx.textAlign = "left"
  ctx.fillText("Status", colLabel, y)
  ctx.fillText(data.status, colMid, y)
  y += 36

  y += 14; dashed(ctx, L, R, y); y += 56

  const barX = L + 10, barW = (R - L) - 20, barH = 120
  drawBarcode(ctx, barX, y, barW, barH)
  y += barH + 60

  ctx.textAlign = "center"
  ctx.fillStyle = "#111"
  ctx.font = "700 22px monospace"
  ctx.fillText("Terima kasih sudah melakukan order - @RexyKacung", cardX + cardW / 2, y)
  y += 36
  ctx.fillStyle = "#555"
  ctx.font = "600 18px monospace"
  ctx.fillText("Simpan struk ini sebagai bukti transaksi.", cardX + cardW / 2, y)

  return canvas.toBuffer("image/png")
}

function buildProductLabel(productData) {
  if (!productData) return ""
  const labels = {
    script: "Script",
    app: "Aplikasi",
    game: "Game",
    panel_legal: "Panel Legal",
    panel: "Panel",
    admin_panel: "Admin Panel",
    ubot_prem: "Ubot Premium",
    up_role: "Role Layanan",
    custom_link: "Produk Layanan",
    noktel: "Nokos Telegram",
    nokosm: "Nokos",
    reseller_panel_legal: "Reseller Panel Legal",
    reseller_vps: "Reseller VPS",
    reseller_panel: "Reseller Panel",
    vps: "VPS",
    topup_saldo: "Deposit Saldo"
  }
  return labels[productData.type] || ""
}

function buildReceiptDetails(productData) {
  if (!productData) return []
  const d = productData
  switch (d.type) {
    case "noktel":
      return [
        { label: "Produk", value: "NOKTEL" },
        { label: "Kategori", value: (NOKTEL_CATS[d.cat] || {}).label || "-" }
      ]
    case "nokosm":
      return [
        { label: "Produk", value: "NOKOS" },
        { label: "Kategori", value: (NOKOSM_CATS[d.cat] || {}).label || "-" }
      ]
    case "script":
      return [
        { label: "Nama", value: d.nama || d.item || "-" }
      ]
    case "app":
      return [
        { label: "Produk", value: d.nama || "-" },
        { label: "Jumlah", value: String(d.qty || 1) + " akun" },
        { label: "Deskripsi", value: d.deskripsi || "-" }
      ]
    case "game":
      return [
        { label: "Game", value: d.gameName || "-" },
        { label: "Tipe", value: d.gameType ? d.gameType.toUpperCase() : "-" },
        { label: "Jumlah", value: String(d.qty || 1) + " akun" }
      ]
    case "panel_legal":
      return [
        { label: "Tipe", value: "Panel Legal" },
        { label: "RAM", value: d.ram === 0 ? "Unlimited" : (d.ram / 1024) + " GB" },
        { label: "Username", value: d.username || "-" }
      ]
    case "panel":
      return [
        { label: "Tipe", value: "Panel" },
        { label: "RAM", value: d.ram === 0 ? "Unlimited" : (d.ram / 1024) + " GB" },
        { label: "Username", value: d.username || "-" }
      ]
    case "admin_panel":
      return [
        { label: "Tipe", value: "Admin Panel" },
        { label: "Username", value: d.username || "-" }
      ]
    case "ubot_prem":
      return [
        { label: "Tipe", value: "Ubot Premium" },
        { label: "Akses", value: "Grup Eksklusif" }
      ]
    case "reseller_panel_legal":
      return [
        { label: "Tipe", value: "Reseller Panel Legal" },
        { label: "Akses", value: "Grup Reseller" }
      ]
    case "reseller_vps":
      return [
        { label: "Tipe", value: "Reseller VPS" },
        { label: "Akses", value: "Grup Reseller" }
      ]
    case "reseller_panel":
      return [
        { label: "Tipe", value: "Reseller Panel" },
        { label: "Akses", value: "Grup Reseller" }
      ]
    case "vps":
      return [
        { label: "Paket", value: d.vpsData?.paket ? d.vpsData.paket.toUpperCase() : "-" },
        { label: "Spesifikasi", value: d.vpsData?.plan || "-" },
        { label: "Region", value: d.vpsData?.region ? d.vpsData.region.toUpperCase() : "-" },
        { label: "OS", value: d.vpsData?.osFamily || d.vpsData?.os || "-" },
        { label: "Garansi", value: d.vpsData?.paket === "low" ? "1 Hari" : d.vpsData?.paket === "medium" ? "3 Hari" : "7 Hari" }
      ]
    default:
      return []
  }
}

function buildTestimoniCaption(userName, userId, productName, amount, waktuWIB, status) {
  const statusLine = status === "SELESAI"
    ? "╰⌑ 📦 𝗦𝘁𝗮𝘁𝘂𝘀 : ✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜"
    : "╰⌑ 📦 𝗦𝘁𝗮𝘁𝘂𝘀 : ⏳ 𝗣𝗥𝗢𝗦𝗘𝗦";
  return `📜 𝗦𝗧𝗥𝗨𝗞 𝗣𝗘𝗠𝗕𝗘𝗟𝗜𝗔𝗡 𝗣𝗥𝗢𝗗𝗨𝗞
━━━━━━━━━━━━━━━━━━━━━
🪪 𝗜𝗗𝗘𝗡𝗧𝗜𝗧𝗔𝗦 𝗣𝗘𝗠𝗕𝗘𝗟𝗜
├⌑ 👤 𝗡𝗮𝗺𝗮 : ${userName}
╰⌑ 🆔 𝗜𝗗 : ${userId}

🎀 𝗗𝗔𝗧𝗔 𝗣𝗥𝗢𝗗𝗨𝗞
├⌑ 🛒 𝗣𝗿𝗼𝗱𝘂𝗸 : ${productName}
├⌑ 💰 𝗛𝗮𝗿𝗴𝗮 : ${toRupiah(amount)}
├⌑ ⏰ 𝗪𝗮𝗸𝘁𝘂 : ${waktuWIB} WIB
${statusLine}

📨 𝗧𝗲𝗿𝗶𝗺𝗮𝗸𝗮𝘀𝗶𝗵 𝗦𝘂𝗱𝗮𝗵 𝗕𝗲𝗹𝗮𝗻𝗷𝗮 𝗗𝗶 :
 ➥ ${config.botName} 𝗕𝗼𝘁`;
}

// Data transaksi disiapkan di sini; notif ke channel dikirim OTOMATIS satu kali
// saat transaksi selesai (lihat updateTestimoniSelesai) -> tidak perlu dishare manual.
async function sendTestimoniKeChannel(userName, userId, productName, amount, userTgUsername, details = [], productData = null) {
  try {
    const now = new Date();
    const waktuWIB = now.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta', weekday: 'long', year: 'numeric',
      month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
      second: '2-digit', hour12: false
    });
    const tanggal = now.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric' });
    const jam = now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/:/g, '.');
    const qty = Number(productData?.qty) > 0 ? Number(productData.qty) : 1;
    const trx = (productData && productData.__trx) || ("TRX-" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0"));

    return {
      messageId: null,
      waktuWIB,
      posted: false,
      trxData: {
        botName: config.botName,
        username: userTgUsername || userName,
        userName, userId: String(userId),
        produk: productName,
        metode: (productData && productData.__method === "otomatis") ? "QRIS OTOMATIS" : "QRIS MANUAL",
        trx, qty,
        total: Number(amount || 0),
        kodeUnik: Number(productData && productData.__kode || 0),
        totalBayar: Number(productData && productData.__total || 0),
        productData: productData ? { type: productData.type } : {},
        details: Array.isArray(details) ? details : [],
        waktu: waktuWIB + " WIB",
        tanggal, jam
      }
    };
  } catch (error) {
    console.error("[ERROR] Gagal menyiapkan testimoni:", error.message);
    return null;
  }
}

async function updateTestimoniSelesai(testimoniResult, userName, userId, productName, amount) {
  try {
    if (productName !== "Deposit Saldo") tambahPendapatan(amount);
    if (!testimoniResult || testimoniResult.posted) return;
    if (!require("./lib/settings15").get("notifTransaksi")) return;
    testimoniResult.posted = true;
    const t = testimoniResult.trxData || {};
    const strukV = require("./lib/strukV16");
    const kode = Number(t.kodeUnik || 0);
    const total = Number(t.totalBayar || 0) || (Number(amount || 0) + kode);
    const data = strukV.buildData({
      trx: t.trx, userId, name: userName || t.userName, username: t.username,
      itemName: productName, tipe: require("./lib/terms").typeLabel(t.productData && t.productData.type),
      details: t.details, qty: t.qty, nominal: Number(amount || 0), kodeUnik: kode, total, metode: t.metode,
    });
    require("./lib/trxLog").add({ userId, name: data.name, username: data.username, total: Number(amount || 0) });
    const res = await strukV.publish(bot, data, { onChannelFail: notifyOwnerChannelFail });
    const okN = res.results.filter((r) => r.ok).length;
    console.log(`[SUCCESS] Struk ${data.trx} terkirim ke ${okN}/${res.results.length} tujuan (owner, pembeli)`);
  } catch (error) {
    console.error("[ERROR] Gagal kirim struk transaksi:", error.message);
  }
}

// Target channel notif: testimoniChannel dulu, lalu channelName (cadangan)
function testimoniTargets() {
  const list = [config.testimoniChannel, config.channelName ? "@" + String(config.channelName).replace(/^@/, "") : ""];
  return [...new Set(list.map((x) => String(x || "").trim()).filter(Boolean))];
}
// Notif PRODUK BARU / RESTOK ke channel (kartu pink). kind: "baru" | "restok". Tidak pernah melempar error.
function notifRestok(kind, rows) {
  try {
    if (!require("./lib/settings15").get("notifProduk")) return;
    const raw = { kind, rows, botName: config.botName };
    const targets = testimoniTargets();
    // 1) channel testimoni
    if (targets.length) {
      require("./lib/restokCard").postRestokToChannel(bot, targets, raw, config.ownerId)
        .then((res) => {
          if (res.ok) console.log("[SUCCESS] Notif " + kind + " dikirim ke channel " + res.channel);
          else notifyOwnerChannelFail(res.error);
        }).catch(() => {});
    }
    // 2) broadcast ke semua user bot (kartu biru yang sama)
    if (require("./lib/settings15").get("broadcastRestok") !== false) {
      require("./lib/restokCard").broadcastRestok(bot, loadUsers(), raw).catch(() => {});
    }
  } catch (e) { console.error("[ERROR] notifRestok:", e.message); }
}
// Notif ADMIN auto order -> NOTIF CHANNEL (config.notifChannel = @ispanzxiorzy), kartu MERAH. Tidak ke private bot.
// kind: "bayar" | "selesai" | "deposit" | "error" | "user". Tidak pernah melempar error.
function notifAdmin(kind, rows, profile) {
  try {
    if (kind === "user" && !require("./lib/settings15").get("notifStart")) return;
    const ch = String(config.notifChannel || "").trim();
    if (!ch) { console.error("[WARN] config.notifChannel kosong, notif admin tidak dikirim"); return; }
    require("./lib/notifCard").postNotifToChannel(bot, [ch], { kind, rows, botName: config.botName, profile })
      .then((res) => {
        if (res.ok) console.log("[SUCCESS] Notif admin (" + kind + ") dikirim ke " + res.channel);
        else console.error("[ERROR] Notif admin gagal ke " + ch + ": " + res.error);
      }).catch(() => {});
  } catch (e) { console.error("[ERROR] notifAdmin:", e.message); }
}
// samarkan nomor telepon di channel publik: +62812****7890
function maskNumber(n) {
  const t = String(n || "");
  return t.length > 8 ? t.slice(0, 6) + "****" + t.slice(-4) : t;
}
function priceRange(items) {
  const ps = items.map((x) => Number(x.price || 0)).filter(Boolean);
  if (!ps.length) return "-";
  const a = Math.min(...ps), b = Math.max(...ps);
  return a === b ? toRupiah(a) : `${toRupiah(a)} - ${toRupiah(b)}`;
}
let lastChannelFailNotice = 0;
function notifyOwnerChannelFail(err) {
  try {
    if (Date.now() - lastChannelFailNotice < 10 * 60 * 1000) return;   // jangan spam owner
    lastChannelFailNotice = Date.now();
    bot.telegram.sendMessage(config.ownerId,
      `⚠️ <b>Notif transaksi GAGAL masuk ke channel</b>\n\n<b>Penyebab:</b> <code>${String(err || "tidak diketahui").replace(/[<>&]/g, "")}</code>\n\n` +
      `Cek: bot harus jadi <b>ADMIN</b> di channel (izin kirim pesan), dan <code>testimoniChannel</code> di config.js benar (contoh <code>@namachannel</code> atau ID <code>-100…</code>).\nTes dengan perintah /testnotif`,
      { parse_mode: "HTML" }).catch(() => {});
  } catch (e) {}
}

bot.command("testrestok", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const targets = testimoniTargets();
  await ctx.reply("⏳ Tes notif produk baru ke: " + (targets.join(", ") || "(testimoniChannel kosong)"));
  const res = await require("./lib/restokCard").postRestokToChannel(bot, targets, {
    kind: "baru", botName: config.botName,
    rows: [["Nama Produk", "Produk Contoh"], ["Harga", toRupiah(15000)], ["ID Produk", "custom_tes001"], ["Stok", "10"], ["Deskripsi", "Ini pesan tes notifikasi produk baru"]]
  }, config.ownerId);
  await ctx.reply(res.ok ? `✅ Berhasil terkirim ke ${res.channel}` : `❌ Gagal: ${res.error}\n\nPastikan bot sudah jadi ADMIN di channel dan nama/ID channel di config.js benar.`);
});

bot.command("testadmin", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  await ctx.reply("⏳ Tes notif admin (kartu merah) ke: " + (config.notifChannel || "(notifChannel kosong)"));
  const res = await require("./lib/notifCard").postNotifToChannel(bot, [config.notifChannel], {
    kind: "bayar", botName: config.botName,
    rows: [["User", "Contoh User (123456789)"], ["Username", "@contoh_user"], ["Item", "Produk Contoh"], ["Harga", toRupiah(15000)], ["Metode", "QRIS OTOMATIS"]]
  });
  await ctx.reply(res.ok ? `✅ Berhasil terkirim ke ${res.channel}` : `❌ Gagal: ${res.error}\n\nPastikan bot sudah jadi ADMIN di channel ${config.notifChannel}.`);
});

bot.command("testnotif", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  await ctx.reply("⏳ Tes kirim struk ke owner (foto + lipatan, tombol Broadcast).");
  const strukV = require("./lib/strukV16");
  const d = strukV.buildData({
    trx: require("./lib/terms").newTrxRef(), userId: "0", name: "Contoh User", username: "@contoh_user",
    itemName: "Tes Struk Transaksi", tipe: "Produk Digital", details: [{ label: "Catatan", value: "Ini struk tes" }],
    qty: 1, nominal: 1000, kodeUnik: 0, total: 1000, metode: "QRIS OTOMATIS",
  });
  const res = await strukV.publish(bot, d, { onChannelFail: notifyOwnerChannelFail });
  const lines = res.results.map((r) => `${r.ok ? "✅" : "❌"} ${r.kind} ${r.id}${r.ok ? "" : " — " + r.error}`).join("\n");
  await ctx.reply(lines || "Tidak ada tujuan.");
});

async function deleteTestimoniMessage(testimoniResult) {
  try {
    if (!TESTIMONI_CHANNEL || !testimoniResult?.messageId) return false;
    await bot.telegram.deleteMessage(TESTIMONI_CHANNEL, testimoniResult.messageId);
    console.log("[SUCCESS] Pesan testimoni lama berhasil dihapus");
    return true;
  } catch (error) {
    console.error("[ERROR] Gagal hapus pesan testimoni lama:", error.message);
    return false;
  }
}

function readManualPayments() {
  if (!fs.existsSync(MANUAL_PAYMENTS_DB)) {
    fs.writeFileSync(MANUAL_PAYMENTS_DB, JSON.stringify([]));
  }
  return JSON.parse(fs.readFileSync(MANUAL_PAYMENTS_DB));
}

function saveManualPayments(data) {
  fs.writeFileSync(MANUAL_PAYMENTS_DB, JSON.stringify(data, null, 2));
}

function tambahPendapatan(amount) {
  try {
    const db = JSON.parse(fs.readFileSync(DB_PATH));
    db.totalPendapatan = (db.totalPendapatan || 0) + Number(amount || 0);
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
  } catch (e) {
    console.error("[ERROR] Gagal tambah pendapatan:", e.message);
  }
}

function getTotalPendapatan() {
  try {
    const payments = readManualPayments();
    const manualTotal = payments
      .filter(p => p.status === "approved")
      .reduce((sum, p) => sum + (p.nominal || 0), 0);

    const db = JSON.parse(fs.readFileSync(DB_PATH));
    const qrisTotal = db.totalPendapatan || 0;

    return manualTotal + qrisTotal;
  } catch (e) {
    return 0;
  }
}

function getBotStats() {
  try {
    const users = loadUsers();
    const totalUsers = users.length;

    const totalPendapatan = getTotalPendapatan();

    return {
      totalUsers,
      totalPendapatan: toRupiah(totalPendapatan),
      botName: config.botName || "BOT TELEGRAM",
      ownerName: config.ownerName || "Owner",
      backupCount: "Auto",
      totalTrx: require("./lib/trxLog").stats(1).count
    };
  } catch (e) {
    return {
      totalUsers: "Error",
      totalPendapatan: "Rp 0",
      botName: config.botName || "BOT TELEGRAM",
      ownerName: config.ownerName || "Owner",
      backupCount: "-"
    };
  }
}

// Data untuk layar /start: nama user, stok nomor, jumlah produk, status owner & mode restok.
function fmtRuntime(ms) {
  const t = Math.floor(ms / 1000), d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60), sc = t % 60;
  return `${d}d ${h}h ${m}m ${sc}s`;
}
function startStats(ctx) {
  const st = getBotStats();
  let wa = 0, tg = 0, produk = 0;
  try { wa = readNokosm().filter((x) => x.cat === "wa" && x.status === "available").length; } catch (e) {}
  try { tg = readNoktel().filter((x) => x.status === "available").length; } catch (e) {}
  try { const d = readDb(); produk = (d.scripts || []).length + (d.customProducts || []).length; } catch (e) {}
  const u = ctx && ctx.from ? ctx.from : {};
  return {
    ...st,
    botName: String(config.botName || "AUTO ORDER RARA").toUpperCase(),
    username: u.username || "",
    userId: u.id || "",
    runtime: fmtRuntime(Date.now() - botStartTime),
    userName: `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.username || "Kak",
    waCount: wa, tgCount: tg, produkCount: produk,
    isOwner: String(u.id) === String(config.ownerId),
    restok: !!require("./lib/settings15").get("restokMode"),
  };
}

function formatUserCard(ctx, msg) {
  const username = ctx.from.username ? `@${ctx.from.username}` : '-';
  return `<b>📩 PESAN DARI USER</b>\n<b>Username :</b> ${username}\n<b>ID User  :</b> ${ctx.from.id}\n\n<b>Pesan:</b>\n${msg}`;
}

bot.on("document", async (ctx, next) => {
  const userId = ctx.from.id;
  const state = userState[userId];

  if (state?.step === "WAITING_SCRIPT_FILE" && userId === config.ownerId) {
    const doc = ctx.message.document;

    if (!doc.file_name.endsWith(".zip"))
      return safeReply(ctx, "<blockquote>❌ File harus format .zip!</blockquote>", { parse_mode: "HTML" });

    userState[userId] = {
      step: "WAITING_SCRIPT_DETAIL",
      file_id: doc.file_id,
      temp_fileName: doc.file_name.replace(/\s/g, "_"),
      multi: !!state.multi,
      added: state.added || 0,
    };

    return safeReply(ctx, `<blockquote>✅ <b>File diterima!</b>\n<b>Kirim detail:</b>\nNama | Harga | Deskripsi</blockquote>`, {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: state.multi ? [[{ text: "✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜", callback_data: "add_script_done", style: "success" }]] : [] }
    });
  }

  return next();
});

bot.command("pesan", async (ctx) => {
  const raw = ctx.message.text || "";
  const msg = raw.replace(/^\/pesan(@\w+)?\s*/i, "").trim();

  if (!msg) {
    liveChatState[ctx.from.id] = { step: "WAITING_MESSAGE" };
    return safeReply(ctx, "📝 <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗲𝘁𝗶𝗸 𝗣𝗲𝘀𝗮𝗻 𝗔𝗻𝗱𝗮 𝗨𝗻𝘁𝘂𝗸 𝗗𝗶𝗸𝗶𝗿𝗶𝗺 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>\n❌ 𝗞𝗲𝘁𝗶𝗸 /batal 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻 𝗠𝗲𝗻𝗴𝗶𝗿𝗶𝗺 𝗣𝗲𝘀𝗮𝗻", { parse_mode: "HTML" });
  }

  return sendToOwner(ctx, msg);
});

bot.command("batal", (ctx) => {
  if (liveChatState[ctx.from.id]?.step === "WAITING_MESSAGE") {
    delete liveChatState[ctx.from.id];
    return safeReply(ctx, "❌ 𝗣𝗲𝗻𝗴𝗶𝗿𝗶𝗺𝗮𝗻 𝗣𝗲𝘀𝗮𝗻 𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗗𝗶𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.");
  }
  if (ownerReplyState[ctx.from.id]) {
    delete ownerReplyState[ctx.from.id];
    return safeReply(ctx, "❌ 𝗠𝗼𝗱𝗲 𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗢𝘄𝗻𝗲𝗿 𝗗𝗶𝗵𝗲𝗻𝘁𝗶𝗸𝗮𝗻.");
  }
  if (userState[ctx.from.id]?.step === "WAITING_BROADCAST" && ctx.from.id === config.ownerId) {
    delete userState[ctx.from.id];
    return safeReply(ctx, "❌ 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁 𝗗𝗶𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.");
  }
  if (userState[ctx.from.id]?.step === "WAITING_DO_APIKEY" && ctx.from.id === config.ownerId) {
    delete userState[ctx.from.id];
    return safeReply(ctx, "❌ Pengisian API Key DO dibatalkan.");
  }
  return; 
});

bot.on("text", async (ctx, next) => {
  try {
    const st = liveChatState[ctx.from.id];
    if (st && st.step === "WAITING_MESSAGE") {
      const text = ctx.message.text;
      delete liveChatState[ctx.from.id];
      return await sendToOwner(ctx, text);
    }
  } catch (e) {}
  return next();
});

async function sendToOwner(ctx, messageText) {
  try {
    const owner = config.ownerId;
    const layout = formatUserCard(ctx, messageText);
    await bot.telegram.sendMessage(owner, layout, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "📨 𝗕𝗮𝗹𝗮𝘀 𝗣𝗲𝘀𝗮𝗻 𝗨𝘀𝗲𝗿", callback_data: `reply_${ctx.from.id}`, style: "primary" }]
        ]
      }
    });
    await safeReply(ctx, panelTable("LIVE CHATS • TERKIRIM", [["Status","Pesan berhasil dikirim kepada owner"]]), { parse_mode: "HTML" });
  } catch (err) {
    return safeReply(ctx, "❌ 𝗣𝗲𝗻𝗴𝗶𝗿𝗶𝗺𝗮𝗻 𝗣𝗲𝘀𝗮𝗻 𝗚𝗮𝗴𝗮𝗹, 𝗧𝗲𝗿𝗷𝗮𝗱𝗶 𝗘𝗿𝗿𝗼𝗿 𝗦𝗶𝘀𝘁𝗲𝗺.");
  }
}

bot.action(/reply_(\d+)/, async (ctx) => {
  try {
    if (String(ctx.from.id) !== String(config.ownerId)) {
      await ctx.answerCbQuery("❌ 𝗛𝗮𝗻𝘆𝗮 𝗢𝘄𝗻𝗲𝗿 𝗦𝗮𝗷𝗮 𝗬𝗮𝗻𝗴 𝗕𝗶𝘀𝗮 𝗠𝗲𝗺𝗯𝗮𝗹𝗮𝘀 𝗣𝗲𝘀𝗮𝗻 𝗨𝘀𝗲𝗿.", { show_alert: true });
      return;
    }
    const targetId = ctx.match[1];
    ownerReplyState[ctx.from.id] = { target: targetId, step: "WAITING_REPLY" };
    await ctx.answerCbQuery();
    await safeReply(ctx, "✉️ <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗔𝗻𝗱𝗮 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴!</b>\n━━━━━━━━━━━━━━━━━━━━❍\n<b>🌸 𝗝𝗲𝗻𝗶𝘀 𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗕𝗶𝘀𝗮 𝗕𝗲𝗿𝘂𝗽𝗮 :</b>\n<b>➥ 𝗧𝗲𝗸𝘀 | 𝗙𝗼𝘁𝗼 | 𝗩𝗶𝗱𝗲𝗼 | 𝗙𝗶𝗹𝗲</b>\n<b>➥ 𝗞𝗲𝘁𝗶𝗸 /batal 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.</b>", { parse_mode: "HTML" });
  } catch (e) {}
});

async function forwardReplyToUser(ownerCtx, targetUserId, messageType, payload) {
  try {
    if (messageType === "text") {
      await bot.telegram.sendMessage(targetUserId, `💬 <b>𝗕𝗮𝗹𝗮𝘀𝗮𝗻 𝗗𝗮𝗿𝗶 𝗢𝘄𝗻𝗲𝗿:</b>\n\n${payload}`, { parse_mode: "HTML" });
      await ownerCtx.reply(panelTable("LIVE CHATS • BALASAN TERKIRIM", [["Status","Balasan berhasil dikirim ke pembeli"]]), { parse_mode: "HTML" });
      return;
    }
  } catch (e) {
    await ownerCtx.reply(panelTable("LIVE CHATS • GAGAL", [["Status","Balasan gagal dikirim ke pembeli"]]), { parse_mode: "HTML" });
  }
}

bot.on("text", async (ctx, next) => {
  try {
    const st = ownerReplyState[ctx.from.id];
    if (st && st.step === "WAITING_REPLY") {
      const target = st.target;
      const text = ctx.message.text;
      delete ownerReplyState[ctx.from.id];
      await forwardReplyToUser(ctx, target, "text", text);
      return;
    }
  } catch (e) {}
  return next();
});

function getFileExtension(name) {
    const ext = name.split(".").pop().toLowerCase();
    if (["js"].includes(ext)) return "javascript";
    if (["py"].includes(ext)) return "python";
    if (["html","htm"].includes(ext)) return "html";
    if (["css"].includes(ext)) return "css";
    if (["json"].includes(ext)) return "json";
    if (["zip","rar","7z","tar","gz"].includes(ext)) return "archive";
    return "text";
}

async function downloadFile(fileId) {
    try {
        const fileLink = await bot.telegram.getFileLink(fileId);
        const res = await axios.get(fileLink, { responseType: "arraybuffer" });
        return res.data;
    } catch (err) {
        throw new Error("Gagal download file: " + err.message);
    }
}

function getFileContent(buffer) {
    try {
        return Buffer.from(buffer).toString("utf8");
    } catch (err) {
        throw new Error("Gagal membaca file: " + err.message);
    }
}

async function analyzeErrorWithGemini(codeContent, fileName) {
    try {
        if (getFileExtension(fileName) === "archive") {
            return "❌ <b>File adalah arsip (zip/rar), bukan file kode.</b>\nSilakan ekstrak dulu dan kirim file kode individual (js, py, html, css, json).";
        }
        
        const res = await axios.post(
            `https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent?key=${config.GEMINI_API_KEY}`,
            {
                contents: [{
                    parts: [{
                        text: `Deteksi error pada file bernama ${fileName}. Berikan hasilnya dalam format:

\`\`\`${getFileExtension(fileName)}
(kode atau analisis singkat di sini)
\`\`\`

JANGAN beri penjelasan panjang. Singkat & jelas saja.

Isi file:
${codeContent}
`
                    }]
                }]
            }
        );
        return res.data.candidates[0].content.parts[0].text;
    } catch (err) {
        throw new Error("Gemini error: " + err.message);
    }
}

async function fixErrorWithGemini(codeContent, fileName) {
    try {
        if (getFileExtension(fileName) === "archive") {
            throw new Error("File adalah arsip (zip/rar), bukan file kode. Silakan ekstrak dulu.");
        }
        
        const res = await axios.post(
            `https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent?key=${config.GEMINI_API_KEY}`,
            {
                contents: [{
                    parts: [{
                        text: `Perbaiki error dalam file ${fileName} dan kirimkan hanya kode final:\n\n${codeContent}`
                    }]
                }]
            }
        );
        return res.data.candidates[0].content.parts[0].text;
    } catch (err) {
        throw new Error("Gemini error: " + err.message);
    }
}

const premiumUsers = new Set([config.ownerId]);
let userLimits = new Map();

function updateUserLimit(userId) {
    if (premiumUsers.has(userId)) return 999;
    const now = userLimits.get(userId) || config.USER_LIMIT;
    const sisa = now - 1;
    userLimits.set(userId, sisa);
    return sisa;
}

function getUserLimit(userId) {
    return premiumUsers.has(userId) ? "Unlimited" : (userLimits.get(userId) || config.USER_LIMIT);
}

function loadUsers() {
  if (!fs.existsSync(USERS_DB)) {
    fs.writeFileSync(USERS_DB, JSON.stringify([]));
  }
  return JSON.parse(fs.readFileSync(USERS_DB));
}

function saveUsers(list) {
  fs.writeFileSync(USERS_DB, JSON.stringify(list, null, 2));
}

function checkAndAddUser(user) {
  const users = loadUsers()
  const isNewUser = !users.includes(user.id)
  
  if (isNewUser) {
    users.push(user.id)
    saveUsers(users)
    
    notifyOwnerNewUser(user)
    
    return true
  }
  return false
}

bot.on("message", (ctx, next) => {
  try {
    checkAndAddUser(ctx.from);
  } catch (e) {
    console.error("[ERROR] Error adding user:", e);
  }
  return next();
});
bot.on("callback_query", (ctx, next) => {
  try {
    if (ctx.chat?.type === "private") checkAndAddUser(ctx.from);
  } catch (e) {
    console.error("[ERROR] Error adding user:", e);
  }
  return next();
});

function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({
      isPanelOpen: true,
      isPanelLegalOpen: true,
      scripts: [],
      apps: [],
      paymentMethod: config.payment?.method || 'orkut'
    }, null, 2));
  }
  const data = JSON.parse(fs.readFileSync(DB_PATH));
  if (!Array.isArray(data.customProducts)) data.customProducts = [];
  return data;
}

function saveDb(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

async function createAdminAccount(username) {
  try {
    const headers = {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.panel.apikey}`
    };
    
    const password = username + "001";
    const email = `${username.toLowerCase()}@admin.com`;

    const userRes = await axios.post(`${config.panel.domain}/api/application/users`, {
      email: email,
      username: username.toLowerCase(),
      first_name: username,
      last_name: "Admin",
      language: "en",
      password: password,
      root_admin: true
    }, { headers });

    const user = userRes.data.attributes;

    return { 
        success: true, 
        data: { 
            id: user.id,
            username: user.username, 
            password: password, 
            email: user.email,
            login: config.panel.domain 
        } 
    };
  } catch (error) {
    console.error("Create Admin Error:", error.response?.data || error.message);
    return { success: false, msg: error.response?.data?.errors?.[0]?.detail || error.message };
  }
}

async function fetchPanelEggs(panelType) {
  const cfg = panelType === "legal" ? config.panellegal : config.panel;
  try {
    const headers = {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Authorization": `Bearer ${cfg.apikey}`
    };

    
    const nestsRes = await axios.get(`${cfg.domain}/api/application/nests`, { headers });
    const nests = nestsRes.data.data;

    
    const allEggsArrays = await Promise.all(
      nests.map(async (nest) => {
        try {
          const nestId = nest.attributes.id;
          const nestName = nest.attributes.name;
          const eggRes = await axios.get(`${cfg.domain}/api/application/nests/${nestId}/eggs`, { headers });
          return eggRes.data.data.map(e => ({
            id: e.attributes.id,
            name: e.attributes.name,
            nestName: nestName,
            docker_image: e.attributes.docker_image,
            startup: e.attributes.startup
          }));
        } catch (_) {
          return [];
        }
      })
    );

    
    return allEggsArrays.flat();
  } catch (err) {
    console.error("fetchPanelEggs error:", err.response?.data || err.message);
    return [];
  }
}

// ═══════════ EGG BOT (Node.js) — server panel harus tipe BOT, bukan Minecraft ═══════════
const BAD_EGG = /minecraft|paper|spigot|bungee|waterfall|velocity|forge|vanilla|sponge|rust|source|ark|csgo|garry|terraria|mumble|teamspeak|samp|fivem|bedrock|pocketmine|nukkit/i;
let _botEggChecked = false;
async function discoverBotEgg(domain, apikey) {
  const headers = { Accept: "application/json", Authorization: `Bearer ${apikey}` };
  const nestsRes = await axios.get(`${domain}/api/application/nests`, { headers, timeout: 15000 });
  let best = null;
  for (const n of nestsRes.data.data || []) {
    const nest = n.attributes;
    let eggs = [];
    try {
      const r = await axios.get(`${domain}/api/application/nests/${nest.id}/eggs`, { headers, timeout: 15000 });
      eggs = (r.data.data || []).map((e) => e.attributes);
    } catch (_) {}
    for (const egg of eggs) {
      if (BAD_EGG.test(`${nest.name} ${egg.name}`)) continue;
      let score = 0;
      if (/bot/i.test(nest.name)) score += 4;
      if (/bot/i.test(egg.name)) score += 3;
      if (/node/i.test(egg.name)) score += 3;
      if (/CMD_RUN/.test(egg.startup || "")) score += 5;
      if (/node/i.test(egg.docker_image || "")) score += 1;
      if (score > 0 && (!best || score > best.score)) best = { score, nest, egg };
    }
  }
  return best;
}
async function ensureBotEgg() {
  const c = config.panel || {};
  if (!/^https:\/\//i.test(c.domain || "") || !/^ptla_/i.test(c.apikey || "")) return { ok: false, msg: "API panel belum dikonfigurasi" };
  if (_botEggChecked) return { ok: true };
  try {
    const headers = { Accept: "application/json", Authorization: `Bearer ${c.apikey}` };
    let good = false;
    if (Number(c.nestId) > 0 && Number(c.eggId) > 0) {
      try {
        const [nr, er] = await Promise.all([
          axios.get(`${c.domain}/api/application/nests/${c.nestId}`, { headers, timeout: 15000 }),
          axios.get(`${c.domain}/api/application/nests/${c.nestId}/eggs/${c.eggId}`, { headers, timeout: 15000 }),
        ]);
        const nm = `${nr.data.attributes.name} ${er.data.attributes.name}`;
        good = !BAD_EGG.test(nm) && (/bot|node/i.test(nm) || /CMD_RUN/.test(er.data.attributes.startup || ""));
      } catch (_) {}
    }
    if (!good) {
      const best = await discoverBotEgg(c.domain, c.apikey);
      if (!best) return { ok: false, msg: "Egg BOT (Node.js) tidak ditemukan di panel" };
      c.nestId = best.nest.id; c.eggId = best.egg.id;
      c.image = best.egg.docker_image || c.image;
      c.startup = best.egg.startup || c.startup;
      try {
        const f = path.join(__dirname, "database", "panel_api.json");
        if (fs.existsSync(f)) {
          const d = JSON.parse(fs.readFileSync(f, "utf8"));
          Object.assign(d, { nestId: c.nestId, eggId: c.eggId, image: c.image, startup: c.startup });
          fs.writeFileSync(f, JSON.stringify(d, null, 2));
        }
      } catch (_) {}
    }
    _botEggChecked = true;
    return { ok: true };
  } catch (e) {
    return { ok: false, msg: e.response?.data?.errors?.[0]?.detail || e.message };
  }
}

async function createPanelAccount(username, ram, disk, cpu, eggId = null, dockerImage = null, startupCmd = null) {
  let createdUserId = null;
  try {
    const headers = {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.panel.apikey}`
    };
    const expired = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })
    let spc = startupCmd ||
    'if [[ -d .git ]] && [[ {{AUTO_UPDATE}} == "1" ]]; then git pull; fi; if [[ ! -z ${NODE_PACKAGES} ]]; then /usr/local/bin/npm install ${NODE_PACKAGES}; fi; if [[ ! -z ${UNNODE_PACKAGES} ]]; then /usr/local/bin/npm uninstall ${UNNODE_PACKAGES}; fi; if [ -f /home/container/package.json ]; then /usr/local/bin/npm install; fi; /usr/local/bin/${CMD_RUN}';
    // Pastikan egg yang dipakai adalah BOT (Node.js), bukan Minecraft
    if (!eggId) {
      const eg = await ensureBotEgg();
      if (!eg.ok) return { success: false, msg: eg.msg };
    }
    const useEgg = eggId || config.panel.eggId;
    // Isi environment sesuai variabel egg (variabel wajib tanpa default tidak bikin server gagal dibuat)
    let eggEnv = {};
    if (!eggId && Number(config.panel.nestId) > 0) {
      try {
        const er = await axios.get(`${config.panel.domain}/api/application/nests/${config.panel.nestId}/eggs/${useEgg}?include=variables`, { headers, timeout: 15000 });
        const vars = er.data.attributes.relationships?.variables?.data || [];
        for (const v of vars) eggEnv[v.attributes.env_variable] = v.attributes.default_value ?? "";
        if (!startupCmd && !vars.some((v) => v.attributes.env_variable === "CMD_RUN")) spc = er.data.attributes.startup || spc;
      } catch (_) {}
    }
    const password = username + Math.random().toString(36).slice(2, 5);
    const email = `${username.toLowerCase()}@gmail.com`;

    const userRes = await axios.post(`${config.panel.domain}/api/application/users`, {
      email, username: username.toLowerCase(), first_name: username, last_name: "User", language: "en", password
    }, { headers });

    const user = userRes.data.attributes;
    createdUserId = user.id;

    await axios.post(`${config.panel.domain}/api/application/servers`, {
      name: `${username} Server`,
      user: user.id,
      egg: useEgg,
      docker_image: dockerImage || config.panel.image,
      startup: spc,
      description: expired,
      environment: { ...eggEnv, INST: "npm", USER_UPLOAD: "0", AUTO_UPDATE: "0", CMD_RUN: "npm start" },
      limits: { memory: ram, swap: 0, disk: disk, io: 500, cpu: cpu },
      feature_limits: { databases: 1, backups: 1, allocations: 1 },
      deploy: { locations: [config.panel.locationId], dedicated_ip: false, port_range: [] }
    }, { headers });

    return { success: true, data: { username: user.username, password, login: config.panel.domain } };
  } catch (error) {
    // server gagal dibuat -> hapus user yang sudah terlanjur dibuat supaya tidak jadi user kosong / "username sudah dipakai"
    if (createdUserId) {
      try { await axios.delete(`${config.panel.domain}/api/application/users/${createdUserId}`, { headers: { Accept: "application/json", Authorization: `Bearer ${config.panel.apikey}` } }); } catch (_) {}
    }
    const errMsg = error.response?.data?.errors?.[0]?.detail || error.message || "";
    const emailTaken = (errMsg.toLowerCase().includes("email") || errMsg.toLowerCase().includes("username"))
                     && errMsg.toLowerCase().includes("taken");
    return { success: false, msg: errMsg, emailTaken };
  }
}

async function createPanelLegalAccount(username, ram, disk, cpu, eggId = null, dockerImage = null, startupCmd = null) {
  try {
    const headers = {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.panellegal.apikey}`
    };
    const expired = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })
    const spc = startupCmd ||
    'if [[ -d .git ]] && [[ {{AUTO_UPDATE}} == "1" ]]; then git pull; fi; if [[ ! -z ${NODE_PACKAGES} ]]; then /usr/local/bin/npm install ${NODE_PACKAGES}; fi; if [[ ! -z ${UNNODE_PACKAGES} ]]; then /usr/local/bin/npm uninstall ${UNNODE_PACKAGES}; fi; if [ -f /home/container/package.json ]; then /usr/local/bin/npm install; fi; /usr/local/bin/${CMD_RUN}';
    const password = username + Math.random().toString(36).slice(2, 5);
    const email = `${username.toLowerCase()}@gmail.com`;

    const userRes = await axios.post(`${config.panellegal.domain}/api/application/users`, {
      email, username: username.toLowerCase(), first_name: username, last_name: "User", language: "en", password
    }, { headers });

    const user = userRes.data.attributes;

    await axios.post(`${config.panellegal.domain}/api/application/servers`, {
      name: `${username} Server`,
      user: user.id,
      egg: eggId || config.panellegal.eggId,
      docker_image: dockerImage || config.panellegal.image,
      startup: spc,
      description: expired,
      environment: { INST: "npm", USER_UPLOAD: "0", AUTO_UPDATE: "0", CMD_RUN: "npm start" },
      limits: { memory: ram, swap: 0, disk: disk, io: 500, cpu: cpu },
      feature_limits: { databases: 1, backups: 1, allocations: 1 },
      deploy: { locations: [config.panellegal.locationId], dedicated_ip: false, port_range: [] }
    }, { headers });

    return { success: true, data: { username: user.username, password, login: config.panellegal.domain } };
  } catch (error) {
    const errMsg = error.response?.data?.errors?.[0]?.detail || error.message || "";
    const emailTaken = (errMsg.toLowerCase().includes("email") || errMsg.toLowerCase().includes("username"))
                     && errMsg.toLowerCase().includes("taken");
    return { success: false, msg: errMsg, emailTaken };
  }
}

// ═══════════════════ AUTO ORDER PANEL ═══════════════════
const ORDER_PANEL_DB = path.join(__dirname, "database", "order_panel.json");
const QRIS_IMAGE = path.join(__dirname, "assets", "qris-ra-digital.jpg"); // QRIS RA DIGITAL (SCAN HERE)
function readOrderPanelDB() {
  try { return JSON.parse(fs.readFileSync(ORDER_PANEL_DB, "utf8")); }
  catch (_) { return { orders: {}, delivered: {} }; }
}
function saveOrderPanelDB(db) {
  fs.mkdirSync(path.dirname(ORDER_PANEL_DB), { recursive: true });
  fs.writeFileSync(ORDER_PANEL_DB, JSON.stringify(db, null, 2));
}
function panelTable(title, rows) {
  // Telegram HTML tidak mendukung tag <table>; susun sebagai blok Rich Message agar tidak menyatu.
  const esc = (v) => String(v ?? "-").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const lines = rows.map(([a,b]) => `<b>${esc(a)}</b>\n${esc(b)}`).join("\n\n");
  return `<blockquote><b>✦ ${esc(title)} ✦</b>\n\n${lines}</blockquote>`;
}
async function checkOrderPanelStock() {
  const c = config.panel || {};
  if (!/^https:\/\//i.test(c.domain || "") || !/^ptla_/i.test(c.apikey || "") || !Number(c.locationId)) {
    return { available: false, reason: "API panel belum dikonfigurasi" };
  }
  try {
    const headers = { Accept: "application/json", Authorization: `Bearer ${c.apikey}` };
    const nodes = [];
    for (let page = 1; page <= 20; page++) {
      const nodesRes = await axios.get(`${c.domain}/api/application/nodes?per_page=100&page=${page}`, { headers, timeout: 12000 });
      nodes.push(...(nodesRes.data.data || []).map(x => x.attributes).filter(n => Number(n.location_id) === Number(c.locationId)));
      if (page >= Number(nodesRes.data.meta?.pagination?.total_pages || 1)) break;
    }
    if (!nodes.length) return { available: false, reason: "Belum ada node pada location panel" };
    let free = 0;
    for (const node of nodes) {
      for (let page = 1; page <= 50; page++) {
        const res = await axios.get(`${c.domain}/api/application/nodes/${node.id}/allocations?per_page=100&page=${page}`, { headers, timeout: 12000 });
        free += (res.data.data || []).filter(x => x.attributes && x.attributes.assigned === false).length;
        if (free > 0) return { available: true, free };
        if (page >= Number(res.data.meta?.pagination?.total_pages || 1)) break;
      }
    }
    return { available: false, reason: "Semua allocation pada node sedang terpakai" };
  } catch (e) {
    return { available: false, reason: e.response?.data?.errors?.[0]?.detail || "Status stok panel tidak dapat diperiksa" };
  }
}
const orderPlans = [
  ...Array.from({length:10}, (_,i)=>({key:`ram${i+1}`, label:`RAM ${i+1} GB`, ram:(i+1)*1024, disk:(i+1)*1024, cpu:(i+1)*100, price:500})),
  {key:"unli",label:"Unlimited GB",ram:0,disk:0,cpu:0,price:1000},
  {key:"admin",label:"Admin Panel",admin:true,price:2000}
];
function ownerOnly(ctx) { return String(ctx.from.id) === String(config.ownerId); }
function loadPanelApi() {
  try { const d=JSON.parse(fs.readFileSync(path.join(__dirname,"database","panel_api.json"),"utf8")); if(d.domain) Object.assign(config.panel,d); } catch(_) {}
}
loadPanelApi();

bot.action("order_panel", async (ctx) => {
  if (!await requirePrivateChat(ctx,"order_panel")) return;
  await ctx.answerCbQuery().catch(()=>{});
  const stock = await checkOrderPanelStock();
  const rows = stock.available ? orderPlans.map(p=>[{text:`${p.label} • ${toRupiah(p.price)}`,callback_data:`orderpanel_pick_${p.key}`,style:"primary"}]) : [];
  rows.push([{text:"❌ CANCEL",callback_data:"back_home",style:"danger"}]);
  const details = [["Stok",stock.available ? `TERSEDIA • ${stock.free} allocation kosong` : "RESTOCK • belum tersedia"],["Keterangan",stock.available ? "Paket dapat dipesan sekarang" : stock.reason],["Paket RAM","1 GB sampai 10 GB • Rp500"],["Unlimited","Rp1.000"],["Admin Panel","Rp2.000"],["Pembayaran","QRIS • verifikasi manual admin"],["Pengiriman","Kredensial panel dikirim satu kali"]];
  return editMenuMessage(ctx, panelTable("PILIH RAM PANEL SESUAI KEBUTUHAN ANDA", details), {parse_mode:"HTML",reply_markup:{inline_keyboard:rows}});
});

bot.action(/^orderpanel_pick_(ram\d+|unli|admin)$/, async (ctx)=>{
  if (!await requirePrivateChat(ctx,"orderpanel_pick")) return;
  const plan=orderPlans.find(p=>p.key===ctx.match[1]); if(!plan) return ctx.answerCbQuery("Paket tidak ditemukan",{show_alert:true});
  const stock = await checkOrderPanelStock();
  if (!stock.available) { await ctx.answerCbQuery("RESTOCK: stok panel belum tersedia",{show_alert:true}).catch(()=>{}); return editMenuMessage(ctx,panelTable("📦 PANEL RESTOCK",[["Status","RESTOCK"],["Keterangan",stock.reason],["Informasi","Silakan cek kembali nanti"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"🔄 CEK STOK LAGI",callback_data:"order_panel"}],[{text:"KEMBALI",callback_data:"back_home"}]]}}); }
  await ctx.answerCbQuery().catch(()=>{});
  const id=`RP${Date.now()}${ctx.from.id}`;
  const db=readOrderPanelDB();
  db.orders[id]={id,userId:String(ctx.from.id),username:ctx.from.username||"",firstName:ctx.from.first_name||"",plan:plan.key,label:plan.label,price:plan.price,status:"choosing_payment",createdAt:new Date().toISOString()};
  saveOrderPanelDB(db);
  const db2=readOrderPanelDB(); db2.orders[id].trx=require("./lib/terms").newTrxRef(); saveOrderPanelDB(db2);
  return showOrderPanelTerms(ctx,id);
});

// ketentuan → pilih metode (sama seperti produk lain)
function opDraft(o){ return { trx:o.trx, itemName:`Panel ${o.label}`, nominal:o.price, productData:{type:"order_panel"} }; }
async function showOrderPanelTerms(ctx,id){
  const o=readOrderPanelDB().orders[id], T=require("./lib/terms"), U=require("./lib/ui15");
  const kb={inline_keyboard:[[U.btn("Setuju & Lanjut",`orderpanel_terms_${id}`,"success","done")],[U.btn("Batalkan",`orderpanel_cancel_${id}`,"danger","dilarang")]]};
  return showScreen(ctx,T.termsHtml(opDraft(o)),kb);
}
bot.action(/^orderpanel_terms_(.+)$/, async (ctx)=>{
  const id=ctx.match[1], o=readOrderPanelDB().orders[id];
  if(!o||o.userId!==String(ctx.from.id)||o.status!=="choosing_payment") return ctx.answerCbQuery("Pesanan tidak valid",{show_alert:true}).catch(()=>{});
  await ctx.answerCbQuery().catch(()=>{});
  const T=require("./lib/terms"), av=paymentAvail();
  if(!av.manual&&!av.auto) return showScreen(ctx,"<blockquote>❌ <b>Metode pembayaran belum tersedia.</b> Hubungi owner.</blockquote>",{inline_keyboard:[[require("./lib/ui15").btnHome()]]});
  if(av.manual&&!av.auto){ ctx.match=[null,id,"manual"]; return orderPanelMethodHandler(ctx); }
  if(av.auto&&!av.manual) return orderPanelAuto(ctx,id);
  const kb=T.methodKeyboard(av,`orderpanel_cancel_${id}`);
  kb.inline_keyboard.forEach(r=>r.forEach(b=>{ if(b.callback_data==="trx_pay_auto") b.callback_data=`orderpanel_auto_${id}`; if(b.callback_data==="trx_pay_manual") b.callback_data=`orderpanel_method_${id}_manual`; }));
  return showScreen(ctx,T.methodHtml(opDraft(o),av),kb);
});
bot.action(/^orderpanel_auto_(.+)$/, async (ctx)=>orderPanelAuto(ctx,ctx.match[1]));
async function orderPanelAuto(ctx,id){
  if (!await requirePrivateChat(ctx,"orderpanel_auto")) return;
  const db=readOrderPanelDB(), o=db.orders[id];
  if(!o||o.userId!==String(ctx.from.id)||o.status!=="choosing_payment") return ctx.answerCbQuery("Pesanan tidak valid",{show_alert:true}).catch(()=>{});
  await ctx.answerCbQuery().catch(()=>{});
  o.status="awaiting_payment"; o.method="auto"; o.methodLabel="QRIS OTOMATIS"; saveOrderPanelDB(db);
  await ctx.deleteMessage().catch(()=>{});
  const uid=ctx.from.id;
  const r=await startKipayCharge(ctx,{
    nominal:o.price, itemName:o.label, trx:o.trx, cancelData:`orderpanel_cancel_${id}`,
    stillValid:()=>{ const x=readOrderPanelDB().orders[id]; return x&&x.status==="awaiting_payment"; },
    onPaid:async(q)=>{
      const d2=readOrderPanelDB(), x=d2.orders[id];
      if(!x||x.status!=="awaiting_payment") return;
      x.status="awaiting_panel_name"; x.total=q.amount; x.paymentNotifiedAt=new Date().toISOString(); saveOrderPanelDB(d2);
      userState[uid]={step:"ORDER_PANEL_NAME",orderId:id};
      notifAdmin("bayar",[["User",`${x.firstName||"-"} (${uid})`],["Username",x.username?`@${x.username}`:"-"],["Item",`Panel ${x.label}`],["Harga",toRupiah(x.price)],["Metode","QRIS OTOMATIS"],["Ref",x.trx]]);
      await bot.telegram.sendMessage(uid,`<blockquote><b>✅ PEMBAYARAN DITERIMA OTOMATIS</b>\n\n📦 Paket: <b>${escHtml(x.label)}</b>\n🧾 Ref: <code>${escHtml(x.trx)}</code>\n\nSilakan kirim <b>nama panel</b> yang ingin digunakan (username panel). Setelah nama diterima, panel dibuat dan detail login dikirim otomatis.</blockquote>`,{parse_mode:"HTML"}).catch(()=>{});
    },
  });
  if(!r.ok){
    const d3=readOrderPanelDB(); if(d3.orders[id]){ d3.orders[id].status="choosing_payment"; saveOrderPanelDB(d3); }
    if(paymentAvail().manual){
      await safeReply(ctx,"<blockquote>⚠️ <b>QRIS otomatis sedang gangguan.</b> Dialihkan ke QRIS manual.</blockquote>",{parse_mode:"HTML"});
      ctx.match=[null,id,"manual"]; return orderPanelMethodHandler(ctx);
    }
    return safeReply(ctx,"<blockquote>❌ <b>QRIS otomatis gagal dibuat.</b> Coba lagi sebentar atau hubungi owner.</blockquote>",{parse_mode:"HTML"});
  }
}

async function orderPanelMethodHandler(ctx){
  if (!await requirePrivateChat(ctx,"orderpanel_method")) return;
  const id=ctx.match[1], method=ctx.match[2], db=readOrderPanelDB(), o=db.orders[id];
  if(!o || o.userId!==String(ctx.from.id) || o.status!=="choosing_payment") return ctx.answerCbQuery("Pesanan tidak valid",{show_alert:true});
  await ctx.answerCbQuery().catch(()=>{});
  let photo=null, caption="", total=o.price+1+Math.floor(Math.random()*99), paymentData=null;
  const methodNames={manual:"QRIS MANUAL"};
  if(method==="manual"){
    const manualPath=path.resolve(__dirname, config.manualQrisPhoto || "./assets/qris-ra-digital.jpg");
    if(!fs.existsSync(manualPath)) return ctx.reply("QRIS manual tidak ditemukan. Periksa file QRIS di assets.");
    photo={source:manualPath};
  } else { return ctx.reply("Metode pembayaran tidak tersedia."); }
  o.method=method; o.methodLabel=methodNames[method]; o.total=total; o.status="awaiting_payment";
  o.paymentId=paymentData?.idtransaksi || paymentData?.id || "";
  saveOrderPanelDB(db);
  userState[ctx.from.id]={step:"ORDER_PANEL_PROOF",orderId:id};
  try {
    const U=require("./lib/ui15"), imgHost=require("./lib/imgHost");
    const direct=String(config.manualQrisUrl||"").trim();
    const imgUrl=/^https?:\/\//i.test(direct)?direct:await imgHost.hostFile(manualPathOf());
    await ctx.deleteMessage().catch(()=>{});
    await sendQrisCard(ctx,{itemName:o.label,nominal:o.price,kode:total-o.price,total,imgUrl,mode:"manual",keyboard:{inline_keyboard:[[U.btn("Batalkan",`orderpanel_cancel_${id}`,"danger","dilarang")]]}});
  } catch(e) { console.error("Gagal mengirim tagihan order panel:",e.message); }
}
function manualPathOf(){ return path.resolve(__dirname, config.manualQrisPhoto || "./assets/qris-ra-digital.jpg"); }
bot.action(/^orderpanel_method_(.+)_(manual)$/, orderPanelMethodHandler);

bot.action(/^orderpanel_cancel_(.+)$/,async(ctx)=>{const db=readOrderPanelDB(),o=db.orders[ctx.match[1]];if(!o||o.userId!==String(ctx.from.id)||!(["awaiting_payment","choosing_payment"].includes(o.status)))return ctx.answerCbQuery("Pesanan yang sudah dikonfirmasi tidak dapat dibatalkan dari tombol ini",{show_alert:true});o.status="cancelled";saveOrderPanelDB(db);delete userState[ctx.from.id];await ctx.answerCbQuery("Pesanan dibatalkan").catch(()=>{});return editMenuMessage(ctx,panelTable("PESANAN DIBATALKAN",[["Status","Cancelled"],["Info","Silakan buat pesanan baru jika diperlukan"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"KEMBALI",callback_data:"order_panel"}]]}});});

// ═══════════ KONFIRMASI PEMBAYARAN (bukti transfer -> private admin) ═══════════
const escHtml = (v) => String(v ?? "-").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function wibStamp(ts) {
  return new Date(ts || Date.now()).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "") + " WIB";
}
// Teks menyatu di private admin: PEMBAYARAN CONFIRM + username, harga, id produk, tanggal
function paymentConfirmCaption({ username, harga, produkId, ts }) {
  return `<blockquote><b>🔔 PEMBAYARAN CONFIRM</b>\n\n` +
    `<b>👤 Username:</b> ${escHtml(username)}\n` +
    `<b>💰 Harga:</b> ${toRupiah(harga)}\n` +
    `<b>🆔 ID Produk:</b> <code>${escHtml(produkId)}</code>\n` +
    `<b>📅 Tanggal:</b> ${wibStamp(ts)}</blockquote>`;
}
function manualProductId(pd, itemName) {
  if (!pd) return String(itemName || "-");
  const t = String(pd.type || "PRODUK").toUpperCase();
  if (pd.type === "topup_saldo") return "TOPUP-SALDO";
  const id = pd.productId ?? pd.itemId ?? pd.gameId ?? pd.id;
  if (id != null && id !== "") return `${t}-${id}`;
  if (pd.index != null) return `${t}-${pd.index}`;
  if (pd.ram != null) return `${t}-${pd.ram === 0 ? "UNLI" : pd.ram / 1024 + "GB"}`;
  return t;
}
function autoServerName(o) {
  let base = String(o.username || o.firstName || "rara").replace(/[^A-Za-z0-9]/g, "").slice(0, 14);
  if (base.length < 3) base = ("rara" + base).slice(0, 14);
  return base + Math.floor(100 + Math.random() * 900);
}

bot.action(/^orderpanel_paid_(.+)$/, async (ctx) => {
  const id = ctx.match[1], db = readOrderPanelDB(), o = db.orders[id];
  if (!o || o.userId !== String(ctx.from.id) || o.status !== "awaiting_payment") return ctx.answerCbQuery("Pesanan tidak valid", { show_alert: true });
  if (!o.proofPhotoId) return ctx.answerCbQuery("Kirim foto bukti transfer dulu, baru tekan SUDAH TRANSFER", { show_alert: true });
  const uname = o.username ? `@${o.username}` : (o.firstName || "-");
  try {
    await bot.telegram.sendPhoto(config.ownerId, o.proofPhotoId, {
      caption: paymentConfirmCaption({ username: uname, harga: o.total || o.price, produkId: `PANEL-${String(o.plan).toUpperCase()}`, ts: Date.now() }),
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[
        { text: "✅ Terima & Kirim Produk", callback_data: `orderpanel_approve_${id}`, style: "success" },
        { text: "❌ Batalkan Transferan", callback_data: `orderpanel_reject_${id}`, style: "danger" },
      ]] },
    });
  } catch (e) {
    console.error("[ERROR] Kirim bukti ke admin gagal:", e.message);
    return ctx.answerCbQuery("Gagal mengirim bukti ke admin, coba lagi", { show_alert: true });
  }
  o.status = "waiting_admin"; o.paymentNotifiedAt = new Date().toISOString(); saveOrderPanelDB(db); delete userState[ctx.from.id];
  await ctx.answerCbQuery("Bukti transfer dikirim ke admin").catch(() => {});
  await editMenuMessage(ctx, panelTable("PEMBAYARAN MENUNGGU VERIFIKASI", [["Paket", o.label], ["Total", toRupiah(o.total || o.price)], ["Status", "Bukti transfer sudah dikirim ke admin"], ["Berikutnya", "Panel dikirim otomatis setelah admin menerima pembayaran"]]), { parse_mode: "HTML" });
});

// Buat panel (tipe BOT) -> kirim 1 pesan ke pembeli -> kartu transaksi ke channel testimoni
async function deliverOrderPanel(id, name) {
  const db = readOrderPanelDB(), o = db.orders[id];
  const fail = (reason) => { o.status = "creation_failed"; o.createError = String(reason || "Gagal").slice(0, 300); saveOrderPanelDB(db); return { ok: false, reason: o.createError }; };
  const c = config.panel || {};
  if (!/^https:\/\//i.test(c.domain || "") || !/^ptla_/i.test(c.apikey || "") || !(Number(c.locationId) > 0)) return fail("API panel belum diatur lengkap (domain, PLTA, location)");
  const stock = await checkOrderPanelStock();
  if (!stock.available) return fail(stock.reason);
  const plan = orderPlans.find((p) => p.key === o.plan);
  const ram = plan.admin ? 1024 * 1024 : (plan.ram || 1024 * 1024), disk = plan.admin ? 1024 * 1024 : (plan.disk || 1024 * 1024), cpu = plan.admin ? 0 : (plan.cpu || 0);
  const created = plan.admin ? await createAdminAccount(name) : await createPanelAccount(name, ram, disk, cpu);
  if (!created.success) return fail(created.msg);
  o.status = "delivered"; o.deliveredAt = new Date().toISOString(); o.serverName = name; db.delivered[o.id] = true; saveOrderPanelDB(db);
  return { ok: true, data: created.data };
}

// Setelah panel BERHASIL dikirim ke pembeli -> channel testimoni (@ispanzxiorzy):
//   1. kartu PINK "PANEL BERHASIL DIKIRIM" + tabel detail di bawahnya (tanpa password/login)
//   2. kartu PINK "TRANSAKSI BERHASIL"
// Tidak pernah melempar error.
async function postPanelDeliveredToTestimoni(o, panelName) {
  try {
    const who = o.username ? `@${o.username}` : (o.firstName || o.userId);
    const targets = testimoniTargets();
    if (targets.length) {
      const res = await require("./lib/restokCard").postRestokToChannel(bot, targets, {
        kind: "panel", botName: config.botName,
        rows: [
          ["Pembeli", String(who)],
          ["Paket", o.label],
          ["Jenis", o.plan === "admin" ? "Admin Panel Pterodactyl" : "Panel Pterodactyl"],
          ["Nama Panel", panelName || o.serverName || "-"],
          ["Harga", toRupiah(o.price)],
          ["Status", "Panel berhasil dikirim"],
        ],
      }, config.ownerId);
      if (res.ok) console.log("[SUCCESS] Kartu panel terkirim ke channel " + res.channel);
      else notifyOwnerChannelFail(res.error);
    }
    const full = o.firstName || o.userId;
    const testi = await sendTestimoniKeChannel(full, o.userId, `Panel ${o.label}`, o.price, who, [{ label: "Paket", value: o.label }, { label: "Jenis", value: "Panel Pterodactyl" }], { type: "panel", qty: 1, __trx: o.trx, __method: o.method === "auto" ? "otomatis" : "manual", __kode: Math.max(0, Number(o.total || 0) - Number(o.price || 0)), __total: Number(o.total || 0) });
    await updateTestimoniSelesai(testi, full, o.userId, `Panel ${o.label}`, o.price);
  } catch (e) { console.error("[ERROR] Kartu panel/transaksi ke testimoni:", e.message); }
}
async function finishOrderPanel(ctx, id, fresh) {
  const db0 = readOrderPanelDB(), o0 = db0.orders[id];
  if (fresh || !o0.serverName) { o0.serverName = autoServerName(o0); saveOrderPanelDB(db0); }
  const name = o0.serverName;
  const r = await deliverOrderPanel(id, name);
  const o = readOrderPanelDB().orders[id];
  const editOwner = (txt, kb) => ctx.editMessageCaption(txt, { parse_mode: "HTML", ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) }).catch(() => {});
  const who = o.username ? `@${o.username}` : (o.firstName || o.userId);
  if (!r.ok) {
    await editOwner(`<blockquote><b>⚠️ PEMBAYARAN DITERIMA, PANEL GAGAL DIBUAT</b>\n\n<b>👤 Username:</b> ${escHtml(who)}\n<b>📦 Paket:</b> ${escHtml(o.label)}\n<b>❗ Alasan:</b> ${escHtml(r.reason)}</blockquote>`, [[{ text: "🔁 Coba Buat Lagi", callback_data: `orderpanel_retry_${id}`, style: "primary" }]]);
    await bot.telegram.sendMessage(o.userId, panelTable("PEMBAYARAN DITERIMA", [["Paket", o.label], ["Status", "Pembayaran diterima, panel sedang diproses admin"], ["Info", "Admin akan menyelesaikan pesananmu sebentar lagi"]]), { parse_mode: "HTML" }).catch(() => {});
    return;
  }
  const d = r.data;
  // pembeli hanya menerima 1 teks
  await bot.telegram.sendMessage(o.userId, panelTable("✅ PEMBAYARAN TELAH BERHASIL", [["Paket", o.label], ["Nama Server", name], ["Login", d.login], ["Username", d.username], ["Password", d.password], ["Catatan", "📝 Simpan panel sebaik mungkin. Data panel dikirim 1x dan tidak dapat diminta ulang."], ["Ketentuan", "No refund • No garansi resmi"]]), { parse_mode: "HTML", disable_web_page_preview: true }).catch((e) => console.error("[ERROR] Kirim panel ke pembeli:", e.message));
  await editOwner(`<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n<b>👤 Username:</b> ${escHtml(who)}\n<b>📦 Paket:</b> ${escHtml(o.label)}\n<b>💰 Harga:</b> ${toRupiah(o.price)}\n<b>Status:</b> Panel dibuat & dikirim ke pembeli</blockquote>`);
  // kartu panel + kartu transaksi berhasil -> CHANNEL TESTIMONI (bukan channel notif)
  await postPanelDeliveredToTestimoni(o, name);
}

bot.action(/^orderpanel_approve_(.+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true });
  const id = ctx.match[1], db = readOrderPanelDB(), o = db.orders[id];
  if (!o || o.status !== "waiting_admin") return ctx.answerCbQuery("Status pesanan berubah", { show_alert: true });
  o.status = "awaiting_panel_name"; saveOrderPanelDB(db);
  userState[o.userId] = { step: "ORDER_PANEL_NAME", orderId: id };
  await ctx.answerCbQuery("Pembayaran diterima").catch(() => {});
  await ctx.telegram.sendMessage(o.userId, `<blockquote><b>✅ PEMBAYARAN DIKONFIRMASI</b>\n\n📦 Paket: <b>${escHtml(o.label)}</b>\n\nSilakan kirim <b>nama panel</b> yang ingin digunakan (username panel). Setelah nama diterima, panel akan dibuat dan detail login dikirim otomatis.</blockquote>`, { parse_mode: "HTML" }).catch(()=>{});
  return ctx.editMessageCaption(`<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n<b>👤 Username:</b> ${escHtml(o.username ? "@"+o.username : o.firstName)}\n<b>📦 Paket:</b> ${escHtml(o.label)}\n<b>Status:</b> Menunggu nama panel dari pembeli</blockquote>`, { parse_mode: "HTML" }).catch(()=>{});
});
bot.action(/^orderpanel_retry_(.+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true });
  const id = ctx.match[1], db = readOrderPanelDB(), o = db.orders[id];
  if (!o || o.status !== "creation_failed") return ctx.answerCbQuery("Status pesanan berubah", { show_alert: true });
  o.status = "awaiting_panel_name"; saveOrderPanelDB(db);
  userState[o.userId] = { step: "ORDER_PANEL_NAME", orderId: id };
  await ctx.answerCbQuery("Menunggu nama panel").catch(() => {});
  await bot.telegram.sendMessage(o.userId, `<blockquote><b>Silakan kirim nama panel</b> untuk melanjutkan pembuatan paket ${escHtml(o.label)}.</blockquote>`, {parse_mode:"HTML"}).catch(()=>{});
  return ctx.editMessageCaption(`<blockquote><b>MENUNGGU NAMA PANEL</b>\n\n<b>📦 Paket:</b> ${escHtml(o.label)}</blockquote>`, {parse_mode:"HTML"}).catch(()=>{});
});
bot.action(/^orderpanel_reject_(.+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true });
  const id = ctx.match[1], db = readOrderPanelDB(), o = db.orders[id];
  if (!o || o.status !== "waiting_admin") return ctx.answerCbQuery("Status pesanan berubah", { show_alert: true });
  o.status = "rejected"; saveOrderPanelDB(db);
  await bot.telegram.sendMessage(o.userId, panelTable("TRANSFERAN DIBATALKAN", [["Order", o.id], ["Status", "Dibatalkan admin / transferan belum ditemukan"], ["Tindakan", "Hubungi owner jika pembayaran sudah dilakukan"]]), { parse_mode: "HTML" }).catch(() => {});
  await ctx.answerCbQuery("Transferan dibatalkan").catch(() => {});
  return ctx.editMessageCaption(`<blockquote><b>❌ TRANSFERAN DIBATALKAN</b>\n\n<b>📦 Paket:</b> ${escHtml(o.label)}\n<b>Order:</b> ${escHtml(o.id)}</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
});

// Add API Key Panel: domain → PLTA → PLTC; validasi API dan auto-discovery nest/egg/location.
bot.action("owner_panel_api",async(ctx)=>{if(!ownerOnly(ctx))return;await ctx.answerCbQuery().catch(()=>{});userState[ctx.from.id]={step:"PANEL_API_DOMAIN"};return editMenuMessage(ctx,panelTable("ADD API KEY PANEL",[["Tahap 1","Kirim domain panel aktif (https://...)"],["Tahap 2","Kirim PLTA"],["Tahap 3","Kirim PLTC"],["Keamanan","Data disimpan di database/panel_api.json"],["Cancel","Tombol Cancel tersedia di setiap tahap"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel",style:"danger"}]]}});});
bot.action("panel_api_cancel",async(ctx)=>{if(!ownerOnly(ctx))return;delete userState[ctx.from.id];await ctx.answerCbQuery("Pengaturan dibatalkan").catch(()=>{});return editMenuMessage(ctx,panelTable("ADD API KEY DIBATALKAN",[["Status","Tidak ada perubahan yang disimpan"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"KEMBALI",callback_data:"owner_layanan"}]]}});});

bot.action("live_chats",async(ctx)=>{if(!await requirePrivateChat(ctx,"live_chats"))return;await ctx.answerCbQuery().catch(()=>{});liveChatState[ctx.from.id]={step:"WAITING_MESSAGE"};return editMenuMessage(ctx,panelTable("💬 LIVE CHATS",[["Fungsi","Kirim pesan langsung kepada owner"],["Cara","Ketik pertanyaan atau pesanmu"],["Balasan","Owner dapat membalas melalui bot"],["Cancel","Ketik /batal untuk membatalkan"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"back_home",style:"danger"}]]}});});

// Percakapan input API dan nama server untuk pesanan yang sudah dibayar.
bot.on("text",async(ctx,next)=>{
 const id=String(ctx.from.id),st=userState[id]; if(!st)return next();
 const val=String(ctx.message.text||"").trim(); if(val.startsWith("/"))return next();
 if(st.step==="ORDER_PANEL_NAME"){
   const odb=readOrderPanelDB(), ord=odb.orders[st.orderId];
   if(!ord || ord.userId!==id || ord.status!=="awaiting_panel_name"){delete userState[id];return safeReply(ctx,"Pesanan panel tidak ditemukan.",{parse_mode:"HTML"});}
   if(!/^[A-Za-z0-9_-]{3,20}$/.test(val)) return safeReply(ctx,"Nama panel harus 3-20 karakter, hanya huruf, angka, _ atau - . Silakan kirim ulang.",{parse_mode:"HTML"});
   ord.serverName=val;ord.status="creating";saveOrderPanelDB(odb);delete userState[id];
   const result=await deliverOrderPanel(ord.id,val);
   const freshDb=readOrderPanelDB(), latest=freshDb.orders[ord.id];
   if(!result.ok){latest.status="creation_failed";latest.createError=result.reason;saveOrderPanelDB(freshDb);return safeReply(ctx,panelTable("PANEL GAGAL DIBUAT",[["Alasan",result.reason],["Info","Admin akan menindaklanjuti pesanan ini"]]),{parse_mode:"HTML"});}
   const d=result.data;
   await safeReply(ctx,panelTable("✅ PEMBAYARAN TELAH BERHASIL",[["Paket",latest.label],["Nama Panel",val],["Login",d.login],["Username",d.username],["Password",d.password],["Catatan","Simpan data login ini dengan baik."],["Ketentuan","No refund • No garansi resmi"]]),{parse_mode:"HTML"});
   await bot.telegram.sendMessage(config.ownerId,panelTable("ORDER PANEL SELESAI",[["Pembeli",latest.username?("@"+latest.username):latest.firstName],["Paket",latest.label],["Nama Panel",val],["Status","Panel berhasil dibuat dan dikirim"]]),{parse_mode:"HTML"}).catch(()=>{});
   await postPanelDeliveredToTestimoni(latest,val);
   return;
  }
  if(st.step==="PANEL_API_DOMAIN"||st.step==="PANEL_API_PLTA"||st.step==="PANEL_API_PLTC"){
  if(!ownerOnly(ctx))return;
  if(st.step==="PANEL_API_DOMAIN"){
   if(!/^https:\/\//i.test(val))return safeReply(ctx,panelTable("DOMAIN TIDAK VALID",[["Format","Gunakan https://domain-panel"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel"}]]}});
   st.domain=val.replace(/\/+$/,'');st.step="PANEL_API_PLTA";return safeReply(ctx,panelTable("ADD API KEY PANEL",[["Tahap 2","Kirim Application API Key (PLTA)"],["Domain",st.domain]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel"}]]}});
  }
  if(st.step==="PANEL_API_PLTA"){
   if(!/^ptla_[A-Za-z0-9]+/.test(val))return safeReply(ctx,panelTable("PLTA TIDAK VALID",[["Format","Application API Key harus diawali ptla_"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel"}]]}});
   st.apikey=val;st.step="PANEL_API_PLTC";return safeReply(ctx,panelTable("ADD API KEY PANEL",[["Tahap 3","Kirim Client API Key (PLTC)"],["Domain","Tersimpan sementara"],["PLTA","Diterima"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel"}]]}});
  }
  if(st.step==="PANEL_API_PLTC"){
   if(!/^ptlc_[A-Za-z0-9]+/.test(val))return safeReply(ctx,panelTable("PLTC TIDAK VALID",[["Format","Client API Key harus diawali ptlc_"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel"}]]}});
   const headers={Authorization:`Bearer ${st.apikey}`,Accept:"application/json"};
   try{
    const locations=await axios.get(`${st.domain}/api/application/locations`,{headers});
    const best=await discoverBotEgg(st.domain,st.apikey);if(!best)throw new Error("Egg BOT (Node.js) tidak ditemukan di panel");
    const nest=best.nest,egg=best.egg;_botEggChecked=false;
    const loc=locations.data.data?.[0]?.attributes;if(!loc)throw new Error("Location tidak ditemukan");
    const save={domain:st.domain,apikey:st.apikey,clientKey:val,nestId:nest.id,eggId:egg.id,locationId:loc.id,startup:egg.startup||"npm start",image:egg.docker_image||"ghcr.io/parkervcp/yolks:nodejs_24"};
    fs.writeFileSync(path.join(__dirname,"database","panel_api.json"),JSON.stringify(save,null,2));Object.assign(config.panel,save);delete userState[id];
    return safeReply(ctx,panelTable("API PANEL BERHASIL DISIMPAN",[["Domain",save.domain],["Nest",`${nest.name} (#${nest.id})`],["Egg",`${egg.name} (#${egg.id})`],["Location",`${loc.short||loc.long} (#${loc.id})`],["PLTC","Tersimpan"],["Status","Validasi API berhasil"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"KEMBALI KE OWNER",callback_data:"menu_owner"}]]}});
   }catch(e){return safeReply(ctx,panelTable("VALIDASI PANEL GAGAL",[["Alasan",e.response?.data?.errors?.[0]?.detail||e.message],["Tindakan","Periksa domain, PLTA, PLTC, dan akses Application API"]]),{parse_mode:"HTML",reply_markup:{inline_keyboard:[[{text:"❌ CANCEL",callback_data:"panel_api_cancel"}]]}});}
  }
 }
 if(st.step==="ORDER_PANEL_PROOF") return next();
 return next();
});


const { sendRichStart, buildFallbackWelcome, buildStartKeyboard } = require("./lib/richStart");

async function sendStartMenu(ctx) {
  const stats = startStats(ctx)

  const isNewStartUser = checkAndAddUser(ctx.from)
  // notif /start (user lama) -> channel (user baru sudah dikirim oleh checkAndAddUser). Bisa dimatikan di Setting Owner.
  if (!isNewStartUser) notifyOwnerStart(ctx.from)

  let richSent = false
  try { richSent = await sendRichStart(ctx, stats) } catch (e) { richSent = false }

  if (!richSent) {
    const welcomeText = buildFallbackWelcome(stats)
    const menuKeyboard = buildStartKeyboard(stats.isOwner, stats.restok)
    try {
      const photoId = require("./lib/startMedia").getStartPhotoId()
      if (photoId) await ctx.replyWithPhoto(photoId, { caption: welcomeText, parse_mode: "HTML", reply_markup: menuKeyboard })
      else await safeReply(ctx, welcomeText, { parse_mode: "HTML", reply_markup: menuKeyboard })
    } catch (e) {
      await safeReply(ctx, welcomeText, { parse_mode: "HTML", reply_markup: menuKeyboard })
    }
  }

  // Lagu /start (opsional, hanya kalau owner memasangnya)
  let aid = null
  try { aid = require("./lib/startMedia").getStartAudioId() } catch (e) {}
  if (aid) { try { await ctx.replyWithAudio(aid, { caption: config.startAudioCaption || "", parse_mode: "HTML" }) } catch (e) {} }
}
bot.start(sendStartMenu)

// Warna tombol bergilir seperti menu /start utama: hijau, biru, merah.
function startStyleCycle() {
  const cycle = ["success", "primary", "danger"];
  let i = (globalThis.__raraMenuColorRound = ((globalThis.__raraMenuColorRound || 0) + 1)) % cycle.length;
  return () => cycle[i++ % cycle.length];
}

async function showScriptMenu(ctx) {
  const db = readDb();
  const nextStyle = startStyleCycle();
  const backRow = [{ text: "🔙 𝗞𝗘𝗠𝗕𝗔𝗟𝗜", callback_data: "back_home", style: "danger" }];
  if ((db.scripts || []).length === 0) {
    return editMenuMessage(ctx, "<blockquote>🚫 <b>𝗦𝗰𝗿𝗶𝗽𝘁 𝗕𝗲𝗹𝘂𝗺 𝗗𝗶𝘀𝗲𝗱𝗶𝗮𝗸𝗮𝗻 𝗢𝘄𝗻𝗲𝗿 𝗙𝗼𝗿𝗲𝘃𝗲𝗿</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶.</blockquote>", {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [backRow] }
    });
  }
  // Satu script = satu tombol sendiri (nama + harga), warnanya bergilir seperti menu /start.
  const buttons = db.scripts.map((item, index) => [
    { text: `📁 ${boldSans(item.nama)} • ${toRupiah(item.harga)}`, callback_data: `buy_sc_${index}`, style: nextStyle() }
  ]);
  buttons.push(backRow);
  return editMenuMessage(ctx, "<blockquote><b>🛒 𝗢𝗥𝗗𝗘𝗥 𝗦𝗖𝗥𝗜𝗣𝗧</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗣𝗶𝗹𝗶𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗲𝗹𝗶:</blockquote>", {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: buttons }
  });
}

bot.action("menu_scripts", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'menu_scripts')) return;
  await showScriptMenu(ctx);
})

bot.action("menu_apps", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'menu_apps')) return;
  
  const db = readDb();
  if ((db.apps || []).length === 0) {
    await editMenuMessage(ctx, "🚫 <b>𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗬𝗮𝗻𝗴 𝗗𝗶𝗷𝘂𝗮𝗹 𝗢𝗹𝗲𝗵 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    });
    return;
  }
  
  const buttons = db.apps.map((app, i) => {
    const stock = (app.accounts || []).length;
    return [{ text: `${app.nama} (${stock} stok) - ${toRupiah(app.harga)}`, callback_data: `buy_app_${i}`, style: "primary" }];
  });
  
  buttons.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);
  
  await editMenuMessage(ctx, "<b>📱 𝗗𝗮𝗳𝘁𝗮𝗿 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 :</b>", {
    reply_markup: { inline_keyboard: buttons }
  });
})

// ========== MENU GAMES ==========
bot.action("menu_games", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'menu_games')) return;
  
  const gamesDB = readGamesDB();
  if (gamesDB.length === 0) {
    await editMenuMessage(ctx, "🚫 <b>𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗔𝗸𝘂𝗻 𝗚𝗮𝗺𝗲 𝗬𝗮𝗻𝗴 𝗗𝗶𝗷𝘂𝗮𝗹 𝗢𝗹𝗲𝗵 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    });
    return;
  }
  
  const freeFireGames = gamesDB.filter(game => game.gameType === "freefire");
  const mlGames = gamesDB.filter(game => game.gameType === "mobilelegends");
  const robloxGames = gamesDB.filter(game => game.gameType === "roblox");
  
  let caption = `<b>🎮 𝗗𝗔𝗙𝗧𝗔𝗥 𝗔𝗞𝗨𝗡 𝗚𝗔𝗠𝗘</b>\n\n`;
  
  if (freeFireGames.length > 0) {
    caption += `<b>🔫 FREE FIRE (${freeFireGames.length})</b>\n`;
    freeFireGames.forEach((game, i) => {
      caption += `${i+1}. ${game.name} - ${toRupiah(game.price)}\n`;
    });
    caption += `\n`;
  }
  
  if (mlGames.length > 0) {
    caption += `<b>⚔️ MOBILE LEGENDS (${mlGames.length})</b>\n`;
    mlGames.forEach((game, i) => {
      caption += `${i+1}. ${game.name} - ${toRupiah(game.price)}\n`;
    });
    caption += `\n`;
  }
  
  if (robloxGames.length > 0) {
    caption += `<b>🧱 ROBLOX (${robloxGames.length})</b>\n`;
    robloxGames.forEach((game, i) => {
      caption += `${i+1}. ${game.name} - ${toRupiah(game.price)}\n`;
    });
    caption += `\n`;
  }
  
  const buttons = [
    [{ text: "🔫 FREE FIRE", callback_data: "game_category_freefire", style: "primary" }],
    [{ text: "⚔️ MOBILE LEGENDS", callback_data: "game_category_mobilelegends", style: "primary" }],
    [{ text: "🧱 ROBLOX", callback_data: "game_category_roblox", style: "primary" }],
    [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "shop_menu", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
  ];
  
  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: buttons }
  });
})

bot.action(/game_category_(freefire|mobilelegends|roblox)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'game_category')) return;
  
  const gameType = ctx.match[1];
  const gamesDB = readGamesDB();
  const filteredGames = gamesDB.filter(game => game.gameType === gameType);
  
  if (filteredGames.length === 0) {
    await editMenuMessage(ctx, `🚫 <b>𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗔𝗸𝘂𝗻 ${gameType.toUpperCase()} 𝗬𝗮𝗻𝗴 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮.</b>`, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_games", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    });
    return;
  }
  
  let caption = `<b>🎮 ${gameType.toUpperCase()} ACCOUNTS</b>\n\n`;
  
  filteredGames.forEach((game, i) => {
    const stock = game.accounts ? game.accounts.length : 0;
    caption += `<b>${i+1}. ${game.name}</b>\n`;
    caption += `├💰 Harga: ${toRupiah(game.price)}\n`;
    caption += `├📦 Stok: ${stock}\n`;
    caption += `└📝 Deskripsi: ${game.description || '-'}\n\n`;
  });
  
  const buttons = filteredGames.map((game, i) => {
    return [{ text: `${i+1}. ${game.name} - ${toRupiah(game.price)}`, callback_data: `buy_game_${game.id}`, style: "primary" }];
  });
  
  buttons.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_games", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);
  
  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: buttons }
  });
})

bot.action(/buy_game_(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_game')) return;
  
  const gameId = ctx.match[1];
  const gamesDB = readGamesDB();
  const game = gamesDB.find(g => g.id === gameId);
  
  if (!game) {
    await ctx.answerCbQuery("❌ Game tidak ditemukan!", { show_alert: true });
    return;
  }
  
  const stock = game.accounts ? game.accounts.length : 0;
  if (stock <= 0) {
    await ctx.answerCbQuery("❌ Stok habis!", { show_alert: true });
    return;
  }
  
  userState[ctx.from.id] = {
    step: "PURCHASE_GAME",
    gameId: gameId,
    qty: 1,
    message: null
  };
  
  const total = game.price * 1;
  const caption = `<b>🎮 ORDER AKUN GAME</b>\n\n` +
    `<b>Game:</b> ${game.name}\n` +
    `<b>Tipe:</b> ${game.gameType.toUpperCase()}\n` +
    `<b>Deskripsi:</b> ${game.description || '-'}\n` +
    `<b>Stok Tersedia:</b> ${stock}\n\n` +
    `<b>Harga Satuan:</b> ${toRupiah(game.price)}\n` +
    `<b>Jumlah:</b> 1\n` +
    `<b>Total Harga:</b> ${toRupiah(total)}\n\n` +
    `<i>Silakan pilih jumlah yang ingin dibeli:</i>`;
  
  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [ 
          { text: "➖", callback_data: `game_qty_minus_${gameId}`, style: "primary" }, 
          { text: "1", callback_data: `game_qty_show_${gameId}`, style: "primary" }, 
          { text: "➕", callback_data: `game_qty_plus_${gameId}`, style: "primary" } 
        ],
        [ { text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `game_buy_now_${gameId}`, style: "primary" } ],
        [ { text: "🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: `game_category_${game.gameType}`, style: "primary" } ]
      ]
    }
  };
  
  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    ...keyboard
  });
  
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/game_qty_minus_(.+)/, async (ctx) => {
  const uid = ctx.from.id;
  const gameId = ctx.match[1];
  
  if (!userState[uid] || userState[uid].step !== "PURCHASE_GAME" || userState[uid].gameId !== gameId) {
    userState[uid] = { step: "PURCHASE_GAME", gameId: gameId, qty: 1, message: null };
  }
  
  const gamesDB = readGamesDB();
  const game = gamesDB.find(g => g.id === gameId);
  if (!game) {
    ctx.answerCbQuery("🚫 Game tidak ditemukan!");
    return;
  }
  
  userState[uid].qty = Math.max(1, (userState[uid].qty || 1) - 1);
  const qty = userState[uid].qty;
  const stock = game.accounts ? game.accounts.length : 0;
  
  if (qty > stock) userState[uid].qty = stock;
  const total = game.price * userState[uid].qty;
  
  const caption = `<b>🎮 ORDER AKUN GAME</b>\n\n` +
    `<b>Game:</b> ${game.name}\n` +
    `<b>Tipe:</b> ${game.gameType.toUpperCase()}\n` +
    `<b>Deskripsi:</b> ${game.description || '-'}\n` +
    `<b>Stok Tersedia:</b> ${stock}\n\n` +
    `<b>Harga Satuan:</b> ${toRupiah(game.price)}\n` +
    `<b>Jumlah:</b> ${userState[uid].qty}\n` +
    `<b>Total Harga:</b> ${toRupiah(total)}\n\n` +
    `<i>Silakan pilih jumlah yang ingin dibeli:</i>`;
  
  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [ 
          { text: "➖", callback_data: `game_qty_minus_${gameId}`, style: "primary" }, 
          { text: `${userState[uid].qty}`, callback_data: `game_qty_show_${gameId}`, style: "primary" }, 
          { text: "➕", callback_data: `game_qty_plus_${gameId}`, style: "primary" } 
        ],
        [ { text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `game_buy_now_${gameId}`, style: "primary" } ],
        [ { text: "🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: `game_category_${game.gameType}`, style: "primary" } ]
      ]
    }
  };
  
  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    ...keyboard
  });
  
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/game_qty_plus_(.+)/, async (ctx) => {
  const uid = ctx.from.id;
  const gameId = ctx.match[1];
  
  if (!userState[uid] || userState[uid].step !== "PURCHASE_GAME" || userState[uid].gameId !== gameId) {
    userState[uid] = { step: "PURCHASE_GAME", gameId: gameId, qty: 1, message: null };
  }
  
  const gamesDB = readGamesDB();
  const game = gamesDB.find(g => g.id === gameId);
  if (!game) {
    ctx.answerCbQuery("🚫 Game tidak ditemukan!");
    return;
  }
  
  const stock = game.accounts ? game.accounts.length : 0;
  userState[uid].qty = (userState[uid].qty || 1) + 1;
  if (userState[uid].qty > stock) userState[uid].qty = stock;
  
  const total = game.price * userState[uid].qty;
  
  const caption = `<b>🎮 ORDER AKUN GAME</b>\n\n` +
    `<b>Game:</b> ${game.name}\n` +
    `<b>Tipe:</b> ${game.gameType.toUpperCase()}\n` +
    `<b>Deskripsi:</b> ${game.description || '-'}\n` +
    `<b>Stok Tersedia:</b> ${stock}\n\n` +
    `<b>Harga Satuan:</b> ${toRupiah(game.price)}\n` +
    `<b>Jumlah:</b> ${userState[uid].qty}\n` +
    `<b>Total Harga:</b> ${toRupiah(total)}\n\n` +
    `<i>Silakan pilih jumlah yang ingin dibeli:</i>`;
  
  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [ 
          { text: "➖", callback_data: `game_qty_minus_${gameId}`, style: "primary" }, 
          { text: `${userState[uid].qty}`, callback_data: `game_qty_show_${gameId}`, style: "primary" }, 
          { text: "➕", callback_data: `game_qty_plus_${gameId}`, style: "primary" } 
        ],
        [ { text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `game_buy_now_${gameId}`, style: "primary" } ],
        [ { text: "🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: `game_category_${game.gameType}`, style: "primary" } ]
      ]
    }
  };
  
  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    ...keyboard
  });
  
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/game_buy_now_(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'game_buy_now')) return;
  
  const uid = ctx.from.id;
  const gameId = ctx.match[1];
  const gamesDB = readGamesDB();
  const game = gamesDB.find(g => g.id === gameId);
  
  if (!game) {
    ctx.answerCbQuery("🚫 Game tidak ditemukan!");
    return;
  }
  
  const st = userState[uid];
  if (!st || st.step !== "PURCHASE_GAME" || st.gameId !== gameId) {
    userState[uid] = { step: "PURCHASE_GAME", gameId: gameId, qty: 1, message: null };
  }
  
  const qty = Math.max(1, userState[uid].qty || 1);
  const stock = game.accounts ? game.accounts.length : 0;
  
  if (qty > stock) {
    ctx.answerCbQuery("🚫 Jumlah melebihi stok!");
    return;
  }
  
  const total = game.price * qty;
  
  await handlePayment(ctx, total, `Akun ${game.name} (${game.gameType}) x${qty}`, {
    type: "game",
    gameId: gameId,
    qty: qty,
    total: total
  });
  
  ctx.answerCbQuery().catch(()=>{});
})
// ========== END MENU GAMES ==========

bot.action("menu_panel", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'menu_panel')) return;
  
  const db = readDb();
  if (!db.isPanelOpen) {
    await editMenuMessage(ctx, "<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    });
    return;
  }

  userState[ctx.from.id] = { step: "WAITING_USERNAME_PANEL" };

  await editMenuMessage(ctx,
    "<b>🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗨𝘀𝗲𝗿𝗻𝗮𝗺𝗲 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗲𝗹𝗶 𝗗𝗲𝗻𝗴𝗮𝗻 𝗠𝗶𝗻𝗶𝗺𝗮𝗹 𝟱-𝟴 𝗛𝘂𝗿𝘂𝗳.</b>\n",
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗺𝗯𝗲𝗹𝗶 𝗣𝗮𝗻𝗲𝗹", callback_data: "back_home", style: "primary" }]
        ]
      }
    }
  );
})

bot.action("menu_panel_legal", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'menu_panel_legal')) return;
  
  const db = readDb();
  if (!db.isPanelLegalOpen) {
    await editMenuMessage(ctx, "<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    });
    return;
  }

  userState[ctx.from.id] = { step: "WAITING_USERNAME_PANEL_LEGAL" };

  await editMenuMessage(ctx,
    "<b>🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗨𝘀𝗲𝗿𝗻𝗮𝗺𝗲 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗲𝗹𝗶 𝗗𝗲𝗻𝗴𝗮𝗻 𝗠𝗶𝗻𝗶𝗺𝗮𝗹 𝟱-𝟴 𝗛𝘂𝗿𝘂𝗳.</b>\n",
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗺𝗯𝗲𝗹𝗶 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹", callback_data: "back_home", style: "primary" }]
        ]
      }
    }
  );
})

function boldSans(str) {
  return Array.from(String(str ?? "")).map((ch) => {
    const c = ch.codePointAt(0);
    if (c >= 65 && c <= 90) return String.fromCodePoint(0x1D5D4 + c - 65);
    if (c >= 97 && c <= 122) return String.fromCodePoint(0x1D5EE + c - 97);
    if (c >= 48 && c <= 57) return String.fromCodePoint(0x1D7EC + c - 48);
    return ch;
  }).join("");
}

bot.action("shop_menu", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'shop_menu')) return;
  await showScriptMenu(ctx);
})

bot.action("menu_tools", async (ctx) => {
  await editMenuMessage(ctx, 
    `<blockquote><b>╭━━━✧「 𝗧𝗢𝗢𝗟𝗦 𝗠𝗘𝗡𝗨 」✧━━━❍</b>
<b>┃ 🎬 𝗬𝗼𝘂𝘁𝘂𝗯𝗲 𝗠𝗲𝗻𝘂</b>
<b>┃ ├⌑</b> /ytsearch <i>(Searching YouTube)</i>
<b>┃ └⌑</b> /ytmp3 <i>(Audio)</i>
<b>┃</b>
<b>┃ 🎥 𝗧𝗶𝗸𝗧𝗼𝗸 𝗠𝗲𝗻𝘂</b>
<b>┃ └⌑</b> /tiktokmp4 <i>(Video)</i>
<b>┃</b>
<b>┃ 📝 𝗛𝗲𝗹𝗽 𝗠𝗲𝗻𝘂</b>
<b>┃ ├⌑</b> /checkerror
<b>┃ └⌑</b> /fixerror
<b>┃</b>
<b>┃ 🛠️ 𝗧𝗼𝗼𝗹𝘀 𝗠𝗲𝗻𝘂</b>
<b>┃ ├⌑</b> /makeqr
<b>┃ ├⌑</b> /ssweb
<b>┃ ├⌑</b> /shorten
<b>┃ ├⌑</b> /react <i>(React WA Channel)</i>
<b>┃ ├⌑</b> /qc <i>(Quote Creator)</i>
<b>┃ ├⌑</b> /brat <i>(Brat Sticker)</i>
<b>┃ └⌑</b> /tourl <i>(Upload to URL)</i>
<b>╰━━━━━━━━━━━━━━━━━━━━━━❍</b></blockquote>`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "primary", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    }
  );
})

function contactOwnerRichHtml() {
  const e = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<h2>📞 Contact Owner Bot</h2>\n` +
    `<table bordered striped compact>` +
    `<tr><th>Kontak</th><th>Detail</th></tr>` +
    `<tr><td>Name</td><td>${e(config.ownerName || "Admin")}</td></tr>` +
    `<tr><td>Whatsapp</td><td>${e(config.ownerWa)}</td></tr>` +
    `<tr><td>Telegram</td><td>${e(config.ownerUser)}</td></tr>` +
    `</table>\n` +
    `<p>💌 Kamu limit? Silahkan klik tombol di bawah:</p>`;
}

bot.action("menu_owner_contact", async (ctx) => {
  await editMenuMessage(ctx,
    `<blockquote><b>📞「 𝗖𝗢𝗡𝗧𝗔𝗖𝗧 𝗢𝗪𝗡𝗘𝗥 𝗕𝗢𝗧 」</b></blockquote>\n` +
    `<b>━━━━━━━━━━━━━━━━━━━━━━❍</b>\n` +
    `<b>☃️ 𝗡𝗮𝗺𝗲 :</b> ${config.ownerName || "𝗔𝗱𝗺𝗶𝗻"}\n` +
    `<b>🦠 𝗪𝗵𝗮𝘁𝘀𝗮𝗽𝗽 :</b> ${config.ownerWa}\n` +
    `<b>✈️ 𝗧𝗲𝗹𝗲𝗴𝗿𝗮𝗺 :</b> ${config.ownerUser}\n` +
    `<b>━━━━━━━━━━━━━━━━━━━━━━❍</b>\n` +
    `💌 𝗞𝗮𝗺𝘂 𝗟𝗶𝗺𝗶𝘁? 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗹𝗶𝗸 𝗖𝗼𝗺𝗺𝗮𝗻𝗱 𝗗𝗶𝗯𝗮𝘄𝗮𝗵 :\n`,
    {
      parse_mode: "HTML",
      rich_html: contactOwnerRichHtml(),
      reply_markup: {
        inline_keyboard: [
          [{ text: "💌 𝗞𝗶𝗿𝗶𝗺 𝗣𝗲𝘀𝗮𝗻 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿", url: `https://t.me/${config.botLimit}`, style: "primary" }],
          [{ text: "↩️ 𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home"}]
        ]
      }
    }
  );
})

bot.action("send_message_owner", async (ctx) => {
  liveChatState[ctx.from.id] = { step: "WAITING_MESSAGE" };
  await editMenuMessage(ctx, 
    "📝 <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗲𝘁𝗶𝗸 𝗣𝗲𝘀𝗮𝗻 𝗨𝗻𝘁𝘂𝗸 𝗗𝗶𝗸𝗶𝗿𝗶𝗺 𝗞𝗲𝗽𝗮𝗱𝗮 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁.</b>\n<b>🍂 𝗧𝗲𝗸𝗮𝗻 𝗕𝘂𝘁𝘁𝗼𝗻 𝗕𝗮𝘁𝗮𝗹 𝗗𝗶𝗯𝗮𝘄𝗮𝗵 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.</b>",
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗻𝗴𝗶𝗿𝗶𝗺 𝗣𝗲𝘀𝗮𝗻", callback_data: "back_home", style: "primary" }]
        ]
      }
    }
  );
})

bot.action("back_home", async (ctx) => {
  try { await ctx.answerCbQuery() } catch (e) {}
  if (userState[ctx.from.id] && /^(NOKTEL_|NOKOSM_|CUSTOM_|ADD_)/.test(String(userState[ctx.from.id].step || ""))) delete userState[ctx.from.id];
  const stats = startStats(ctx)
  const msgId = ctx.callbackQuery && ctx.callbackQuery.message && ctx.callbackQuery.message.message_id
  try {
    // pesan yang sama langsung berganti jadi menu utama (tanpa kirim pesan baru)
    if (await sendRichStart(ctx, stats, { edit: msgId })) return
  } catch (e) {}
  const welcomeText = buildFallbackWelcome(stats)
  const menuKeyboard = buildStartKeyboard(stats.isOwner, stats.restok)
  try {
    await editMenuMessage(ctx, welcomeText, { parse_mode: "HTML", reply_markup: menuKeyboard })
  } catch (err) {
    await safeReply(ctx, welcomeText, { parse_mode: "HTML", reply_markup: menuKeyboard })
  }
})

function showOwnerMenu(ctx) {
  if (String(ctx.from.id) !== String(config.ownerId))
    return safeReply(ctx, "<blockquote>🚫 <b>Kamu Bukan Owner Bot!</b></blockquote>", { parse_mode: "HTML" });
  const U = require("./lib/ui15");
  const kb = { inline_keyboard: [
    [U.btn("Broadcast", "owner_broadcast", "primary", "anno1")],
    [U.btn("Kelola Layanan", "owner_layanan", "success", "building")],   // Add/Delete Script, Produk, API Panel, API DO, Nomor WA & Telegram ada di sini
    [U.btn("List VPS Orders", "list_vps_orders", "primary", "ram"), U.btn("Manual Pay", "manual_payments_menu", "primary", "card")],
    [U.btn("Setting Bot", "menu_setting", "primary", "gear"), U.btn("Backup DB", "backup_database", "primary", "download")],
    [U.btnHome()],
  ] };
  const html = U.rmJudul(U.ce("gear"), U.mb("SETTING OWNER")) + U.rmCatatan("Pilih menu pengelolaan di bawah.");
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: kb });
}

function settingView() {
  const U = require("./lib/ui15"), st = require("./lib/settings15");
  const on = (v) => (v ? `${U.ce("online")} AKTIF` : `${U.ce("offline")} MATI`);
  const html = U.rmJudul(U.ce("gear"), U.mb("SETTING BOT"))
    + U.rmTabel([
      [`${U.ce("Qris")} Payment`, `<b>${(() => { const a = paymentAvail(); return [a.manual ? "MANUAL" : "", a.auto ? "OTOMATIS" : ""].filter(Boolean).join(" + ") || "TIDAK ADA"; })()}</b>`],
      [`${U.ce("bel")} Notif User Start`, on(st.get("notifStart"))],
      [`${U.ce("bel")} Notif Transaksi Berhasil`, on(st.get("notifTransaksi"))],
      [`${U.ce("bel")} Notif Produk Ditambah`, on(st.get("notifProduk"))],
      [`${U.ce("anno1")} Broadcast Restok ke User`, on(st.get("broadcastRestok") !== false)],
      [`${U.ce("shield")} Mode Restok`, on(st.get("restokMode"))],
    ])
    + U.rmLipat(`${U.ce("catatan")} <b>Keterangan</b>`, "Semua notif dikirim ke channel dan <b>aktif otomatis</b>.\nMode Restok mengunci pembelian user sementara kamu menambah stok.")
    + U.rmCatatan("Tekan tombol untuk menyalakan / mematikan.");
  const t = (k, label, icon) => U.btn(`${label}: ${st.get(k) ? "ON" : "OFF"}`, `toggle_${k}`, st.get(k) ? "success" : "danger", icon);
  const kb = { inline_keyboard: [
    [U.btn("Payment", "change_payment", "primary", "Qris")],
    [t("notifStart", "Notif Start", "bel")],
    [t("notifTransaksi", "Notif Transaksi", "bel")],
    [t("notifProduk", "Notif Produk", "bel")],
    [U.btn(`Broadcast Restok: ${st.get("broadcastRestok") !== false ? "ON" : "OFF"}`, "toggle_broadcastRestok", st.get("broadcastRestok") !== false ? "success" : "danger", "anno1")],
    [t("restokMode", "Mode Restok", "shield")],
    [U.btnBack("menu_owner")],
  ] };
  return { html, kb };
}
bot.action("menu_setting", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return ctx.answerCbQuery("❌ Bukan Owner!");
  await ctx.answerCbQuery().catch(() => {});
  const v = settingView();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});
bot.action(/^toggle_(notifStart|notifTransaksi|notifProduk|broadcastRestok|restokMode)$/, async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return ctx.answerCbQuery("❌ Bukan Owner!");
  const stg = require("./lib/settings15");
  if (ctx.match[1] === "broadcastRestok" && stg.get("broadcastRestok") === undefined) stg.set("broadcastRestok", true);
  const v0 = stg.toggle(ctx.match[1]);
  await ctx.answerCbQuery(v0 ? "Diaktifkan" : "Dimatikan").catch(() => {});
  const v = settingView();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});
// tombol Mode Restok di menu utama (khusus owner)
bot.action("toggle_restok", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return ctx.answerCbQuery("❌ Bukan Owner!");
  const v0 = require("./lib/settings15").toggle("restokMode");
  await ctx.answerCbQuery(v0 ? "Mode Restok AKTIF" : "Mode Restok NONAKTIF").catch(() => {});
  const stats = startStats(ctx);
  const msgId = ctx.callbackQuery && ctx.callbackQuery.message && ctx.callbackQuery.message.message_id;
  try { await sendRichStart(ctx, stats, { edit: msgId }); } catch (e) {}
});
// Keluar dari mode "tambah terus-menerus" begitu owner menekan tombol selain Tambah.
bot.use(async (ctx, next) => {
  try {
    const d = ctx.callbackQuery && ctx.callbackQuery.data;
    const st = ctx.from && userState[ctx.from.id];
    if (d && st && /^(NOKTEL_ADD|NOKOSM_ADD)/.test(String(st.step || "")) && !/addcat|custom_add|owner_custom_(add|new)/.test(d)) delete userState[ctx.from.id];
  } catch (e) {}
  return next();
});

// Mode Restok: user biasa tidak bisa memulai pembelian
bot.use(async (ctx, next) => {
  try {
    const d = ctx.callbackQuery && ctx.callbackQuery.data;
    if (d && require("./lib/settings15").get("restokMode") && String(ctx.from.id) !== String(config.ownerId)
      && /^(menu_order_number|menu_up_role|shop_menu|buyvps_start|order_panel|menu_noktel|menu_nokosm|noktel_|nokosm_|buy_|orderpanel_pick_|custom_)/.test(d)) {
      return ctx.answerCbQuery("🛡️ Mode Restok aktif. Pembelian dibuka kembali setelah stok siap.", { show_alert: true }).catch(() => {});
    }
  } catch (e) {}
  return next();
});

const escCP = (x) => String(x == null ? "" : x).replace(/[&<>]/g, "");

// Parse daftar role: 1 baris = "Nama|Harga"
function parseRoleLines(text) {
  const roles = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split("|");
    if (parts.length < 2) return { error: `Format salah di baris: "${line}"\nPakai Nama|Harga, contoh: Reseller|5000` };
    const name = parts[0].trim();
    const price = Number(parts.slice(1).join("").replace(/[^\d]/g, ""));
    if (name.length < 1 || name.length > 40) return { error: `Nama role "${name}" harus 1–40 karakter.` };
    if (!Number.isSafeInteger(price) || price < 1) return { error: `Harga role "${name}" tidak valid.` };
    roles.push({ name, price });
  }
  if (!roles.length) return { error: "Daftar role kosong." };
  return { roles };
}

function showCustomProductOwnerMenu(ctx) {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const db = readDb();
  const products = db.customProducts || [];
  const rows = products.map((p, i) => [{ text: `🛍️ ${p.name} — ${(p.roles && p.roles.length) ? `${p.roles.length} role` : toRupiah(p.price)}`, callback_data: `owner_custom_view_${i}`, style: "primary" }]);
  rows.unshift([{ text: "➕ Tambah Produk Baru", callback_data: "owner_custom_add", style: "primary" }]);
  rows.push([{ text: "🔙 Kembali ke Owner", callback_data: "menu_owner", style: "primary" }]);
  return editMenuMessage(ctx, `<b>🛒 KELOLA PRODUK</b>\n\nProduk: ${products.length}\nProduk di sini otomatis muncul di <b>Menu Layanan</b>.\nPilih produk untuk lihat/edit/hapus, atau tambah produk baru.`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
}

bot.action("owner_custom_products", async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (userState[ctx.from.id]?.step?.startsWith("CUSTOM_PRODUCT_")) delete userState[ctx.from.id];
  return showCustomProductOwnerMenu(ctx);
});

bot.action("owner_custom_add", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "CUSTOM_PRODUCT_NAME" };
  await editMenuMessage(ctx, "<b>➕ TAMBAH PRODUK BARU</b>\n\nKirim nama produk yang akan dijual.\nContoh: NOKTEL", { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: "owner_custom_products", style: "primary" }]] } });
});

bot.action(/^owner_custom_view_(\d+)$/, async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const db = readDb();
  const i = Number(ctx.match[1]);
  const p = db.customProducts?.[i];
  if (!p) return ctx.answerCbQuery("Produk tidak ditemukan", { show_alert: true });
  await ctx.answerCbQuery().catch(() => {});
  const roles = p.roles || [];
  const roleTxt = roles.length ? roles.map((r, j) => `${j + 1}. ${escCP(r.name)} — ${toRupiah(r.price)}`).join("\n") : "Tanpa role (langsung beli)";
  const rows = roles.map((r, j) => [{ text: `🗑 Hapus role: ${r.name}`, callback_data: `owner_custom_delrole_${i}_${j}`, style: "primary" }]);
  rows.unshift([{ text: "➕ Tambah Role", callback_data: `owner_custom_addrole_${i}`, style: "primary" }]);
  rows.push([{ text: "🗑 Hapus Produk", callback_data: `owner_custom_delete_${i}`, style: "primary" }]);
  rows.push([{ text: "🔙 Kembali", callback_data: "owner_custom_products", style: "primary" }]);
  return editMenuMessage(ctx, `<b>${escCP(p.name)}</b>\nHarga: ${roles.length ? "ikut role" : toRupiah(p.price)}\nLink produk: ${escCP(p.url) || "Tidak ada"}\nLink grup: ${escCP(p.groupUrl) || "Tidak ada"}\n\n<b>Role:</b>\n${roleTxt}\n\n${escCP(p.description)}`, {
    parse_mode: "HTML", disable_web_page_preview: true,
    reply_markup: { inline_keyboard: rows }
  });
});

bot.action(/^owner_custom_addrole_(\d+)$/, async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const i = Number(ctx.match[1]);
  const db = readDb();
  if (!db.customProducts?.[i]) return ctx.answerCbQuery("Produk tidak ditemukan", { show_alert: true });
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "CUSTOM_PRODUCT_ROLE_ADD", index: i };
  await editMenuMessage(ctx, `<b>➕ TAMBAH ROLE — ${escCP(db.customProducts[i].name)}</b>\n\nKirim role, 1 baris = 1 role, format <code>Nama|Harga</code>\nContoh:\n<code>Reseller|5000\nPartner|10000</code>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: `owner_custom_view_${i}`, style: "primary" }]] } });
});

bot.action(/^owner_custom_delrole_(\d+)_(\d+)$/, async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const db = readDb();
  const i = Number(ctx.match[1]), j = Number(ctx.match[2]);
  const p = db.customProducts?.[i];
  if (!p || !p.roles?.[j]) return ctx.answerCbQuery("Role tidak ditemukan", { show_alert: true });
  p.roles.splice(j, 1);
  // kalau role habis -> produk jadi tanpa role, pakai harga dasar (kalau ada)
  saveDb(db);
  await ctx.answerCbQuery("Role dihapus").catch(() => {});
  const pp = db.customProducts[i];
  if (!pp.roles.length && !(Number(pp.price) > 0)) {
    await ctx.reply(`⚠️ Produk <b>${escCP(pp.name)}</b> sekarang tanpa role dan belum punya harga. Tambah role baru atau hapus produknya.`, { parse_mode: "HTML" }).catch(() => {});
  }
  const roles = pp.roles || [];
  const rows = roles.map((r, k) => [{ text: `🗑 Hapus role: ${r.name}`, callback_data: `owner_custom_delrole_${i}_${k}`, style: "primary" }]);
  rows.unshift([{ text: "➕ Tambah Role", callback_data: `owner_custom_addrole_${i}`, style: "primary" }]);
  rows.push([{ text: "🗑 Hapus Produk", callback_data: `owner_custom_delete_${i}`, style: "primary" }]);
  rows.push([{ text: "🔙 Kembali", callback_data: "owner_custom_products", style: "primary" }]);
  return editMenuMessage(ctx, `<b>${escCP(pp.name)}</b>\n✅ Role dihapus. Sisa role: ${roles.length}`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_custom_delete_(\d+)$/, async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const db = readDb();
  const i = Number(ctx.match[1]);
  if (!db.customProducts?.[i]) return ctx.answerCbQuery("Produk tidak ditemukan", { show_alert: true });
  db.customProducts.splice(i, 1);
  saveDb(db);
  await ctx.answerCbQuery("Produk dihapus").catch(() => {});
  await showCustomProductOwnerMenu(ctx);
});

// ───────── PRODUK BARU di MENU LAYANAN (user) ─────────
// Ada role  -> pilih role dulu -> konfirmasi -> bayar
// Tanpa role -> langsung konfirmasi produk -> bayar (role dilewati otomatis)
async function showCustomConfirm(ctx, i, j, backData) {
  const db = readDb();
  const p = db.customProducts?.[i];
  const role = Number.isInteger(j) ? p?.roles?.[j] : null;
  if (!p || (Number.isInteger(j) && !role)) return ctx.answerCbQuery("Produk tidak tersedia", { show_alert: true }).catch(() => {});
  const price = role ? role.price : p.price;
  const hasGroup = !!p.groupUrl, hasUrl = !!p.url;
  const delivered = hasUrl && hasGroup ? "link produk dan link grup" : hasGroup ? "link grup untuk join" : "link produk";
  return editMenuMessage(ctx, `<blockquote><b>🛠️ 𝗞𝗢𝗡𝗙𝗜𝗥𝗠𝗔𝗦𝗜 𝗟𝗔𝗬𝗔𝗡𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Produk : ${escCP(p.name)}${role ? ` — ${escCP(role.name)}` : ""}\n💰 Harga : ${toRupiah(price)}${p.description ? `\n📝 ${escCP(p.description)}` : ""}\n\n🍂 <i>Setelah pembayaran berhasil, bot mengirim ${delivered} otomatis.</i></blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `custom_pay_${i}${role ? `_${j}` : ""}`, style: "primary" }],
      [{ text: "KEMBALI", callback_data: backData, style: "primary" }]
    ] }
  });
}

async function showCustomService(ctx, i, backData = "menu_up_role") {
  const db = readDb();
  const p = db.customProducts?.[i];
  if (!p) return ctx.answerCbQuery("Produk tidak tersedia", { show_alert: true }).catch(() => {});
  const roles = Array.isArray(p.roles) ? p.roles : [];
  if (!roles.length) return showCustomConfirm(ctx, i, null, backData); // tanpa role -> langsung ke layanan produk
  const rows = roles.map((r, j) => [{
    text: `🏷️  ${boldSans(r.name)} • ${toRupiah(r.price)}`, callback_data: `custom_buy_${i}_${j}`, style: j % 2 === 0 ? "success" : "primary"
  }]);
  rows.push([{ text: "KEMBALI", callback_data: backData, style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>🛠️ 𝗟𝗔𝗬𝗔𝗡𝗔𝗡 ${boldSans(escCP(p.name).toUpperCase())}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗜𝗟𝗔𝗛𝗞𝗔𝗡 𝗣𝗜𝗟𝗜𝗛 𝗝𝗘𝗡𝗜𝗦 𝗥𝗢𝗟𝗘:</blockquote>`, {
    parse_mode: "HTML", reply_markup: { inline_keyboard: rows }
  });
}

bot.action(/^uprole_c_(\d+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "uprole_c")) return;
  await ctx.answerCbQuery().catch(() => {});
  return showCustomService(ctx, Number(ctx.match[1]));
});

// ═════════════════════════════════════════════════════════════
// NOKTEL — Nokos Telegram (akun sudah diverifikasi owner)
// User : ORDER NOKTEL -> pilih kategori -> pilih nomor -> bayar -> terima nomor
//        -> tekan "Minta Kode OTP" -> admin kirim kode lewat bot
// Owner: Owner Menu -> Add Nomor NOKTEL -> pilih kategori -> nomor|harga|deskripsi
// ═════════════════════════════════════════════════════════════
const NOKTEL_DB = "./database/noktel.json";
const NOKTEL_HOLD_MS = 15 * 60 * 1000;
const NOKTEL_CATS = {
  scam:   { label: "BERTABEL FAKE/SCAM", icon: "🔴", style: "danger"  },
  sehat:  { label: "SEHAT WALAFIAT",     icon: "🟢", style: "primary" },
  limper: { label: "LIMPER/LIMBUSE",     icon: "🟡", style: "primary" }
};

function readNoktel() {
  try {
    if (!fs.existsSync(NOKTEL_DB)) fs.writeFileSync(NOKTEL_DB, "[]");
    const d = JSON.parse(fs.readFileSync(NOKTEL_DB, "utf8"));
    return Array.isArray(d) ? d : [];
  } catch (e) { return []; }
}
function saveNoktel(list) { fs.writeFileSync(NOKTEL_DB, JSON.stringify(list, null, 2)); }
function noktelMask(n) {
  const s = String(n);
  if (s.length < 8) return s;
  return s.slice(0, 5) + "•".repeat(Math.max(s.length - 7, 3)) + s.slice(-2);
}
function noktelIsOwner(id) { return String(id) === String(config.ownerId); }
function noktelIsAdmin(id) {
  return noktelIsOwner(id) || (Array.isArray(config.adminIds) && config.adminIds.map(String).includes(String(id)));
}
function noktelAdminIds() {
  const set = new Set([String(config.ownerId)]);
  if (Array.isArray(config.adminIds)) config.adminIds.forEach((x) => set.add(String(x)));
  return [...set];
}
function noktelIsFree(it, userId) {
  if (it.status !== "available") return false;
  if (it.reservedUntil && it.reservedUntil > Date.now() && String(it.reservedBy) !== String(userId)) return false;
  return true;
}
function noktelRelease(userId) {
  const list = readNoktel();
  let ch = false;
  for (const it of list) {
    if (it.status === "available" && it.reservedBy && String(it.reservedBy) === String(userId)) {
      delete it.reservedBy; delete it.reservedUntil; ch = true;
    }
  }
  if (ch) saveNoktel(list);
}
function noktelParseLines(text, cat) {
  const out = [], errs = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split("|").map((x) => x.trim());
    if (parts.length < 2) { errs.push(`Format salah: "${line}"`); continue; }
    let num = parts[0].replace(/[\s\-().]/g, "");
    if (!/^\+?\d{8,15}$/.test(num)) { errs.push(`Nomor tidak valid: "${parts[0]}"`); continue; }
    if (num.startsWith("0")) num = "62" + num.slice(1);
    if (!num.startsWith("+")) num = "+" + num;
    const price = Number(parts[1].replace(/[^\d]/g, ""));
    if (!Number.isSafeInteger(price) || price < 1) { errs.push(`Harga tidak valid: "${parts[1]}"`); continue; }
    const desc = parts.slice(2).join("|").trim();
    out.push({ number: num, price, desc: desc === "-" ? "" : desc, cat });
  }
  return { items: out, errs };
}

// ───────── MENU USER ─────────
async function showNoktelMenu(ctx) {
  const list = readNoktel();
  const rows = Object.entries(NOKTEL_CATS).map(([k, c]) => {
    const n = list.filter((x) => x.cat === k && noktelIsFree(x, ctx.from.id)).length;
    return [{ text: `${c.icon}  ${boldSans(c.label)} (${n})`, callback_data: `noktel_cat_${k}_0`, style: c.style }];
  });
  rows.push([{ text: "KEMBALI", callback_data: "menu_order_number", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>📱 𝗡𝗢𝗞𝗧𝗘𝗟 — 𝗡𝗢𝗞𝗢𝗦 𝗧𝗘𝗟𝗘𝗚𝗥𝗔𝗠</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Semua nomor sudah <b>diverifikasi owner</b>.\n🍂 Silahkan pilih kategori nomor:</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
}

bot.action("menu_noktel", async (ctx) => {
  if (!await requirePrivateChat(ctx, "menu_noktel")) return;
  await ctx.answerCbQuery().catch(() => {});
  return showNoktelMenu(ctx);
});

bot.action(/^noktel_cat_(scam|sehat|limper)_(\d+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "noktel_cat")) return;
  await ctx.answerCbQuery().catch(() => {});
  const cat = ctx.match[1], page = Number(ctx.match[2]), PER = 8;
  const c = NOKTEL_CATS[cat];
  const items = readNoktel().filter((x) => x.cat === cat && noktelIsFree(x, ctx.from.id));
  const pages = Math.max(1, Math.ceil(items.length / PER));
  const pg = Math.min(page, pages - 1);
  const rows = items.slice(pg * PER, pg * PER + PER).map((it) => [{
    text: `📱 ${noktelMask(it.number)} • ${toRupiah(it.price)}`, callback_data: `noktel_item_${it.id}`, style: c.style
  }]);
  const nav = [];
  if (pg > 0) nav.push({ text: "⬅️ Prev", callback_data: `noktel_cat_${cat}_${pg - 1}`, style: "primary" });
  if (pg < pages - 1) nav.push({ text: "Next ➡️", callback_data: `noktel_cat_${cat}_${pg + 1}`, style: "primary" });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "KEMBALI", callback_data: "menu_noktel", style: "primary" }]);
  const body = items.length ? `🍂 Pilih nomor yang ingin dibeli:\n📄 Halaman ${pg + 1}/${pages}` : `${require("./lib/ui15").ce("warning")} <b>STOK KOSONG</b>\nBelum ada nomor tersedia di kategori ini. Silakan cek lagi nanti.`;
  return editMenuMessage(ctx, `<blockquote><b>${c.icon} ${boldSans(c.label)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n${body}</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^noktel_item_(\w+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "noktel_item")) return;
  const it = readNoktel().find((x) => x.id === ctx.match[1]);
  if (!it || !noktelIsFree(it, ctx.from.id)) return ctx.answerCbQuery("Nomor sudah tidak tersedia", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  const c = NOKTEL_CATS[it.cat];
  return editMenuMessage(ctx, `<blockquote><b>📱 𝗗𝗘𝗧𝗔𝗜𝗟 𝗡𝗢𝗞𝗧𝗘𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${noktelMask(it.number)}</code>\n💰 Harga : ${toRupiah(it.price)}${it.desc ? `\n📝 ${escCP(it.desc)}` : ""}\n\n🍂 <i>Setelah bayar, nomor lengkap dikirim otomatis. Kode OTP dikirim admin lewat bot ini saat kamu login.</i></blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `noktel_pay_${it.id}`, style: "primary" }],
      [{ text: "KEMBALI", callback_data: `noktel_cat_${it.cat}_0`, style: "primary" }]
    ] }
  });
});

bot.action(/^noktel_pay_(\w+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "noktel_pay")) return;
  const userId = ctx.from.id;
  if (activeTransactions[userId]) return ctx.answerCbQuery("Ada transaksi pending. Ketik /cancel dulu.", { show_alert: true }).catch(() => {});
  const list = readNoktel();
  const it = list.find((x) => x.id === ctx.match[1]);
  if (!it || !noktelIsFree(it, userId)) return ctx.answerCbQuery("Nomor sudah tidak tersedia", { show_alert: true }).catch(() => {});
  noktelRelease(userId);
  const list2 = readNoktel();
  const it2 = list2.find((x) => x.id === ctx.match[1]);
  it2.reservedBy = userId; it2.reservedUntil = Date.now() + NOKTEL_HOLD_MS;
  saveNoktel(list2);
  await ctx.answerCbQuery().catch(() => {});
  try { await ctx.deleteMessage(); } catch (e) {}
  const c = NOKTEL_CATS[it2.cat];
  await handlePayment(ctx, it2.price, `NOKTEL ${c.label} ${noktelMask(it2.number)}`, { type: "noktel", itemId: it2.id, cat: it2.cat, price: it2.price });
});

// ───────── DELIVERY (dipanggil dari sendProductToUser) ─────────
async function deliverNoktel(ctx, productData, testimoniResult) {
  const userId = ctx.from.id;
  const userNameFull = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
  const list = readNoktel();
  const it = list.find((x) => x.id === productData.itemId);
  if (!it || (it.status === "sold" && String(it.soldTo) !== String(userId))) {
    await bot.telegram.sendMessage(userId, "<blockquote>⚠️ <b>Nomor sudah tidak tersedia.</b>\nPembayaran kamu tercatat, owner akan segera menghubungi untuk ganti nomor / refund.</blockquote>", { parse_mode: "HTML" }).catch(() => {});
    for (const a of noktelAdminIds()) await bot.telegram.sendMessage(a, `<blockquote><b>⚠️ NOKTEL BENTROK</b>\nUser <code>${userId}</code> (${escCP(userNameFull)}) sudah bayar ${toRupiah(productData.price)} tapi nomor tidak tersedia. Hubungi user untuk ganti/refund.</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
    return;
  }
  it.status = "sold"; it.soldTo = userId; it.soldAt = Date.now(); it.soldName = userNameFull; it.soldUsername = ctx.from.username || "";
  delete it.reservedBy; delete it.reservedUntil;
  saveNoktel(list);
  const c = NOKTEL_CATS[it.cat];
  await bot.telegram.sendMessage(userId, `<blockquote><b>✅ 𝗣𝗘𝗠𝗕𝗔𝗬𝗔𝗥𝗔𝗡 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟!</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${it.number}</code>\n💰 Harga : ${toRupiah(productData.price || it.price)}${it.desc ? `\n📝 ${escCP(it.desc)}` : ""}\n\n<b>Cara login:</b>\n1. Buka Telegram → masukkan nomor di atas\n2. Setelah Telegram minta kode, tekan tombol <b>Minta Kode OTP</b> di bawah\n3. Admin akan kirim kodenya lewat bot ini\n\n🍂 <i>Tekan tombol hanya setelah kamu siap login.</i></blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "📩  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗢𝗧𝗣", callback_data: `noktel_req_${it.id}`, style: "primary" }]] }
  }).catch((e) => console.log("[NOKTEL] kirim ke buyer gagal:", e.message));
  for (const a of noktelAdminIds()) {
    await bot.telegram.sendMessage(a, `<blockquote><b>📱 𝗡𝗢𝗞𝗧𝗘𝗟 𝗧𝗘𝗥𝗝𝗨𝗔𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 Pembeli : ${escCP(userNameFull)} ${ctx.from.username ? "(@" + escCP(ctx.from.username) + ")" : ""}\n🆔 ID : <code>${userId}</code>\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${it.number}</code>\n💰 Harga : ${toRupiah(productData.price || it.price)}\n\n🍂 Tunggu pembeli menekan <b>Minta Kode OTP</b>.</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
  }
  try { await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `NOKTEL ${c.label}`, productData.price || it.price); } catch (e) {}
}

// ───────── MINTA / KIRIM KODE OTP ─────────
bot.action(/^noktel_req_(\w+)$/, async (ctx) => {
  const it = readNoktel().find((x) => x.id === ctx.match[1]);
  if (!it || String(it.soldTo) !== String(ctx.from.id)) return ctx.answerCbQuery("Nomor ini bukan milikmu", { show_alert: true }).catch(() => {});
  const list = readNoktel();
  const cur = list.find((x) => x.id === it.id);
  if (cur.reqAt && Date.now() - cur.reqAt < 15000) return ctx.answerCbQuery("Tunggu sebentar, permintaan sebelumnya masih diproses.", { show_alert: true }).catch(() => {});
  cur.reqAt = Date.now();
  saveNoktel(list);
  await ctx.answerCbQuery("✅ Permintaan dikirim ke admin. Tunggu kodenya ya.", { show_alert: true }).catch(() => {});
  const name = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
  for (const a of noktelAdminIds()) {
    await bot.telegram.sendMessage(a, `<blockquote><b>📩 𝗣𝗘𝗥𝗠𝗜𝗡𝗧𝗔𝗔𝗡 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 Pembeli : ${escCP(name)} ${ctx.from.username ? "(@" + escCP(ctx.from.username) + ")" : ""}\n📞 Nomor : <code>${it.number}</code>\n\n🍂 Login ke nomor ini, lalu tekan tombol dan kirim kode yang masuk.</blockquote>`, {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "✉️  𝗞𝗶𝗿𝗶𝗺 𝗞𝗼𝗱𝗲 𝗞𝗲 𝗣𝗲𝗺𝗯𝗲𝗹𝗶", callback_data: `noktel_send_${it.id}`, style: "primary" }]] }
    }).catch(() => {});
  }
});

bot.action(/^noktel_send_(\w+)$/, async (ctx) => {
  if (!noktelIsAdmin(ctx.from.id)) return ctx.answerCbQuery("Khusus admin", { show_alert: true }).catch(() => {});
  const it = readNoktel().find((x) => x.id === ctx.match[1]);
  if (!it || !it.soldTo) return ctx.answerCbQuery("Data tidak ditemukan", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "NOKTEL_SEND_CODE", itemId: it.id };
  await safeReply(ctx, `<blockquote><b>✉️ KIRIM KODE OTP</b>\n📞 Nomor : <code>${it.number}</code>\n\nKetik kode yang masuk (angka saja). Bot langsung meneruskan ke pembeli.</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: "noktel_admin_cancel", style: "primary" }]] }
  });
});

bot.action("noktel_admin_cancel", async (ctx) => {
  if (userState[ctx.from.id]?.step?.startsWith("NOKTEL_")) delete userState[ctx.from.id];
  await ctx.answerCbQuery("Dibatalkan").catch(() => {});
  try { await ctx.deleteMessage(); } catch (e) {}
});

bot.action(/^noktel_done_(\w+)$/, async (ctx) => {
  const it = readNoktel().find((x) => x.id === ctx.match[1]);
  if (!it || String(it.soldTo) !== String(ctx.from.id)) return ctx.answerCbQuery("Bukan nomor milikmu", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery("Terima kasih! 🍂").catch(() => {});
  try { await ctx.editMessageReplyMarkup({ inline_keyboard: [] }); } catch (e) {}
  for (const a of noktelAdminIds()) await bot.telegram.sendMessage(a, `<blockquote>✅ Pembeli <code>${ctx.from.id}</code> berhasil login ke <code>${it.number}</code>.</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
});

// ───────── MENU OWNER ─────────
function showNoktelOwnerMenu(ctx) {
  if (!noktelIsOwner(ctx.from.id)) return;
  const list = readNoktel();
  const stat = Object.entries(NOKTEL_CATS).map(([k, c]) => `${c.icon} ${c.label}: ${list.filter((x) => x.cat === k && x.status === "available").length} stok`).join("\n");
  const sold = list.filter((x) => x.status === "sold").length;
  return editMenuMessage(ctx, `<blockquote><b>📱 𝗢𝗪𝗡𝗘𝗥 — 𝗡𝗢𝗞𝗧𝗘𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n${stat}\n✅ Terjual: ${sold}</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "➕  𝗔𝗱𝗱 𝗡𝗼𝗺𝗼𝗿", callback_data: "owner_noktel_add", style: "primary" }],
      [{ text: "📋  𝗦𝘁𝗼𝗸 / 𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿", callback_data: "owner_noktel_stock", style: "primary" }],
      [{ text: "KEMBALI", callback_data: "menu_owner", style: "primary" }]
    ] }
  });
}

bot.action("owner_noktel", async (ctx) => {
  if (!noktelIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  if (userState[ctx.from.id]?.step?.startsWith("NOKTEL_")) delete userState[ctx.from.id];
  return showNoktelOwnerMenu(ctx);
});

bot.action("owner_noktel_add", async (ctx) => {
  if (!noktelIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const rows = Object.entries(NOKTEL_CATS).map(([k, c]) => [{ text: `${c.icon}  ${boldSans(c.label)}`, callback_data: `owner_noktel_addcat_${k}`, style: c.style }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_noktel", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>➕ 𝗔𝗗𝗗 𝗡𝗢𝗠𝗢𝗥 𝗡𝗢𝗞𝗧𝗘𝗟</b>\nNomor mau ditambahkan ke kategori yang mana?</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_noktel_addcat_(scam|sehat|limper)$/, async (ctx) => {
  if (!noktelIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const cat = ctx.match[1], c = NOKTEL_CATS[cat];
  userState[ctx.from.id] = { step: "NOKTEL_ADD", cat };
  return editMenuMessage(ctx, `<blockquote><b>➕ ADD NOMOR — ${c.icon} ${escCP(c.label)}</b>\n\nKirim nomor dengan format:\n<code>nomor|harga|deskripsi</code>\n\nContoh:\n<code>+6281234567890|15000|Umur 2 tahun, aman</code>\n\n1 baris = 1 nomor (boleh banyak baris sekaligus). Deskripsi boleh dikosongkan / diisi -</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: "owner_noktel", style: "primary" }]] }
  });
});

bot.action("owner_noktel_stock", async (ctx) => {
  if (!noktelIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const list = readNoktel();
  const rows = Object.entries(NOKTEL_CATS).map(([k, c]) => [{ text: `${c.icon}  ${boldSans(c.label)} (${list.filter((x) => x.cat === k && x.status === "available").length})`, callback_data: `owner_noktel_list_${k}`, style: c.style }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_noktel", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>📋 𝗦𝗧𝗢𝗞 𝗡𝗢𝗞𝗧𝗘𝗟</b>\nPilih kategori:</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_noktel_list_(scam|sehat|limper)$/, async (ctx) => {
  if (!noktelIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const cat = ctx.match[1], c = NOKTEL_CATS[cat];
  const items = readNoktel().filter((x) => x.cat === cat && x.status === "available").slice(0, 40);
  const rows = items.map((it) => [{ text: `🗑 ${it.number} • ${toRupiah(it.price)}`, callback_data: `owner_noktel_del_${it.id}`, style: "primary" }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_noktel_stock", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>${c.icon} ${escCP(c.label)}</b>\n${items.length ? "Tekan nomor untuk menghapus:" : "Stok kosong."}</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_noktel_del_(\w+)$/, async (ctx) => {
  if (!noktelIsOwner(ctx.from.id)) return;
  const list = readNoktel();
  const i = list.findIndex((x) => x.id === ctx.match[1] && x.status === "available");
  if (i < 0) return ctx.answerCbQuery("Nomor tidak ditemukan / sudah terjual", { show_alert: true }).catch(() => {});
  const cat = list[i].cat;
  list.splice(i, 1);
  saveNoktel(list);
  await ctx.answerCbQuery("Nomor dihapus").catch(() => {});
  const items = list.filter((x) => x.cat === cat && x.status === "available").slice(0, 40);
  const c = NOKTEL_CATS[cat];
  const rows = items.map((it) => [{ text: `🗑 ${it.number} • ${toRupiah(it.price)}`, callback_data: `owner_noktel_del_${it.id}`, style: "primary" }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_noktel_stock", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>${c.icon} ${escCP(c.label)}</b>\n✅ Dihapus. ${items.length ? "Tekan nomor untuk menghapus:" : "Stok kosong."}</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

// ───────── INPUT TEKS OWNER/ADMIN (dipanggil dari handler text) ─────────
async function handleNoktelText(ctx) {
  const userId = ctx.from.id;
  const state = userState[userId];
  if (!state || !String(state.step).startsWith("NOKTEL_") || ctx.chat.type !== "private") return false;
  const text = ctx.message.text;

  if (state.step === "NOKTEL_ADD" && noktelIsOwner(userId)) {
    const { items, errs } = noktelParseLines(text, state.cat);
    if (!items.length) { await safeReply(ctx, `❌ ${errs.join("\n") || "Tidak ada data."}\n\nCoba kirim lagi dengan format nomor|harga|deskripsi`); return true; }
    const list = readNoktel();
    let added = 0, dup = 0;
    for (const x of items) {
      if (list.some((y) => y.number === x.number && y.status !== "sold")) { dup++; continue; }
      list.push({ id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, cat: x.cat, number: x.number, price: x.price, desc: x.desc, status: "available", createdAt: Date.now() });
      added++;
    }
    saveNoktel(list);
    const cat = state.cat, c = NOKTEL_CATS[cat];
    if (added > 0) {
      const addedItems = list.slice(-added);
      notifRestok("restok", [
        ["Nama Produk", `NOKTEL - ${c.label}`],
        ["Jumlah Ditambah", `${added} nomor`],
        ["Harga", priceRange(addedItems)],
        ["Nomor", addedItems.slice(0, 5).map((x) => maskNumber(x.number)).join(", ") + (added > 5 ? ` +${added - 5} lagi` : "")],
        ["Stok Kategori", `${list.filter((x) => x.cat === cat && x.status === "available").length} nomor`],
      ]);
    }
    // tetap di mode tambah: owner bisa kirim nomor berikutnya terus-menerus sampai menekan SELESAI
    await safeReply(ctx, `<blockquote><b>✅ NOMOR DITAMBAHKAN</b>\n📨 Kirim nomor berikutnya, atau tekan <b>Selesai</b> kalau stok sudah habis ditambah.\n${c.icon} Kategori: ${escCP(c.label)}\n➕ Berhasil: ${added}${dup ? `\n♻️ Duplikat dilewati: ${dup}` : ""}${errs.length ? `\n⚠️ Gagal:\n${errs.map(escCP).join("\n")}` : ""}</blockquote>`, {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "✅ 𝗦𝗲𝗹𝗲𝘀𝗮𝗶", callback_data: "owner_noktel", style: "success" }]] }
    });
    return true;
  }

  if (state.step === "NOKTEL_SEND_CODE" && noktelIsAdmin(userId)) {
    const code = text.trim();
    if (!code || code.length > 40) { await safeReply(ctx, "Kode tidak valid, kirim ulang."); return true; }
    const it = readNoktel().find((x) => x.id === state.itemId);
    if (!it || !it.soldTo) { delete userState[userId]; await safeReply(ctx, "Data nomor tidak ditemukan."); return true; }
    try {
      await bot.telegram.sendMessage(it.soldTo, `<blockquote><b>🔐 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣 𝗧𝗘𝗟𝗘𝗚𝗥𝗔𝗠</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📞 Nomor : <code>${it.number}</code>\n🔑 Kode : <code>${escCP(code)}</code>\n\n🍂 Masukkan kode ini di Telegram. Kalau salah/expired, minta lagi.</blockquote>`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [
          [{ text: "✅  𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗟𝗼𝗴𝗶𝗻", callback_data: `noktel_done_${it.id}`, style: "primary" }],
          [{ text: "🔄  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗟𝗮𝗴𝗶", callback_data: `noktel_req_${it.id}`, style: "primary" }]
        ] }
      });
      delete userState[userId];
      await safeReply(ctx, `✅ Kode terkirim ke pembeli (<code>${it.soldTo}</code>).`, { parse_mode: "HTML" });
    } catch (e) {
      await safeReply(ctx, `❌ Gagal kirim ke pembeli: ${escCP(e.message)}`);
    }
    return true;
  }
  return false;
}

// ═════════════════════════════════════════════════════════════
// NOKOS MANUAL — stok nomor diinput owner (terpisah dari NOKTEL & Nokos RumahOTP)
// User : ORDER NOKOS -> pilih kategori -> pilih nomor -> bayar -> terima nomor
//        -> tekan "Minta Kode OTP" -> admin kirim kode lewat bot
// Owner: Owner Menu -> Add Nomor NOKOS -> pilih kategori -> nomor|harga|deskripsi
// ═════════════════════════════════════════════════════════════
const NOKOSM_DB = "./database/nokosm.json";
const NOKOSM_HOLD_MS = 15 * 60 * 1000;
const NOKOSM_CATS = {
  wa:   { label: "WHATSAPP",  icon: "🟢", style: "primary" },
  tg:   { label: "TELEGRAM",  icon: "🔵", style: "primary" },
  lain: { label: "LAINNYA",   icon: "🟡", style: "danger"  }
};

function readNokosm() {
  try {
    if (!fs.existsSync(NOKOSM_DB)) fs.writeFileSync(NOKOSM_DB, "[]");
    const d = JSON.parse(fs.readFileSync(NOKOSM_DB, "utf8"));
    return Array.isArray(d) ? d : [];
  } catch (e) { return []; }
}
function saveNokosm(list) { fs.writeFileSync(NOKOSM_DB, JSON.stringify(list, null, 2)); }
function nokosmMask(n) {
  const s = String(n);
  if (s.length < 8) return s;
  return s.slice(0, 5) + "•".repeat(Math.max(s.length - 7, 3)) + s.slice(-2);
}
function nokosmIsOwner(id) { return String(id) === String(config.ownerId); }
function nokosmIsAdmin(id) {
  return nokosmIsOwner(id) || (Array.isArray(config.adminIds) && config.adminIds.map(String).includes(String(id)));
}
function nokosmAdminIds() {
  const set = new Set([String(config.ownerId)]);
  if (Array.isArray(config.adminIds)) config.adminIds.forEach((x) => set.add(String(x)));
  return [...set];
}
function nokosmIsFree(it, userId) {
  if (it.status !== "available") return false;
  if (it.reservedUntil && it.reservedUntil > Date.now() && String(it.reservedBy) !== String(userId)) return false;
  return true;
}
function nokosmRelease(userId) {
  const list = readNokosm();
  let ch = false;
  for (const it of list) {
    if (it.status === "available" && it.reservedBy && String(it.reservedBy) === String(userId)) {
      delete it.reservedBy; delete it.reservedUntil; ch = true;
    }
  }
  if (ch) saveNokosm(list);
}
function nokosmParseLines(text, cat) {
  const out = [], errs = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split("|").map((x) => x.trim());
    if (parts.length < 2) { errs.push(`Format salah: "${line}"`); continue; }
    let num = parts[0].replace(/[\s\-().]/g, "");
    if (!/^\+?\d{8,15}$/.test(num)) { errs.push(`Nomor tidak valid: "${parts[0]}"`); continue; }
    if (num.startsWith("0")) num = "62" + num.slice(1);
    if (!num.startsWith("+")) num = "+" + num;
    const price = Number(parts[1].replace(/[^\d]/g, ""));
    if (!Number.isSafeInteger(price) || price < 1) { errs.push(`Harga tidak valid: "${parts[1]}"`); continue; }
    const desc = parts.slice(2).join("|").trim();
    out.push({ number: num, price, desc: desc === "-" ? "" : desc, cat });
  }
  return { items: out, errs };
}

// ───────── MENU USER ─────────
async function showNokosmMenu(ctx) {
  const list = readNokosm();
  const rows = Object.entries(NOKOSM_CATS).map(([k, c]) => {
    const n = list.filter((x) => x.cat === k && nokosmIsFree(x, ctx.from.id)).length;
    return [{ text: `${c.icon}  ${boldSans(c.label)} (${n})`, callback_data: `nokosm_cat_${k}_0`, style: c.style }];
  });
  rows.push([{ text: "KEMBALI", callback_data: "menu_order_number", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>📲 𝗡𝗢𝗞𝗢𝗦 — 𝗡𝗢𝗠𝗢𝗥 𝗩𝗜𝗥𝗧𝗨𝗔𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n✅ Semua nomor sudah <b>diverifikasi owner</b>.\n🍂 Silahkan pilih kategori nomor:</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
}

bot.action("menu_nokosm", async (ctx) => {
  if (!await requirePrivateChat(ctx, "menu_nokosm")) return;
  await ctx.answerCbQuery().catch(() => {});
  return showNokosmMenu(ctx);
});

bot.action(/^nokosm_cat_(wa|tg|lain)_(\d+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "nokosm_cat")) return;
  await ctx.answerCbQuery().catch(() => {});
  const cat = ctx.match[1], page = Number(ctx.match[2]), PER = 8;
  const c = NOKOSM_CATS[cat];
  const items = readNokosm().filter((x) => x.cat === cat && nokosmIsFree(x, ctx.from.id));
  const pages = Math.max(1, Math.ceil(items.length / PER));
  const pg = Math.min(page, pages - 1);
  const rows = items.slice(pg * PER, pg * PER + PER).map((it) => [{
    text: `📲 ${nokosmMask(it.number)} • ${toRupiah(it.price)}`, callback_data: `nokosm_item_${it.id}`, style: c.style
  }]);
  const nav = [];
  if (pg > 0) nav.push({ text: "⬅️ Prev", callback_data: `nokosm_cat_${cat}_${pg - 1}`, style: "primary" });
  if (pg < pages - 1) nav.push({ text: "Next ➡️", callback_data: `nokosm_cat_${cat}_${pg + 1}`, style: "primary" });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "KEMBALI", callback_data: "menu_nokosm", style: "primary" }]);
  const body = items.length ? `🍂 Pilih nomor yang ingin dibeli:\n📄 Halaman ${pg + 1}/${pages}` : `${require("./lib/ui15").ce("warning")} <b>STOK KOSONG</b>\nBelum ada nomor tersedia di kategori ini. Silakan cek lagi nanti.`;
  return editMenuMessage(ctx, `<blockquote><b>${c.icon} ${boldSans(c.label)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n${body}</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^nokosm_item_(\w+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "nokosm_item")) return;
  const it = readNokosm().find((x) => x.id === ctx.match[1]);
  if (!it || !nokosmIsFree(it, ctx.from.id)) return ctx.answerCbQuery("Nomor sudah tidak tersedia", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  const c = NOKOSM_CATS[it.cat];
  return editMenuMessage(ctx, `<blockquote><b>📲 𝗗𝗘𝗧𝗔𝗜𝗟 𝗡𝗢𝗞𝗢𝗦</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${nokosmMask(it.number)}</code>\n💰 Harga : ${toRupiah(it.price)}${it.desc ? `\n📝 ${escCP(it.desc)}` : ""}\n\n🍂 <i>Setelah bayar, nomor lengkap dikirim otomatis. Kode OTP dikirim admin lewat bot ini saat kamu login.</i></blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `nokosm_pay_${it.id}`, style: "primary" }],
      [{ text: "KEMBALI", callback_data: `nokosm_cat_${it.cat}_0`, style: "primary" }]
    ] }
  });
});

bot.action(/^nokosm_pay_(\w+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "nokosm_pay")) return;
  const userId = ctx.from.id;
  if (activeTransactions[userId]) return ctx.answerCbQuery("Ada transaksi pending. Ketik /cancel dulu.", { show_alert: true }).catch(() => {});
  const list = readNokosm();
  const it = list.find((x) => x.id === ctx.match[1]);
  if (!it || !nokosmIsFree(it, userId)) return ctx.answerCbQuery("Nomor sudah tidak tersedia", { show_alert: true }).catch(() => {});
  nokosmRelease(userId);
  const list2 = readNokosm();
  const it2 = list2.find((x) => x.id === ctx.match[1]);
  it2.reservedBy = userId; it2.reservedUntil = Date.now() + NOKOSM_HOLD_MS;
  saveNokosm(list2);
  await ctx.answerCbQuery().catch(() => {});
  try { await ctx.deleteMessage(); } catch (e) {}
  const c = NOKOSM_CATS[it2.cat];
  await handlePayment(ctx, it2.price, `NOKOS ${c.label} ${nokosmMask(it2.number)}`, { type: "nokosm", itemId: it2.id, cat: it2.cat, price: it2.price });
});

// ───────── DELIVERY (dipanggil dari sendProductToUser) ─────────
async function deliverNokosm(ctx, productData, testimoniResult) {
  const userId = ctx.from.id;
  const userNameFull = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
  const list = readNokosm();
  const it = list.find((x) => x.id === productData.itemId);
  if (!it || (it.status === "sold" && String(it.soldTo) !== String(userId))) {
    await bot.telegram.sendMessage(userId, "<blockquote>⚠️ <b>Nomor sudah tidak tersedia.</b>\nPembayaran kamu tercatat, owner akan segera menghubungi untuk ganti nomor / refund.</blockquote>", { parse_mode: "HTML" }).catch(() => {});
    for (const a of nokosmAdminIds()) await bot.telegram.sendMessage(a, `<blockquote><b>⚠️ NOKOS BENTROK</b>\nUser <code>${userId}</code> (${escCP(userNameFull)}) sudah bayar ${toRupiah(productData.price)} tapi nomor tidak tersedia. Hubungi user untuk ganti/refund.</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
    return;
  }
  it.status = "sold"; it.soldTo = userId; it.soldAt = Date.now(); it.soldName = userNameFull; it.soldUsername = ctx.from.username || "";
  delete it.reservedBy; delete it.reservedUntil;
  saveNokosm(list);
  const c = NOKOSM_CATS[it.cat];
  await bot.telegram.sendMessage(userId, `<blockquote><b>✅ 𝗣𝗘𝗠𝗕𝗔𝗬𝗔𝗥𝗔𝗡 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟!</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${it.number}</code>\n💰 Harga : ${toRupiah(productData.price || it.price)}${it.desc ? `\n📝 ${escCP(it.desc)}` : ""}\n\n<b>Cara login:</b>\n1. Buka aplikasi (WA/Telegram/dll) → masukkan nomor di atas\n2. Setelah aplikasi minta kode, tekan tombol <b>Minta Kode OTP</b> di bawah\n3. Admin akan kirim kodenya lewat bot ini\n\n🍂 <i>Tekan tombol hanya setelah kamu siap login.</i></blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "📩  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗢𝗧𝗣", callback_data: `nokosm_req_${it.id}`, style: "primary" }]] }
  }).catch((e) => console.log("[NOKOS] kirim ke buyer gagal:", e.message));
  for (const a of nokosmAdminIds()) {
    await bot.telegram.sendMessage(a, `<blockquote><b>📲 𝗡𝗢𝗞𝗢𝗦 𝗧𝗘𝗥𝗝𝗨𝗔𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 Pembeli : ${escCP(userNameFull)} ${ctx.from.username ? "(@" + escCP(ctx.from.username) + ")" : ""}\n🆔 ID : <code>${userId}</code>\n🏷️ Kategori : ${c.icon} ${escCP(c.label)}\n📞 Nomor : <code>${it.number}</code>\n💰 Harga : ${toRupiah(productData.price || it.price)}\n\n🍂 Tunggu pembeli menekan <b>Minta Kode OTP</b>.</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
  }
  try { await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `NOKOS ${c.label}`, productData.price || it.price); } catch (e) {}
}

// ───────── MINTA / KIRIM KODE OTP ─────────
bot.action(/^nokosm_req_(\w+)$/, async (ctx) => {
  const it = readNokosm().find((x) => x.id === ctx.match[1]);
  if (!it || String(it.soldTo) !== String(ctx.from.id)) return ctx.answerCbQuery("Nomor ini bukan milikmu", { show_alert: true }).catch(() => {});
  const list = readNokosm();
  const cur = list.find((x) => x.id === it.id);
  if (cur.reqAt && Date.now() - cur.reqAt < 15000) return ctx.answerCbQuery("Tunggu sebentar, permintaan sebelumnya masih diproses.", { show_alert: true }).catch(() => {});
  cur.reqAt = Date.now();
  saveNokosm(list);
  await ctx.answerCbQuery("✅ Permintaan dikirim ke admin. Tunggu kodenya ya.", { show_alert: true }).catch(() => {});
  const name = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
  for (const a of nokosmAdminIds()) {
    await bot.telegram.sendMessage(a, `<blockquote><b>📩 𝗣𝗘𝗥𝗠𝗜𝗡𝗧𝗔𝗔𝗡 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣 (𝗡𝗢𝗞𝗢𝗦)</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n👤 Pembeli : ${escCP(name)} ${ctx.from.username ? "(@" + escCP(ctx.from.username) + ")" : ""}\n📞 Nomor : <code>${it.number}</code>\n\n🍂 Login ke nomor ini, lalu tekan tombol dan kirim kode yang masuk.</blockquote>`, {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "✉️  𝗞𝗶𝗿𝗶𝗺 𝗞𝗼𝗱𝗲 𝗞𝗲 𝗣𝗲𝗺𝗯𝗲𝗹𝗶", callback_data: `nokosm_send_${it.id}`, style: "primary" }]] }
    }).catch(() => {});
  }
});

bot.action(/^nokosm_send_(\w+)$/, async (ctx) => {
  if (!nokosmIsAdmin(ctx.from.id)) return ctx.answerCbQuery("Khusus admin", { show_alert: true }).catch(() => {});
  const it = readNokosm().find((x) => x.id === ctx.match[1]);
  if (!it || !it.soldTo) return ctx.answerCbQuery("Data tidak ditemukan", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "NOKOSM_SEND_CODE", itemId: it.id };
  await safeReply(ctx, `<blockquote><b>✉️ KIRIM KODE OTP</b>\n📞 Nomor : <code>${it.number}</code>\n\nKetik kode yang masuk (angka saja). Bot langsung meneruskan ke pembeli.</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: "nokosm_admin_cancel", style: "primary" }]] }
  });
});

bot.action("nokosm_admin_cancel", async (ctx) => {
  if (userState[ctx.from.id]?.step?.startsWith("NOKOSM_")) delete userState[ctx.from.id];
  await ctx.answerCbQuery("Dibatalkan").catch(() => {});
  try { await ctx.deleteMessage(); } catch (e) {}
});

bot.action(/^nokosm_done_(\w+)$/, async (ctx) => {
  const it = readNokosm().find((x) => x.id === ctx.match[1]);
  if (!it || String(it.soldTo) !== String(ctx.from.id)) return ctx.answerCbQuery("Bukan nomor milikmu", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery("Terima kasih! 🍂").catch(() => {});
  try { await ctx.editMessageReplyMarkup({ inline_keyboard: [] }); } catch (e) {}
  for (const a of nokosmAdminIds()) await bot.telegram.sendMessage(a, `<blockquote>✅ Pembeli <code>${ctx.from.id}</code> berhasil login ke <code>${it.number}</code>.</blockquote>`, { parse_mode: "HTML" }).catch(() => {});
});

// ───────── MENU OWNER ─────────
function showNokosmOwnerMenu(ctx) {
  if (!nokosmIsOwner(ctx.from.id)) return;
  const list = readNokosm();
  const stat = Object.entries(NOKOSM_CATS).map(([k, c]) => `${c.icon} ${c.label}: ${list.filter((x) => x.cat === k && x.status === "available").length} stok`).join("\n");
  const sold = list.filter((x) => x.status === "sold").length;
  return editMenuMessage(ctx, `<blockquote><b>📲 𝗢𝗪𝗡𝗘𝗥 — 𝗡𝗢𝗞𝗢𝗦</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n${stat}\n✅ Terjual: ${sold}</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "➕  𝗔𝗱𝗱 𝗡𝗼𝗺𝗼𝗿", callback_data: "owner_nokosm_add", style: "primary" }],
      [{ text: "📋  𝗦𝘁𝗼𝗸 / 𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿", callback_data: "owner_nokosm_stock", style: "primary" }],
      [{ text: "KEMBALI", callback_data: "menu_owner", style: "primary" }]
    ] }
  });
}

bot.action("owner_nokosm", async (ctx) => {
  if (!nokosmIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  if (userState[ctx.from.id]?.step?.startsWith("NOKOSM_")) delete userState[ctx.from.id];
  return showNokosmOwnerMenu(ctx);
});

bot.action("owner_nokosm_add", async (ctx) => {
  if (!nokosmIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const rows = Object.entries(NOKOSM_CATS).map(([k, c]) => [{ text: `${c.icon}  ${boldSans(c.label)}`, callback_data: `owner_nokosm_addcat_${k}`, style: c.style }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_nokosm", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>➕ 𝗔𝗗𝗗 𝗡𝗢𝗠𝗢𝗥 𝗡𝗢𝗞𝗢𝗦</b>\nNomor mau ditambahkan ke kategori yang mana?</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_nokosm_addcat_(wa|tg|lain)$/, async (ctx) => {
  if (!nokosmIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const cat = ctx.match[1], c = NOKOSM_CATS[cat];
  userState[ctx.from.id] = { step: "NOKOSM_ADD", cat };
  return editMenuMessage(ctx, `<blockquote><b>➕ ADD NOMOR — ${c.icon} ${escCP(c.label)}</b>\n\nKirim nomor dengan format:\n<code>nomor|harga|deskripsi</code>\n\nContoh:\n<code>+6281234567890|15000|Fresh, belum pernah dipakai</code>\n\n1 baris = 1 nomor (boleh banyak baris sekaligus). Deskripsi boleh dikosongkan / diisi -</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: "owner_nokosm", style: "primary" }]] }
  });
});

bot.action("owner_nokosm_stock", async (ctx) => {
  if (!nokosmIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const list = readNokosm();
  const rows = Object.entries(NOKOSM_CATS).map(([k, c]) => [{ text: `${c.icon}  ${boldSans(c.label)} (${list.filter((x) => x.cat === k && x.status === "available").length})`, callback_data: `owner_nokosm_list_${k}`, style: c.style }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_nokosm", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>📋 𝗦𝗧𝗢𝗞 𝗡𝗢𝗞𝗢𝗦</b>\nPilih kategori:</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_nokosm_list_(wa|tg|lain)$/, async (ctx) => {
  if (!nokosmIsOwner(ctx.from.id)) return;
  await ctx.answerCbQuery().catch(() => {});
  const cat = ctx.match[1], c = NOKOSM_CATS[cat];
  const items = readNokosm().filter((x) => x.cat === cat && x.status === "available").slice(0, 40);
  const rows = items.map((it) => [{ text: `🗑 ${it.number} • ${toRupiah(it.price)}`, callback_data: `owner_nokosm_del_${it.id}`, style: "primary" }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_nokosm_stock", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>${c.icon} ${escCP(c.label)}</b>\n${items.length ? "Tekan nomor untuk menghapus:" : "Stok kosong."}</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

bot.action(/^owner_nokosm_del_(\w+)$/, async (ctx) => {
  if (!nokosmIsOwner(ctx.from.id)) return;
  const list = readNokosm();
  const i = list.findIndex((x) => x.id === ctx.match[1] && x.status === "available");
  if (i < 0) return ctx.answerCbQuery("Nomor tidak ditemukan / sudah terjual", { show_alert: true }).catch(() => {});
  const cat = list[i].cat;
  list.splice(i, 1);
  saveNokosm(list);
  await ctx.answerCbQuery("Nomor dihapus").catch(() => {});
  const items = list.filter((x) => x.cat === cat && x.status === "available").slice(0, 40);
  const c = NOKOSM_CATS[cat];
  const rows = items.map((it) => [{ text: `🗑 ${it.number} • ${toRupiah(it.price)}`, callback_data: `owner_nokosm_del_${it.id}`, style: "primary" }]);
  rows.push([{ text: "KEMBALI", callback_data: "owner_nokosm_stock", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>${c.icon} ${escCP(c.label)}</b>\n✅ Dihapus. ${items.length ? "Tekan nomor untuk menghapus:" : "Stok kosong."}</blockquote>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

// ───────── INPUT TEKS OWNER/ADMIN (dipanggil dari handler text) ─────────
async function handleNokosmText(ctx) {
  const userId = ctx.from.id;
  const state = userState[userId];
  if (!state || !String(state.step).startsWith("NOKOSM_") || ctx.chat.type !== "private") return false;
  const text = ctx.message.text;

  if (state.step === "NOKOSM_ADD" && nokosmIsOwner(userId)) {
    const { items, errs } = nokosmParseLines(text, state.cat);
    if (!items.length) { await safeReply(ctx, `❌ ${errs.join("\n") || "Tidak ada data."}\n\nCoba kirim lagi dengan format nomor|harga|deskripsi`); return true; }
    const list = readNokosm();
    let added = 0, dup = 0;
    for (const x of items) {
      if (list.some((y) => y.number === x.number && y.status !== "sold")) { dup++; continue; }
      list.push({ id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, cat: x.cat, number: x.number, price: x.price, desc: x.desc, status: "available", createdAt: Date.now() });
      added++;
    }
    saveNokosm(list);
    const cat = state.cat, c = NOKOSM_CATS[cat];
    if (added > 0) {
      const addedItems = list.slice(-added);
      notifRestok("restok", [
        ["Nama Produk", `NOKOS - ${c.label}`],
        ["Jumlah Ditambah", `${added} nomor`],
        ["Harga", priceRange(addedItems)],
        ["Nomor", addedItems.slice(0, 5).map((x) => maskNumber(x.number)).join(", ") + (added > 5 ? ` +${added - 5} lagi` : "")],
        ["Stok Kategori", `${list.filter((x) => x.cat === cat && x.status === "available").length} nomor`],
      ]);
    }
    // tetap di mode tambah: owner bisa kirim nomor berikutnya terus-menerus sampai menekan SELESAI
    await safeReply(ctx, `<blockquote><b>✅ NOMOR DITAMBAHKAN</b>\n📨 Kirim nomor berikutnya, atau tekan <b>Selesai</b> kalau stok sudah habis ditambah.\n${c.icon} Kategori: ${escCP(c.label)}\n➕ Berhasil: ${added}${dup ? `\n♻️ Duplikat dilewati: ${dup}` : ""}${errs.length ? `\n⚠️ Gagal:\n${errs.map(escCP).join("\n")}` : ""}</blockquote>`, {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "✅ 𝗦𝗲𝗹𝗲𝘀𝗮𝗶", callback_data: "owner_nokosm", style: "success" }]] }
    });
    return true;
  }

  if (state.step === "NOKOSM_SEND_CODE" && nokosmIsAdmin(userId)) {
    const code = text.trim();
    if (!code || code.length > 40) { await safeReply(ctx, "Kode tidak valid, kirim ulang."); return true; }
    const it = readNokosm().find((x) => x.id === state.itemId);
    if (!it || !it.soldTo) { delete userState[userId]; await safeReply(ctx, "Data nomor tidak ditemukan."); return true; }
    try {
      await bot.telegram.sendMessage(it.soldTo, `<blockquote><b>🔐 𝗞𝗢𝗗𝗘 𝗢𝗧𝗣</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📞 Nomor : <code>${it.number}</code>\n🔑 Kode : <code>${escCP(code)}</code>\n\n🍂 Masukkan kode ini di aplikasi. Kalau salah/expired, minta lagi.</blockquote>`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [
          [{ text: "✅  𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗟𝗼𝗴𝗶𝗻", callback_data: `nokosm_done_${it.id}`, style: "primary" }],
          [{ text: "🔄  𝗠𝗶𝗻𝘁𝗮 𝗞𝗼𝗱𝗲 𝗟𝗮𝗴𝗶", callback_data: `nokosm_req_${it.id}`, style: "primary" }]
        ] }
      });
      delete userState[userId];
      await safeReply(ctx, `✅ Kode terkirim ke pembeli (<code>${it.soldTo}</code>).`, { parse_mode: "HTML" });
    } catch (e) {
      await safeReply(ctx, `❌ Gagal kirim ke pembeli: ${escCP(e.message)}`);
    }
    return true;
  }
  return false;
}

bot.action("custom_products", async (ctx) => {
  if (!await requirePrivateChat(ctx, "custom_products")) return;
  await ctx.answerCbQuery().catch(() => {});
  return showCustomList(ctx);
});
function showCustomList(ctx) {
  const db = readDb();
  const products = db.customProducts || [];
  if (!products.length) return editMenuMessage(ctx, "Belum ada produk tambahan yang tersedia.", { reply_markup: { inline_keyboard: [[{ text: "🔙 Kembali", callback_data: "shop_menu", style: "primary" }]] } });
  const rows = products.map((p, i) => [{ text: `🛍️ ${p.name}`, callback_data: `uprole_c_${i}`, style: "primary" }]);
  rows.push([{ text: "🔙 Kembali", callback_data: "shop_menu", style: "primary" }]);
  return editMenuMessage(ctx, "<b>🛍️ PRODUK TAMBAHAN</b>\nPilih produk yang ingin dibeli:", { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
}

bot.action(/^custom_buy_(\d+)(?:_(\d+))?$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "custom_buy")) return;
  await ctx.answerCbQuery().catch(() => {});
  const i = Number(ctx.match[1]);
  if (ctx.match[2] === undefined) return showCustomService(ctx, i);
  return showCustomConfirm(ctx, i, Number(ctx.match[2]), `uprole_c_${i}`);
});

bot.action(/^custom_pay_(\d+)(?:_(\d+))?$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "custom_pay")) return;
  const db = readDb();
  const i = Number(ctx.match[1]);
  const j = ctx.match[2] === undefined ? null : Number(ctx.match[2]);
  const p = db.customProducts?.[i];
  const role = j !== null ? p?.roles?.[j] : null;
  if (!p || (j !== null && !role)) return ctx.answerCbQuery("Produk tidak tersedia", { show_alert: true });
  await ctx.answerCbQuery().catch(() => {});
  const price = Number(role ? role.price : p.price);
  try { await ctx.deleteMessage(); } catch (e) {}
  await handlePayment(ctx, price, role ? `${p.name} ${role.name}` : p.name, { type: "custom_link", index: i, productId: p.id, roleIndex: j, price });
});

// ───────── UP ROLE (tombol Up Role di /start) ─────────
// Semua role, jenis role, harga, nama grup & link grup diatur lewat config.js -> roles (bukan lewat bot).
// Role layanan disimpan di database (bisa ditambah/dihapus lewat bot: Setting Owner > Kelola Layanan).
// Pertama kali, isi config.roles otomatis disalin ke database.
function getRoles() {
  try {
    const db = readDb();
    if (!Array.isArray(db.roles)) { db.roles = Array.isArray(config.roles) ? JSON.parse(JSON.stringify(config.roles)) : []; saveDb(db); }
    return db.roles;
  } catch (e) { return Array.isArray(config.roles) ? config.roles : []; }
}

bot.action("menu_up_role", async (ctx) => {
  if (!await requirePrivateChat(ctx, "menu_up_role")) return;
  await ctx.answerCbQuery().catch(() => {});
  const roles = getRoles();
  const B = (t) => boldSans(String(t).toUpperCase());
  const rows = [];
  // Setiap kategori satu tombol per baris; warna bergilir setiap menu dibuka.
  const serviceColorCycle = ["success", "primary", "danger"];
  const serviceColorOffset = (globalThis.__raraServiceColorRound = ((globalThis.__raraServiceColorRound || 0) + 1)) % serviceColorCycle.length;
  let serviceButtonIndex = 0;
  const serviceStyle = () => serviceColorCycle[(serviceButtonIndex++ + serviceColorOffset) % serviceColorCycle.length];
  // SEMUA LAYANAN ada di MENU LAYANAN
  // MENU SCRIPT -> pindah jadi tombol ORDER SCRIPT di /start.
  // ORDER NOKTEL / ORDER NOKOS -> pindah jadi tombol ORDER NUMBER di /start.
  // LAYANAN RARA (role) - atur lewat config.js -> roles
  for (let i = 0; i < roles.length; i += 1) {
    rows.push([{
      text: `${B(roles[i].name)}`, callback_data: `uprole_g_${i}`, style: serviceStyle()
    }]);
  }
  const customList = readDb().customProducts || [];
  customList.forEach((cp, ci) => {
    rows.push([{ text: `${B(cp.name)}`, callback_data: `uprole_c_${ci}`, style: serviceStyle() }]);
  });
  rows.push([{ text: `${B("KEMBALI")}`, callback_data: "back_home", style: serviceStyle() }]);
  const serviceCaption = `<b>${B("ROLE LAYANAN")}</b>\n\n${B("Silakan pilih layanan yang ingin Anda beli:")}\n\nPilih kategori produk di bawah untuk melihat pilihan dan detailnya.`;
  // Tanpa banner statis: teks menu dan tombol kategori berada dalam satu pesan.
  // Daftar kategori dibangun dari config.roles dan database.customProducts,
  // sehingga produk tambahan yang disimpan owner ikut muncul otomatis.
  try { await ctx.deleteMessage(); } catch (e) {}
  await ctx.telegram.sendMessage(ctx.chat.id, serviceCaption, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: rows }
  });
  return;
});

bot.action(/^uprole_g_(\d+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "uprole_g")) return;
  const gi = Number(ctx.match[1]);
  const g = getRoles()[gi];
  if (!g) return ctx.answerCbQuery("Role tidak tersedia", { show_alert: true });
  await ctx.answerCbQuery().catch(() => {});
  const types = g.types || [];
  const rows = [];
  for (let i = 0; i < types.length; i += 1) {
    rows.push(types.slice(i, i + 1).map((t, k) => ({
      text: `${boldSans(String(t.name).toUpperCase())} • ${toRupiah(t.price)}`, callback_data: `uprole_t_${gi}_${i + k}`, style: (i + k) % 2 === 0 ? "success" : "primary"
    })));
  }
  rows.push([{ text: "KEMBALI", callback_data: "menu_up_role", style: "primary" }]);
  return editMenuMessage(ctx, `<blockquote><b>🛠️ 𝗟𝗔𝗬𝗔𝗡𝗔𝗡 ${boldSans(String(g.name).toUpperCase())}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🍂 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗣𝗶𝗹𝗶𝗵 𝗝𝗲𝗻𝗶𝘀 𝗥𝗼𝗹𝗲:</blockquote>`, {
    parse_mode: "HTML", reply_markup: { inline_keyboard: rows }
  });
});

bot.action(/^uprole_t_(\d+)_(\d+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "uprole_t")) return;
  const [gi, ti] = [Number(ctx.match[1]), Number(ctx.match[2])];
  const g = getRoles()[gi]; const t = g && (g.types || [])[ti];
  if (!t) return ctx.answerCbQuery("Role tidak tersedia", { show_alert: true });
  await ctx.answerCbQuery().catch(() => {});
  const esc = (x) => String(x).replace(/[&<>]/g, "");
  return editMenuMessage(ctx, `<blockquote><b>🛠️ 𝗞𝗢𝗡𝗙𝗜𝗥𝗠𝗔𝗦𝗜 𝗟𝗔𝗬𝗔𝗡𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ Role : ${esc(g.name)} — ${esc(t.name)}\n💰 Harga : ${toRupiah(t.price)}${g.groupUrl ? `\n👥 Grup : ${esc(g.groupName || g.name)}` : ""}\n\n🍂 <i>Setelah pembayaran berhasil, bot mengirim ${g.groupUrl ? "link grup untuk join" : "info role"} otomatis.</i></blockquote>`, {
    parse_mode: "HTML",
   
    reply_markup: { inline_keyboard: [
      [{ text: "✅  𝗕𝗮𝘆𝗮𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `uprole_pay_${gi}_${ti}`, style: "primary" }],
      [{ text: "KEMBALI", callback_data: `uprole_g_${gi}`, style: "primary" }]
    ] }
  });
});

bot.action(/^uprole_pay_(\d+)_(\d+)$/, async (ctx) => {
  if (!await requirePrivateChat(ctx, "uprole_pay")) return;
  const [gi, ti] = [Number(ctx.match[1]), Number(ctx.match[2])];
  const g = getRoles()[gi]; const t = g && (g.types || [])[ti];
  if (!t) return ctx.answerCbQuery("Role tidak tersedia", { show_alert: true });
  await ctx.answerCbQuery().catch(() => {});
  try { await ctx.deleteMessage(); } catch (e) {}
  await handlePayment(ctx, Number(t.price), `Role ${g.name} ${t.name}`, { type: "up_role", g: gi, t: ti, price: Number(t.price) });
});

// ───────── ORDER NUMBER (pengganti tombol Owner Bot di /start) ─────────
// Nomor Telegram = NOKTEL, Nomor WhatsApp = NOKOS. Transaksi tetap seperti biasa.
bot.action("menu_order_number", async (ctx) => {
  if (!await requirePrivateChat(ctx, "menu_order_number")) return;
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15");
  let wa = 0, tg = 0;
  try { wa = readNokosm().filter((x) => x.cat === "wa" && x.status === "available").length; } catch (e) {}
  try { tg = readNoktel().filter((x) => x.status === "available").length; } catch (e) {}
  const html = U.rmJudul(U.ce("card"), U.mb("ORDER NOMOR"))
    + U.rmTabel([
      [`${U.ce("product")} Nomor WhatsApp`, wa ? `${U.ce("online")} <b>${wa}</b> tersedia` : `${U.ce("offline")} Stok kosong`],
      [`${U.ce("telegram")} Nomor Telegram`, tg ? `${U.ce("online")} <b>${tg}</b> tersedia` : `${U.ce("offline")} Stok kosong`],
    ])
    + U.rmLipat(`${U.ce("catatan")} <b>Cara order</b>`, "1. Pilih jenis nomor\n2. Pilih nomor yang tersedia\n3. Bayar lewat QRIS\n4. Nomor & kode OTP dikirim setelah pembayaran terverifikasi")
    + (wa || tg ? "" : U.rmSorot(`${U.ce("warning")} <b>STOK SEDANG KOSONG</b>\nBelum ada nomor tersedia. Silakan cek lagi nanti.`))
    + U.rmCatatan("Semua nomor sudah diverifikasi owner.");
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: { inline_keyboard: [
    [U.btn("Nomor WhatsApp", "menu_nokosm", "success", "product"), U.btn("Nomor Telegram", "menu_noktel", "primary", "telegram")],
    [U.btnHome()],
  ] } });
});

bot.action("menu_owner", (ctx) => {
  ctx.answerCbQuery().catch(()=>{});
  // keluar dari mode tambah script (kalau lagi menunggu file / detail)
  const st = userState[ctx.from.id];
  if (st && (st.step === "WAITING_SCRIPT_FILE" || st.step === "WAITING_SCRIPT_DETAIL")) delete userState[ctx.from.id];
  showOwnerMenu(ctx);
})

// ───────── DELETE NUMBER (owner): pilih Telegram atau WhatsApp, lalu hapus nomornya ─────────
bot.action("owner_delnum", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  await ctx.answerCbQuery().catch(() => {});
  let tg = 0, wa = 0;
  try { tg = readNoktel().filter((x) => x.status === "available").length; } catch (e) {}
  try { wa = readNokosm().filter((x) => x.cat === "wa" && x.status === "available").length; } catch (e) {}
  return editMenuMessage(ctx, `<blockquote><b>🗑 𝗗𝗘𝗟𝗘𝗧𝗘 𝗡𝗨𝗠𝗕𝗘𝗥</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n✈️ Nomor Telegram: ${tg} stok\n💬 Nomor WhatsApp: ${wa} stok\n\n🍂 Pilih jenis nomor yang ingin dihapus:</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "✈️  𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿 𝗧𝗲𝗹𝗲𝗴𝗿𝗮𝗺", callback_data: "owner_noktel_stock", style: "primary" }],
      [{ text: "💬  𝗛𝗮𝗽𝘂𝘀 𝗡𝗼𝗺𝗼𝗿 𝗪𝗵𝗮𝘁𝘀𝗔𝗽𝗽", callback_data: "owner_nokosm_list_wa", style: "primary" }],
      [{ text: "KEMBALI", callback_data: "menu_owner", style: "primary" }]
    ] }
  });
});


async function showDoKeysMenu(ctx) {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  await ctx.answerCbQuery().catch(() => {});

  const loadingMsg = await ctx.reply("<blockquote>⏳ <b>Mengecek status semua API Key DO...</b></blockquote>", { parse_mode: "HTML" }).catch(() => null);

  let statusList = [];
  try {
    statusList = await getAllDoKeyStatus();
  } catch(e) {
    statusList = Array.from({length: 5}, (_, i) => ({ index: i+1, key: "", status: "empty", count: 0, sisa: 0 }));
  }

  if (loadingMsg) await ctx.telegram.deleteMessage(ctx.chat.id, loadingMsg.message_id).catch(() => {});

  const maxPerKey = config.maxDropletPerKey || 10;
  let teks = `<blockquote><b>🔑 𝗦𝗘𝗧𝗧𝗜𝗡𝗚 𝗔𝗣𝗜 𝗞𝗘𝗬 𝗗𝗜𝗚𝗜𝗧𝗔𝗟𝗢𝗖𝗘𝗔𝗡</b>\n━━━━━━━━━━━━━━━━━━━━\n\n`;

  for (const s of statusList) {
    let icon = "⬜";
    let statusTxt = "Kosong";
    if (s.status === "active") { icon = "🟢"; statusTxt = `Aktif | ${s.count}/${maxPerKey} droplet | Sisa: ${s.sisa}`; }
    else if (s.status === "locked") { icon = "🔴"; statusTxt = `LOCKED / Error`; }
    const keyPreview = s.key ? `<code>...${s.key.slice(-10)}</code>` : "<i>Belum diisi</i>";
    teks += `${icon} <b>Key #${s.index}:</b> ${keyPreview}\n└ ${statusTxt}\n\n`;
  }

  teks += `📌 <i>Tekan tombol untuk ganti/isi API Key</i></blockquote>`;

  const keyboard = statusList.map(s => {
    let label = "";
    if (s.status === "active") label = `🟢 Key #${s.index} (Sisa ${s.sisa})`;
    else if (s.status === "locked") label = `🔴 Key #${s.index} (LOCKED - Ganti)`;
    else label = `⬜ Key #${s.index} (Kosong - Isi)`;
    return [Markup.button.callback(label, `do_set_key:${s.index}`)];
  });

  keyboard.push([Markup.button.callback("🔄 Refresh Status", "owner_do_keys")]);
  keyboard.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "owner_layanan", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);

  await editMenuMessage(ctx, teks, {
    parse_mode: "HTML",
    ...Markup.inlineKeyboard(keyboard)
  });
}

bot.action("owner_do_keys", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return ctx.answerCbQuery("🚫 Bukan Owner!").catch(()=>{});
  await showDoKeysMenu(ctx);
});

bot.action(/do_set_key:(\d+)/, async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return ctx.answerCbQuery("🚫 Bukan Owner!").catch(()=>{});
  await ctx.answerCbQuery().catch(() => {});

  const keyIndex = parseInt(ctx.match[1]);
  userState[ctx.from.id] = { step: "WAITING_DO_APIKEY", keyIndex };

  await editMenuMessage(ctx,
    `<blockquote>🔑 <b>GANTI API KEY DO #${keyIndex}</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
    `Kirim API Key DigitalOcean baru untuk <b>Key #${keyIndex}</b>.\n\n` +
    `📌 Format: <code>dop_v1_xxxxxxxx...</code>\n\n` +
    `Kirim <code>-</code> (strip) untuk <b>mengosongkan</b> key ini.</blockquote>`,
    {
      parse_mode: "HTML",
      ...Markup.inlineKeyboard([[{ text: "❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻", callback_data: "owner_do_keys", style: "primary" }]])
    }
  );
});


bot.action("list_vps_orders", async (ctx) => {
  if (ctx.from.id !== config.ownerId) {
    return ctx.answerCbQuery("❌ Hanya owner yang boleh melihat order VPS!", { show_alert: true });
  }
  
  const vpsPath = "./database/data_vps.json";
  
  if (!fs.existsSync(vpsPath)) {
    return safeReply(ctx, "<blockquote>📭 Belum ada data VPS yang terjual.</blockquote>", { 
      parse_mode: "HTML" 
    });
  }
  
  try {
    const vpsDB = JSON.parse(fs.readFileSync(vpsPath));
    
    if (!Array.isArray(vpsDB) || vpsDB.length === 0) {
      return safeReply(ctx, "<blockquote>📭 Belum ada data VPS yang terjual.</blockquote>", { 
        parse_mode: "HTML" 
      });
    }
    
    let message = "<b>📋 DAFTAR ORDER VPS</b>\n\n";
    
    vpsDB.forEach((vps, i) => {
      message += `<b>${i + 1}. ${vps.hostname}</b>\n`;
      message += `<code>   User:</code> ${vps.username} (${vps.userId})\n`;
      message += `<code>   IP:</code> ${vps.ip}\n`;
      message += `<code>   Region:</code> ${vps.region}\n`;
      message += `<code>   DropletID:</code> <code>${vps.dropletId}\n<code>`;
      message += `<code>   Paket:</code> ${vps.paket}\n`;
      message += `<code>   Harga:</code> ${toRupiah(vps.harga)}\n`;
      message += `<code>   Tanggal:</code> ${vps.created}\n\n`;
    });
    
    await safeReply(ctx, message, {
      parse_mode: "HTML",
      ...Markup.inlineKeyboard([
        [Markup.button.callback("𝗞𝗲𝗺𝗯𝗮𝗹𝗶", "menu_owner")]
      ])
    });
    
  } catch (error) {
    console.error("Error reading VPS data:", error);
    safeReply(ctx, "<blockquote>❌ Gagal membaca data VPS.</blockquote>", { 
      parse_mode: "HTML" 
    });
  }
})

bot.action("backup_database", async (ctx) => {
  if (ctx.from.id !== config.ownerId) {
    return ctx.answerCbQuery("❌ Hanya owner yang boleh backup!", { show_alert: true });
  }
  
  await ctx.answerCbQuery("⏳ Memproses Full Backup...", { show_alert: false });
  await safeReply(ctx, "<blockquote>📦 <b>Sedang mempacking seluruh Source Code & Database...</b>\n<i>Mohon tunggu, proses tergantung ukuran file.</i></blockquote>", { parse_mode: "HTML" });
  
  createAndSendFullBackup(ctx, false);
})

bot.action("manual_payments_menu", (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  ctx.answerCbQuery().catch(()=>{});
  
  const payments = readManualPayments();
  const pendingCount = payments.filter(p => p.status === "pending").length;
  
  safeReply(ctx, `<blockquote><b>🧾 𝗠𝗲𝗻𝘂 𝗣𝗮𝘆𝗺𝗲𝗻𝘁 𝗠𝗮𝗻𝘂𝗮𝗹</b>\n<b>𝖯𝖾𝗇𝖽𝗂𝗇𝗀:</b> ${pendingCount}</blockquote>`, {
    parse_mode: "HTML",
    ...Markup.inlineKeyboard([
      [ Markup.button.callback("📋 𝗟𝗶𝘀𝘁 𝗣𝗲𝗻𝗱𝗶𝗻𝗴", "list_pending_payments") ],
      [ Markup.button.callback("📜 𝗔𝗹𝗹 𝗣𝗮𝘆𝗺𝗲𝗻𝘁", "list_all_payments") ],
      [ Markup.button.callback("𝗞𝗲𝗺𝗯𝗮𝗹𝗶", "menu_owner") ]
    ])
  });
})

bot.action("list_pending_payments", (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("🚫 𝗞𝗮𝗺𝘂 𝗕𝘂𝗸𝗮𝗻𝗹𝗮𝗵 𝗢𝘄𝗻𝗲𝗿 𝗕𝗼𝘁!");
  
  const payments = readManualPayments();
  const pending = payments.filter(p => p.status === "pending");
  
  if (pending.length === 0) {
    safeReply(ctx, "⏳ 𝗧𝗶𝗱𝗮𝗸 𝗔𝗱𝗮 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗬𝗮𝗻𝗴 𝗦𝗲𝗱𝗮𝗻𝗴 𝗣𝗲𝗻𝗱𝗶𝗻𝗴");
    return showOwnerMenu(ctx);
  }
  
  let message = "<b>📋 𝗗𝗮𝘁𝗮 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗣𝗲𝗻𝗱𝗶𝗻𝗴</b>\n\n";
  pending.forEach((p, i) => {
    message += `<b>${i+1}. ${p.userName} (${p.userId})</b>\n`;
    message += `<code>   𝗜𝘁𝗲𝗺 :</code> ${p.itemName}\n`;
    message += `<code>   𝗔𝗺𝗼𝘂𝗻𝘁 :</code> ${toRupiah(p.amount)}\n`;
    message += `<code>   𝗧𝗶𝗺𝗲 :</code> ${new Date(p.timestamp).toLocaleString()}\n`;
    message += `   [Verify](tg://user?id=${p.userId})\n\n`;
  });
  
  safeReply(ctx, message, {
    parse_mode: "HTML",
    ...Markup.inlineKeyboard([
      [ Markup.button.callback("𝗞𝗲𝗺𝗯𝗮𝗹𝗶", "manual_payments_menu") ]
    ])
  });
})

bot.action("list_all_payments", (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  
  const payments = readManualPayments();
  
  if (payments.length === 0) {
    safeReply(ctx, "❌ 𝗕𝗲𝗹𝘂𝗺 𝗔𝗱𝗮 𝗥𝗶𝘄𝗮𝘆𝗮𝘁 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗠𝗮𝗻𝘂𝗮𝗹.");
    return showOwnerMenu(ctx);
  }
  
  let message = "<b>📜 𝗕𝗲𝗿𝗶𝗸𝘂𝘁 𝗥𝗶𝘄𝗮𝘆𝗮𝘁 𝗣𝗲𝗺𝗯𝗮𝘆𝗮𝗿𝗮𝗻 𝗠𝗮𝗻𝘂𝗮𝗹l</b>\n\n";
  payments.forEach((p, i) => {
    const statusEmoji = p.status === "𝗔𝗽𝗽𝗿𝗼𝘃𝗲𝗱" ? "✅" : p.status === "𝗥𝗲𝗷𝗲𝗰𝘁𝗲𝗱" ? "❌" : "⏳";
    message += `<b>${i+1}. ${statusEmoji} ${p.userName}</b>\n`;
    message += `<code>   𝗜𝘁𝗲𝗺 :</code> ${p.itemName}\n`;
    message += `<code>   𝗔𝗺𝗼𝘂𝗻𝘁 :</code> ${toRupiah(p.amount)}\n`;
    message += `<code>   𝗦𝘁𝗮𝘁𝘂𝘀 :</code> ${p.status}\n`;
    message += `<code>   𝗧𝗶𝗺𝗲 :</code> ${new Date(p.timestamp).toLocaleString()}\n\n`;
  });
  
  safeReply(ctx, message, {
    parse_mode: "HTML",
    ...Markup.inlineKeyboard([
      [ Markup.button.callback("𝗞𝗲𝗺𝗯𝗮𝗹𝗶", "manual_payments_menu") ]
    ])
  });
})

function paymentMenuView() {
  const U = require("./lib/ui15"), st = require("./lib/settings15"), kipay = require("./lib/kipay");
  const av = paymentAvail();
  const key = kipay.cfg().key;
  const html = U.rmJudul(U.ce("Qris"), U.mb("SETTING PAYMENT"))
    + U.rmTabel([
      [`${U.ce("Qris")} QRIS Manual`, st.get("qrisManual") !== false ? (av.manual ? `${U.ce("online")} Aktif` : `${U.ce("offline")} Aktif, tapi foto QRIS tidak ada`) : `${U.ce("offline")} Dimatikan`],
      [`${U.ce("lightning")} QRIS Otomatis (KiPay)`, st.get("qrisAuto") !== false ? (av.auto ? `${U.ce("online")} Aktif` : `${U.ce("offline")} Aktif, tapi apikey kosong`) : `${U.ce("offline")} Dimatikan`],
      [`${U.ce("password")} Apikey KiPay`, key ? `<code>${U.esc(key.slice(0, 8))}…${U.esc(key.slice(-4))}</code>` : `${U.ce("offline")} Belum diisi`],
    ])
    + U.rmLipat(`${U.ce("catatan")} <b>Cara kerja</b>`, "Pembeli memilih sendiri: <b>QRIS Manual</b> (kirim bukti, owner menekan Terima) atau <b>QRIS Otomatis</b> (KiPay, dicek otomatis & produk langsung terkirim).\nKalau hanya satu metode aktif, pembeli langsung diarahkan ke metode itu.\nGunakan apikey project <b>production</b> KiPay (apikey sandbox tidak mendeteksi pembayaran nyata).")
    + U.rmCatatan("Perubahan langsung berlaku.");
  const kb = { inline_keyboard: [
    [U.btn((st.get("qrisManual") !== false ? "✓ " : "") + "QRIS Manual", "toggle_qris_manual", st.get("qrisManual") !== false ? "success" : "danger", "Qris"),
     U.btn((st.get("qrisAuto") !== false ? "✓ " : "") + "QRIS Otomatis", "toggle_qris_auto", st.get("qrisAuto") !== false ? "success" : "danger", "lightning")],
    [U.btn("Isi Apikey KiPay", "set_kipay_key", "primary", "password"), U.btn("Tes Buat QRIS", "kipay_test", "primary", "refresh")],
    [U.btnBack("menu_setting", "Kembali")],
  ] };
  return { html, kb };
}
bot.action("change_payment", async (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  ctx.answerCbQuery().catch(() => {});
  const v = paymentMenuView();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});
bot.action(/^toggle_qris_(manual|auto)$/, async (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const k = ctx.match[1] === "manual" ? "qrisManual" : "qrisAuto";
  const on = require("./lib/settings15").toggle(k);
  await ctx.answerCbQuery(`${ctx.match[1] === "manual" ? "QRIS Manual" : "QRIS Otomatis"} ${on ? "AKTIF" : "NONAKTIF"}`).catch(() => {});
  const v = paymentMenuView();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});
bot.action("set_kipay_key", async (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "SET_KIPAY_KEY" };
  return safeReply(ctx, "<blockquote>Kirim <b>API Key KiPay</b> (contoh <code>qpg_pub_xxxx</code>) atau link pembayaran KiPay-mu. Pesan akan dihapus otomatis.</blockquote>", { parse_mode: "HTML" });
});
bot.action("kipay_test", async (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  await ctx.answerCbQuery("Membuat QRIS tes...").catch(() => {});
  return runKipayTest(ctx);
});
async function runKipayTest(ctx) {
  const kipay = require("./lib/kipay");
  try {
    const q = await kipay.createTransaction(1000, "TES-" + Date.now().toString().slice(-6));
    const png = q.qrString ? null : await kipay.getQrPng(q.trxId);
    const txt = `<blockquote><b>✅ KiPay berfungsi</b>\n\n<b>trx_id:</b> <code>${escHtml(q.trxId)}</code>\n<b>Mode:</b> ${escHtml(q.mode || "-")}\n<b>Nominal:</b> ${toRupiah(q.requested)} + kode unik ${q.uniqueCode} = <b>${toRupiah(q.amount)}</b>\n<b>QR:</b> ${q.qrString ? "qr_string diterima" : (png ? "qr.png diterima" : "TIDAK ada (cek project KiPay)")}\n${q.mode === "sandbox" ? "\n⚠️ Ini apikey SANDBOX. Tes bayar: /simqris " + escHtml(q.trxId) : ""}</blockquote>`;
    return safeReply(ctx, txt, { parse_mode: "HTML" });
  } catch (e) {
    return safeReply(ctx, `<blockquote><b>❌ KiPay GAGAL</b>\n\n<code>${escHtml(e.message)}</code>\n\nCek apikey (config.js > kipay.apiKey) dan pastikan project KiPay aktif &amp; saldo cukup.</blockquote>`, { parse_mode: "HTML" });
  }
}
bot.command("tesqris", async (ctx) => { if (String(ctx.from.id) !== String(config.ownerId)) return; return runKipayTest(ctx); });
bot.command("simqris", async (ctx) => {
  if (String(ctx.from.id) !== String(config.ownerId)) return;
  const id = String(ctx.message.text || "").split(/\s+/)[1];
  if (!id) return safeReply(ctx, "Format: /simqris TRX_ID", {});
  try { const r = await require("./lib/kipay").simulate(id); return safeReply(ctx, `✅ Simulasi bayar terkirim. Status: ${r.status}`, {}); }
  catch (e) { return safeReply(ctx, "❌ " + e.message, {}); }
});

bot.action("owner_panel", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const db = readDb();
  db.isPanelOpen = !db.isPanelOpen;
  saveDb(db);
  const status = db.isPanelOpen ? "🟢 𝗣𝗮𝗻𝗲𝗹 𝗢𝗻𝗹𝗶𝗻𝗲" : "🔴 𝗣𝗮𝗻𝗲𝗹 𝗢𝗳𝗳𝗹𝗶𝗻𝗲";
  safeReply(ctx, `<b>🚀 𝗦𝘁𝗮𝘁𝘂𝘀 𝗣𝗮𝗻𝗲𝗹 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴 :</b> ${status}`, { parse_mode: "HTML" });
})

bot.action("owner_panel_legal", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const db = readDb();
  db.isPanelLegalOpen = !db.isPanelLegalOpen;
  saveDb(db);
  const status = db.isPanelLegalOpen ? "🟢 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗢𝗻𝗹𝗶𝗻𝗲" : "🔴 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗢𝗳𝗳𝗹𝗶𝗻𝗲";
  safeReply(ctx, `<b>🚀 𝗦𝘁𝗮𝘁𝘂𝘀 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴 :</b> ${status}`, { parse_mode: "HTML" });
})

bot.action("owner_broadcast", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  ctx.answerCbQuery().catch(()=>{});
  userState[ctx.from.id] = { step: "WAITING_BROADCAST" };
  editMenuMessage(ctx, "📨 <b>𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗧𝗲𝗸𝘀/𝗙𝗼𝘁𝗼 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗞𝗮𝗺𝘂 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁..</b>\n🍂 𝗧𝗲𝗸𝗮𝗻 𝗕𝘂𝘁𝘁𝗼𝗻 𝗗𝗶𝗯𝗮𝘄𝗮𝗵 𝗨𝗻𝘁𝘂𝗸 𝗠𝗲𝗺𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.", {
    parse_mode: "HTML",
    ...Markup.inlineKeyboard([
      [Markup.button.callback("❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁", "cancel_broadcast")]
    ])
  });
})

bot.action("cancel_broadcast", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  if (userState[ctx.from.id]?.step === "WAITING_BROADCAST") {
    delete userState[ctx.from.id];
    safeReply(ctx, "❌ 𝗕𝗿𝗼𝗮𝗱𝗰𝗮𝘀𝘁 𝗕𝗲𝗿𝗵𝗮𝘀𝗶𝗹 𝗗𝗶𝗯𝗮𝘁𝗮𝗹𝗸𝗮𝗻.");
    showOwnerMenu(ctx);
  }
})

bot.action("buyvps_start", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_start')) return;
  
  await editMenuMessage(ctx,
`<blockquote><b>🛒 𝗞𝗔𝗧𝗔𝗟𝗢𝗚 𝗩𝗣𝗦 𝗗𝗜𝗚𝗜𝗧𝗔𝗟 𝗢𝗖𝗘𝗔𝗡</b>
━━━━━━━━━━━━━━━━━━━━━━━━━━
📦 𝗦𝗧𝗢𝗞 𝗩𝗣𝗦 𝗦𝗘𝗞𝗔𝗥𝗔𝗡𝗚 𝗧𝗘𝗥𝗦𝗘𝗗𝗜𝗔! 
⚙️ 𝗣𝗜𝗟𝗜𝗛 𝗧𝗬𝗣𝗘 𝗩𝗣𝗦 𝗬𝗔𝗡𝗚 𝗧𝗘𝗥𝗦𝗘𝗗𝗜𝗔 :

<b>🟢 𝗩𝗣𝗦 𝗟𝗢𝗪</b>
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Vps Error: 7 𝖧𝖺𝗋𝗂
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Suspend: 1 Hari
├✧ 𝖱𝖾𝗉𝗅𝖺𝖼𝖾 : 𝟣×
└✧ 𝖧𝖺𝗋𝗀𝖺 𝖬𝗎𝗅𝖺𝗂 𝖣𝖺𝗋𝗂 : ${toRupiah(config.hargaVPS.low['2c2'])}
━━━━━━━━━━━━━━━━━━━━━━━━━

<b>🟡 𝗩𝗣𝗦 𝗠𝗘𝗗𝗜𝗨𝗠</b>
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Vps Error: 14 𝖧𝖺𝗋𝗂
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Suspend: 3 𝖧𝖺𝗋𝗂
├✧ 𝖱𝖾𝗉𝗅𝖺𝖼𝖾 : 𝟤×
└✧ 𝖧𝖺𝗋𝗀𝖺 𝖬𝗎𝗅𝖺𝗂 𝖣𝖺𝗋𝗂 : ${toRupiah(config.hargaVPS.medium['2c2'])}
━━━━━━━━━━━━━━━━━━━━━━━━━

<b>🔴 𝗩𝗣𝗦 𝗛𝗜𝗚𝗛</b>
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Vps Error: 21 𝖧𝖺𝗋𝗂
├✧ 𝖦𝖺𝗋𝖺𝗇𝗌𝗂 Suspend: 𝟩 𝖧𝖺𝗋𝗂
├✧ 𝖱𝖾𝗉𝗅𝖺𝖼𝖾 : 𝟥× 
└✧ 𝖧𝖺𝗋𝗀𝖺 𝖬𝗎𝗅𝖺𝗂 𝖣𝖺𝗋𝗂 : ${toRupiah(config.hargaVPS.high['2c2'])}
━━━━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝗦𝗜𝗟𝗔𝗛𝗞𝗔𝗡 𝗣𝗜𝗟𝗜𝗛 𝗞𝗔𝗧𝗔𝗟𝗢𝗚 
𝗩𝗣𝗦 𝗬𝗔𝗡𝗚 𝗧𝗘𝗥𝗦𝗘𝗗𝗜𝗔 :</b></blockquote>`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "🟢  𝗩𝗣𝗦 𝗟𝗢𝗪", callback_data: "buyvps_pkg:low", style: "primary" }],
          [{ text: "🟡  𝗩𝗣𝗦 𝗠𝗘𝗗𝗜𝗨𝗠", callback_data: "buyvps_pkg:medium", style: "primary" }],
          [{ text: "🔴  𝗩𝗣𝗦 𝗛𝗜𝗚𝗛", callback_data: "buyvps_pkg:high", style: "primary" }],
          [{ text: "🔙  𝗞𝗘𝗠𝗕𝗔𝗟𝗜", callback_data: "shop_menu", style: "primary" }]
        ]
      }
    }
  );
})

bot.action(/buyvps_pkg:(low|medium|high)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_pkg')) return;
  
  const paket = ctx.match[1];
  const userId = ctx.from.id;
  
  const sisaVPS = await getDropletCount();
  if (sisaVPS === null) {
  return editMenuMessage(ctx,
`<blockquote>🚫 𝗦𝗧𝗢𝗞 𝗩𝗣𝗦 𝗦𝗨𝗗𝗔𝗛 𝗛𝗔𝗕𝗜𝗦! 
━━━━━━━━━━━━━━━━━━━━
📨 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗛𝘂𝗯𝘂𝗻𝗴𝗶 𝗢𝘄𝗻𝗲𝗿
𝗨𝗻𝘁𝘂𝗸 𝗦𝗲𝗴𝗲𝗿𝗮 𝗥𝗲𝘀𝘁𝗼𝗰𝗸 𝗩𝗣𝗦.</blockquote>`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "buyvps_start", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
          ]
        }
      }
    );
  };

  if (sisaVPS <= 0) {
    return editMenuMessage(ctx,
`<blockquote>🚫 𝗦𝗧𝗢𝗞 𝗩𝗣𝗦 𝗦𝗨𝗗𝗔𝗛 𝗛𝗔𝗕𝗜𝗦! 
━━━━━━━━━━━━━━━━━━━━
📨 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗛𝘂𝗯𝘂𝗻𝗴𝗶 𝗢𝘄𝗻𝗲𝗿
𝗨𝗻𝘁𝘂𝗸 𝗦𝗲𝗴𝗲𝗿𝗮 𝗥𝗲𝘀𝘁𝗼𝗰𝗸 𝗩𝗣𝗦.</blockquote>`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "buyvps_start", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
          ]
        }
      }
    );
  }

  if (!userState[userId]) userState[userId] = {};
  userState[userId].vpsData = { paket };

  let listRam = [];
  const dataHarga = config.hargaVPS?.[paket] || {};

  listRam = [
    { id: 1, label: "2GB 2 CPU | 60GB SSD | 3TB BW", plan: "2c2" },
    { id: 2, label: "4GB 2 CPU | 80GB SSD | 4TB BW", plan: "4c2" },
    { id: 3, label: "8GB 4 CPU | 160GB SSD | 5TB BW", plan: "8c4" }
  ];

  listRam = listRam.map(x => ({
    ...x,
    harga: dataHarga[x.plan] || 0,
    hargaIntel: dataHarga[x.plan + "_intel"] || 0
  }));

  let teks = `🖥️ <b>PILIH SPESIFIKASI VPS</b>\n` +
             `──────────────────────────\n\n`;

  for (const item of listRam) {
    teks += `<b>${item.id}.</b> ${item.label}\n` +
            `├ 💻 <b>Regular</b>  : <b>Rp ${item.harga.toLocaleString("id-ID")}</b>\n` +
            (item.hargaIntel ? `├ ⚡ <b>Intel Prem</b>: <b>Rp ${item.hargaIntel.toLocaleString("id-ID")}</b>\n` : ``) +
            `──────────────────────────\n`;
  }

  teks += `\n✅ <b>STOK TERSEDIA : ${sisaVPS} VPS</b>`;

  const keyboard = listRam.map(v => [
    { 
      text: `${v.id}. ${v.label.split("|")[0].trim()}`, 
      callback_data: `buyvps_ram:${v.plan}` 
    }
  ]);


  keyboard.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "buyvps_start", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);

  await editMenuMessage(ctx, teks, {
    reply_markup: { inline_keyboard: keyboard }
  });
})

bot.action(/buyvps_ram:(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_ram')) return;
  
  const plan = ctx.match[1];
  const userId = ctx.from.id;
  
  if (userState[userId]?.vpsData) {
    userState[userId].vpsData.plan = plan;
  }

  const paket = userState[userId]?.vpsData?.paket || "low";

  await editMenuMessage(ctx,
    `💾 <b>Spesifikasi</b>: ${plan}\n\n🖥️ <b>Pilih Tipe CPU:</b>\n\n` +
    `• <b>Regular</b> : CPU default DigitalOcean\n` +
    `• <b>Intel Premium</b> : Intel Xeon, performa lebih tinggi`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💻 Regular", callback_data: `buyvps_cpu:regular` }],
          [{ text: "⚡ Intel Premium", callback_data: `buyvps_cpu:intel` }],
          [{ text: "🔙 Kembali", callback_data: `buyvps_pkg:${paket}`, style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    }
  );
})

bot.action(/buyvps_cpu:(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_cpu')) return;

  const cpuType = ctx.match[1]; 
  const userId = ctx.from.id;

  if (userState[userId]?.vpsData) {
    userState[userId].vpsData.cpu = cpuType;
  }

  const plan = userState[userId]?.vpsData?.plan || "";
  const paket = userState[userId]?.vpsData?.paket || "low";

  const osFamily = [
    { name: "Ubuntu", key: "ubuntu" },
    { name: "Debian", key: "debian" },
    { name: "CentOS Stream", key: "centos" },
    { name: "Fedora", key: "fedora" },
    { name: "AlmaLinux", key: "almalinux" },
    { name: "Rocky Linux", key: "rocky" },
  ];

  const keyboard = osFamily.map(os => [{
    text: os.name,
    callback_data: `buyvps_osfamily:${os.key}`
  }]);

  keyboard.push([
    { text: "🔙 Kembali", callback_data: `buyvps_ram:${plan}`, style: "danger", icon_custom_emoji_id: "5352759161945867747" }
  ]);


  await editMenuMessage(ctx,
    `💾 <b>Spesifikasi</b>: ${plan}\n\nPilih <b>OS Family</b>:`,
    {
      reply_markup: { inline_keyboard: keyboard }
    }
  );
})

bot.action(/buyvps_osfamily:(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_osfamily')) return;
  
  const osKey = ctx.match[1];
  const userId = ctx.from.id;
  
  if (userState[userId]?.vpsData) {
    userState[userId].vpsData.osFamily = osKey;
  }

  const osVersions = {
    ubuntu: [
      { name: "Ubuntu 22.04", slug: "ubuntu-22-04-x64" },
      { name: "Ubuntu 24.04", slug: "ubuntu-24-04-x64" },
    ],
    debian: [
      { name: "Debian 12", slug: "debian-12-x64" },
      { name: "Debian 13", slug: "debian-13-x64" },
    ],
    centos: [
      { name: "CentOS Stream 9", slug: "centos-stream-9-x64" },
    ],
    fedora: [
      { name: "Fedora 42", slug: "fedora-42-x64" },
    ],
    almalinux: [
      { name: "AlmaLinux 8", slug: "almalinux-8-x64" },
      { name: "AlmaLinux 9", slug: "almalinux-9-x64" },
    ],
    rocky: [
      { name: "Rocky Linux 8", slug: "rockylinux-8-x64" },
      { name: "Rocky Linux 9", slug: "rockylinux-9-x64" },
    ]
  };

  const versionList = osVersions[osKey] || [];

  const keyboard = versionList.map(v => [{
    text: v.name,
    callback_data: `buyvps_os:${v.slug}`
  }]);

  keyboard.push([
    { text: "🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: `buyvps_ram:${userState[userId]?.vpsData?.plan || '2c2'}`, style: "danger", icon_custom_emoji_id: "5352759161945867747" }
  ]);

  await editMenuMessage(ctx,
    `🖥️ <b>OS Dipilih</b>: ${osKey.toUpperCase()}\n\nPilih <b>Versi OS</b>:`,
    {
      reply_markup: { inline_keyboard: keyboard }
    }
  );
})

bot.action(/buyvps_os:(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_os')) return;
  
  const osSlug = ctx.match[1];
  const userId = ctx.from.id;
  
  if (userState[userId]?.vpsData) {
    userState[userId].vpsData.os = osSlug;
  }

  const regionList = [
    { name: "𝗦𝗜𝗡𝗚𝗔𝗣𝗢𝗥𝗘", code: "sgp1" },
    { name: "𝗦𝗬𝗗𝗡𝗘𝗬", code: "syd1"},
    { name: "𝗡𝗘𝗪 𝗬𝗢𝗥𝗞", code: "nyc3" },
    { name: "𝗦𝗔𝗡 𝗙𝗥𝗔𝗡𝗖𝗜𝗦𝗖𝗢", code: "sfo3" },
    { name: "𝗔𝗠𝗦𝗧𝗘𝗥𝗗𝗔𝗠", code: "ams3" },
    { name: "𝗟𝗢𝗡𝗗𝗢𝗡", code: "lon1" },
    { name: "𝗙𝗥𝗔𝗡𝗞𝗙𝗨𝗥𝗧", code: "fra1" },
    { name: "𝗕𝗔𝗡𝗚𝗟𝗢𝗥𝗘", code: "blr1" },
    { name: "𝗧𝗢𝗥𝗢𝗡𝗧𝗢", code: "tor1" },
  ];

  let text = `📍 <b>PILIH REGION VPS</b>\n\n`;
  regionList.forEach((r, i) => text += `${i + 1}. ${r.name}\n`);

  if (userState[userId]?.vpsData) {
    userState[userId].vpsData.regionList = regionList;
  }

  const buttons = regionList.map((r, i) => [
    { text: `${i + 1}. ${r.name}`, callback_data: `buyvps_region:${r.code}`, style: "primary" }
  ]);

  buttons.push([
    { text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: `buyvps_osfamily:${userState[userId]?.vpsData?.osFamily}`, style: "danger", icon_custom_emoji_id: "5352759161945867747" }
  ]);

  await editMenuMessage(ctx, text, {
    reply_markup: { inline_keyboard: buttons }
  });
})

bot.action(/buyvps_region:(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_region')) return;
  
  const region = ctx.match[1];
  const userId = ctx.from.id;
  
  if (!userState[userId]?.vpsData) {
    return ctx.answerCbQuery("❌ Session VPS tidak ditemukan!", { show_alert: true });
  }

  const vpsData = userState[userId].vpsData;
  vpsData.region = region;

  const paket = vpsData.paket;
  const plan = vpsData.plan;
  const cpuKey = vpsData.cpu === "intel" ? `${plan}_intel` : plan;
  const hargaRaw = config.hargaVPS?.[paket]?.[cpuKey] || config.hargaVPS?.[paket]?.[plan] || 0;
  
  vpsData.harga = hargaRaw;
  vpsData.username = ctx.from.username || ctx.from.first_name;

  const paketInfo = {
    low: { garansi: "1 Hari", replace: "1x" },
    medium: { garansi: "3 Hari", replace: "2x" },
    high: { garansi: "7 Hari", replace: "3x" }
  };

  const specList = {
    "2c2": "2GB 2 VCPU | 60GB SSD | 3TB BW",
    "4c2": "4GB 2 VCPU | 80GB SSD | 4TB BW",
    "8c4": "8GB 4 VCPU | 160 GB SSD | 5TB BW"
  };

  const cpuLabel = vpsData.cpu === "intel" ? "Intel Premium" : "Regular";
  const labelSpec = specList[plan] || "-";
  const harga = `Rp ${hargaRaw.toLocaleString("id-ID")}`;

  await editMenuMessage(ctx,
`✅ <b>KONFIRMASI PEMESANAN VPS</b>
━━━━━━━━━━━━━━━━━━━━━━

📦 <b>Paket</b>: ${paket.toUpperCase()}
💸 <b>Harga</b>: <b>${harga}</b>

🛡️ <b>Garansi</b>: ${paketInfo[paket].garansi}
♻️ <b>Replace</b>: ${paketInfo[paket].replace}

🖥️ <b>Spesifikasi</b>
• ${labelSpec}
• CPU/RAM Code: <b>${plan}</b>
• Tipe CPU: <b>${cpuLabel}</b>

🧩 <b>OS Family</b>: ${vpsData.osFamily.toUpperCase()}
🖥️ <b>OS Version</b>: ${vpsData.os}
🌍 <b>Region</b>: ${region}

━━━━━━━━━━━━━━━━━━━━━━`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💰 𝗢𝗿𝗱𝗲𝗿 𝗩𝗽𝘀 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: "buyvps_pay_qris", style: "primary" }],
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: `buyvps_os:${vpsData.os}`, style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    }
  );
})

// ========== OWNER MENU UNTUK GAME ==========
bot.action("add_game", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  userState[ctx.from.id] = { step: "WAITING_GAME_TEXT" };
  safeReply(ctx, "<blockquote><b>🎮 𝗔𝗗𝗗 𝗔𝗞𝗨𝗡 𝗚𝗔𝗠𝗘</b>\n\nKirim data dengan format:\n<code>nama game|game type|harga|deskripsi|link foto</code>\n\n<b>Contoh:</b>\n<code>Free Fire Akun Pro|freefire|50000|Akun pro skin lengkap|https://example.com/foto.jpg</code>\n\n<b>Game Type:</b> freefire, mobilelegends, roblox</blockquote>", { parse_mode: "HTML" });
})

bot.action("del_game", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const gamesDB = readGamesDB();
  if (gamesDB.length === 0) return ctx.editMessageText("Belum ada akun game.", Markup.inlineKeyboard([[{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]]));

  const buttons = gamesDB.map((game, i) => [Markup.button.callback(`❌ ${game.name} (${game.gameType})`, `delete_game_${i}`)]);
  buttons.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);
  ctx.editMessageText("<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗔𝗸𝘂𝗻 𝗚𝗮𝗺𝗲 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗗𝗶𝗵𝗮𝗽𝘂𝘀 :</b></blockquote>", { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
})

bot.action(/delete_game_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const idx = parseInt(ctx.match[1]);
  const gamesDB = readGamesDB();
  const game = gamesDB[idx];
  if (!game) {
    ctx.answerCbQuery("❌ Game tidak ditemukan.");
    return showOwnerMenu(ctx);
  }
  gamesDB.splice(idx, 1);
  saveGamesDB(gamesDB);
  ctx.answerCbQuery(`✅ Game ${game?.name || 'Item'} berhasil dihapus.`);
  showOwnerMenu(ctx);
})

bot.action("list_games", (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const gamesDB = readGamesDB();
  if (gamesDB.length === 0) return safeReply(ctx, "Tidak ada akun game.");
  
  gamesDB.forEach((game, i) => {
    const stock = game.accounts ? game.accounts.length : 0;
    const text = `<blockquote><b>🎮 ${game.name}</b>\n<b>├⌑ 🎮 𝖳𝗂𝗉𝖾 :</b> ${game.gameType}\n<b>├⌑ 💰 𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(game.price)}\n<b>├⌑ 📦 𝖲𝗍𝗈𝖼𝗄 :</b> ${stock}\n<b>└⌑ 📝 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂 :</b> ${game.description || ''}</blockquote>`;
    const buttons = [
      [ Markup.button.callback("📄 𝗟𝗶𝘀𝘁 𝗔𝗰𝗰𝗼𝘂𝗻𝘁", `list_game_accounts_${i}`) ],
      [ Markup.button.callback("➕ 𝗧𝗮𝗺𝗯𝗮𝗵 𝗔𝗸𝘂𝗻", `add_account_to_game_${i}`) ]
    ];
    safeReply(ctx, text, { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
  });
})

bot.action(/list_game_accounts_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const idx = parseInt(ctx.match[1]);
  const gamesDB = readGamesDB();
  const game = gamesDB[idx];
  if (!game) return ctx.answerCbQuery("❌ Game tidak ditemukan.");
  const accounts = game.accounts || [];
  let txt = `<b>📄 List Accounts - ${game.name}</b>\n<b>Stock:</b> ${accounts.length}\n\n`;
  if (!accounts.length) txt += "<i>Belum ada akun.</i>\n";
  accounts.forEach((a, i) => {
    txt += `<b>${i+1}.</b> Email: ${a.email} | Pass: ${a.password}\n`;
  });
  safeReply(ctx, txt, { parse_mode: "HTML" });
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/add_account_to_game_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const idx = parseInt(ctx.match[1]);
  const gamesDB = readGamesDB();
  if (!gamesDB[idx]) return ctx.answerCbQuery("❌ Game tidak ditemukan.");
  userState[ctx.from.id] = { step: "WAITING_GAME_ACCOUNT", gameIndex: idx };
  safeReply(ctx, "<blockquote><b>✏️ Kirim akun game dengan format:</b>\n<code>email|password|additional info</code>\n\n<b>Contoh:</b>\n<code>player123@gmail.com|password123|Level 100, Skin Pro</code></blockquote>", { parse_mode: "HTML" });
  ctx.answerCbQuery().catch(()=>{});
})
// ========== END OWNER MENU GAME ==========

bot.action("add_script", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  // Mode banyak script: setelah 1 script tersimpan, bot langsung minta script berikutnya
  // sampai owner menekan tombol SELESAI.
  userState[ctx.from.id] = { step: "WAITING_SCRIPT_FILE", multi: true, added: 0 };
  ctx.answerCbQuery().catch(() => {});
  safeReply(ctx, `<blockquote><b>📥 𝗖𝗔𝗥𝗔 𝗠𝗘𝗡𝗔𝗠𝗕𝗔𝗛𝗞𝗔𝗡 𝗦𝗖𝗥𝗜𝗣𝗧</b>\n<b>├⌑ 𝖪𝗂𝗋𝗂𝗆 𝖥𝗂𝗅𝖾 𝖲𝖼𝗋𝗂𝗉𝗍 (𝖶𝖺𝗃𝗂𝖻 .𝗓𝗂𝗉)</b>\n<b>├⌑ 𝖫𝖺𝗅𝗎 𝗄𝗂𝗋𝗂𝗆 𝖭𝖺𝗆𝖺 | 𝖧𝖺𝗋𝗀𝖺 | 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂</b>\n<b>└⌑ 𝖡𝗈𝗍 𝗈𝗍𝗈𝗆𝖺𝗍𝗂𝗌 𝗆𝗂𝗇𝗍𝖺 𝗌𝖼𝗋𝗂𝗉𝗍 𝗯𝗲𝗿𝗶𝗸𝘂𝘁𝗻𝘆𝗮 𝗌𝖾𝗆𝗉𝖺𝗂 𝗄𝖺𝗆𝗎 𝗍𝖾𝗄𝖺𝗇 𝗦𝗘𝗟𝗘𝗦𝗔𝗜</b></blockquote>`,
    { parse_mode: "HTML", reply_markup: { inline_keyboard: [
      [{ text: "✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜", callback_data: "add_script_done", style: "success" }],
      [{ text: "🔙 𝗕𝗮𝘁𝗮𝗹 𝗠𝗲𝗻𝗮𝗺𝗯𝗮𝗵𝗸𝗮𝗻 𝗦𝗰𝗿𝗶𝗽𝘁", callback_data: "menu_owner", style: "danger" }]
    ] } }
  );
})

// Tombol SELESAI: berhenti minta script berikutnya.
bot.action("add_script_done", async (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  await ctx.answerCbQuery().catch(() => {});
  const st = userState[ctx.from.id];
  const added = st && st.added ? st.added : 0;
  if (st && (st.step === "WAITING_SCRIPT_FILE" || st.step === "WAITING_SCRIPT_DETAIL")) delete userState[ctx.from.id];
  const total = (readDb().scripts || []).length;
  return editMenuMessage(ctx, `<blockquote><b>✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜 𝗠𝗘𝗡𝗔𝗠𝗕𝗔𝗛 𝗦𝗖𝗥𝗜𝗣𝗧</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📦 Script ditambahkan: <b>${added}</b>\n📂 Total script di toko: <b>${total}</b>\n\n🍂 Semua script sudah muncul di tombol <b>ORDER SCRIPT</b>.</blockquote>`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [
      [{ text: "➕ 𝗧𝗮𝗺𝗯𝗮𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗟𝗮𝗴𝗶", callback_data: "add_script", style: "primary" }],
      [{ text: "KEMBALI", callback_data: "menu_owner", style: "primary" }]
    ] }
  });
});

bot.action("add_app", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  userState[ctx.from.id] = { step: "WAITING_APP_TEXT" };
  safeReply(ctx, "<blockquote><b>✏️ 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗞𝗶𝗿𝗶𝗺 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗗𝗲𝗻𝗴𝗮𝗻 𝗙𝗼𝗿𝗺𝗮𝘁 :</b>\n<code>└⌑ 𝖭𝖺𝗆𝖺 | 𝖧𝖺𝗋𝗀𝖺 | 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂</code>\n\n<b>🍂 𝖤𝗑𝖺𝗆𝗉𝗅𝖾 :</b>\n<code>𝖢𝖠𝖭𝖵𝖠 𝖯𝖱𝖮 | 𝟥𝟢𝟢𝟢 | 𝖠𝗄𝗌𝖾𝗌 𝖯𝗋𝖾𝗆𝗂𝗎𝗆 𝖠𝖼𝗍𝗂v𝖾</code></blockquote>", { parse_mode: "HTML" });
})

bot.action("del_script", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const db = readDb();
  if (db.scripts.length === 0) return ctx.editMessageText("Belum ada produk script.", Markup.inlineKeyboard([[{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]]));

  const buttons = db.scripts.map((sc, i) => [Markup.button.callback(`❌ ${sc.nama}`, `delete_sc_${i}`)]);
  buttons.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);
  ctx.editMessageText("<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗔𝗻𝗱𝗮 𝗛𝗮𝗽𝘂𝘀 :</b></blockquote>", { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) })
    .catch(() => {
      safeReply(ctx, "<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗦𝗰𝗿𝗶𝗽𝘁 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗔𝗻𝗱𝗮 𝗛𝗮𝗽𝘂𝘀 :</b></blockquote>", { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
    });
})

bot.action("del_app", (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const db = readDb();
  if ((db.apps || []).length === 0) return ctx.editMessageText("Belum ada app.", Markup.inlineKeyboard([[{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]]));

  const buttons = db.apps.map((a, i) => [Markup.button.callback(`❌ ${a.nama}`, `delete_app_${i}`)]);
  buttons.push([{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]);
  ctx.editMessageText("<blockquote><b>🗑️ 𝗣𝗶𝗹𝗶𝗵 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗬𝗮𝗻𝗴 𝗜𝗻𝗴𝗶𝗻 𝗗𝗶𝗵𝗮𝗽𝘂𝘀 :</b></blockquote>", { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
})

bot.action("list_apps", (ctx) => {
  const db = readDb();
  if ((db.apps || []).length === 0) return safeReply(ctx, "Tidak ada app.");
  const isOwner = ctx.from.id === config.ownerId;
  db.apps.forEach((x, i) => {
    const stock = (x.accounts || []).length;
    const text = `<blockquote><b>📱 ${x.nama}</b>\n<b>├⌑ 💰 𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(x.harga)}\n<b>└⌑ 📦 𝖲𝗍𝗈𝖼𝗄 :</b> ${stock}\n${x.deskripsi || ''}</blockquote>`;
    const buttons = [];
    if (isOwner) {
      buttons.push([ Markup.button.callback("📄 𝗟𝗶𝘀𝘁 𝗔𝗰𝗰𝗼𝘂𝗻𝘁", `list_accounts_${i}`) ]);
    }
    safeReply(ctx, text, { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
  });
})

bot.action("buyvps_pay_qris", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buyvps_pay_qris')) return;
  
  const userId = ctx.from.id;
  
  if (!userState[userId]?.vpsData) {
    return ctx.answerCbQuery("❌ 𝗗𝗮𝘁𝗮 𝗩𝗽𝘀 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻!", { show_alert: true });
  }

  const vpsData = userState[userId].vpsData;
  const nominal = vpsData.harga;
  const itemName = `VPS ${vpsData.paket.toUpperCase()} - ${vpsData.plan} - ${vpsData.region}`;

  await handlePayment(ctx, nominal, itemName, {
    type: "vps",
    vpsData: vpsData
  });
})

bot.action(/buy_sc_(\d+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_sc')) return;
  
  const index = parseInt(ctx.match[1]);
  const db = readDb();
  const item = db.scripts[index];
  if (!item || !item.file_id) return safeReply(ctx, "Script tidak ditemukan/file hilang.");
  
  await handlePayment(ctx, item.harga, "Script: " + item.nama, {
    type: "script",
    index: index
  });
})

bot.action(/buy_app_(\d+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_app')) return;
  
  const idx = parseInt(ctx.match[1]);
  const db = readDb();
  const app = db.apps[idx];
  if (!app) return ctx.answerCbQuery("❌ App tidak ditemukan.");
  const stock = (app.accounts || []).length;
  if (stock <= 0) return ctx.answerCbQuery("❌ Stock habis.");

  userState[ctx.from.id] = {
    step: "PURCHASE_APP",
    appIndex: idx,
    qty: 1,
    message: null
  };

  const base = parseInt(app.harga) || 0;
  const qty = 1;
  const total = calcTotalPrice(base, qty);
  const caption = renderPurchaseText(app, qty, total);
  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [ 
          { text: "➖", callback_data: `app_qty_minus_${idx}`, style: "primary" }, 
          { text: `${qty}`, callback_data: `app_qty_show_${idx}`, style: "primary" }, 
          { text: "➕", callback_data: `app_qty_plus_${idx}`, style: "primary" } 
        ],
        [ { text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `app_buy_now_${idx}`, style: "primary" } ],
        [ { text: "🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "back_home", style: "primary" } ]
      ]
    }
  };

  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    ...keyboard
  });
  
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/app_qty_minus_(\d+)/, async (ctx) => {
  const uid = ctx.from.id;
  const idx = parseInt(ctx.match[1]);
  if (!userState[uid] || userState[uid].step !== "PURCHASE_APP" || userState[uid].appIndex !== idx) {
    userState[uid] = { step: "PURCHASE_APP", appIndex: idx, qty: 1, message: null };
  }
  const db = readDb();
  const app = db.apps[idx];
  if (!app) {
    ctx.answerCbQuery("🚫 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻.");
    return;
  }
  userState[uid].qty = Math.max(1, (userState[uid].qty || 1) - 1);
  const qty = userState[uid].qty;
  const base = parseInt(app.harga) || 0;
  const stock = (app.accounts || []).length;
  if (qty > stock) userState[uid].qty = stock;
  const total = calcTotalPrice(base, userState[uid].qty);
  const caption = renderPurchaseText(app, userState[uid].qty, total);

  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [ 
          { text: "➖", callback_data: `app_qty_minus_${idx}`, style: "primary" }, 
          { text: `${userState[uid].qty}`, callback_data: `app_qty_show_${idx}`, style: "primary" }, 
          { text: "➕", callback_data: `app_qty_plus_${idx}`, style: "primary" } 
        ],
        [ { text: "🛒 Buy Now", callback_data: `app_buy_now_${idx}`, style: "primary" } ],
        [ { text: "🔙 Batal", callback_data: "back_home", style: "primary" } ]
      ]
    }
  };

  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    ...keyboard
  });
  
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/app_qty_plus_(\d+)/, async (ctx) => {
  const uid = ctx.from.id;
  const idx = parseInt(ctx.match[1]);
  if (!userState[uid] || userState[uid].step !== "PURCHASE_APP" || userState[uid].appIndex !== idx) {
    userState[uid] = { step: "PURCHase_APP", appIndex: idx, qty: 1, message: null };
  }
  const db = readDb();
  const app = db.apps[idx];
  if (!app) {
    ctx.answerCbQuery("🚫 𝗔𝗽𝗽𝘀 𝗣𝗿𝗲𝗺𝗶𝘂𝗺 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻");
    return;
  }
  const stock = (app.accounts || []).length;
  userState[uid].qty = (userState[uid].qty || 1) + 1;
  if (userState[uid].qty > stock) userState[uid].qty = stock;
  const total = calcTotalPrice(parseInt(app.harga) || 0, userState[uid].qty);
  const caption = renderPurchaseText(app, userState[uid].qty, total);

  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [ 
          { text: "➖", callback_data: `app_qty_minus_${idx}`, style: "primary" }, 
          { text: `${userState[uid].qty}`, callback_data: `app_qty_show_${idx}`, style: "primary" }, 
          { text: "➕", callback_data: `app_qty_plus_${idx}`, style: "primary" } 
        ],
        [ { text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗦𝗲𝗸𝗮𝗿𝗮𝗻𝗴", callback_data: `app_buy_now_${idx}`, style: "primary" } ],
        [ { text: "🔙 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "back_home", style: "primary" } ]
      ]
    }
  };

  await editMenuMessage(ctx, caption, {
    parse_mode: "HTML",
    ...keyboard
  });
  
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/app_qty_show_(\d+)/, (ctx) => {
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/app_buy_now_(\d+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'app_buy_now')) return;
  
  const uid = ctx.from.id;
  const idx = parseInt(ctx.match[1]);
  const db = readDb();
  const app = db.apps[idx];
  if (!app) return ctx.answerCbQuery("🚫 𝗔𝗽𝗽𝘀 𝗧𝗶𝗱𝗮𝗸 𝗗𝗶𝘁𝗲𝗺𝘂𝗸𝗮𝗻.");
  const stock = (app.accounts || []).length;
  const st = userState[uid];
  if (!st || st.step !== "PURCHASE_APP" || st.appIndex !== idx) {
    userState[uid] = { step: "PURCHASE_APP", appIndex: idx, qty: 1, message: null };
  }
  const qty = Math.max(1, userState[uid].qty || 1);
  if (qty > stock) return ctx.answerCbQuery("🚫 𝗝𝘂𝗺𝗹𝗮𝗵 𝗗𝗲𝗽𝗼𝘀𝗶𝘁 𝗠𝗲𝗹𝗲𝗯𝗶𝗵𝗶 𝗦𝘁𝗼𝗰𝗸.");
  const total = calcTotalPrice(parseInt(app.harga) || 0, qty);

  await handlePayment(ctx, total, `App: ${app.nama} x${qty}`, {
    type: "app",
    idx: idx,
    qty: qty,
    total: total
  });

  ctx.answerCbQuery().catch(()=>{});
})

bot.action("buy_reseller_vps", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_reseller_vps')) return;

  const harga = config.hargaResellerVps || 25000;

  await editMenuMessage(ctx,
    `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗩𝗣𝗦</b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗝𝗼𝗶𝗻 𝗥𝗲𝘀𝘀𝗲𝗹𝗲𝗿 𝗥𝗲𝘀𝗲𝗹𝗹𝗲𝗿 𝗩𝗣𝗦:</b>
├≫ Dapat Membuat VPS Sendiri 
├≫ 𝖡𝗂𝗌𝖺 𝖬𝖾𝗇𝗃𝗎𝖺𝗅 VPS
├≫ Pajak Per Create VPS 5.000 (Bisa Turun/Naik)
├≫ Anti PT PT Kalo DO Suspend
├≫ Pasti Balmod Besar
├≫ Pasti Diurus 100%
├≫ Disediakan 10 Droplet VPS
├≫ Bebas Create Ram VPS
├≫ Sudah Disediakan Bot Install & Subdomain

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗝𝗼𝗶𝗻 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿", callback_data: "pay_reseller_vps", style: "primary" }],
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "shop_menu", style: "primary" }]
        ]
      }
    }
  );
})

bot.action("pay_reseller_vps", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'pay_reseller_vps')) return;

  const harga = config.hargaResellerVps || 25000;

  try { await ctx.deleteMessage(); } catch (e) {}

  await handlePayment(ctx, harga, "Join Reseller VPS", {
    type: "reseller_vps",
    price: harga
  });
})

bot.action("buy_ubot", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_ubot')) return;

  const harga = config.hargaUbot || 25000;

  await editMenuMessage(ctx,
    `<blockquote><b>🤖 𝗔𝗞𝗦𝗘𝗦 𝗨𝗕𝗢𝗧 𝗣𝗥𝗘𝗠𝗜𝗨𝗠 </b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗕𝘂𝘆 𝗨𝗯𝗼𝘁 𝗣𝗿𝗲𝗺𝗶𝘂𝗺:</b>
├≫ 𝖧𝖺𝗋𝗀𝖺 𝖳𝖾𝗋𝗃𝖺𝗇𝗀𝗄𝖺𝗎
├≫ 𝖡𝗂𝗌𝖺 Broadcast Secara Instant
├≫ 𝖡𝗂𝗌𝖺 Mempermudah Anda Untuk Berjualan
├≫ Diurus 100%
├≫ 𝖡anyak Fitur² Berguna
└≫ Bermodule 255

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗕𝘂𝘆 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿", callback_data: "pay_ubot", style: "primary" }],
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "shop_menu", style: "primary" }]
        ]
      }
    }
  );
})

bot.action("pay_ubot", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'pay_ubot')) return;

  const harga = config.hargaUbot || 25000;

  try { await ctx.deleteMessage(); } catch (e) {}

  await handlePayment(ctx, harga, "Akses Ubot Premium", {
    type: "ubot_prem",
    price: harga
  });
})

bot.action("buy_reseller_panel_legal", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_reseller_panel_legal')) return;

  const harga = config.hargaResellerPanelLegal || 25000;

  await editMenuMessage(ctx,
    `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟 𝗟𝗘𝗚𝗔𝗟</b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗝𝗼𝗶𝗻 𝗥𝗲𝘀𝘀𝗲𝗹𝗲𝗿 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹:</b>
├≫ 𝖧𝖺𝗋𝗀𝖺 𝖳𝖾𝗋𝗃𝖺𝗇𝗀𝗄𝖺𝗎
├≫ 𝖡𝗂𝗌𝖺 𝖬𝖾𝗇𝗃𝗎𝖺𝗅 𝖯𝖺𝗇𝖾𝗅 Legal 𝖪𝖾𝗆𝖻𝖺𝗅𝗂
├≫ Panel Anti Mokad Atau Mati
├≫ Spek VPS Ram 56 vCPU 4
├≫ Processor Intel Xeon Platinum
├≫ Panel On 24Jam Nonstop
├≫ Menggunakan VPS LEGAL bukan DO
├≫ Bisa Diperpanjang Masa Aktifnya
├≫ Anti Razia Razia an
└≫ 𝖩𝖺𝗆𝗂𝗇 𝖡𝖺𝗅𝗆𝗈𝖽 𝖪𝖺𝗅𝗈 𝖠𝖽𝖺 𝖴𝗌𝖺𝗁𝖺

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗝𝗼𝗶𝗻 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿", callback_data: "pay_reseller_panel_legal", style: "primary" }],
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "shop_menu", style: "primary" }]
        ]
      }
    }
  );
})

bot.action("pay_reseller_panel_legal", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'pay_reseller_panel_legal')) return;

  const harga = config.hargaResellerPanelLegal || 25000;

  try { await ctx.deleteMessage(); } catch (e) {}

  await handlePayment(ctx, harga, "Akses Reseller Panel Legal", {
    type: "reseller_panel_legal",
    price: harga
  });
})

bot.action("buy_reseller_panel", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_reseller_panel')) return;

  const harga = config.hargaResellerPanel || 25000;

  await editMenuMessage(ctx,
    `<blockquote><b>🤝 𝗔𝗞𝗦𝗘𝗦 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟</b>
━━━━━━━━━━━━━━━━━━━━━━━━
<b>💎 𝗞𝗲𝘂𝗻𝘁𝘂𝗻𝗴𝗮𝗻 𝗝𝗼𝗶𝗻 𝗥𝗲𝘀𝘀𝗲𝗹𝗲𝗿 𝗣𝗮𝗻𝗲𝗹:</b>
├≫ 𝖧𝖺𝗋𝗀𝖺 𝖳𝖾𝗋𝗃𝖺𝗇𝗀𝗄𝖺𝗎 𝖴𝗇𝗍𝗎𝗄 𝖯𝖾𝗆𝗎𝗅𝖺
├≫ 𝖡𝗂𝗌𝖺 𝖬𝖾𝗇𝗃𝗎𝖺𝗅 𝖯𝖺𝗇𝖾𝗅 𝖪𝖾𝗆𝖻𝖺𝗅𝗂
├≫ 𝖡𝗂𝗌𝖺 𝖮𝗉𝖾𝗇 𝖩𝖺𝗌𝖺 𝖲𝖾𝗐𝖺 𝖡𝗈𝗍
├≫ 𝖡𝗂𝗌𝖺 𝖮𝗉𝖾𝗇 𝖩𝖺𝗌𝖺 𝖱𝗎𝗇 𝖡𝗈𝗍
└≫ 𝖩𝖺𝗆𝗂𝗇 𝖡𝖺𝗅𝗆𝗈𝖽 𝖪𝖺𝗅𝗈 𝖠𝖽𝖺 𝖴𝗌𝖺𝗁𝖺

<b>💰 𝗛𝗮𝗿𝗴𝗮 𝗝𝗼𝗶𝗻 :</b> ${toRupiah(harga)}
<i>╰┈⸙ 𝖢𝗎𝗄𝗎𝗉 𝖡𝖺𝗒𝖺𝗋 𝖲𝖾𝗄𝖺𝗅𝗂 𝖲𝖺𝗃𝖺
𝖳𝖾𝗍𝖺𝗉𝗂 𝖣𝗎𝗋𝖺𝗌𝗂 𝖯𝖾𝗋𝗆𝖺𝗇𝖾𝗇</i>
━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖳𝖾𝗄𝖺𝗇 𝖲𝖺𝗅𝖺𝗁 𝖲𝖺𝗍𝗎 𝖡𝗎𝗍𝗍𝗈𝗇
𝖣𝗂𝖻𝖺𝗐𝖺𝗁 𝖨𝗇𝗂 𝖴𝗇𝗍𝗎𝗄 𝖬𝖾𝗅𝖺𝗇𝗃𝗎𝗍𝗄𝖺𝗇 :</b></blockquote>`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ 𝗞𝗼𝗻𝗳𝗼𝗿𝗺𝗮𝘀𝗶 𝗢𝗿𝗱𝗲𝗿", callback_data: "pay_reseller_panel", style: "primary" }],
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "shop_menu", style: "primary" }]
        ]
      }
    }
  );
})

bot.action("pay_reseller_panel", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'pay_reseller_panel')) return;

  const harga = config.hargaResellerPanel || 25000;

  try { await ctx.deleteMessage(); } catch (e) {}

  await handlePayment(ctx, harga, "Akses Reseller Panel", {
    type: "reseller_panel",
    price: harga
  });
})

bot.action("buy_admin_panel", async (ctx) => {
  if (!await requirePrivateChat(ctx, 'buy_admin_panel')) return;
  
  const db = readDb();
  if (!db.isPanelOpen) {
    await editMenuMessage(ctx, "<b>🚫 𝗠𝗼𝗵𝗼𝗻 𝗠𝗮𝗮𝗳, 𝗦𝘁𝗼𝗸 𝗣𝗮𝗻𝗲𝗹 𝗕𝗲𝗹𝘂𝗺 𝗧𝗲𝗿𝘀𝗲𝗱𝗶𝗮 𝗨𝗻𝘁𝘂𝗸 𝗦𝗮𝗮𝘁 𝗜𝗻𝗶. 𝗦𝗶𝗹𝗮𝗵𝗸𝗮𝗻 𝗖𝗼𝗯𝗮 𝗟𝗮𝗴𝗶 𝗡𝗮𝗻𝘁𝗶</b>.", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "back_home", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]
        ]
      }
    });
    return;
  }

  userState[ctx.from.id] = { step: "WAITING_USERNAME_ADMIN_PANEL" };

  await editMenuMessage(ctx,
    `<b>🛠️ 𝗕𝗘𝗟𝗜 𝗔𝗗𝗠𝗜𝗡 𝗣𝗔𝗡𝗘𝗟</b>\n\n` +
    `Harga: <b>${toRupiah(config.hargaAdminPanel)}</b>\n` +
    `Benefit: Akun Root Admin (Full Akses)\n\n` +
    `<i>Silahkan Kirim Username Untuk Akun Admin Kamu (Min 5 Huruf)...</i>`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "❌ 𝗕𝗮𝘁𝗮𝗹 𝗢𝗿𝗱𝗲𝗿", callback_data: "shop_menu", style: "primary" }]
        ]
      }
    }
  );
})


function buildEggKeyboard(eggs, page, prefix, cancelCb) {
  const PAGE_SIZE = 8;
  const totalPages = Math.ceil(eggs.length / PAGE_SIZE);
  const start = page * PAGE_SIZE;
  const pageEggs = eggs.slice(start, start + PAGE_SIZE);

  const rows = [];

  for (let i = 0; i < pageEggs.length; i += 2) {
    const globalIdx = start + i;
    const row = [];

    const e1 = pageEggs[i];
    const num1 = globalIdx + 1;
    row.push(buildButton(`🥚 ${num1}. ${e1.name}`, `${prefix}${e1.id}`));

    if (pageEggs[i + 1]) {
      const e2 = pageEggs[i + 1];
      const num2 = globalIdx + 2;
      row.push(buildButton(`🥚 ${num2}. ${e2.name}`, `${prefix}${e2.id}`));
    }

    rows.push(row);
  }

  
  if (totalPages > 1) {
    const navRow = [];
    if (page > 0) {
      navRow.push(buildButton(`🔙 Sebelumnya`, `${prefix}page_${page - 1}`));
    }
    navRow.push(buildButton(`📋 ${page + 1} / ${totalPages}`, `noop`));
    if (page < totalPages - 1) {
      navRow.push(buildButton(`⏩ Selanjutnya`, `${prefix}page_${page + 1}`));
    }
    rows.push(navRow);
  }

  rows.push([buildButton(`❌ Batalkan`, cancelCb, { style: "primary" })]);
  return rows;
}

bot.action(/pay_panellegal_(\d+)_(\d+)_(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'pay_panellegal')) return;
  const ram = parseInt(ctx.match[1]);
  const price = parseInt(ctx.match[2]);
  const username = ctx.match[3];

  await ctx.answerCbQuery("Mengambil daftar egg...").catch(()=>{});
  const eggsLegal = await fetchPanelEggs("legal");

  if (!eggsLegal || eggsLegal.length === 0) {
    return handlePayment(ctx, price, `Panel Legal ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}`, {
      type: "panel_legal", username, ram, price,
      eggId: null, dockerImage: null, startupCmd: null
    });
  }

  userState[ctx.from.id] = { step: "WAITING_EGG_PANEL_LEGAL", ram, price, username, eggs: eggsLegal, page: 0 };

  const keyboard = buildEggKeyboard(eggsLegal, 0, "egg_panellegal_", "back_home");
  await ctx.answerCbQuery().catch(()=>{});
  return editMenuMessage(ctx,
    `<blockquote><b>🪺 PILIH EGG — PANEL LEGAL</b>
━━━━━━━━━━━━━━━━━━━━
👤 <b>Username :</b> <code>${username}</code>
📊 <b>RAM :</b> ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}
📦 <b>Total Egg :</b> ${eggsLegal.length} tersedia
━━━━━━━━━━━━━━━━━━━━
<i>Pilih egg yang ingin digunakan :</i></blockquote>`,
    { reply_markup: { inline_keyboard: keyboard } }
  );
})

bot.action(/egg_panellegal_page_(\d+)/, async (ctx) => {
  const userId = ctx.from.id;
  const page = parseInt(ctx.match[1]);
  const state = userState[userId];
  if (!state || state.step !== "WAITING_EGG_PANEL_LEGAL") return ctx.answerCbQuery("Sesi kadaluarsa.").catch(()=>{});
  state.page = page;
  const { username, ram, eggs } = state;
  const totalPages = Math.ceil(eggs.length / 8);
  const keyboard = buildEggKeyboard(eggs, page, "egg_panellegal_", "back_home");
  await ctx.answerCbQuery().catch(()=>{});
  return editMenuMessage(ctx,
    `<blockquote><b>🪺 PILIH EGG — PANEL LEGAL</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>Username :</b> <code>${username}</code>\n📊 <b>RAM :</b> ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}\n📦 <b>Total Egg :</b> ${eggs.length} tersedia  •  📄 Halaman ${page + 1}/${totalPages}\n━━━━━━━━━━━━━━━━━━━━\n<i>Pilih egg yang ingin digunakan :</i></blockquote>`,
    { reply_markup: { inline_keyboard: keyboard } }
  );
})

bot.action(/egg_panellegal_(\d+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'egg_panellegal')) return;
  const userId = ctx.from.id;
  const eggId = parseInt(ctx.match[1]);
  if (isNaN(eggId)) return; 
  const state = userState[userId];
  if (!state || state.step !== "WAITING_EGG_PANEL_LEGAL") {
    return ctx.answerCbQuery("Sesi kadaluarsa, silakan ulangi.").catch(()=>{});
  }
  const { ram, price, username, eggs } = state;
  const selectedEgg = eggs.find(e => e.id === eggId);
  delete userState[userId];
  await ctx.answerCbQuery(`Egg: ${selectedEgg ? selectedEgg.name : eggId}`).catch(()=>{});
  await editMenuMessage(ctx,
    `<blockquote><b>⏳ Memproses Pesanan...</b>
<b>Egg:</b> ${selectedEgg ? selectedEgg.name : eggId}
<b>Username:</b> ${username}
<b>RAM:</b> ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}</blockquote>`,
    { reply_markup: { inline_keyboard: [] } }
  );
  return handlePayment(ctx, price, `Panel Legal ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}`, {
    type: "panel_legal", username, ram, price,
    eggId: selectedEgg ? selectedEgg.id : null,
    dockerImage: selectedEgg ? selectedEgg.docker_image : null,
    startupCmd: selectedEgg ? selectedEgg.startup : null
  });
})

bot.action(/pay_panel_(\d+)_(\d+)_(.+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'pay_panel')) return;
  const ram = parseInt(ctx.match[1]);
  const price = parseInt(ctx.match[2]);
  const username = ctx.match[3];

  await ctx.answerCbQuery("Mengambil daftar egg...").catch(()=>{});
  const eggsPanel = await fetchPanelEggs("biasa");

  if (!eggsPanel || eggsPanel.length === 0) {
    return handlePayment(ctx, price, `Panel ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}`, {
      type: "panel", username, ram, price,
      eggId: null, dockerImage: null, startupCmd: null
    });
  }

  userState[ctx.from.id] = { step: "WAITING_EGG_PANEL", ram, price, username, eggs: eggsPanel, page: 0 };

  const keyboard = buildEggKeyboard(eggsPanel, 0, "egg_panel_", "back_home");
  await ctx.answerCbQuery().catch(()=>{});
  return editMenuMessage(ctx,
    `<blockquote><b>🪺 PILIH EGG — PANEL</b>
━━━━━━━━━━━━━━━━━━━━
👤 <b>Username :</b> <code>${username}</code>
📊 <b>RAM :</b> ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}
📦 <b>Total Egg :</b> ${eggsPanel.length} tersedia
━━━━━━━━━━━━━━━━━━━━
<i>Pilih egg yang ingin digunakan :</i></blockquote>`,
    { reply_markup: { inline_keyboard: keyboard } }
  );
})

bot.action(/egg_panel_page_(\d+)/, async (ctx) => {
  const userId = ctx.from.id;
  const page = parseInt(ctx.match[1]);
  const state = userState[userId];
  if (!state || state.step !== "WAITING_EGG_PANEL") return ctx.answerCbQuery("Sesi kadaluarsa.").catch(()=>{});
  state.page = page;
  const { username, ram, eggs } = state;
  const totalPages = Math.ceil(eggs.length / 8);
  const keyboard = buildEggKeyboard(eggs, page, "egg_panel_", "back_home");
  await ctx.answerCbQuery().catch(()=>{});
  return editMenuMessage(ctx,
    `<blockquote><b>🪺 PILIH EGG — PANEL</b>\n━━━━━━━━━━━━━━━━━━━━\n👤 <b>Username :</b> <code>${username}</code>\n📊 <b>RAM :</b> ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}\n📦 <b>Total Egg :</b> ${eggs.length} tersedia  •  📄 Halaman ${page + 1}/${totalPages}\n━━━━━━━━━━━━━━━━━━━━\n<i>Pilih egg yang ingin digunakan :</i></blockquote>`,
    { reply_markup: { inline_keyboard: keyboard } }
  );
})

bot.action(/egg_panel_(\d+)/, async (ctx) => {
  if (!await requirePrivateChat(ctx, 'egg_panel')) return;
  const userId = ctx.from.id;
  const eggId = parseInt(ctx.match[1]);
  if (isNaN(eggId)) return; 
  const state = userState[userId];
  if (!state || state.step !== "WAITING_EGG_PANEL") {
    return ctx.answerCbQuery("Sesi kadaluarsa, silakan ulangi.").catch(()=>{});
  }
  const { ram, price, username, eggs } = state;
  const selectedEgg = eggs.find(e => e.id === eggId);
  delete userState[userId];
  await ctx.answerCbQuery(`Egg: ${selectedEgg ? selectedEgg.name : eggId}`).catch(()=>{});
  await editMenuMessage(ctx,
    `<blockquote><b>⏳ Memproses Pesanan...</b>
<b>Egg:</b> ${selectedEgg ? selectedEgg.name : eggId}
<b>Username:</b> ${username}
<b>RAM:</b> ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}</blockquote>`,
    { reply_markup: { inline_keyboard: [] } }
  );
  return handlePayment(ctx, price, `Panel ${ram === 0 ? "Unlimited" : ram/1024 + "GB"}`, {
    type: "panel", username, ram, price,
    eggId: selectedEgg ? selectedEgg.id : null,
    dockerImage: selectedEgg ? selectedEgg.docker_image : null,
    startupCmd: selectedEgg ? selectedEgg.startup : null
  });
})

bot.on('audio', async (ctx) => {
  console.log('Audio File ID:', ctx.message.audio.file_id);
  console.log('Audio Metadata:', {
    title: ctx.message.audio.title,
    performer: ctx.message.audio.performer,
    duration: ctx.message.audio.duration
  });
})

// ═══════════ KELOLA LAYANAN: semua produk bisa DITAMBAH & DIHAPUS lewat bot ═══════════
function layananHub() {
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const db = readDb();
  let tg = 0, wa = 0;
  try { tg = readNoktel().filter((x) => x.status === "available").length; } catch (e) {}
  try { wa = readNokosm().filter((x) => x.status === "available").length; } catch (e) {}
  const html = U.rmJudul(pe("🛍"), U.mb("KELOLA LAYANAN"))
    + U.rmTabel([
      [`${pe("🛒")} Produk Custom`, `<b>${(db.customProducts || []).length}</b> produk`],
      [`${pe("👑")} Role Layanan`, `<b>${getRoles().length}</b> role`],
      [`${pe("📝")} Script`, `<b>${(db.scripts || []).length}</b> script`],
      [`${pe("📱")} Apps Premium`, `<b>${(db.apps || []).length}</b> app`],
      [`${pe("✈")} Nomor Telegram`, `<b>${tg}</b> stok`],
      [`${pe("📱")} Nomor WhatsApp`, `<b>${wa}</b> stok`],
    ])
    + U.rmCatatan("Pilih layanan, lalu tambah atau hapus produknya.");
  const kb = { inline_keyboard: [
    [U.btn("Add Script", "add_script", "success", "plus"), U.btn("Delete Script", "del_script", "danger", "dilarang")],
    [U.btn("Add Produk", "owner_custom_add", "success", "plus"), U.btn("Delete Produk", "owner_custom_delmenu", "danger", "dilarang")],
    [U.btn("Add API Panel", "owner_panel_api", "success", "plus"), U.btn("Delete API Panel", "owner_panel_del", "danger", "dilarang")],
    [U.btn("Add API DO", "owner_do_keys", "success", "plus"), U.btn("Delete API DO", "owner_do_del", "danger", "dilarang")],
    [U.btn("Add Nomor WhatsApp", "owner_nokosm_addcat_wa", "success", "plus"), U.btn("Delete Nomor WhatsApp", "owner_nokosm_list_wa", "danger", "dilarang")],
    [U.btn("Add Nomor Telegram", "owner_noktel_add", "success", "plus"), U.btn("Delete Nomor Telegram", "owner_noktel_stock", "danger", "dilarang")],
    [U.btn("Add App", "add_app", "success", "plus"), U.btn("Delete App", "del_app", "danger", "dilarang")],
    [U.btn("Produk Custom", "owner_custom_products", "primary", "product"), U.btn("Role Layanan", "owner_roles", "primary", "crown")],
    [U.btn("Stok Nomor Telegram", "owner_noktel", "primary", "telegram"), U.btn("Stok Nomor WhatsApp", "owner_nokosm", "primary", "product")],
    [U.btnBack("menu_owner")],
  ] };
  return { html, kb };
}
bot.action("owner_layanan", async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  if (/^ADD_ROLE_/.test(String(userState[ctx.from.id]?.step || ""))) delete userState[ctx.from.id];
  const v = layananHub();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});

// ── Kelola Layanan: layar HAPUS (selalu minta konfirmasi dulu) ──
function delConfirm(ctx, judul, tabel, yesLabel, yesData, noData) {
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const html = U.rmJudul(pe("🗑"), U.mb(judul)) + U.rmTabel(tabel) + U.rmCatatan("Yakin? Tindakan ini tidak bisa dibatalkan.");
  const kb = { inline_keyboard: [[U.btn(yesLabel, yesData, "danger", "dilarang"), U.btn("Batal", noData, "primary", "refresh")]] };
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: kb });
}
// Delete Produk
bot.action("owner_custom_delmenu", async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const products = readDb().customProducts || [];
  const rows = products.slice(0, 40).map((p, i) => [U.btn(`Hapus: ${String(p.name).slice(0, 30)}`, `owner_custom_delask_${i}`, "danger", "dilarang")]);
  rows.push([U.btnBack("owner_layanan")]);
  const html = U.rmJudul(pe("🗑"), U.mb("DELETE PRODUK")) + U.rmCatatan(products.length ? "Pilih produk yang mau dihapus." : "Belum ada produk custom.");
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});
bot.action(/^owner_custom_delask_(\d+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  const i = Number(ctx.match[1]), p = (readDb().customProducts || [])[i];
  if (!p) return ctx.answerCbQuery("Produk tidak ditemukan", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  return delConfirm(ctx, "HAPUS PRODUK", [[`${require("./lib/pe").pe("🛒")} Produk`, `<b>${escCP(p.name)}</b>`]], "Ya, hapus", `owner_custom_delete_${i}`, "owner_custom_delmenu");
});
// Delete API Panel (hapus override database/panel_api.json + kosongkan config.panel yang sedang berjalan)
bot.action("owner_panel_del", async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  const dom = String(config.panel?.domain || "");
  if (!dom) return editMenuMessage(ctx, require("./lib/ui15").rmJudul(require("./lib/pe").pe("🗑"), require("./lib/ui15").mb("DELETE API PANEL")) + require("./lib/ui15").rmCatatan("API Panel belum diisi."), { parse_mode: "HTML", reply_markup: { inline_keyboard: [[require("./lib/ui15").btnBack("owner_layanan")]] } });
  return delConfirm(ctx, "HAPUS API PANEL", [[`${require("./lib/pe").pe("🔐")} Domain`, `<code>${escCP(dom)}</code>`]], "Ya, hapus", "owner_panel_delgo", "owner_layanan");
});
bot.action("owner_panel_delgo", async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  try { fs.unlinkSync(path.join(__dirname, "database", "panel_api.json")); } catch (_) {}
  Object.assign(config.panel, { domain: "", apikey: "", clientKey: "", nestId: 0, eggId: 0, locationId: 0 });
  await ctx.answerCbQuery("API Panel dihapus").catch(() => {});
  const v = layananHub();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});
// Delete API DO (pilih slot key yang terisi -> konfirmasi -> kosongkan di runtime + config.js)
bot.action("owner_do_del", async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const keys = Array.isArray(config.ApiDO) ? config.ApiDO : [];
  const rows = [];
  keys.forEach((k, i) => { if (k) rows.push([U.btn(`Hapus Key #${i + 1} (...${String(k).slice(-6)})`, `do_clear_ask:${i + 1}`, "danger", "dilarang")]); });
  rows.push([U.btnBack("owner_layanan")]);
  const html = U.rmJudul(pe("🗑"), U.mb("DELETE API DO")) + U.rmCatatan(rows.length > 1 ? "Pilih API Key DO yang mau dihapus." : "Belum ada API Key DO yang terisi.");
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});
bot.action(/^do_clear_ask:(\d+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  const n = Number(ctx.match[1]), k = (config.ApiDO || [])[n - 1];
  if (!k) return ctx.answerCbQuery("Key sudah kosong", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  return delConfirm(ctx, "HAPUS API KEY DO", [[`${require("./lib/pe").pe("🔐")} Key #${n}`, `<code>...${escCP(String(k).slice(-8))}</code>`]], "Ya, hapus", `do_clear_go:${n}`, "owner_do_del");
});
bot.action(/^do_clear_go:(\d+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  const idx = Number(ctx.match[1]) - 1;
  if (!Array.isArray(config.ApiDO)) config.ApiDO = ["", "", "", "", ""];
  config.ApiDO[idx] = "";
  try {   // sama seperti mengirim "-" di menu Setting DO: kosongkan juga baris di config.js
    const cfgPath = path.join(__dirname, "config.js");
    const lines = fs.readFileSync(cfgPath, "utf8").split("\n");
    let c = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes("// API Key DO")) {
        if (c === idx) { lines[i] = `        "",  // API Key DO ${idx + 1} (isi dengan api key do kamu)`; break; }
        c++;
      }
    }
    fs.writeFileSync(cfgPath, lines.join("\n"), "utf8");
  } catch (e) { console.error("Gagal update config.js:", e.message); }
  await ctx.answerCbQuery("API Key DO dihapus").catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const keys = Array.isArray(config.ApiDO) ? config.ApiDO : [];
  const rows = [];
  keys.forEach((k, i) => { if (k) rows.push([U.btn(`Hapus Key #${i + 1} (...${String(k).slice(-6)})`, `do_clear_ask:${i + 1}`, "danger", "dilarang")]); });
  rows.push([U.btnBack("owner_layanan")]);
  return editMenuMessage(ctx, U.rmJudul(pe("🗑"), U.mb("DELETE API DO")) + U.rmCatatan(`Key #${idx + 1} dihapus.`), { parse_mode: "HTML", reply_markup: { inline_keyboard: rows } });
});

// ── Role Layanan (tambah / hapus grup role & jenis role) ──
function rolesView() {
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const roles = getRoles();
  const body = roles.length
    ? roles.map((r, i) => `<tr><td>${pe("👑")} <b>${U.esc(r.name)}</b></td><td>${(r.types || []).map((t) => `${U.esc(t.name)} ${toRupiah(t.price)}`).join("<br/>") || "-"}</td></tr>`).join("")
    : `<tr><td colspan="2">Belum ada role layanan.</td></tr>`;
  const html = U.rmJudul(pe("👑"), U.mb("ROLE LAYANAN")) + `<table bordered striped compact><tr><th>Role</th><th>Jenis & Harga</th></tr>${body}</table>`;
  const rows = [[U.btn("Tambah Role Baru", "owner_role_add", "success", "plus")]];
  roles.forEach((r, i) => rows.push([U.btn(`Kelola: ${r.name}`, `owner_role_view_${i}`, "primary", "crown")]));
  rows.push([U.btnBack("owner_layanan")]);
  return { html, kb: { inline_keyboard: rows } };
}
bot.action("owner_roles", async (ctx) => {
  if (!ownerOnly(ctx)) return ctx.answerCbQuery("❌ Bukan Owner!").catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  if (/^ADD_ROLE_/.test(String(userState[ctx.from.id]?.step || ""))) delete userState[ctx.from.id];
  const v = rolesView();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});
bot.action("owner_role_add", async (ctx) => {
  if (!ownerOnly(ctx)) return;
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "ADD_ROLE_NAME" };
  return editMenuMessage(ctx, "<b>➕ TAMBAH ROLE BARU</b>\n\nKirim nama role.\nContoh: <code>ROLE RESELLER</code>", { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: "owner_roles", style: "danger" }]] } });
});
function roleViewScreen(ctx, i) {
  const g = getRoles()[i];
  if (!g) return ctx.answerCbQuery("Role tidak ditemukan", { show_alert: true }).catch(() => {});
  const types = g.types || [];
  const rows = [[{ text: "➕ Tambah Jenis Role", callback_data: `owner_role_addtype_${i}`, style: "success" }]];
  types.forEach((t, j) => rows.push([{ text: `🗑 Hapus: ${t.name} • ${toRupiah(t.price)}`, callback_data: `owner_role_deltype_${i}_${j}`, style: "danger" }]));
  rows.push([{ text: "🗑 Hapus Role Ini", callback_data: `owner_role_del_${i}`, style: "danger" }]);
  rows.push([{ text: "🔙 Kembali", callback_data: "owner_roles", style: "primary" }]);
  return editMenuMessage(ctx, `<b>${escCP(g.name)}</b>\nGrup: ${escCP(g.groupName || "-")}\nLink grup: ${escCP(g.groupUrl || "-")}\n\n<b>Jenis role:</b>\n${types.length ? types.map((t, j) => `${j + 1}. ${escCP(t.name)} — ${toRupiah(t.price)}`).join("\n") : "Belum ada jenis role."}`, { parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: rows } });
}
bot.action(/^owner_role_view_(\d+)$/, async (ctx) => { if (!ownerOnly(ctx)) return; await ctx.answerCbQuery().catch(() => {}); return roleViewScreen(ctx, Number(ctx.match[1])); });
bot.action(/^owner_role_addtype_(\d+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return;
  const i = Number(ctx.match[1]);
  if (!getRoles()[i]) return ctx.answerCbQuery("Role tidak ditemukan", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  userState[ctx.from.id] = { step: "ADD_ROLE_TYPE_ADD", index: i };
  return editMenuMessage(ctx, `<b>➕ TAMBAH JENIS ROLE — ${escCP(getRoles()[i].name)}</b>\n\n1 baris = 1 jenis, format <code>Nama|Harga</code>\nContoh:\n<code>Reseller|5000\nPartner|10000</code>`, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "❌ Batal", callback_data: `owner_role_view_${i}`, style: "danger" }]] } });
});
bot.action(/^owner_role_deltype_(\d+)_(\d+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return;
  const db = readDb(); getRoles();
  const i = Number(ctx.match[1]), j = Number(ctx.match[2]);
  const g = readDb().roles?.[i];
  if (!g || !g.types?.[j]) return ctx.answerCbQuery("Jenis role tidak ditemukan", { show_alert: true }).catch(() => {});
  const d2 = readDb(); d2.roles[i].types.splice(j, 1); saveDb(d2);
  await ctx.answerCbQuery("Jenis role dihapus").catch(() => {});
  return roleViewScreen(ctx, i);
});
bot.action(/^owner_role_del_(\d+)$/, async (ctx) => {
  if (!ownerOnly(ctx)) return;
  getRoles();
  const d2 = readDb(); const i = Number(ctx.match[1]);
  if (!d2.roles?.[i]) return ctx.answerCbQuery("Role tidak ditemukan", { show_alert: true }).catch(() => {});
  d2.roles.splice(i, 1); saveDb(d2);
  await ctx.answerCbQuery("Role dihapus").catch(() => {});
  const v = rolesView();
  return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb });
});

bot.on("text", async (ctx, next) => {
  const userId = ctx.from.id;
  const text = ctx.message.text;

  if (userState[userId]?.step?.startsWith("NOKTEL_") && await handleNoktelText(ctx)) return;
  if (userState[userId]?.step?.startsWith("NOKOSM_") && await handleNokosmText(ctx)) return;

  if (userId === config.ownerId && ctx.chat.type === "private" && /^ADD_ROLE_/.test(String(userState[userId]?.step || ""))) {
    const state = userState[userId];
    const urlOk = (u) => /^https?:\/\/\S+$/i.test(u);
    if (state.step === "ADD_ROLE_NAME") {
      if (text.trim().length < 2 || text.trim().length > 40) return safeReply(ctx, "Nama role 2–40 karakter. Coba lagi.");
      state.name = text.trim(); state.step = "ADD_ROLE_GROUP";
      return safeReply(ctx, "Kirim nama grup dan link grup dengan format:\n<code>Nama Grup|https://t.me/linkgrup</code>\n\nKalau tidak pakai grup, kirim tanda -", { parse_mode: "HTML" });
    }
    if (state.step === "ADD_ROLE_GROUP") {
      if (text.trim() === "-") { state.groupName = ""; state.groupUrl = ""; }
      else {
        const [gn, ...gu] = text.split("|"); const url = gu.join("|").trim();
        if (!gn.trim() || !urlOk(url)) return safeReply(ctx, "Format salah. Contoh: <code>Grup VIP|https://t.me/xxxx</code> atau kirim -", { parse_mode: "HTML" });
        state.groupName = gn.trim(); state.groupUrl = url;
      }
      state.step = "ADD_ROLE_TYPES";
      return safeReply(ctx, "Kirim jenis role, 1 baris = 1 jenis, format <code>Nama|Harga</code>\nContoh:\n<code>Reseller|5000\nPartner|10000</code>", { parse_mode: "HTML" });
    }
    if (state.step === "ADD_ROLE_TYPES") {
      const parsed = parseRoleLines(text);
      if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi.`);
      getRoles(); const db = readDb();
      db.roles.push({ name: state.name, groupName: state.groupName || "", groupUrl: state.groupUrl || "", types: parsed.roles });
      saveDb(db); delete userState[userId];
      return safeReply(ctx, `✅ Role <b>${escCP(state.name)}</b> ditambahkan dengan ${parsed.roles.length} jenis.`, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "🔙 Role Layanan", callback_data: "owner_roles", style: "primary" }]] } });
    }
    if (state.step === "ADD_ROLE_TYPE_ADD") {
      const parsed = parseRoleLines(text);
      if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi.`);
      getRoles(); const db = readDb(); const g = db.roles[state.index];
      if (!g) { delete userState[userId]; return safeReply(ctx, "Role tidak ditemukan."); }
      g.types = [...(g.types || []), ...parsed.roles]; saveDb(db);
      const idx = state.index; delete userState[userId];
      return safeReply(ctx, `✅ ${parsed.roles.length} jenis role ditambahkan ke <b>${escCP(g.name)}</b>.`, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "🔙 Lihat Role", callback_data: `owner_role_view_${idx}`, style: "primary" }]] } });
    }
  }

  if (userId === config.ownerId && ctx.chat.type === "private" && userState[userId]?.step?.startsWith("CUSTOM_PRODUCT_")) {
    const state = userState[userId];
    const urlOk = (u) => /^https?:\/\/\S+$/i.test(u);
    if (state.step === "CUSTOM_PRODUCT_NAME") {
      if (text.trim().length < 2 || text.trim().length > 60) return safeReply(ctx, "Nama produk 2–60 karakter. Coba lagi.");
      state.name = text.trim();
      state.step = "CUSTOM_PRODUCT_URL";
      return safeReply(ctx, "Kirim link produk yang dikirim setelah pembayaran berhasil (https://...).\nKalau tidak ada link produk, kirim tanda -");
    }
    if (state.step === "CUSTOM_PRODUCT_URL") {
      const u = text.trim() === "-" ? "" : text.trim();
      if (u && !urlOk(u)) return safeReply(ctx, "Link harus URL http:// atau https://, atau kirim - kalau tidak ada.");
      state.url = u;
      state.step = "CUSTOM_PRODUCT_GROUP";
      return safeReply(ctx, "Kirim link grup yang wajib di-join setelah pembelian.\nKalau tidak perlu grup, kirim tanda -");
    }
    if (state.step === "CUSTOM_PRODUCT_GROUP") {
      const g = text.trim() === "-" ? "" : text.trim();
      if (g && !urlOk(g)) return safeReply(ctx, "Link grup harus URL http:// atau https://, atau kirim - jika tidak ada.");
      if (!state.url && !g) return safeReply(ctx, "Minimal harus ada salah satu: link produk atau link grup. Kirim link grupnya.");
      state.groupUrl = g;
      state.step = "CUSTOM_PRODUCT_ROLES";
      return safeReply(ctx, "Kirim daftar role (opsional), 1 baris = 1 role, format Nama|Harga\nContoh:\nReseller|5000\nPartner|10000\n\nKalau produk tanpa role (langsung beli), kirim tanda -");
    }
    if (state.step === "CUSTOM_PRODUCT_ROLES") {
      if (text.trim() === "-") {
        state.roles = [];
        state.step = "CUSTOM_PRODUCT_PRICE";
        return safeReply(ctx, "Tanpa role. Kirim harga produk dalam angka. Contoh: 2000");
      }
      const parsed = parseRoleLines(text);
      if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi, atau - kalau tanpa role.`);
      state.roles = parsed.roles;
      state.price = Math.min(...parsed.roles.map((r) => r.price));
      state.step = "CUSTOM_PRODUCT_DESC";
      return safeReply(ctx, `✅ ${parsed.roles.length} role tersimpan.\nKirim deskripsi produk, atau - jika tidak ada.`);
    }
    if (state.step === "CUSTOM_PRODUCT_PRICE") {
      const price = Number(text.replace(/[^\d]/g, ""));
      if (!Number.isSafeInteger(price) || price < 1) return safeReply(ctx, "Harga tidak valid. Kirim angka, contoh: 2000");
      state.price = price;
      state.step = "CUSTOM_PRODUCT_DESC";
      return safeReply(ctx, "Kirim deskripsi produk, atau - jika tidak ada.");
    }
    if (state.step === "CUSTOM_PRODUCT_DESC") {
      const db = readDb();
      if (!Array.isArray(db.customProducts)) db.customProducts = [];
      db.customProducts.push({
        id: `custom_${Date.now()}`,
        name: state.name,
        price: state.price,
        url: state.url || "",
        groupUrl: state.groupUrl || "",
        roles: state.roles || [],
        description: text.trim() === "-" ? "" : text.trim(),
        createdAt: Date.now()
      });
      saveDb(db);
      const newProd = db.customProducts[db.customProducts.length - 1];
      notifRestok("baru", [
        ["Nama Produk", newProd.name],
        ["Harga", (newProd.roles || []).length ? `Mulai ${toRupiah(newProd.price)}` : toRupiah(newProd.price)],
        ["ID Produk", newProd.id],
        ...((newProd.roles || []).length ? [["Pilihan Role", newProd.roles.map((r) => `${r.name} ${toRupiah(r.price)}`).join(" · ")]] : []),
        ["Deskripsi", newProd.description || "-"],
      ]);
      // tetap di mode tambah: kirim nama produk berikutnya, atau tekan Selesai
      userState[userId] = { step: "CUSTOM_PRODUCT_NAME" };
      return safeReply(ctx, `✅ Produk <b>${escCP(state.name)}</b> berhasil ditambahkan${(state.roles || []).length ? ` dengan ${state.roles.length} role` : ` dengan harga ${toRupiah(state.price)}`}.\n\n📨 Kirim <b>nama produk berikutnya</b>, atau tekan <b>Selesai</b> kalau sudah.`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[{ text: "✅ 𝗦𝗲𝗹𝗲𝘀𝗮𝗶", callback_data: "owner_custom_products", style: "success" }]] }
      });
    }
    if (state.step === "CUSTOM_PRODUCT_ROLE_ADD") {
      const parsed = parseRoleLines(text);
      if (parsed.error) return safeReply(ctx, `❌ ${parsed.error}\n\nCoba kirim lagi.`);
      const db = readDb();
      const prod = db.customProducts?.[state.index];
      if (!prod) { delete userState[userId]; return safeReply(ctx, "Produk tidak ditemukan."); }
      prod.roles = [...(prod.roles || []), ...parsed.roles];
      saveDb(db);
      notifRestok("restok", [
        ["Nama Produk", prod.name],
        ["ID Produk", prod.id || "-"],
        ["Role Baru", parsed.roles.map((r) => `${r.name} ${toRupiah(r.price)}`).join(" · ")],
        ["Total Role", String(prod.roles.length)],
      ]);
      const idx = state.index;
      delete userState[userId];
      return safeReply(ctx, `✅ ${parsed.roles.length} role ditambahkan ke <b>${escCP(prod.name)}</b>.`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[{ text: "🔙 Lihat Produk", callback_data: `owner_custom_view_${idx}`, style: "primary" }]] }
      });
    }
  }

  if (["📁  𝗦𝗰𝗿𝗶𝗽𝘁", "📱  𝗔𝗽𝗽𝘀", "📡  𝗣𝗮𝗻𝗲𝗹", "🛠  𝗧𝗼𝗼𝗹𝘀", "🌸  𝗢𝘄𝗻𝗲𝗿"].includes(text)) {
    return next();
  }
  
   if (userState[userId]?.step === "WAITING_DO_APIKEY" && userId === config.ownerId) {
    if (ctx.chat.type !== 'private') return next();

    const { keyIndex } = userState[userId];
    delete userState[userId];

    const newKey = text.trim();
    const idx = keyIndex - 1; 
    
    if (!Array.isArray(config.ApiDO)) config.ApiDO = ["", "", "", "", ""];
    while (config.ApiDO.length < 5) config.ApiDO.push("");

    if (newKey === "-") {
      config.ApiDO[idx] = "";
      try {
        const cfgPath = require("path").join(__dirname, "config.js");
        let cfgContent = fs.readFileSync(cfgPath, "utf8");

        const lines = cfgContent.split("\n");
        let keyCount = 0;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes("// API Key DO")) {
            if (keyCount === idx) {
              lines[i] = `        "",  // API Key DO ${idx + 1} (isi dengan api key do kamu)`;
              break;
            }
            keyCount++;
          }
        }
        fs.writeFileSync(cfgPath, lines.join("\n"), "utf8");
      } catch(e) {}

      return safeReply(ctx,
        `<blockquote>✅ <b>Key #${keyIndex} berhasil dikosongkan!</b></blockquote>`,
        { parse_mode: "HTML", ...Markup.inlineKeyboard([[Markup.button.callback("🔑 Kembali ke Setting DO", "owner_do_keys")]]) }
      );
    }

    
    if (!newKey.startsWith("dop_v1_") && !newKey.startsWith("dop_v2_")) {
      userState[userId] = { step: "WAITING_DO_APIKEY", keyIndex };
      return safeReply(ctx,
        `<blockquote>❌ <b>Format API Key tidak valid!</b>\nHarus diawali <code>dop_v1_...</code>\n\nCoba lagi atau kirim <code>-</code> untuk mengosongkan.</blockquote>`,
        { parse_mode: "HTML", ...Markup.inlineKeyboard([[{ text: "❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻", callback_data: "owner_do_keys", style: "primary" }]]) }
      );
    }

    
    const testMsg = await safeReply(ctx, "<blockquote>⏳ <b>Mengecek API Key...</b></blockquote>", { parse_mode: "HTML" });
    const { locked, count } = await getDropletInfoByKey(newKey);

    if (testMsg) await ctx.telegram.deleteMessage(ctx.chat.id, testMsg.message_id).catch(() => {});

    if (locked) {
      userState[userId] = { step: "WAITING_DO_APIKEY", keyIndex };
      return safeReply(ctx,
        `<blockquote>🔴 <b>API Key TIDAK VALID / LOCKED!</b>\n\nKey yang kamu masukkan tidak bisa digunakan (unauthorized/suspended).\n\nCoba masukkan key yang lain.</blockquote>`,
        { parse_mode: "HTML", ...Markup.inlineKeyboard([[{ text: "❌ 𝗕𝗮𝘁𝗮𝗹𝗸𝗮𝗻", callback_data: "owner_do_keys", style: "primary" }]]) }
      );
    }

    
    config.ApiDO[idx] = newKey;

    
    try {
      const cfgPath = require("path").join(__dirname, "config.js");
      let cfgContent = fs.readFileSync(cfgPath, "utf8");
      const lines = cfgContent.split("\n");
      let keyCount = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes("// API Key DO")) {
          if (keyCount === idx) {
            lines[i] = `        "${newKey}",  // API Key DO ${idx + 1}`;
            break;
          }
          keyCount++;
        }
      }
      fs.writeFileSync(cfgPath, lines.join("\n"), "utf8");
    } catch(e) {
      console.error("Gagal update config.js:", e.message);
    }

    const maxPerKey = config.maxDropletPerKey || 10;
    return safeReply(ctx,
      `<blockquote>✅ <b>API Key DO #${keyIndex} berhasil disimpan!</b>\n━━━━━━━━━━━━━━━━━━━━\n\n` +
      `🟢 <b>Status:</b> Aktif\n` +
      `📦 <b>Droplet:</b> ${count}/${maxPerKey}\n` +
      `💾 <b>Sisa Slot:</b> ${Math.max(0, maxPerKey - count)}\n\n` +
      `Key tersimpan di runtime & config.js.</blockquote>`,
      { parse_mode: "HTML", ...Markup.inlineKeyboard([[Markup.button.callback("🔑 Lihat Semua Key DO", "owner_do_keys"), Markup.button.callback("🔙 Owner Menu", "menu_owner")]]) }
    );
  }

  if (userState[userId]?.step === "WAITING_GAME_TEXT" && userId === config.ownerId) {
    if (ctx.chat.type !== 'private') return next();
    
    const parts = text.split("|").map(x => x.trim());
    
    if (parts.length !== 5) {
        return safeReply(ctx, "<blockquote>❌ Format salah! Gunakan: nama game|game type|harga|deskripsi|link foto</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    const [name, gameType, priceStr, description, photoLink] = parts;
    const price = parseInt(priceStr);
    
    if (isNaN(price) || price <= 0) {
        return safeReply(ctx, "<blockquote>❌ Harga harus angka positif!</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    const validGameTypes = ["freefire", "mobilelegends", "roblox"];
    if (!validGameTypes.includes(gameType.toLowerCase())) {
        return safeReply(ctx, "<blockquote>❌ Game type tidak valid! Pilih: freefire, mobilelegends, roblox</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    try {
        const gamesDB = readGamesDB();
        const newGame = {
            id: `game_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            name: name,
            gameType: gameType.toLowerCase(),
            price: price,
            description: description,
            photoLink: photoLink,
            accounts: [],
            createdAt: new Date().toISOString()
        };
        
        gamesDB.push(newGame);
        saveGamesDB(gamesDB);
        const idx = gamesDB.length - 1;
        notifRestok("baru", [
          ["Nama Produk", name],
          ["Kategori", `Akun Game - ${gameType.toLowerCase()}`],
          ["Harga", toRupiah(price)],
          ["ID Produk", newGame.id],
          ["Deskripsi", description || "-"],
        ]);
        
        await safeReply(ctx, `<blockquote><b>✅ Game berhasil ditambahkan!</b>\n<b>🎮 ${name}</b>\n<b>Tipe:</b> ${gameType}\n<b>Harga:</b> ${toRupiah(price)}\n<b>Deskripsi:</b> ${description}\n<b>Stock:</b> 0\n\n</blockquote>`, {
            parse_mode: "HTML",
            ...Markup.inlineKeyboard([
                [ Markup.button.callback("➕ Tambah Akun ke Game ini", `add_account_to_game_${idx}`) ],
                [ Markup.button.callback("🎮 List Games", "list_games") ],
                [ { text: "🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂", callback_data: "menu_owner", style: "primary" } ]
            ])
        });
        
    } catch (e) {
        console.error(e);
        safeReply(ctx, "❌ Gagal menyimpan data game ke database.");
    }
    
    delete userState[userId];
    return;
  }
  
  
  if (userState[userId]?.step === "WAITING_GAME_ACCOUNT" && userId === config.ownerId) {
    if (ctx.chat.type !== 'private') return next();
    
    const st = userState[userId];
    const parts = text.split("|").map(x => x.trim());
    
    if (parts.length < 2) {
        return safeReply(ctx, "<blockquote>❌ Format salah! Minimal: email|password</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    const [email, password, additionalInfo = ""] = parts;
    
    try {
        const gamesDB = readGamesDB();
        const game = gamesDB[st.gameIndex];
        
        if (!game) {
            return safeReply(ctx, "❌ Game tidak ditemukan / sudah dihapus.");
        }
        
        game.accounts = game.accounts || [];
        game.accounts.push({ 
            email: email, 
            password: password, 
            additionalInfo: additionalInfo,
            addedAt: new Date().toISOString()
        });
        
        saveGamesDB(gamesDB);
        const stockNow = game.accounts.length;
        notifRestok("restok", [
          ["Nama Produk", game.name],
          ["Kategori", `Akun Game - ${game.gameType}`],
          ["Harga", toRupiah(game.price)],
          ["ID Produk", game.id || "-"],
          ["Jumlah Ditambah", "1 akun"],
          ["Stok Sekarang", String(stockNow)],
        ]);
        
        await safeReply(ctx, `<blockquote><b>✅ Akun game berhasil ditambahkan!</b>\n<b>🎮 Game:</b> ${game.name}\n<b>📧 Email:</b> ${email}\n<b>🔑 Password:</b> ${password}\n<b>📝 Info:</b> ${additionalInfo || '-'}\n<b>📦 Stock sekarang:</b> ${stockNow}\n\n</blockquote>`, {
            parse_mode: "HTML",
            ...Markup.inlineKeyboard([
                [ Markup.button.callback("➕ Tambah lagi", `add_account_to_game_${st.gameIndex}`) ],
                [ Markup.button.callback("🎮 List Games", "list_games") ],
                [ { text: "🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂", callback_data: "menu_owner", style: "primary" } ]
            ])
        });
        
    } catch (e) {
        console.error(e);
        safeReply(ctx, "❌ Gagal menambahkan akun game ke database.");
    }
    
    delete userState[userId];
    return;
  }
  // ========== END HANDLE GAME ==========
  
  if (userState[userId]?.step === "WAITING_USERNAME_ADMIN_PANEL") {
    if (ctx.chat.type !== 'private') return next();

    if (!/^[a-zA-Z0-9]+$/.test(text)) {
        return ctx.reply("<blockquote>⚠️ <b>Username hanya boleh huruf & angka!</b></blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "shop_menu", style: "primary" }]] }
        });
    }

    const username = text;
    delete userState[userId].step;
    
    const harga = config.hargaAdminPanel;

    await handlePayment(ctx, harga, `Admin Panel (${username})`, {
        type: "admin_panel",
        username: username,
        price: harga
    });
    return;
  }

  if (userId === config.ownerId && userState[userId]?.step === "SET_KIPAY_KEY") {
    let val = String(ctx.message.text || "").trim();
    const m = val.match(/\/pay\/([^/?#\s]+)/); if (m) val = m[1];
    delete userState[userId];
    try { await ctx.deleteMessage(); } catch (e) {}
    if (!/^[A-Za-z0-9_\-]{10,}$/.test(val)) return safeReply(ctx, "<blockquote>❌ Apikey tidak valid.</blockquote>", { parse_mode: "HTML" });
    require("./lib/settings15").set("kipayApiKey", val);
    const v = paymentMenuView();
    await safeReply(ctx, "<blockquote>✅ Apikey KiPay tersimpan.</blockquote>", { parse_mode: "HTML" });
    return ctx.reply(v.html, { parse_mode: "HTML", reply_markup: v.kb });
  }

  if (userState[userId]?.step === "WAITING_RETRY_USERNAME_PANEL") {
    if (ctx.chat.type !== 'private') return next();

    const stPanel = userState[userId];

    
    const editPromptPanel = async (text, extra = {}) => {
      if (stPanel.chatId && stPanel.promptMsgId) {
        await editStoredMessage(bot, stPanel.chatId, stPanel.promptMsgId, text, extra);
      } else {
        await bot.telegram.sendMessage(ctx.chat.id, premiumEmoji(text), { parse_mode: "HTML", ...extra });
      }
    };

    if (!/^[a-zA-Z0-9]+$/.test(text)) {
      await editPromptPanel(
        `<blockquote><b>Username Tidak Valid!</b>\n\nUsername hanya boleh huruf & angka, tanpa spasi.\n\nSilakan ketik username baru:</blockquote>`,
        { reply_markup: { inline_keyboard: [[{ text: "Batalkan", callback_data: "back_home" }]] } }
      );
      return;
    }

    await editPromptPanel(`<blockquote><b>Mencoba membuat panel dengan username: ${text}...</b></blockquote>`, { reply_markup: { inline_keyboard: [] } });
    const retryResPanel = await createPanelAccount(text, stPanel.ram, stPanel.disk, stPanel.cpu, stPanel.eggId, stPanel.dockerImage, stPanel.startupCmd);

    if (retryResPanel.success) {
      delete userState[userId];
      const d = retryResPanel.data;
      await editPromptPanel(
        `<blockquote><b>✅ PEMBAYARAN TELAH BERHASIL</b>\n\n<b>PANEL BERHASIL DIBUAT</b>\n\n<b>User:</b> ${text}\n<b>ID:</b> <code>${d.username}</code>\n<b>PW:</b> <code>${d.password}</code>\n<b>Login:</b> ${d.login}</blockquote>`,
        { reply_markup: { inline_keyboard: [] } }
      );
      if (stPanel.testimoniResult && stPanel.userNameFull) {
        await updateTestimoniSelesai(stPanel.testimoniResult, stPanel.userNameFull, userId, `Panel ${stPanel.ram === 0 ? "Unlimited" : stPanel.ram/1024 + "GB"}`, stPanel.price);
      }
    } else if (retryResPanel.emailTaken) {
      await editPromptPanel(
        `<blockquote><b>Username <code>${text}</code> Juga Sudah Digunakan!</b>\n\nSilakan ketik username lain:</blockquote>`,
        { reply_markup: { inline_keyboard: [[{ text: "Batalkan", callback_data: "back_home" }]] } }
      );
    } else {
      delete userState[userId];
      await editPromptPanel(
        `<blockquote><b>Gagal:</b> ${retryResPanel.msg}</blockquote>`,
        { reply_markup: { inline_keyboard: [[{ text: "Kembali", callback_data: "back_home" }]] } }
      );
    }
    return;
  }

    if (userState[userId]?.step === "WAITING_USERNAME_PANEL_LEGAL") {
    if (ctx.chat.type !== 'private') return next();

    if (!/^[a-zA-Z0-9]+$/.test(text)) {
        return ctx.reply("<blockquote>⚠️ <b>Username hanya boleh huruf & angka!</b></blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "back_home", style: "primary" }]] }
        });
    }

    const username = text;
    delete userState[userId].step;

    const hargaGb = config.hargaPanelLegal.perGB;
    const hargaUnli = config.hargaPanelLegal.unlimited;

    let listRam = [];

    for (let gb = 1; gb <= 10; gb++) {
        const ramMB = gb * 1024;
        const price = gb * hargaGb;

        listRam.push({
            label: `${gb}GB - ${toRupiah(price)}`,
            ram: ramMB,
            price
        });
    }

    listRam.push({
        label: `UNLIMITED (${toRupiah(hargaUnli)})`,
        ram: 0,
        price: hargaUnli
    });

    const buttons = listRam.map(p => {
        return [{ text: p.label, callback_data: `pay_panellegal_${p.ram}_${p.price}_${username}` }];
    });

    buttons.push([{ text: "🔙 𝗕𝗮𝘁𝗮𝗹", callback_data: "back_home", style: "primary" }]);

    return ctx.reply(
        `<blockquote><b>📡 𝗣𝗶𝗹𝗶𝗵 𝗦𝗽𝗲𝘀𝗶𝗳𝗶𝗸𝗮𝘀𝗶 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 𝗟𝗲𝗴𝗮𝗹 ${username}</b></blockquote>`,
        {
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: buttons }
        }
    );
  }
  
  if (userState[userId]?.step === "WAITING_USERNAME_PANEL") {
    if (ctx.chat.type !== 'private') return next();

    if (!/^[a-zA-Z0-9]+$/.test(text)) {
        return ctx.reply("<blockquote>⚠️ <b>Username hanya boleh huruf & angka!</b></blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "back_home", style: "primary" }]] }
        });
    }

    const username = text;
    delete userState[userId].step;

    const hargaGb = config.hargaPanel.perGB;
    const hargaUnli = config.hargaPanel.unlimited;

    let listRam = [];

    for (let gb = 1; gb <= 10; gb++) {
        const ramMB = gb * 1024;
        const price = gb * hargaGb;

        listRam.push({
            label: `${gb}GB - ${toRupiah(price)}`,
            ram: ramMB,
            price
        });
    }

    listRam.push({
        label: `UNLIMITED (${toRupiah(hargaUnli)})`,
        ram: 0,
        price: hargaUnli
    });

    const buttons = listRam.map(p => {
        return [{ text: p.label, callback_data: `pay_panel_${p.ram}_${p.price}_${username}` }];
    });

    buttons.push([{ text: "🔙 𝗕𝗮𝘁𝗮𝗹", callback_data: "back_home", style: "primary" }]);

    return ctx.reply(
        `<blockquote><b>📡 𝗣𝗶𝗹𝗶𝗵 𝗦𝗽𝗲𝘀𝗶𝗳𝗶𝗸𝗮𝘀𝗶 𝗨𝗻𝘁𝘂𝗸 𝗣𝗮𝗻𝗲𝗹 ${username}</b></blockquote>`,
        {
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: buttons }
        }
    );
  }

  if (userState[userId]?.step === "WAITING_SCRIPT_DETAIL") {
    if (ctx.chat.type !== 'private') return next();

    const state = userState[userId];
    const parts = text.split("|").map(x => x.trim());
    
    if (parts.length !== 3) {
        return safeReply(ctx, "<blockquote>❌ Format detail salah! Gunakan: Nama | Harga (angka) | Deskripsi</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    const [nama, hargaStr, deskripsi] = parts;
    const harga = parseInt(hargaStr);
    
    if (isNaN(harga) || harga <= 0) {
        return safeReply(ctx, "<blockquote>❌ Harga harus angka positif!</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    let keepLoop = false;
    try {
        const db = readDb();
        const scriptData = {
        nama: nama,
        harga: harga,
        deskripsi: deskripsi,
        file_id: state.file_id, 
        fileName: state.temp_fileName 
        };
        
        db.scripts.push(scriptData);
        saveDb(db);
        notifRestok("baru", [
          ["Nama Produk", nama],
          ["Kategori", "Script"],
          ["Harga", toRupiah(harga)],
          ["ID Produk", `SC-${String(db.scripts.length).padStart(3, "0")}`],
          ["File", state.temp_fileName],
          ["Deskripsi", deskripsi || "-"],
        ]);
        
        const addedBy = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name;
        
        
        keepLoop = !!state.multi;
        const nextAdded = (state.added || 0) + 1;
        if (keepLoop) {
          safeReply(ctx, `<blockquote><b>✅ Sukses Menambah Script!</b>\n\n<b>📂 Nama:</b> <code>${nama}</code>\n<b>💰 Harga:</b> <code>${toRupiah(harga)}</code>\n<b>📄 File:</b> <code>${state.temp_fileName}</code>\n\n<b>➕ Kirim file .zip script berikutnya</b>\n<i>Kalau sudah tidak ada script lagi, tekan tombol SELESAI di bawah.</i></blockquote>`, {
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "✅ 𝗦𝗘𝗟𝗘𝗦𝗔𝗜", callback_data: "add_script_done", style: "success" }]] }
          });
        } else {
          safeReply(ctx, `<blockquote><b>✅ Sukses Menambah Script!</b>\n\n<b>📂 Nama:</b> <code>${nama}</code>\n<b>💰 Harga:</b> <code>${toRupiah(harga)}</code>\n<b>📄 File:</b> <code>${state.temp_fileName}</code>\n\n</blockquote>`, { 
          parse_mode: "HTML" 
          });
        }
        state.added = nextAdded;
        
    } catch (e) {
        console.error(e);
        safeReply(ctx, "❌ Gagal menyimpan data script ke database.");
    }
    
    if (keepLoop) userState[userId] = { step: "WAITING_SCRIPT_FILE", multi: true, added: state.added || 0 };
    else delete userState[userId];
    return;
  }

  if (userState[userId]?.step === "WAITING_APP_TEXT") {
    if (userId !== config.ownerId) return next();
    if (ctx.chat.type !== 'private') return next();
    
    const parts = text.split("|").map(x => x.trim());
    
    if (parts.length !== 3) {
        return safeReply(ctx, "<blockquote>❌ Format salah! Gunakan: Nama | Harga | Deskripsi</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    const [nama, hargaStr, deskripsi] = parts;
    const harga = parseInt(hargaStr);
    
    if (isNaN(harga) || harga <= 0) {
        return safeReply(ctx, "<blockquote>❌ Harga harus angka positif!</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    try {
        const db = readDb();
        const newApp = {
        nama,
        harga,
        deskripsi,
        accounts: [] 
        };
        
        db.apps.push(newApp);
        saveDb(db);
        const idx = db.apps.length - 1;
        notifRestok("baru", [
          ["Nama Produk", nama],
          ["Kategori", "App Premium"],
          ["Harga", toRupiah(harga)],
          ["ID Produk", `APP-${String(idx + 1).padStart(3, "0")}`],
          ["Deskripsi", deskripsi || "-"],
        ]);
        
        const addedBy = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name;
        
        
        await safeReply(ctx, `<blockquote><b>✅ App Premium ditambahkan!</b>\n<b>📱 ${nama}</b>\n<b>Stock:</b> 0\n\n</blockquote>`, {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
            [ Markup.button.callback("📄 List Account", `list_accounts_${idx}`) ],
            [ { text: "🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂", callback_data: "menu_owner", style: "primary" } ]
        ])
        });
        
    } catch (e) {
        console.error(e);
        safeReply(ctx, "❌ Gagal menyimpan data app ke database.");
    }
    
    delete userState[userId];
    return;
  }

  if (userState[userId]?.step === "WAITING_ADD_ACCOUNT") {
    if (userId !== config.ownerId) return next();
    if (ctx.chat.type !== 'private') return next();
    
    const st = userState[userId];
    const parts = text.split("|").map(x => x.trim());
    
    if (parts.length !== 4) {
        return safeReply(ctx, "<blockquote>❌ Format salah! Gunakan: username|password|link akses|deskripsi</blockquote>", { 
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "❌ Batalkan", callback_data: "menu_owner", style: "primary" }]] }
        });
    }
    
    const [usernameA, passwordA, linkA, descA] = parts;
    
    try {
        const db = readDb();
        const app = db.apps[st.appIndex];
        
        if (!app) {
        return safeReply(ctx, "❌ App tidak ditemukan / sudah dihapus.");
        }
        
        app.accounts = app.accounts || [];
        app.accounts.push({ 
        user: usernameA, 
        pass: passwordA, 
        link: linkA, 
        desc: descA 
        });
        
        saveDb(db);
        const stockNow = app.accounts.length;
        notifRestok("restok", [
          ["Nama Produk", app.nama],
          ["Kategori", "App Premium"],
          ["Harga", toRupiah(app.harga)],
          ["ID Produk", `APP-${String(st.appIndex + 1).padStart(3, "0")}`],
          ["Jumlah Ditambah", "1 akun"],
          ["Stok Sekarang", String(stockNow)],
        ]);
        
        const addedBy = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name;
        const accountData = {
        appName: app.nama,
        username: usernameA,
        password: passwordA,
        link: linkA,
        desc: descA,
        newStock: stockNow
        };
        
        
        safeReply(ctx, `<blockquote><b>✅ Akun ditambahkan!</b>\n<b>Stock sekarang:</b> ${stockNow}\n\n</blockquote>`, {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
            [ Markup.button.callback("➕ Tambah lagi", `owner_add_account`) ],
            [ Markup.button.callback("📃 List App Premium", "list_apps") ],
            [ { text: "🔙 𝗞𝗲𝗺𝗯𝗮𝗹𝗶 𝗞𝗲 𝗢𝘄𝗻𝗲𝗿 𝗠𝗲𝗻𝘂", callback_data: "menu_owner", style: "primary" } ]
        ])
        });
        
    } catch (e) {
        console.error(e);
        safeReply(ctx, "❌ Gagal menambahkan akun ke database.");
    }
    
    delete userState[userId];
    return;
  }

  if (userState[ctx.from.id]?.step === "WAITING_BROADCAST" && ctx.from.id === config.ownerId) {
    if (ctx.chat.type !== 'private') return next();

    const users = loadUsers();
    let sent = 0;
    for (const uid of users) {
      try {
        await bot.telegram.forwardMessage(uid, ctx.chat.id, ctx.message.message_id);
        sent++;
      } catch (e) {}
    }
    delete userState[ctx.from.id];
    return safeReply(ctx, `<blockquote>📢 <b>Broadcast selesai!</b> <b>Terkirim:</b> ${sent}</blockquote>`, { parse_mode: "HTML" });
  }

  return next();
})

// ═══ PAYMENT: ketentuan → pilih metode (QRIS manual / QRIS otomatis KiPay) ═══
function getActivePaymentMethod() {
  return require("./lib/settings15").get("paymentMode") === "otomatis" ? "otomatis" : "manual";
}
function setActivePaymentMethod(m) {
  require("./lib/settings15").set("paymentMode", m === "otomatis" ? "otomatis" : "manual");
}

// Kartu QRIS: foto QR + SEMUA teks tagihan dalam SATU pesan (foto dengan satu caption). Emoji premium dipakai.
async function sendQrisCard(ctx, { itemName, nominal, kode, total, imgUrl, imgBuf, mode, info, keyboard }) {
  const U = require("./lib/ui15");
  const judul = mode === "otomatis" ? "PEMBAYARAN QRIS OTOMATIS" : "PEMBAYARAN QRIS";
  const lines = [
    `${U.ce("building")} <b>Item</b> : ${U.esc(itemName || "-")}`,
    `${U.ce("duitkarung")} <b>Harga</b> : ${toRupiah(nominal)}`,
    `${U.ce("password")} <b>Kode Unik</b> : ${kode ? U.esc(String(kode)) : "-"}`,
    `${U.ce("duitkarung")} <b>Total Bayar</b> : <b>${toRupiah(total)}</b>`,
  ];
  if (info) lines.push(`${U.ce("waktu")} <b>Berlaku</b> : ${U.esc(info)}`);
  const note = mode === "otomatis"
    ? `${U.ce("refresh")} <i>Pembayaran dicek otomatis. Barang dikirim begitu pembayaran masuk.</i>`
    : `${U.ce("download")} <i>Kirim foto bukti transfer setelah bayar. Nominal harus PERSIS sesuai total bayar.</i>`;
  const cap = `${U.ce("Qris")} <b>${judul}</b>\n<blockquote>${lines.join("\n")}</blockquote>\n${note}`;
  const manualFile = path.resolve(__dirname, config.manualQrisPhoto || "./assets/qris-manual.jpg");
  const photo = imgBuf ? { source: imgBuf } : (mode === "otomatis" ? null : (fs.existsSync(manualFile) ? { source: manualFile } : null));
  if (!photo) return ctx.reply(cap, { parse_mode: "HTML", reply_markup: keyboard });
  try {
    return await ctx.replyWithPhoto(photo, { caption: cap, parse_mode: "HTML", reply_markup: keyboard, keep_caption: true });
  } catch (e) {
    console.error("[payment] kirim foto QRIS gagal:", e.message);
    return ctx.reply(cap, { parse_mode: "HTML", reply_markup: keyboard });
  }
}

const checkoutDraft = {};   // userId -> { nominal, itemName, productData, trx, at }

function paymentAvail() {
  const st = require("./lib/settings15");
  let manualFile = false;
  try { manualFile = !!config.manualQrisPhoto && fs.existsSync(path.resolve(__dirname, config.manualQrisPhoto)); } catch (e) {}
  return {
    manual: st.get("qrisManual") !== false && manualFile,
    auto: st.get("qrisAuto") !== false && require("./lib/kipay").isReady(),
  };
}
async function showScreen(ctx, html, kb) {
  if (ctx.callbackQuery) return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: kb, noTyping: true });
  return safeReply(ctx, html, { parse_mode: "HTML", reply_markup: kb });
}
const releaseReserved = (userId) => { try { noktelRelease(userId); } catch (e) {} try { nokosmRelease(userId); } catch (e) {} };

// QRIS OTOMATIS (KiPay): buat transaksi → kartu QR → cek status berkala → o.onPaid(q) sekali saja.
// Return { ok:true } atau { ok:false, error }.
async function startKipayCharge(ctx, o) {
  const userId = ctx.from.id;
  const kipay = require("./lib/kipay"), U = require("./lib/ui15"), imgHost = require("./lib/imgHost");
  let loading = null;
  try { loading = await safeReply(ctx, "<blockquote>🔄 <b>Membuat QRIS...</b></blockquote>", { parse_mode: "HTML" }); } catch (e) {}
  let q;
  try {
    q = await kipay.createTransaction(o.nominal, o.trx);
  } catch (e) {
    console.error("[payment] KiPay gagal membuat QRIS:", e.message);
    notifAdmin("error", [["Jenis", "QRIS otomatis (KiPay) gagal dibuat"], ["User", String(userId)], ["Item", o.itemName], ["Error", String(e.message)]]);
    try { if (loading) await ctx.deleteMessage(loading.message_id); } catch (e2) {}
    return { ok: false, error: e.message };
  }
  try { if (loading) await ctx.deleteMessage(loading.message_id); } catch (e) {}

  // API key KiPay SANDBOX menghasilkan QRIS uji ("TESTING PEMBAYARAN") yang SELALU "Transaksi gagal" di e-wallet / m-banking.
  // Pembeli biasa jangan sampai membayar QRIS seperti itu -> ditolak (otomatis dialihkan ke QRIS manual). Owner tetap bisa tes (/simqris).
  const sandbox = q.mode === "sandbox";
  if (sandbox) {
    notifAdmin("error", [["Jenis", "KiPay masih mode SANDBOX"], ["User", String(userId)], ["Item", o.itemName], ["Catatan", "QRIS sandbox tidak bisa dibayar nyata. Ganti kipay.apiKey (config.js / Setting Owner) dengan API key project PRODUCTION."]]);
    const ownerIds = [config.ownerId, ...(Array.isArray(config.ownerIds) ? config.ownerIds : [])].map(Number);
    if (!ownerIds.includes(Number(userId))) return { ok: false, error: "KiPay masih mode sandbox (bukan production)" };
  }

  let imgBuf = null;
  if (q.qrString) { try { imgBuf = await generateQrisPremium(q.qrString, q.amount, "PEMBAYARAN QRIS", { sandbox }); } catch (e) { console.error("[payment] gagal membuat gambar QR:", e.message); imgBuf = null; } }
  if (!imgBuf) imgBuf = await kipay.getQrPng(q.trxId);
  const imgUrl = null;   // foto QR dikirim langsung (imgBuf), tidak perlu di-host / diupload dulu ke chat owner
  const maxMin = Number((config.kipay || {}).maxMinutes) || 15;
  const deadline = q.expiresAt || (Date.now() + maxMin * 60000);
  const mins = Math.max(1, Math.round((deadline - Date.now()) / 60000));
  const rows = [[U.btn("Batalkan", o.cancelData || "cancel_trx", "danger", "dilarang")]];
  if (q.paymentUrl) rows.unshift([U.urlBtn("Buka Halaman Bayar", q.paymentUrl, "primary", "url")]);
  rows.push([U.btnHome()]);
  const msg = await sendQrisCard(ctx, { itemName: o.itemName, nominal: o.nominal, kode: q.uniqueCode, total: q.amount, imgUrl, imgBuf, mode: "otomatis", info: `${mins} menit • Ref ${o.trx}${sandbox ? " • ⚠️ SANDBOX (tes bayar: /simqris " + q.trxId + ")" : ""}`, keyboard: { inline_keyboard: rows } });

  const rec = { id: q.trxId, amount: q.amount, status: "pending", messageId: msg && msg.message_id, paymentMethod: "otomatis" };
  activeTransactions[userId] = rec;
  const pollMs = Math.max(3, Number((config.kipay || {}).pollSeconds) || 5) * 1000;
  let busy = false, done = false, errs = 0;
  const finish = async (text) => {
    done = true; clearInterval(iv);
    if (activeTransactions[userId] === rec) delete activeTransactions[userId];
    try { if (rec.messageId) await ctx.deleteMessage(rec.messageId); } catch (e) {}
    if (text) safeReply(ctx, text, { parse_mode: "HTML" }).catch(() => {});
  };
  const iv = setInterval(async () => {
    if (busy || done) return;
    busy = true;
    try {
      if (activeTransactions[userId] !== rec || (o.stillValid && !o.stillValid())) { done = true; clearInterval(iv); return; }
      const st = await kipay.checkStatus(q.trxId);   // sumber kebenaran: GET transaksi KiPay
      errs = 0;
      if (st === "paid") {
        await finish(null);
        try { await o.onPaid(q); } catch (e) {
          console.error("[payment] onPaid gagal:", e);
          notifAdmin("error", [["Jenis", "Error proses transaksi (sudah dibayar)"], ["User", String(userId)], ["Item", o.itemName], ["Ref", o.trx], ["Error", String(e.message)], ["Catatan", "Pembayaran SUDAH masuk. Kirim produk manual!"]]);
          safeReply(ctx, "<blockquote>⚠️ <b>Pembayaran diterima, tapi ada kendala saat mengirim produk.</b> Hubungi owner dengan No. Reff <code>" + o.trx + "</code>.</blockquote>", { parse_mode: "HTML" }).catch(() => {});
        }
        return;
      }
      if (st === "expired" || Date.now() > deadline + 60000) {
        await finish("<blockquote>❌ <b>QRIS kedaluwarsa.</b> Silakan ulangi transaksi.</blockquote>");
        releaseReserved(userId);
        if (o.onExpire) o.onExpire();
      }
    } catch (e) {
      errs++;
      console.error("[payment] cek status KiPay:", e.message);
      if (errs > 15) {
        await finish("<blockquote>⚠️ <b>Gangguan sistem pembayaran.</b> Hubungi owner.</blockquote>");
        releaseReserved(userId);
      }
    } finally { busy = false; }
  }, pollMs);
  return { ok: true };
}

async function handlePayment(ctx, nominal, itemName, productData) {
  if (!isPrivateChat(ctx)) {
    await ctx.answerCbQuery?.();
    return safeReply(ctx, "❌ <b>Pembayaran hanya bisa dilakukan di Private Chat!</b>\n\n💬 Silakan chat saya di private: https://t.me/" + bot.botInfo.username, { parse_mode: "HTML" });
  }
  const userId = ctx.from.id;
  if (activeTransactions[userId]) return safeReply(ctx, "<blockquote>⚠️ <b>Ada transaksi pending.</b> Ketik /cancel.</blockquote>", { parse_mode: "HTML" });
  const T = require("./lib/terms");
  const d = { nominal: Number(nominal), itemName, productData: productData || {}, trx: T.newTrxRef(), at: Date.now() };
  checkoutDraft[userId] = d;
  try { await ctx.answerCbQuery(); } catch (e) {}
  return showScreen(ctx, T.termsHtml(d), T.termsKeyboard());     // 1) ketentuan pembeli
}

const getDraft = (ctx) => {
  const d = checkoutDraft[ctx.from.id];
  return d && Date.now() - d.at < 30 * 60 * 1000 ? d : null;
};
bot.action("trx_terms_ok", async (ctx) => {
  const d = getDraft(ctx);
  if (!d) return ctx.answerCbQuery("Sesi pembayaran habis. Ulangi pesanan.", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery().catch(() => {});
  const T = require("./lib/terms"), avail = paymentAvail();
  if (!avail.manual && !avail.auto) return showScreen(ctx, "<blockquote>❌ <b>Metode pembayaran belum tersedia.</b> Hubungi owner.</blockquote>", { inline_keyboard: [[require("./lib/ui15").btnHome()]] });
  if (avail.manual && !avail.auto) return startPayment(ctx, d, "manual");
  if (avail.auto && !avail.manual) return startPayment(ctx, d, "auto");
  return showScreen(ctx, T.methodHtml(d, avail), T.methodKeyboard(avail));     // 2) pilih QRIS manual / otomatis
});
bot.action("trx_pay_auto", async (ctx) => {
  const d = getDraft(ctx);
  if (!d) return ctx.answerCbQuery("Sesi pembayaran habis. Ulangi pesanan.", { show_alert: true }).catch(() => {});
  return startPayment(ctx, d, "auto");
});
bot.action("trx_pay_manual", async (ctx) => {
  const d = getDraft(ctx);
  if (!d) return ctx.answerCbQuery("Sesi pembayaran habis. Ulangi pesanan.", { show_alert: true }).catch(() => {});
  return startPayment(ctx, d, "manual");
});
bot.action("trx_cancel", async (ctx) => {
  const userId = ctx.from.id;
  delete checkoutDraft[userId];
  releaseReserved(userId);
  if (userState[userId] && userState[userId].step === "PAYMENT_MANUAL_PENDING") delete userState[userId];
  await ctx.answerCbQuery("Dibatalkan").catch(() => {});
  return showScreen(ctx, "<blockquote>✅ <b>Pesanan dibatalkan.</b></blockquote>", { inline_keyboard: [[require("./lib/ui15").btnHome()]] });
});

// 3) pembayaran
async function startPayment(ctx, d, method) {
  const userId = ctx.from.id;
  try { await ctx.answerCbQuery(); } catch (e) {}
  if (activeTransactions[userId]) return safeReply(ctx, "<blockquote>⚠️ <b>Ada transaksi pending.</b> Ketik /cancel.</blockquote>", { parse_mode: "HTML" });
  delete checkoutDraft[userId];
  const U = require("./lib/ui15"), imgHost = require("./lib/imgHost");
  const pd = d.productData;
  pd.__trx = d.trx;
  try { await ctx.deleteMessage(); } catch (e) {}

  if (method === "auto") {
    pd.__method = "otomatis";
    const r = await startKipayCharge(ctx, {
      nominal: d.nominal, itemName: d.itemName, trx: d.trx, cancelData: "cancel_trx",
      onPaid: async (q) => {
        pd.__kode = q.uniqueCode; pd.__total = q.amount;
        const userName = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
        const tgUser = ctx.from.username ? `@${ctx.from.username}` : userName;
        const testimoni = await sendTestimoniKeChannel(userName, userId, d.itemName, d.nominal, tgUser, buildReceiptDetails(pd), pd);
        await sendProductToUser(ctx, pd, testimoni);
      },
    });
    if (r.ok) return;
    if (!paymentAvail().manual) {
      releaseReserved(userId);
      return safeReply(ctx, "<blockquote>❌ <b>QRIS otomatis gagal dibuat.</b> Coba lagi sebentar atau hubungi owner.</blockquote>", { parse_mode: "HTML" });
    }
    await safeReply(ctx, "<blockquote>⚠️ <b>QRIS otomatis sedang gangguan.</b> Dialihkan ke QRIS manual.</blockquote>", { parse_mode: "HTML" });
  }

  // manual
  pd.__method = "manual";
  const manualPath = path.resolve(__dirname, config.manualQrisPhoto || "./assets/qris-manual.jpg");
  if (!fs.existsSync(manualPath)) {
    releaseReserved(userId);
    return safeReply(ctx, "<blockquote>❌ <b>QRIS manual belum diatur oleh owner.</b> Silakan hubungi owner.</blockquote>", { parse_mode: "HTML" });
  }
  const fee = 1 + Math.floor(Math.random() * 99);
  const totalBayar = d.nominal + fee;
  pd.__kode = fee; pd.__total = totalBayar;
  const direct = String(config.manualQrisUrl || "").trim();
  const imgUrl = /^https?:\/\//i.test(direct) ? direct : await imgHost.hostFile(manualPath);
  const keyboard = { inline_keyboard: [[U.btn("Batalkan", "cancel_trx", "danger", "dilarang")], [U.btnHome()]] };
  await sendQrisCard(ctx, { itemName: d.itemName, nominal: d.nominal, kode: fee, total: totalBayar, imgUrl, mode: "manual", info: `Ref ${d.trx}`, keyboard });
  userState[userId] = { step: "PAYMENT_MANUAL_PENDING", itemName: d.itemName, amount: totalBayar, productData: pd, nominal: d.nominal };
}


bot.action(/delete_sc_(\d+)/, async (ctx) => {
  try {
    const idx = parseInt(ctx.match[1]);
    const db = readDb();
    const sc = db.scripts[idx];

    if (!sc) {
      await ctx.answerCbQuery("❌ Script tidak ditemukan.");
      return;
    }

    db.scripts.splice(idx, 1);
    saveDb(db);

    await ctx.answerCbQuery("✅ Script berhasil dihapus!");
    await ctx.editMessageText("✔️ Script berhasil dihapus.", Markup.inlineKeyboard([[{ text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" }]]))
      .catch(()=>{ safeReply(ctx, "✔️ Script berhasil dihapus."); });

  } catch (e) {
    console.error("delete_sc error:", e);
  }
})

bot.action(/delete_app_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return;
  const idx = parseInt(ctx.match[1]);
  const db = readDb();
  const app = db.apps[idx];
  if (!app) {
    ctx.answerCbQuery("❌ App tidak ditemukan.");
    { const v = layananHub(); return editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb }); }
  }
  db.apps.splice(idx, 1);
  saveDb(db);
  ctx.answerCbQuery(`✅ App ${app?.nama || 'Item'} berhasil dihapus.`);
  { const v = layananHub(); editMenuMessage(ctx, v.html, { parse_mode: "HTML", reply_markup: v.kb }); }
})

bot.action(/list_accounts_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const idx = parseInt(ctx.match[1]);
  const db = readDb();
  const app = db.apps[idx];
  if (!app) return ctx.answerCbQuery("❌ App tidak ditemukan.");
  const accounts = app.accounts || [];
  let txt = `<b>📄 List Accounts - ${app.nama}</b>\n<b>Stock:</b> ${accounts.length}\n\n`;
  if (!accounts.length) txt += "<i>Belum ada akun.</i>\n";
  accounts.forEach((a, i) => {
    txt += `<b>${i+1}.</b> ${a.user} | ${a.pass} | ${a.link} | ${a.desc || '-'}\n`;
  });
  safeReply(ctx, txt, { parse_mode: "HTML" });
  ctx.answerCbQuery().catch(()=>{});
})

bot.action("owner_add_account", (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const db = readDb();
  if (!db.apps || db.apps.length === 0) return safeReply(ctx, "<blockquote>❌ <b>Belum ada app yang terdaftar.</b> Tambahkan app terlebih dahulu.</blockquote>", { parse_mode: "HTML" });
  const buttons = db.apps.map((a, i) => [ Markup.button.callback(`${a.nama} (${(a.accounts||[]).length} stok)`, `owner_add_account_to_${i}`) ]);
  buttons.push([ { text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" } ]);
  safeReply(ctx, "<blockquote><b>Pilih aplikasi untuk menambah akun:</b></blockquote>", { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/owner_add_account_to_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const idx = parseInt(ctx.match[1]);
  const db = readDb();
  if (!db.apps[idx]) return ctx.answerCbQuery("❌ App tidak ditemukan.");
  userState[ctx.from.id] = { step: "WAITING_ADD_ACCOUNT", appIndex: idx };
  safeReply(ctx, "<blockquote><b>✏️ Kirim akun dengan format:</b>\n<code>username|password|link akses|deskripsi</code></blockquote>", { parse_mode: "HTML" });
  ctx.answerCbQuery().catch(()=>{});
})

bot.action("owner_del_account", (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const db = readDb();
  if (!db.apps || db.apps.length === 0) return safeReply(ctx, "<blockquote>❌ <b>Belum ada app yang terdaftar.</b></blockquote>", { parse_mode: "HTML" });
  const buttons = db.apps.map((a, i) => [ Markup.button.callback(`${a.nama} (${(a.accounts||[]).length} stok)`, `owner_del_account_choose_${i}`) ]);
  buttons.push([ { text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" } ]);
  safeReply(ctx, "<blockquote><b>Pilih aplikasi untuk menghapus akun:</b></blockquote>", { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/owner_del_account_choose_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const idx = parseInt(ctx.match[1]);
  const db = readDb();
  const app = db.apps[idx];
  if (!app) return ctx.answerCbQuery("❌ App tidak ditemukan.");
  const accounts = app.accounts || [];
  if (!accounts.length) return safeReply(ctx, "<blockquote>❌ <b>Tidak ada akun pada aplikasi ini.</b></blockquote>", { parse_mode: "HTML" });
  const buttons = accounts.map((acc, i) => [ Markup.button.callback(`🗑 ${i+1}. ${acc.user} - ${acc.desc || '-'}`, `owner_delete_acc_${idx}_${i}`) ]);
  buttons.push([ { text: "𝗞𝗲𝗺𝗯𝗮𝗹𝗶", callback_data: "menu_owner", style: "danger", icon_custom_emoji_id: "5352759161945867747" } ]);
  safeReply(ctx, `<blockquote><b>Pilih akun yang ingin dihapus dari ${app.nama}:</b></blockquote>`, { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) });
  ctx.answerCbQuery().catch(()=>{});
})

bot.action(/owner_delete_acc_(\d+)_(\d+)/, (ctx) => {
  if (ctx.from.id !== config.ownerId) return ctx.answerCbQuery("❌ Bukan Owner!");
  const appIndex = parseInt(ctx.match[1]);
  const accIndex = parseInt(ctx.match[2]);
  const db = readDb();
  const app = db.apps[appIndex];
  if (!app) return ctx.answerCbQuery("❌ App tidak ditemukan.");
  if (!app.accounts || !app.accounts[accIndex]) return ctx.answerCbQuery("❌ Akun tidak ditemukan.");
  const removed = app.accounts.splice(accIndex, 1);
  saveDb(db);
  ctx.answerCbQuery("✅ Akun dihapus.");
  safeReply(ctx, `<blockquote><b>✅ Akun ${removed[0].user} telah dihapus dari ${app.nama}</b></blockquote>`, { parse_mode: "HTML" });
})

async function sendProductToUser(ctx, productData, testimoniResult = null) {
  try {
    const userId = ctx.from.id;
    const username = ctx.from.username || ctx.from.first_name;
    const userNameFull = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();

    if (productData.type === "noktel") {
      return await deliverNoktel(ctx, productData, testimoniResult);
    }
    if (productData.type === "nokosm") {
      return await deliverNokosm(ctx, productData, testimoniResult);
    }

    if (productData.type === "custom_link") {
      const db = readDb();
      const item = productData.productId ? (db.customProducts || []).find((p) => p.id === productData.productId) : db.customProducts?.[Number(productData.index)];
      if (!item || (!item.url && !item.groupUrl)) {
        return safeReply(ctx, "❌ Produk atau link pengiriman tidak ditemukan. Hubungi owner.", { parse_mode: "HTML" });
      }
      const role = Number.isInteger(productData.roleIndex) ? (item.roles || [])[productData.roleIndex] : null;
      const paid = Number(productData.price || (role ? role.price : item.price));
      const safeName = escCP(item.name || "Produk");
      let delivery = `<blockquote><b>✅ 𝗧𝗥𝗔𝗡𝗦𝗔𝗞𝗦𝗜 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟</b>\n━━━━━━━━━━━━━━━━━━━━━\n🛍️ Produk : <b>${safeName}${role ? ` — ${escCP(role.name)}` : ""}</b>\n💰 Harga : <b>${toRupiah(paid)}</b>\n⚡ Status : <b>Lunas &amp; diproses otomatis</b></blockquote><blockquote expandable><b>📌 Cara pakai</b>\nGunakan link di bawah, simpan baik-baik pesan ini. Butuh bantuan? Tekan Live Chats di menu utama.</blockquote>`;
      if (item.url) delivery += `\n\n<b>🔗 LINK PRODUK:</b>\n${item.url}`;
      if (item.groupUrl) delivery += `\n\n<b>👥 LINK GRUP WAJIB JOIN:</b>\n${item.groupUrl}\n\nSilakan bergabung ke grup tersebut untuk mendapatkan akses/layanan.`;
      if (item.description) delivery += `\n\n<b>Detail:</b> ${escCP(item.description)}`;
      const btns = [];
      if (item.url) btns.push([{ text: "🔗 Buka Link Produk", url: item.url, style: "primary" }]);
      if (item.groupUrl) btns.push([{ text: "👥 JOIN GRUP", url: item.groupUrl, style: "primary" }]);
      await safeReply(ctx, delivery, { parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: btns } });
      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Produk: ${item.name}${role ? ` (${role.name})` : ""}`, paid);
      return;
    }

    if (productData.type === "up_role") {
      const g = getRoles()[productData.g];
      const t = g && (g.types || [])[productData.t];
      if (!g || !t) return safeReply(ctx, "❌ Role tidak ditemukan. Hubungi owner.", { parse_mode: "HTML" });
      const esc = (x) => String(x).replace(/[&<>"]/g, "");
      const link = g.groupUrl || "https://t.me/LinkBelumDiset";
      const gname = esc(g.groupName || g.name);
      // Format pesan sama seperti transaksi awal (WELCOME NEW ... + link grup + konfirmasi ke owner)
      const msg = `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 ${esc(String(g.name).toUpperCase())}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 Role ${esc(g.name)} (${esc(t.name)})!</b>\n<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 ${gname}:</b>\n${link}\n\n🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>\n━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;
      await ctx.reply(msg, { parse_mode: "HTML", disable_web_page_preview: true });
      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Join ${g.name} (${t.name})`, productData.price);
      return;
    }

    if (productData.type === "script") {
      const db = readDb();
      const item = db.scripts[productData.index];
      
      if (!item) {
        return safeReply(ctx, "<blockquote>❌ <b>Script tidak ditemukan!</b> Silakan hubungi owner.</blockquote>", { parse_mode: "HTML" });
      }
      
      if (!item.file_id) {
        return safeReply(ctx, "<blockquote>❌ <b>File script tidak tersedia!</b> Silakan hubungi owner.</blockquote>", { parse_mode: "HTML" });
      }
      
      await safeReply(ctx, "<blockquote>✅ <b>Pembayaran valid! Mengirim file...</b></blockquote>", { parse_mode: "HTML" });
      

      await ctx.replyWithDocument(item.file_id, { 
        caption: `<b>📦 ${item.nama}</b>\n\n` +
                 `<b>├⌑ 💰 𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(item.harga)}\n` +
                 `<b>├⌑ 📝 𝖣𝖾𝗌𝗄𝗋𝗂𝗉𝗌𝗂 :</b>\n${item.deskripsi || 'Tidak ada deskripsi'}\n` +
                 `<b>└⌑ 🍂 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗵 𝖮𝗋𝖽𝖾𝗿!</b>`, 
        filename: item.fileName || `${item.nama}.zip`,
        parse_mode: "HTML"
      });
      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Script: ${item.nama}`, item.harga);


    } 

    else if (productData.type === "app") {
      const db = readDb();
      const app = db.apps[productData.idx];
      
      if (!app) {
        return safeReply(ctx, "<blockquote>❌ <b>Aplikasi tidak ditemukan!</b> Silakan hubungi owner.</blockquote>", { parse_mode: "HTML" });
      }
      
      app.accounts = app.accounts || [];
      
      if (app.accounts.length < productData.qty) {
        return safeReply(ctx, `<blockquote>❌ <b>Stok tidak mencukupi!</b>\nStok tersedia: ${app.accounts.length}\nYang dibeli: ${productData.qty}</blockquote>`, { parse_mode: "HTML" });
      }
      
      const taken = [];
      for (let i = 0; i < productData.qty; i++) {
        const acc = app.accounts.shift();
        if (acc) taken.push(acc);
      }
      
      saveDb(db);
      
      let msg = `<blockquote><b>✅ Transaksi Sukses</b>\n\n<b>» Produk :</b> ${app.nama}\n<b>» Jumlah Beli :</b> ${productData.qty}\n<b>» Total Harga :</b> ${toRupiah(productData.total)}\n<b>» Deskripsi Produk :</b> ${app.deskripsi || '-'}\n\n</blockquote>`;
      
      taken.forEach((a, i) => {
        msg += `<blockquote><b>— Akun ${i+1} —</b>\n<b>Username:</b> ${a.user}\n<b>Password:</b> ${a.pass}\n<b>Link Akses:</b> ${a.link}\n<b>Deskripsi:</b> ${a.desc || '-'}\n\n</blockquote>`;
      });
      

      await safeReply(ctx, msg, { parse_mode: "HTML" });
      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `App: ${app.nama} x${productData.qty}`, productData.total);
    } 

    // ========== HANDLE GAME PURCHASE ==========
    else if (productData.type === "game") {
      const gamesDB = readGamesDB();
      const game = gamesDB.find(g => g.id === productData.gameId);
      
      if (!game) {
        return safeReply(ctx, "<blockquote>❌ <b>Game tidak ditemukan!</b> Silakan hubungi owner.</blockquote>", { parse_mode: "HTML" });
      }
      
      game.accounts = game.accounts || [];
      
      if (game.accounts.length < productData.qty) {
        return safeReply(ctx, `<blockquote>❌ <b>Stok tidak mencukupi!</b>\nStok tersedia: ${game.accounts.length}\nYang dibeli: ${productData.qty}</blockquote>`, { parse_mode: "HTML" });
      }
      
      const taken = [];
      for (let i = 0; i < productData.qty; i++) {
        const acc = game.accounts.shift();
        if (acc) taken.push(acc);
      }
      
      saveGamesDB(gamesDB);
      
      let msg = `<blockquote><b>✅ Transaksi Akun Game Sukses</b>\n\n<b>» Game :</b> ${game.name}\n<b>» Tipe :</b> ${game.gameType.toUpperCase()}\n<b>» Jumlah Beli :</b> ${productData.qty}\n<b>» Total Harga :</b> ${toRupiah(productData.total)}\n<b>» Deskripsi :</b> ${game.description || '-'}\n\n</blockquote>`;
      
      taken.forEach((a, i) => {
        msg += `<blockquote><b>— Akun ${i+1} —</b>\n<b>Email:</b> ${a.email}\n<b>Password:</b> ${a.password}\n<b>Info Tambahan:</b> ${a.additionalInfo || '-'}\n\n</blockquote>`;
      });
      

      safeReply(ctx, msg, { parse_mode: "HTML" });
      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Game: ${game.name} (${game.gameType}) x${productData.qty}`, productData.total);
    }
    // ========== END GAME PURCHASE ==========
    
    else if (productData.type === "panel_legal") {
      
      let disk, cpu;
      if (productData.ram === 0) {
        disk = 0;
        cpu = 0;
      } else {
        const gb = productData.ram / 1024;
        disk = gb * 2048;
        cpu = gb * 50;
      }
      
      const result = await createPanelLegalAccount(
        productData.username, productData.ram, disk, cpu,
        productData.eggId || null,
        productData.dockerImage || null,
        productData.startupCmd || null
      );
      
      if (result.success) {
        const d = result.data;
        ctx.reply(
          `<blockquote><b>✅ PEMBAYARAN TELAH BERHASIL</b>\n\n<b>PANEL LEGAL BERHASIL DIBUAT</b>\n\n<b>User:</b> ${productData.username}\n<b>ID:</b> <code>${d.username}</code>\n<b>PW:</b> <code>${d.password}</code>\n<b>Login:</b> ${d.login}</blockquote>`,
          { parse_mode: "HTML" }
        );
        await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Panel Legal ${productData.ram === 0 ? "Unlimited" : productData.ram/1024 + "GB"}`, productData.price);
      } else if (result.emailTaken) {
        userState[userId] = {
          step: "WAITING_RETRY_USERNAME_PANEL_LEGAL",
          ram: productData.ram, disk, cpu, price: productData.price,
          eggId: productData.eggId || null,
          dockerImage: productData.dockerImage || null,
          startupCmd: productData.startupCmd || null,
          testimoniResult, userNameFull,
          chatId: ctx.chat?.id,
          promptMsgId: ctx.callbackQuery?.message?.message_id
        };
        await editMenuMessage(ctx,
          `<blockquote><b>Username/Email Sudah Digunakan!</b>\n\nUsername <code>${productData.username}</code> sudah terdaftar di panel.\n\nSilakan ketik username baru untuk mencoba lagi:</blockquote>`,
          { reply_markup: { inline_keyboard: [[{ text: "Batalkan", callback_data: "back_home" }]] } }
        );
      } else {
        await editMenuMessage(ctx, `<blockquote><b>Gagal:</b> ${result.msg}\nHubungi owner jika masalah berlanjut.</blockquote>`, { reply_markup: { inline_keyboard: [[{ text: "Kembali", callback_data: "back_home" }]] } });
      }
    }

    else if (productData.type === "panel") {
      
      let disk, cpu;
      if (productData.ram === 0) {
        disk = 0;
        cpu = 0;
      } else {
        const gb = productData.ram / 1024;
        disk = gb * 2048;
        cpu = gb * 50;
      }
      
      const result = await createPanelAccount(
        productData.username, productData.ram, disk, cpu,
        productData.eggId || null,
        productData.dockerImage || null,
        productData.startupCmd || null
      );
      
      if (result.success) {
        const d = result.data;
        ctx.reply(
          `<blockquote><b>✅ PEMBAYARAN TELAH BERHASIL</b>\n\n<b>PANEL BERHASIL DIBUAT</b>\n\n<b>User:</b> ${productData.username}\n<b>ID:</b> <code>${d.username}</code>\n<b>PW:</b> <code>${d.password}</code>\n<b>Login:</b> ${d.login}</blockquote>`,
          { parse_mode: "HTML" }
        );
        await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Panel ${productData.ram === 0 ? "Unlimited" : productData.ram/1024 + "GB"}`, productData.price);
      } else if (result.emailTaken) {
        userState[userId] = {
          step: "WAITING_RETRY_USERNAME_PANEL",
          ram: productData.ram, disk, cpu, price: productData.price,
          eggId: productData.eggId || null,
          dockerImage: productData.dockerImage || null,
          startupCmd: productData.startupCmd || null,
          testimoniResult, userNameFull,
          chatId: ctx.chat?.id,
          promptMsgId: ctx.callbackQuery?.message?.message_id
        };
        await editMenuMessage(ctx,
          `<blockquote><b>Username/Email Sudah Digunakan!</b>\n\nUsername <code>${productData.username}</code> sudah terdaftar di panel.\n\nSilakan ketik username baru untuk mencoba lagi:</blockquote>`,
          { reply_markup: { inline_keyboard: [[{ text: "Batalkan", callback_data: "back_home" }]] } }
        );
      } else {
        await editMenuMessage(ctx, `<blockquote><b>Gagal:</b> ${result.msg}\nHubungi owner jika masalah berlanjut.</blockquote>`, { reply_markup: { inline_keyboard: [[{ text: "Kembali", callback_data: "back_home" }]] } });
      }
    } 

        else if (productData.type === "admin_panel") {

      const result = await createAdminAccount(productData.username);
        const link = config.linkResellerPanel || "https://t.me/LinkBelumDiset";

      if (result.success) {
          const d = result.data;
          const msg = `<blockquote><b>🛠️ 𝗔𝗗𝗠𝗜𝗡 𝗣𝗔𝗡𝗘𝗟 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗨𝗔𝗧</b>
━━━━━━━━━━━━━━━━━━━━━━━━━
<b>👤 𝖴𝗌𝖾𝗋 :</b> ${productData.username}
<b>🆔 𝖴𝗌𝖾𝗋𝗇𝖺𝗆𝖾 :</b> <code>${d.username}</code>
<b>🔑 𝖯𝖺𝗌𝗌𝗐𝗈𝗋𝖽 :</b> <code>${d.password}</code>
<b>📧 𝖤𝗆𝖺𝗂𝗅 :</b> ${d.email}
<b>🌐 𝖫𝗈𝗀𝗂𝗇 :</b> ${d.login}
<b>🛡️ 𝖠𝖼𝖼𝖾𝗌𝗌 :</b> ROOT ADMIN (Full Control)
<b>🔗 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 𝖯𝖺𝗇𝖾𝗅:</b>
${link}

━━━━━━━━━━━━━━━━━━━━━━━━━
<i>📝 𝖭𝗈𝗍𝖾 : 𝖲𝗂𝗆𝗉𝖺𝗇 𝖣𝖺𝗍𝖺 𝖨𝗇𝗂 𝖣𝖺𝗇 𝖩𝖺𝗇𝗀𝖺𝗇
𝖣𝗂𝗌𝖾𝖻𝖺𝗋𝗄𝖺𝗇 𝖲𝖾𝖼𝖺𝗋𝖺 𝖦𝗋𝖺𝗍𝗂𝗌!</i></blockquote>`;

          await ctx.reply(msg, { parse_mode: "HTML" });

          await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `Admin Panel (${d.username})`, productData.price);
      } else {
          await ctx.reply(`<blockquote>⚠️ <b>Gagal membuat Admin Panel:</b> ${result.msg}\nSilakan hubungi owner.</blockquote>`, { parse_mode: "HTML" });
      }
    }

else if (productData.type === "ubot_prem") {
      const link = config.linkUbot || "https://t.me/LinkBelumDiset";
      
      const msg = `<blockquote><b>🤖 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗕𝗨𝗬𝗘𝗥 𝗨𝗕𝗢𝗧 𝗣𝗥𝗘𝗠𝗜𝗨𝗠 </b>
━━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 Akses Ubot Premium!</b>
<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 Akses Ubot :</b>
${link}

🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 All Buyer Ubot 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>
━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

      await ctx.reply(msg, { 
          parse_mode: "HTML",
          disable_web_page_preview: true 
      });


      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, "Buy Ubot Premium", productData.price);
    }
    
    else if (productData.type === "reseller_panel_legal") {
      const link = config.linkResellerPanelLegal || "https://t.me/LinkBelumDiset";
      
      const msg = `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟 𝗟𝗘𝗚𝗔𝗟</b>
━━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋
𝖯𝖺𝗇𝖾𝗅 Legal 𝖪𝖺𝗆𝗂!</b>
<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 𝖯𝖺𝗇𝖾𝗅 Legal:</b>
${link}

🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋
𝖯𝖺𝗇𝖾𝗅 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>
━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

      await ctx.reply(msg, { 
          parse_mode: "HTML",
          disable_web_page_preview: true 
      });


      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, "Join Reseller Panel Legal", productData.price);
    }
    
    else if (productData.type === "reseller_vps") {
      const link = config.linkResellerVps || "https://t.me/LinkBelumDiset";
      
      const msg = `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗩𝗣𝗦</b>
━━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋
VPS 𝖪𝖺𝗆𝗂!</b>
<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 VPS:</b>
${link}

🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋
VPS 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>
━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

      await ctx.reply(msg, { 
          parse_mode: "HTML",
          disable_web_page_preview: true 
      });


      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, "Join Reseller VPS", productData.price);
    }

    else if (productData.type === "reseller_panel") {
      const link = config.linkResellerPanel || "https://t.me/LinkBelumDiset";
      
      const msg = `<blockquote><b>🤝 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗡𝗘𝗪 𝗥𝗘𝗦𝗘𝗟𝗟𝗘𝗥 𝗣𝗔𝗡𝗘𝗟</b>
━━━━━━━━━━━━━━━━━━━━━━━
<b>🚀 𝖳𝖾𝗋𝗂𝗆𝖺𝗄𝖺𝗌𝗂𝗁 𝖲𝗎𝖽𝖺𝗁 𝖬𝖾𝗆𝖻𝖾𝗅𝗂 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋
𝖯𝖺𝗇𝖾𝗅 𝖪𝖺𝗆𝗂!</b>
<b>🔗 𝖡𝖾𝗋𝗂𝗄𝗎𝗍 𝖫𝗂𝗇𝗄 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋 𝖯𝖺𝗇𝖾𝗅 :</b>
${link}

🍂 <i>𝖲𝗂𝗅𝖺𝗁𝗄𝖺𝗇 𝖡𝖾𝗋𝗀𝖺𝖻𝗎𝗇𝗀 𝖦𝗋𝗎𝖻 𝖱𝖾𝗌𝖾𝗅𝗅𝖾𝗋
𝖯𝖺𝗇𝖾𝗅 𝖣𝗂𝖺𝗍𝖺𝗌 𝖣𝖺𝗇 𝖪𝗈𝗇𝖿𝗂𝗆𝖺𝗌𝗂 𝖪𝖾 𝖮𝗐𝗇𝖾𝗋.</i>
━━━━━━━━━━━━━━━━━━━━━━━</blockquote>`;

      await ctx.reply(msg, { 
          parse_mode: "HTML",
          disable_web_page_preview: true 
      });


      await updateTestimoniSelesai(testimoniResult, userNameFull, userId, "Join Reseller Panel", productData.price);
    }

    else if (productData.type === "vps") {


      const loadingMsg = await ctx.reply("<blockquote>⏳ <b>Sedang membuat VPS DigitalOcean...</b>\nProses membutuhkan waktu ±60 detik.</blockquote>", { 
        parse_mode: "HTML" 
      });
      
      try {
        productData.vpsData.username = username;
        
        const result = await createVPSDroplet(userId, productData.vpsData);
        
        try { await ctx.deleteMessage(loadingMsg.message_id); } catch (e) {}
        
        if (result.success) {
          const data = result.data;
          const paketInfo = {
            low: { garansi: 1, replace: 1 },
            medium: { garansi: 3, replace: 2 },
            high: { garansi: 7, replace: 3 }
          };
          
          const paket = productData.vpsData.paket;
          const cpuTypeLabel = productData.vpsData?.cpu === "intel" ? "Intel Premium" : "Regular";
          
          const detailVPS = `<blockquote>✅ <b>𝗩𝗣𝗦 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗨𝗔𝗧!</b></blockquote>

<blockquote>🖥️ <b>𝗕𝗘𝗥𝗜𝗞𝗨𝗧 𝗗𝗘𝗧𝗔𝗜𝗟 𝗩𝗣𝗦</b>
━━━━━━━━━━━━━━━━━━━━━━━━━
<b>🌐 𝖨𝖯 𝖠𝖣𝖣𝖱𝖤𝖲𝖲:</b> <code>${data.ip}</code>
<b>🆔 𝖴𝖲𝖤𝖱𝖭𝖠𝖬𝖤 :</b> <code>root</code>
<b>🔐 𝖯𝖠𝖲𝖲𝖶𝖮𝖱𝖣 :</b> <code>${data.password}</code>
<b>🔢 ID DROPLET:</b> <code>${data.dropletId}</code>
<b>🧩 𝖧𝖮𝖲𝖳𝖭𝖠𝖬𝖤 :</b> ${data.hostname}
<b>🌍 𝖱𝖤𝖦𝖨𝖮𝖭 :</b> ${data.region.toUpperCase()}
<b>💿 𝖮𝖲 :</b> ${data.os.toUpperCase()}
<b>🖥️ 𝖢𝖯𝖴 :</b> ${cpuTypeLabel}</blockquote>

<blockquote>🛍️ <b>𝗗𝗘𝗧𝗔𝗜𝗟 𝗣𝗘𝗠𝗕𝗘𝗟𝗜𝗔𝗡</b>
━━━━━━━━━━━━━━━━━━━━━━━━━
<b>📦 𝖯𝖠𝖪𝖤𝖳 :</b> ${paket.toUpperCase()}
<b>💾 𝖲𝖯𝖤𝖲𝖨𝖥𝖨𝖪𝖠𝖲𝖨 :</b> ${productData.vpsData.plan}
<b>💰 𝖧𝖠𝖱𝖦𝖠 :</b> ${toRupiah(productData.vpsData.harga)}
<b>🛡️ 𝖦𝖠𝖱𝖠𝖭𝖲𝖨 :</b> ${paketInfo[paket].garansi} Hari
<b>♻️ 𝖱𝖤𝖯𝖫𝖠𝖢𝖤 :</b> ${paketInfo[paket].replace === -1 ? "Unlimited" : paketInfo[paket].replace + "x"}
<b>📅 𝖳𝖠𝖭𝖦𝖦𝖠𝖫 :</b> ${data.created}
<b>👤 𝖯𝖤𝖬𝖡𝖤𝖫𝖨 :</b> ${username}
<b>🤝 𝖯𝖤𝖭𝖩𝖴𝖠𝖫 :</b> @${bot.botInfo.username}</blockquote>`;
          
          await ctx.reply(detailVPS, { parse_mode: "HTML" });
          
          await ctx.reply(
            `<blockquote>📌 <b>𝗜𝗡𝗙𝗢𝗥𝗠𝗔𝗦𝗜 𝗣𝗘𝗡𝗧𝗜𝗡𝗚</b>
━━━━━━━━━━━━━━━━━━━━━━━━
• Gunakan IP <code>${data.ip}</code> untuk akses VPS
• Login dengan username <code>root</code> dan password di atas
• VPS sudah ready untuk digunakan
• Mau install Pterodactyl tapi gabisa? silahkan hubungi admin
• Jika ada masalah, silakan hubungi admin</blockquote>`,
            { parse_mode: "HTML" }
          );

          try {
             const sisaVPSTesti = await getDropletCount();
             const sisaVPSDisplay = sisaVPSTesti !== null ? sisaVPSTesti : "?";
             const usernameEsc = String(username ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
             const testiText = `🖥️ <b>𝗩𝗣𝗦 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗘𝗟𝗜!</b>\n\n` +
              `👤 <b>𝖯𝖾𝗆𝖻𝖾𝗅𝗂 :</b> ${usernameEsc}\n` +
              `📦 <b>𝖯𝖺𝗄𝖾𝗍 :</b> ${paket.toUpperCase()}\n` +
              `💾 <b>𝖲𝗉𝖾𝗄 :</b> ${productData.vpsData.plan}\n` +
              `💰 <b>𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(productData.vpsData.harga)}\n` +
              `🕒 <b>𝖶𝖺𝗄𝗍𝗎 :</b> ${new Date().toLocaleString("id-ID")}\n\n` +
              `🎉 <b>𝖳𝗋𝖺𝗇𝗌𝖺𝗄𝗌𝗂 𝖲𝗎𝖼𝖼𝖾𝗌𝗌𝖿𝗎𝗅!</b>\n` +
              `🖥️ <b>VPS TERSISA :</b> ${sisaVPSDisplay}`;
            
            if(config.testimoniChannel) {
                await bot.telegram.sendMessage(config.testimoniChannel, testiText, {
                  parse_mode: "HTML",
                  reply_markup: {
                    inline_keyboard: [[{ text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗩𝗣𝗦", url: `https://t.me/${bot.botInfo.username}?start=shop` }]]
                  }
                });
            }
          } catch (e) {}
          
          await updateTestimoniSelesai(testimoniResult, userNameFull, userId, `VPS ${paket.toUpperCase()} - ${productData.vpsData.plan}`, productData.vpsData.harga);
          
        } else {
          const errMsg = result.msg || "";
          const isRegionFull = /region.*full|unavailable.*region|region.*unavailable|not.*available.*region|does not support/i.test(errMsg);
          const isOsError = /invalid.*image|image.*not.*found|os.*not.*found|image.*error|invalid.*slug|not.*valid.*image/i.test(errMsg);
          const isRetryable = isRegionFull || isOsError;

          if (isRetryable) {
            if (!userState[userId]) userState[userId] = {};
            userState[userId].vpsRetry = {
              productData: JSON.parse(JSON.stringify(productData)),
              testimoniResult: testimoniResult,
              userNameFull: userNameFull,
              failedRegion: isRegionFull ? (productData.vpsData.region || null) : null,
              failedOsFamily: isOsError ? (productData.vpsData.osFamily || null) : null,
              failedOsSlug: isOsError ? (productData.vpsData.os || null) : null,
            };

            const errorType = isRegionFull
              ? "❗ Region yang kamu pilih sedang <b>penuh/tidak tersedia</b>."
              : "❗ OS/Versi OS yang kamu pilih <b>tidak valid atau tidak tersedia</b>.";

            const retryButtons = [];
            if (isRegionFull) {
              retryButtons.push([{ text: "🌍 Ganti Region", callback_data: `vps_retry_region:${userId}`, style: "primary" }]);
            }
            if (isOsError) {
              retryButtons.push([{ text: "💿 Pilih Ulang OS / Versi OS", callback_data: `vps_retry_osfamily:${userId}`, style: "primary" }]);
            }
            retryButtons.push([{ text: "📞 Hubungi Admin", url: `https://t.me/${config.ownerUsername}`, style: "primary" }]);

            await editMenuMessage(ctx,
              `<blockquote>⚠️ <b>PERLU PILIH ULANG</b>\n\n` +
              `❌ <b>Gagal membuat VPS:</b> ${errMsg}\n\n` +
              `${errorType}\n\n` +
              `✅ <b>Pembayaranmu sudah diterima.</b> Silakan pilih ulang opsi VPS di bawah.\n` +
              `Kamu tidak perlu bayar lagi!</blockquote>`,
              { reply_markup: { inline_keyboard: retryButtons } }
            );
          } else {
            await editMenuMessage(ctx,
              `<blockquote>⚠️ <b>TRANSAKSI GAGAL</b>\n\n` +
              `❌ <b>Error:</b> ${errMsg}\n\n` +
              `Maaf, terjadi kesalahan saat membuat VPS Anda.\n\nSilakan:\n Hubungi admin untuk bantuan</blockquote>`,
              { reply_markup: { inline_keyboard: [[{ text: "📞 Hubungi Admin", url: `https://t.me/${config.ownerUsername}`, style: "primary" }]] } }
            );
            if (userState[userId]?.vpsData) delete userState[userId].vpsData;
          }

          notifAdmin("error", [
            ["Jenis", "Error buat VPS"],
            ["User", String(username)],
            ["Paket", String(productData.vpsData.paket)],
            ["Error", String(errMsg)],
            ["Catatan", isRetryable ? "User ditawarkan pilih ulang region/OS" : "Perlu dicek admin"],
          ]);
        }

        if (!userState[userId]?.vpsRetry && userState[userId]?.vpsData) {
          delete userState[userId].vpsData;
        }
        
      } catch (error) {
        try { await ctx.deleteMessage(loadingMsg.message_id); } catch (e) {}
        await ctx.reply(`<blockquote>❌ <b>Error sistem VPS:</b> ${error.message}</blockquote>`, { parse_mode: "HTML" });
      }
    }

  } catch (error) {
    console.error("[ERROR] Error sending product:", error);
    safeReply(ctx, "<blockquote>❌ <b>Gagal mengirim produk.</b> Silakan hubungi owner.</blockquote>", { parse_mode: "HTML" });
  }
}

bot.on("photo", async (ctx) => {
  try {
    const userId = ctx.from.id;
    const state = userState[userId];
    
    if (state?.step === "ORDER_PANEL_PROOF") {
      const photos = ctx.message.photo || [];
      if (!photos.length) return;
      const odb = readOrderPanelDB(), od = odb.orders[state.orderId];
      if (!od || od.userId !== String(userId) || od.status !== "awaiting_payment") { delete userState[userId]; return; }
      od.proofPhotoId = photos[photos.length - 1].file_id;
      const uname = od.username ? `@${od.username}` : (od.firstName || "-");
      try {
        await bot.telegram.sendPhoto(config.ownerId, od.proofPhotoId, {
          caption: paymentConfirmCaption({ username: uname, harga: od.total || od.price, produkId: `PANEL-${String(od.plan).toUpperCase()}`, ts: Date.now() }),
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[
            { text: "✅ Terima & Lanjutkan", callback_data: `orderpanel_approve_${od.id}`, style: "success" },
            { text: "❌ Tolak Pembayaran", callback_data: `orderpanel_reject_${od.id}`, style: "danger" }
          ]] }
        });
        od.status = "waiting_admin";
        od.paymentNotifiedAt = new Date().toISOString();
        saveOrderPanelDB(odb);
        delete userState[userId];
      } catch (e) {
        console.error("[ORDER PANEL] Gagal mengirim bukti ke admin:", e.message);
      }
      return;
    }

    if (state?.step === "PAYMENT_MANUAL_PENDING") {
      const photos = ctx.message.photo || [];
      if (photos.length === 0) {
        await ctx.reply("❌ Foto tidak ditemukan. Silakan kirim ulang.");
        return;
      }
      state.proofPhotoId = photos[photos.length - 1].file_id;
      // Sama seperti order panel: bukti langsung dikirim ke owner, tanpa tekan "Sudah Transfer" lagi.
      await submitManualPayment(ctx, userId, state);
      return;
    }

  } catch (e) {
    console.error("[ERROR] Payment proof error:", e);
    try {
      await ctx.reply("<blockquote>❌ <b>Terjadi kesalahan saat memproses bukti pembayaran.</b> Silakan coba lagi.</blockquote>", { parse_mode: "HTML" });
    } catch (replyError) {
      console.error("[ERROR] Cannot send error message:", replyError);
    }
  }
});

// Kirim bukti transfer + data pembayaran ke owner (dipakai otomatis saat foto bukti dikirim, atau lewat tombol).
async function submitManualPayment(ctx, userId, state) {
  const paymentData = {
    userId: userId,
    userName: `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim(),
    userUsername: ctx.from.username ? `@${ctx.from.username}` : '-',
    itemName: state.itemName,
    amount: state.amount,
    nominal: state.nominal,
    proofPhotoId: state.proofPhotoId,
    produkId: manualProductId(state.productData, state.itemName),
    timestamp: Date.now(),
    status: "pending",
    productData: state.productData
  };
  const payments = readManualPayments();
  const paymentIndex = payments.length;
  payments.push(paymentData);
  saveManualPayments(payments);

  try {
    await bot.telegram.sendPhoto(config.ownerId, paymentData.proofPhotoId, {
      caption: paymentConfirmCaption({
        username: paymentData.userUsername !== "-" ? paymentData.userUsername : (paymentData.userName || String(userId)),
        harga: paymentData.amount, produkId: paymentData.produkId, ts: paymentData.timestamp
      }),
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[
          { text: paymentData.productData?.type === "topup_saldo" ? "✅ Terima & Tambah Saldo" : "✅ Terima & Kirim Produk", callback_data: `approve_payment_${paymentIndex}`, style: "success" },
          { text: "❌ Batalkan Transferan", callback_data: `reject_payment_${paymentIndex}`, style: "danger" }
        ]]
      }
    });
    delete userState[userId];
    if (ctx.callbackQuery) await ctx.answerCbQuery("Bukti transfer dikirim ke admin").catch(() => {});
    await ctx.reply("<blockquote>✅ <b>Bukti pembayaran telah dikirim ke admin!</b>\nProduk dikirim otomatis setelah pembayaran diterima.</blockquote>", { parse_mode: "HTML" });
  } catch (ownerError) {
    console.error("[ERROR] Error sending to owner:", ownerError);
    payments.splice(paymentIndex, 1);
    saveManualPayments(payments);
    if (ctx.callbackQuery) await ctx.answerCbQuery("Gagal mengirim bukti ke admin, coba lagi", { show_alert: true }).catch(() => {});
    else await ctx.reply("<blockquote>❌ <b>Gagal mengirim bukti ke admin.</b> Silakan kirim ulang foto bukti transfer.</blockquote>", { parse_mode: "HTML" }).catch(() => {});
  }
}

bot.action("manual_paid", async (ctx) => {
  const userId = ctx.from.id;
  const state = userState[userId];
  if (state?.step !== "PAYMENT_MANUAL_PENDING") return ctx.answerCbQuery("Tidak ada pembayaran yang menunggu", { show_alert: true });
  if (!state.proofPhotoId) return ctx.answerCbQuery("Kirim foto bukti transfer dulu", { show_alert: true });
  return submitManualPayment(ctx, userId, state);
});

bot.action(/approve_payment_(\d+)/, async (ctx) => {
  if (ctx.from.id !== config.ownerId) {
    await ctx.answerCbQuery("❌ Hanya owner yang boleh verifikasi!", { show_alert: true });
    return;
  }
  
  const paymentIndex = parseInt(ctx.match[1]);
  const payments = readManualPayments();
  const payment = payments[paymentIndex];
  
  if (!payment) {
    await ctx.answerCbQuery("❌ Pembayaran tidak ditemukan/terhapus!", { show_alert: true });
    return;
  }
  
  if (payment.status !== "pending") {
    await ctx.answerCbQuery("❌ Pembayaran ini sudah diproses sebelumnya!", { show_alert: true });
    return;
  }
  
  payment.status = "approved";
  payment.approvedBy = ctx.from.id;
  payment.approvedAt = Date.now();
  saveManualPayments(payments);
  
  try {
    await ctx.editMessageCaption(
      `<blockquote><b>✅ PEMBAYARAN DITERIMA</b>\n\n` +
      `<b>👤 User:</b> ${payment.userName}\n` +
      `<b>🛒 Item:</b> ${payment.itemName}\n` +
      `<b>💰 Amount:</b> ${toRupiah(payment.amount)}\n` +
      `<b>⏰ Approved:</b> ${new Date(payment.approvedAt).toLocaleString()}</blockquote>`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    console.error("[ERROR] Failed to edit message caption:", e.message);
  }
  
  try {
    const fakeCtx = {
      from: { 
        id: payment.userId, 
        first_name: payment.userName.split(' ')[0] || payment.userName,
        last_name: payment.userName.split(' ').slice(1).join(' ') || ''
      },
      reply: (text, extra) => bot.telegram.sendMessage(payment.userId, text, extra),
      replyWithDocument: (file_id, extra) => bot.telegram.sendDocument(payment.userId, file_id, extra),
      telegram: bot.telegram
    };
    
    if (payment.productData) {
      
      if (payment.productData.type === "topup_saldo") {
          const dbSaldoPath = "./database/saldoOtp.json";
          let saldoData = {};
          
          try {
            if (fs.existsSync(dbSaldoPath)) {
                saldoData = JSON.parse(fs.readFileSync(dbSaldoPath, "utf8"));
            }
          } catch(err) { saldoData = {}; }
          
          const saldoMasuk = payment.productData.amount || payment.amount;
          
          saldoData[payment.userId] = (saldoData[payment.userId] || 0) + saldoMasuk;
          fs.writeFileSync(dbSaldoPath, JSON.stringify(saldoData, null, 2));
          
          await bot.telegram.sendMessage(
            payment.userId, 
            `✅ <b>DEPOSIT SUKSES!</b>\n\n💰 Saldo Masuk: <b>${toRupiah(saldoMasuk)}</b>\n💼 Total Saldo: <b>${toRupiah(saldoData[payment.userId])}</b>`, 
            {parse_mode:"HTML"}
          );
          
          const testiDeposit = await sendTestimoniKeChannel(payment.userName, payment.userId, "Deposit Saldo", saldoMasuk, payment.userUsername || payment.userName, [{label:"Jenis", value:"Deposit Saldo"}, {label:"Jumlah", value:"Rp " + Number(saldoMasuk).toLocaleString("id-ID")}], {type:"topup_saldo"});
          await updateTestimoniSelesai(testiDeposit, payment.userName, payment.userId, "Deposit Saldo", saldoMasuk);
      } 
      
      else {
          const testiManual = await sendTestimoniKeChannel(payment.userName, payment.userId, payment.itemName, payment.amount, payment.userUsername || payment.userName, payment.productData ? buildReceiptDetails(payment.productData) : [], payment.productData);
          await sendProductToUser(fakeCtx, payment.productData, testiManual);
      }
      
    }
    
    await ctx.answerCbQuery("✅ Pembayaran diterima & diproses!");
    
  } catch (error) {
    console.error("[ERROR] Error in payment approval:", error);
    notifAdmin("error", [
      ["Jenis", "Error proses transaksi"],
      ["User", `${payment.userName} (${payment.userId})`],
      ["Error", String(error.message)],
      ["Catatan", "Saldo/Produk mungkin belum masuk. Cek manual!"],
    ]);
  }
})

bot.action(/reject_payment_(\d+)/, async (ctx) => {
  if (ctx.from.id !== config.ownerId) {
    await ctx.answerCbQuery("❌ Hanya owner yang boleh verifikasi!", { show_alert: true });
    return;
  }
  
  const paymentIndex = parseInt(ctx.match[1]);
  const payments = readManualPayments();
  const payment = payments[paymentIndex];
  
  if (!payment) {
    await ctx.answerCbQuery("❌ Pembayaran tidak ditemukan!", { show_alert: true });
    return;
  }
  
  if (payment.status !== "pending") {
    await ctx.answerCbQuery("❌ Pembayaran sudah diverifikasi!", { show_alert: true });
    return;
  }
  
  payment.status = "rejected";
  payment.rejectedBy = ctx.from.id;
  payment.rejectedAt = Date.now();
  saveManualPayments(payments);
  
  try {
    await ctx.editMessageCaption(`<blockquote><b>❌ TRANSFERAN DIBATALKAN</b>\n\n<b>👤 User:</b> ${payment.userName}\n<b>🛒 Item:</b> ${payment.itemName}\n<b>💰 Amount:</b> ${toRupiah(payment.amount)}\n<b>⏰ Rejected:</b> ${new Date(payment.rejectedAt).toLocaleString()}</blockquote>`,
      { parse_mode: "HTML" });
  } catch (e) {
    console.error("[ERROR] Failed to edit message caption:", e);
  }
  
  try {
    await bot.telegram.sendMessage(payment.userId, 
      `<blockquote><b>❌ Transferan Anda dibatalkan oleh admin!</b>\n\n<b>Alasan:</b> Bukti transfer tidak valid / nominal tidak sesuai.\n<i>Silakan hubungi owner untuk informasi lebih lanjut.</i></blockquote>`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    console.error("[ERROR] Failed to send rejection message to user:", e);
  }
  
  await ctx.answerCbQuery("❌ Transferan dibatalkan!");
})

bot.command("cancel", (ctx) => cancelTransaction(ctx));
bot.action("cancel_trx", (ctx) => cancelTransaction(ctx));
async function cancelTransaction(ctx) {
  const userId = ctx.from.id;
  
  if (activeTransactions[userId]) {
    try {
      if (activeTransactions[userId].messageId) {
        await ctx.deleteMessage(activeTransactions[userId].messageId).catch(() => {});
      }
    } catch (e) {}
    
    delete activeTransactions[userId];
    try { noktelRelease(userId); } catch (e) {}
    try { nokosmRelease(userId); } catch (e) {}
    
    if (userState[userId]) {
      delete userState[userId];
    }
    delete checkoutDraft[userId];
    
    await safeReply(ctx, "<blockquote>✅ <b>Transaksi dibatalkan.</b></blockquote>", { parse_mode: "HTML" });
  } else if (userState[userId] && userState[userId].step === "PAYMENT_MANUAL_PENDING") {
    delete userState[userId]; delete checkoutDraft[userId];
    releaseReserved(userId);
    await safeReply(ctx, "<blockquote>✅ <b>Transaksi dibatalkan.</b></blockquote>", { parse_mode: "HTML" });
  } else {
    await safeReply(ctx, "<blockquote>⚠️ <b>Tidak ada transaksi aktif.</b></blockquote>", { parse_mode: "HTML" });
  }
  
  if (ctx.updateType === 'callback_query') {
    try {
      await ctx.answerCbQuery();
    } catch (e) {}
  }
}

bot.command("ytsearch", async (ctx) => {
  const query = ctx.message.text.split(" ").slice(1).join(" ");
  if (!query) return safeReply(ctx, "<blockquote>❌ <b>Gunakan:</b> <code>/ytsearch judul lagu / keyword</code></blockquote>", { parse_mode: "HTML" });

  try {
    await safeReply(ctx, "<blockquote>🔍 <b>Mencari video di YouTube...</b></blockquote>", { parse_mode: "HTML" });

    const api = `https://api-ralzz.vercel.app/search/youtube?apikey=${config.apikeys.ralzz}&q=${encodeURIComponent(query)}`;
    const res = await axios.get(api);

    if (!res.data || !res.data.result || res.data.result.length === 0) {
      return safeReply(ctx, "<blockquote>❌ <b>Tidak ada hasil ditemukan.</b></blockquote>", { parse_mode: "HTML" });
    }

    const results = res.data.result.slice(0, 10); 

    results.forEach((vid, i) => {
      const text =
`<b>🎬 ${vid.title}</b>
<b>👤 Channel:</b> ${vid.author?.name || "-"}
<b>⏱ Durasi:</b> ${vid.duration?.timestamp || "-"}
<b>👁 Views:</b> ${vid.views?.toLocaleString() || "-"}

<b>🔗</b> ${vid.url}`;

      safeReply(ctx, text, { parse_mode: "HTML" });
    });

  } catch (err) {
    console.error(err);
    safeReply(ctx, "<blockquote>❌ <b>Error mengambil data pencarian YouTube.</b></blockquote>", { parse_mode: "HTML" });
  }
})

bot.command("ssweb", async (ctx) => {
  const url = ctx.message.text.split(" ")[1];
  if (!url) return safeReply(ctx, "<blockquote>❌ <b>Gunakan:</b> <code>/ssweb url</code></blockquote>", { parse_mode: "HTML" });

  try {
    safeReply(ctx, "<blockquote>⏳ <b>Mengambil screenshot...</b></blockquote>", { parse_mode: "HTML" });

    const api = `https://api-ralzz.vercel.app/tools/ssweb?apikey=${config.apikeys.ralzz}&url=${encodeURIComponent(url)}`;
    const res = await axios.get(api);

    if (!res.data || !res.data.result) {
      return safeReply(ctx, "<blockquote>❌ <b>Gagal mengambil screenshot.</b></blockquote>", { parse_mode: "HTML" });
    }

    await ctx.replyWithPhoto(res.data.result, {
      caption: "<blockquote>✅ <b>Screenshot berhasil!</b></blockquote>",
      parse_mode: "HTML"
    });

  } catch (err) {
    console.error(err);
    safeReply(ctx, "<blockquote>❌ <b>Error: tidak bisa mengambil screenshot.</b></blockquote>", { parse_mode: "HTML" });
  }
})

bot.command("makeqr", async(ctx) => {
  const txt = ctx.message.text.replace("/makeqr", "").trim();
  if (!txt) return safeReply(ctx, "<blockquote><b>Gunakan:</b> <code>/makeqr teks</code></blockquote>", { parse_mode: "HTML" });
  ctx.replyWithPhoto(`https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(txt)}`);
})

bot.command("tiktokmp4", async (ctx) => {
  const url = ctx.message.text.split(" ")[1];
  if (!url) return safeReply(ctx, "<blockquote>❌ <b>Gunakan:</b> <code>/tiktok url</code></blockquote>", { parse_mode: "HTML" });
  try {
    safeReply(ctx, "<blockquote>⏳ <b>Mengambil video TikTok...</b></blockquote>", { parse_mode: "HTML" });
    const res = await axios.get(`https://api-ralzz.vercel.app/download/tiktok?apikey=${config.apikeys.ralzz}&url=${encodeURIComponent(url)}`);
    if (!res.data.result.video_sd) return safeReply(ctx, "<blockquote>❌ <b>Gagal mengambil video!</b></blockquote>", { parse_mode: "HTML" });
    await ctx.replyWithVideo(res.data.video_sd, { caption: "<blockquote>✅ <b>TikTok Tanpa Watermark</b></blockquote>", parse_mode: "HTML" });
  } catch (e) { console.log(e); safeReply(ctx, "<blockquote>❌ <b>Error: tidak bisa download TikTok.</b></blockquote>", { parse_mode: "HTML" }); }
})

bot.command("ytmp3", async (ctx) => {
  const url = ctx.message.text.split(" ")[1];
  if (!url) return safeReply(ctx, "<blockquote><b>Gunakan:</b> <code>/ytmp3 url</code></blockquote>", { parse_mode: "HTML" });
  safeReply(ctx, "<blockquote>⏳ <b>Mengambil audio...</b></blockquote>", { parse_mode: "HTML" });
  try {
    const res = await axios.get(`https://api-ralzz.vercel.app/download/ytmp3v2?apikey=${config.apikeys.ralzz}&url=${encodeURIComponent(url)}`);
    await ctx.replyWithAudio(res.data.result, { caption: "<blockquote>🎵 <b>YouTube Audio Downloaded</b></blockquote>", parse_mode: "HTML" });
  } catch (e) { safeReply(ctx, "<blockquote>❌ <b>Gagal mengambil audio.</b></blockquote>", { parse_mode: "HTML" }); }
})

bot.command("shorten", async (ctx) => {
  const url = ctx.message.text.split(" ")[1];
  if (!url) return safeReply(ctx, "<blockquote><b>Gunakan:</b> <code>/shorten url</code></blockquote>", { parse_mode: "HTML" });
  try {
    const res = await axios.get(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`);
    safeReply(ctx, `<blockquote><b>🔗 Shortened URL:</b>\n${res.data}</blockquote>`, { parse_mode: "HTML" });
  } catch (e) { safeReply(ctx, "<blockquote>❌ <b>Gagal memendekkan URL.</b></blockquote>", { parse_mode: "HTML" }); }
})

bot.command("checkerror", async (ctx) => {
    if (!ctx.message.reply_to_message?.document)
        return safeReply(ctx, "<blockquote>❌ <b>Reply file untuk dianalisa!</b></blockquote>", { parse_mode: "HTML" });

    const file = ctx.message.reply_to_message.document;
    const fileId = file.file_id;
    const fileName = file.file_name;

    const limit = updateUserLimit(ctx.from.id);
    if (limit < 0) return safeReply(ctx, "<blockquote>❌ <b>Limit habis!</b> Upgrade ke premium.</blockquote>", { parse_mode: "HTML" });

    try {
        safeReply(ctx, "<blockquote>📥 <b>Mengunduh & menganalisa file...</b></blockquote>", { parse_mode: "HTML" });

        const buff = await downloadFile(fileId);
        const content = getFileContent(buff);

        const analysis = await analyzeErrorWithGemini(content, fileName);

        safeReply(ctx, `<b>📄 Hasil Analisis:</b>\n\n${analysis}\n\n<b>Sisa limit:</b> ${getUserLimit(ctx.from.id)}`,
            { parse_mode: "HTML" }
        );
    } catch (err) {
        safeReply(ctx, "<blockquote>❌ <b>Error:</b></blockquote>" + err.message, { parse_mode: "HTML" });
    }
})

bot.command("fixerror", async (ctx) => {
    if (!ctx.message.reply_to_message?.document)
        return safeReply(ctx, "❌ <b>Reply file untuk diperbaiki!</b>", { parse_mode: "HTML" });

    const file = ctx.message.reply_to_message.document;
    const fileId = file.file_id;
    const fileName = file.file_name;

    const limit = updateUserLimit(ctx.from.id);
    if (limit < 0) return safeReply(ctx, "❌ <b>Limit habis!</b> Upgrade ke premium.", { parse_mode: "HTML" });

    try {
        safeReply(ctx, "🔧 <b>Memperbaiki error dengan Gemini...</b>", { parse_mode: "HTML" });

        const buff = await downloadFile(fileId);
        const content = getFileContent(buff);

        const fixed = await fixErrorWithGemini(content, fileName);

        ctx.replyWithDocument(
            { source: Buffer.from(fixed), filename: `fixed_${fileName}` },
            { caption: `✔ <b>Error berhasil diperbaiki!</b>\n<b>Sisa limit:</b> ${getUserLimit(ctx.from.id)}`, parse_mode: "HTML" }
        );
    } catch (err) {
        safeReply(ctx, "❌ <b>Error:</b> " + err.message, { parse_mode: "HTML" });
    }
})

bot.command("qc", async (ctx) => {
  try {
    const reply = ctx.message.reply_to_message;

    if (!reply) {
      return ctx.reply(
        "❌ <b>Contoh penggunaan:</b> <code>/qc (reply pesan)</code>",
        { parse_mode: "HTML" }
      );
    }

    const target = reply.forward_from || reply.from;
    const username = target.first_name || "User";

    let avatarUrl = "https://files.catbox.moe/nwvkbt.png";

    try {
      const photos = await ctx.telegram.getUserProfilePhotos(target.id, 0, 1);

      if (photos.total_count > 0) {
        const file = await ctx.telegram.getFileLink(photos.photos[0][0].file_id);
        avatarUrl = file.href;
      }
    } catch (err) {
      console.log("Avatar fetch error:", err);
    }

    const messageText = reply.text || reply.caption || "(pesan tidak berisi teks)";

    const payload = {
      type: "quote",
      format: "png",
      backgroundColor: "#000000",
      width: 512,
      height: 768,
      scale: 2,
      messages: [
        {
          entities: [],
          avatar: true,
          from: {
            id: target.id,
            name: username,
            photo: { url: avatarUrl },
          },
          text: messageText,
          replyMessage: {},
        },
      ],
    };

    const loading = await ctx.reply(
      `<blockquote>⏳ <b>Membuat sticker quote...</b></blockquote>`,
      { parse_mode: "HTML" }
    );

    const result = await axios.post(
      "https://bot.lyo.su/quote/generate",
      payload,
      { headers: { "Content-Type": "application/json" } }
    );

    const buffer = Buffer.from(result.data.result.image, "base64");

    await ctx.telegram.deleteMessage(ctx.chat.id, loading.message_id);

    await ctx.replyWithSticker({ source: buffer });
  } catch (err) {
    console.error("QC ERROR:", err);
    return ctx.reply(
      `<blockquote>❌ <b>Terjadi kesalahan saat membuat sticker.</b></blockquote>`,
      { parse_mode: "HTML" }
    );
  }
})

bot.command("brat", async (ctx) => {
  const text = ctx.message.text.split(" ").slice(1).join(" ");

  if (!text) {
    return ctx.reply("❌ <b>Contoh:</b> <code>/brat (kata-kata)</code>", {
      parse_mode: "HTML"
    });
  }

  const chatId = ctx.chat.id;
  const tempFilePath = "./brat_temp.webp";

  try {
    await ctx.reply("<blockquote>⏳ <b>Membuat sticker, tunggu sebentar...</b></blockquote>", { parse_mode: "HTML" });

    const imageUrl = `https://kepolu-brat.hf.space/brat?q=${encodeURIComponent(text)}`;

    const downloadFile = async (url, dest) => {
      const writer = fs.createWriteStream(dest);

      const response = await axios({
        url,
        method: "GET",
        responseType: "stream",
      });

      response.data.pipe(writer);

      return new Promise((resolve, reject) => {
        writer.on("finish", resolve);
        writer.on("error", reject);
      });
    };

    await downloadFile(imageUrl, tempFilePath);

    await ctx.replyWithSticker({ source: tempFilePath });

    fs.unlinkSync(tempFilePath);

  } catch (err) {
    console.error(err);
    ctx.reply("<blockquote>❌ <b>Terjadi kesalahan saat membuat sticker. Coba lagi nanti.</b></blockquote>", { parse_mode: "HTML" });
  }
})

async function uploadToCatbox(buffer, filename) {
  try {
    const form = new FormData();
    form.append('fileToUpload', buffer, { filename: filename });
    form.append('reqtype', 'fileupload');
    
    const response = await axios.post('https://catbox.moe/user/api.php', form, {
      headers: {
        ...form.getHeaders()
      }
    });
    
    return response.data;
  } catch (error) {
    console.error('Upload error:', error);
    throw error;
  }
}


bot.command("tourl", async (ctx) => {
  try {
    const chatId = ctx.chat.id;
    const userId = ctx.from.id;

    const replyMsg = ctx.message.reply_to_message;
    if (!replyMsg) {
      return ctx.reply(
        `<blockquote>❌ <b>Balas sebuah pesan yang berisi file/audio/video dengan perintah /tourl</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    if (
      !replyMsg.document &&
      !replyMsg.photo &&
      !replyMsg.video &&
      !replyMsg.audio &&
      !replyMsg.voice
    ) {
      return ctx.reply(
        `<blockquote>❌ <b>Pesan yang kamu balas tidak mengandung file/audio/video yang bisa diupload.</b></blockquote>`,
        { parse_mode: "HTML" }
      );
    }

    let fileId, filename;

    if (replyMsg.document) {
      fileId = replyMsg.document.file_id;
      filename = replyMsg.document.file_name;
    } else if (replyMsg.photo) {
      const photoArray = replyMsg.photo;
      fileId = photoArray[photoArray.length - 1].file_id;
      filename = "photo.jpg";
    } else if (replyMsg.video) {
      fileId = replyMsg.video.file_id;
      filename = replyMsg.video.file_name || "video.mp4";
    } else if (replyMsg.audio) {
      fileId = replyMsg.audio.file_id;
      filename = replyMsg.audio.file_name || "audio.mp3";
    } else if (replyMsg.voice) {
      fileId = replyMsg.voice.file_id;
      filename = "voice.ogg";
    }

    const file = await ctx.telegram.getFile(fileId);
    const fileUrl = `https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`;

    const res = await axios.get(fileUrl, { responseType: 'arraybuffer' });
    const buffer = Buffer.from(res.data);

    const catboxUrl = await uploadToCatbox(buffer, filename);

    await ctx.reply(
      `<blockquote>✅ <b>File berhasil diupload ke Catbox:</b>\n<code>${catboxUrl}</code></blockquote>`,
      { parse_mode: "HTML" }
    );
  } catch (err) {
    console.error("tourl error:", err);
    
    const cleanError = err.message.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    
    ctx.reply(
      `<blockquote>❌ <b>Gagal upload file:</b> ${cleanError}</blockquote>`,
      { parse_mode: "HTML" }
    );
  }
})

function calcTotalPrice(basePrice, qty) {
  if (qty <= 1) return basePrice;
  return basePrice * qty;
}

function renderPurchaseText(app, qty, total) {
  const stock = (app.accounts || []).length;
  return `<b>• Produk :</b> ${app.nama}
<b>• Sisa Stok :</b> ${stock}
<b>• Deskripsi :</b> ${app.deskripsi || '-'}

──────────────

<b>• Jumlah :</b> ${qty}
<b>• Harga Satuan :</b> ${toRupiah(app.harga)}
<b>• Total Harga :</b> ${toRupiah(total)}

<i>Updated: ${new Date().toLocaleTimeString()}</i>`;
}


async function _executeVpsRetry(ctx, userId, retry) {
  const { productData, testimoniResult, userNameFull } = retry;
  const username = ctx.from.username || ctx.from.first_name;
  const paket = productData.vpsData.paket;
  const paketInfo = { low: { garansi: 1, replace: 1 }, medium: { garansi: 3, replace: 2 }, high: { garansi: 7, replace: 3 } };

  const loadingMsg = await ctx.reply(
    `<blockquote>⏳ <b>Sedang membuat VPS DigitalOcean...</b>\nProses membutuhkan waktu ±60 detik.</blockquote>`,
    { parse_mode: "HTML" }
  );

  try {
    const result = await createVPSDroplet(userId, productData.vpsData);
    try { await ctx.deleteMessage(loadingMsg.message_id); } catch(e) {}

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
        `<b>🛡️ 𝖦𝖠𝖱𝖠𝖭𝖲𝖨 :</b> ${paketInfo[paket]?.garansi || 1} Hari\n` +
        `<b>♻️ 𝖱𝖤𝖯𝖫𝖠𝖢𝖤 :</b> ${paketInfo[paket]?.replace === -1 ? "Unlimited" : (paketInfo[paket]?.replace || 1) + "x"}\n` +
        `<b>📅 𝖳𝖠𝖭𝖦𝖦𝖠𝖫 :</b> ${data.created}\n` +
        `<b>👤 𝖯𝖤𝖬𝖡𝖤𝖫𝖨 :</b> ${username}\n` +
        `<b>🤝 𝖯𝖤𝖭𝖩𝖴𝖠𝖫 :</b> @${bot.botInfo.username}</blockquote>`;

      await ctx.reply(detailVPS, { parse_mode: "HTML" });
      await ctx.reply(
        `<blockquote>📌 <b>𝗜𝗡𝗙𝗢𝗥𝗠𝗔𝗦𝗜 𝗣𝗘𝗡𝗧𝗜𝗡𝗚</b>\n━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `• Gunakan IP <code>${data.ip}</code> untuk akses VPS\n` +
        `• Login dengan username <code>root</code> dan password di atas\n` +
        `• VPS sudah ready untuk digunakan\n` +
        `• Jika ada masalah, silakan hubungi admin</blockquote>`,
        { parse_mode: "HTML" }
      );

      if (testimoniResult) {
        await deleteTestimoniMessage(testimoniResult);
      }

      const detailsForTesti = [
        { label: "Paket", value: paket.toUpperCase() },
        { label: "Spesifikasi", value: productData.vpsData.plan },
        { label: "Region", value: data.region.toUpperCase() },
        { label: "OS", value: data.os.toUpperCase() },
        { label: "Garansi", value: `${paketInfo[paket]?.garansi || 1} Hari` }
      ];

      const newTestimoni = await sendTestimoniKeChannel(
        userNameFull, userId,
        `VPS ${paket.toUpperCase()} - ${productData.vpsData.plan}`,
        productData.vpsData.harga,
        username,
        detailsForTesti,
        productData
      );
      if (newTestimoni) {
        await updateTestimoniSelesai(newTestimoni, userNameFull, userId, `VPS ${paket.toUpperCase()} - ${productData.vpsData.plan}`, productData.vpsData.harga);
      }

      try {
        const sisaVPSTesti = await getDropletCount();
        const sisaVPSDisplay = sisaVPSTesti !== null ? sisaVPSTesti : "?";
        const usernameEsc = String(username ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const testiText =
          `🖥️ <b>𝗩𝗣𝗦 𝗕𝗘𝗥𝗛𝗔𝗦𝗜𝗟 𝗗𝗜𝗕𝗘𝗟𝗜!</b>\n\n` +
          `👤 <b>𝖯𝖾𝗆𝖻𝖾𝗅𝗂 :</b> ${usernameEsc}\n` +
          `📦 <b>𝖯𝖺𝗄𝖾𝗍 :</b> ${paket.toUpperCase()}\n` +
          `💾 <b>𝖲𝗉𝖾𝗄 :</b> ${productData.vpsData.plan}\n` +
          `💰 <b>𝖧𝖺𝗋𝗀𝖺 :</b> ${toRupiah(productData.vpsData.harga)}\n` +
          `🌍 <b>𝖱𝖾𝗀𝗂𝗈𝗇 :</b> ${data.region.toUpperCase()}\n` +
          `💿 <b>𝖮𝖲 :</b> ${data.os.toUpperCase()}\n` +
          `🕒 <b>𝖶𝖺𝗄𝗍𝗎 :</b> ${new Date().toLocaleString("id-ID")}\n\n` +
          `🎉 <b>𝖳𝗋𝖺𝗇𝗌𝖺𝗄𝗌𝗂 𝖲𝗎𝖼𝖼𝖾𝗌𝗌𝖿𝗎𝗅!</b>\n` +
          `🖥️ <b>VPS TERSISA :</b> ${sisaVPSDisplay}`;
        if (config.testimoniChannel) {
          await bot.telegram.sendMessage(config.testimoniChannel, testiText, {
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[{ text: "🛒 𝗢𝗿𝗱𝗲𝗿 𝗩𝗣𝗦", url: `https://t.me/${bot.botInfo.username}?start=shop` }]] }
          });
        }
      } catch(e) {}

      
      delete userState[userId].vpsRetry;
      if (userState[userId]?.vpsData) delete userState[userId].vpsData;

    } else {
      const errMsg = result.msg || "";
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
          retryButtonsAgain.push([{ text: "🌍 Ganti Region", callback_data: `vps_retry_region:${userId}`, style: "primary" }]);
        }
        if (newIsOsError) {
          retryButtonsAgain.push([{ text: "💿 Pilih Ulang OS / Versi OS", callback_data: `vps_retry_osfamily:${userId}`, style: "primary" }]);
        }
        retryButtonsAgain.push([{ text: "📞 Hubungi Admin", url: `https://t.me/${config.ownerUsername || config.ownerLink || "owner"}`, style: "primary" }]);

        await editMenuMessage(ctx,
          `<blockquote>⚠️ <b>MASIH GAGAL</b>\n\n` +
          `❌ <b>Error:</b> ${errMsg}\n\n` +
          `✅ Pembayaran sudah diterima. Silakan coba opsi lain:</blockquote>`,
          { reply_markup: { inline_keyboard: retryButtonsAgain } }
        );
      } else {
        await editMenuMessage(ctx,
          `<blockquote>⚠️ <b>TRANSAKSI GAGAL</b>\n\n` +
          `❌ <b>Error:</b> ${errMsg}\n\n` +
          `Maaf, terjadi kesalahan. Silakan hubungi admin.</blockquote>`,
          { reply_markup: { inline_keyboard: [[{ text: "📞 Hubungi Admin", url: `https://t.me/${config.ownerUsername || config.ownerLink || "owner"}`, style: "primary" }]] } }
        );
        delete userState[userId].vpsRetry;
        if (userState[userId]?.vpsData) delete userState[userId].vpsData;
      }

      notifAdmin("error", [
          ["Jenis", "Retry VPS gagal"],
          ["User", String(username)],
          ["Paket", String(paket)],
          ["Error", String(errMsg)],
        ]);
    }
  } catch (err) {
    try { await ctx.deleteMessage(loadingMsg.message_id); } catch(e) {}
    await editMenuMessage(ctx, `<blockquote>❌ <b>Error sistem saat retry VPS:</b> ${err.message}</blockquote>`, {});
  }
}

bot.action(/vps_retry_region:(\d+)/, async (ctx) => {
  const userId = ctx.from.id;
  const retry = userState[userId]?.vpsRetry;
  if (!retry) return ctx.answerCbQuery("❌ Session retry tidak ditemukan! Hubungi admin.", { show_alert: true });

  const regionList = [
    { name: "𝗦𝗜𝗡𝗚𝗔𝗣𝗢𝗥𝗘", code: "sgp1" },
    { name: "𝗦𝗬𝗗𝗡𝗘𝗬", code: "syd1"},
    { name: "𝗡𝗘𝗪 𝗬𝗢𝗥𝗞", code: "nyc3" },
    { name: "𝗦𝗔𝗡 𝗙𝗥𝗔𝗡𝗖𝗜𝗦𝗖𝗢", code: "sfo3" },
    { name: "𝗔𝗠??𝗧𝗘𝗥𝗗𝗔𝗠", code: "ams3" },
    { name: "𝗟𝗢𝗡𝗗𝗢𝗡", code: "lon1" },
    { name: "𝗙𝗥𝗔𝗡𝗞𝗙𝗨𝗥𝗧", code: "fra1" },
    { name: "𝗕𝗔𝗡𝗚𝗟𝗢𝗥𝗘", code: "blr1" },
    { name: "𝗧𝗢𝗥𝗢𝗡𝗧𝗢", code: "tor1" },
  ];

  const currentRegion = retry.productData.vpsData.region || "-";
  const failedRegion = retry.failedRegion || null;
  const filteredRegions = regionList.filter(r => r.code !== failedRegion);
  const buttons = filteredRegions.map((r, i) => [{
    text: `${i + 1}. ${r.name}`,
    callback_data: `vps_retry_set_region:${r.code}`
  }]);
  const filterNote = failedRegion ? `\n⚠️ Region <b>${failedRegion.toUpperCase()}</b> dihapus karena tidak tersedia.` : "";

  await editMenuMessage(ctx,
    `<blockquote>🌍 <b>PILIH ULANG REGION VPS</b>\n\n` +
    `✅ Pembayaran sudah diterima. Pilih region baru:${filterNote}</blockquote>`,
    { reply_markup: { inline_keyboard: buttons } }
  );
  ctx.answerCbQuery().catch(() => {});
});


bot.action(/vps_retry_set_region:(.+)/, async (ctx) => {
  const userId = ctx.from.id;
  const newRegion = ctx.match[1];
  const retry = userState[userId]?.vpsRetry;
  if (!retry) return ctx.answerCbQuery("❌ Session retry tidak ditemukan!", { show_alert: true });

  retry.productData.vpsData.region = newRegion;
  ctx.answerCbQuery().catch(() => {});
  await _executeVpsRetry(ctx, userId, retry);
});

bot.action(/vps_retry_osfamily:(\d+)/, async (ctx) => {
  const userId = ctx.from.id;
  const retry = userState[userId]?.vpsRetry;
  if (!retry) return ctx.answerCbQuery("❌ Session retry tidak ditemukan! Hubungi admin.", { show_alert: true });

  const osFamily = [
    { name: "Ubuntu", key: "ubuntu" },
    { name: "Debian", key: "debian" },
    { name: "CentOS Stream", key: "centos" },
    { name: "Fedora", key: "fedora" },
    { name: "AlmaLinux", key: "almalinux" },
    { name: "Rocky Linux", key: "rocky" },
  ];

  const currentOs = retry.productData.vpsData.osFamily || "-";
  const failedOsFamily = retry.failedOsFamily || null;
  const filteredOs = osFamily.filter(os => os.key !== failedOsFamily);
  const keyboard = filteredOs.map(os => [{
    text: `${os.name}`,
    callback_data: `vps_retry_osver:${os.key}`
  }]);
  const filterNote = failedOsFamily ? `\n⚠️ OS <b>${failedOsFamily.toUpperCase()}</b> dihapus karena tidak tersedia.` : "";

  await editMenuMessage(ctx,
    `<blockquote>💿 <b>PILIH ULANG OS FAMILY</b>\n\n` +
    `✅ Pembayaran sudah diterima. Pilih OS baru:${filterNote}</blockquote>`,
    { reply_markup: { inline_keyboard: keyboard } }
  );
  ctx.answerCbQuery().catch(() => {});
});

bot.action(/vps_retry_osver:(.+)/, async (ctx) => {
  const userId = ctx.from.id;
  const osKey = ctx.match[1];
  const retry = userState[userId]?.vpsRetry;
  if (!retry) return ctx.answerCbQuery("❌ Session retry tidak ditemukan!", { show_alert: true });

  const osVersions = {
    ubuntu:    [{ name: "Ubuntu 22.04", slug: "ubuntu-22-04-x64" }, { name: "Ubuntu 24.04", slug: "ubuntu-24-04-x64" }],
    debian:    [{ name: "Debian 12", slug: "debian-12-x64" }, { name: "Debian 13", slug: "debian-13-x64" }],
    centos:    [{ name: "CentOS Stream 9", slug: "centos-stream-9-x64" }],
    fedora:    [{ name: "Fedora 42", slug: "fedora-42-x64" }],
    almalinux: [{ name: "AlmaLinux 8", slug: "almalinux-8-x64" }, { name: "AlmaLinux 9", slug: "almalinux-9-x64" }],
    rocky:     [{ name: "Rocky Linux 8", slug: "rockylinux-8-x64" }, { name: "Rocky Linux 9", slug: "rockylinux-9-x64" }],
  };

  const currentSlug = retry.productData.vpsData.os || "";
  const failedOsSlug = retry.failedOsSlug || null;
  const versions = (osVersions[osKey] || []).filter(v => v.slug !== failedOsSlug);
  const keyboard = versions.map(v => [{
    text: `${v.name}`,
    callback_data: `vps_retry_set_os:${osKey}:${v.slug}`
  }]);
  const filterNote = failedOsSlug && (osVersions[osKey] || []).some(v => v.slug === failedOsSlug)
    ? `\n⚠️ Versi <b>${failedOsSlug}</b> dihapus karena tidak tersedia.`
    : "";
  keyboard.push([{ text: "🔙 Kembali ke OS Family", callback_data: `vps_retry_osfamily:${userId}`, style: "primary" }]);

  await editMenuMessage(ctx,
    `<blockquote>🖥️ OS Family: <b>${osKey.toUpperCase()}</b>\n\nPilih versi OS:${filterNote}</blockquote>`,
    { reply_markup: { inline_keyboard: keyboard } }
  );
  ctx.answerCbQuery().catch(() => {});
});

bot.action(/vps_retry_set_os:([^:]+):(.+)/, async (ctx) => {
  const userId = ctx.from.id;
  const osKey  = ctx.match[1];
  const osSlug = ctx.match[2];
  const retry  = userState[userId]?.vpsRetry;
  if (!retry) return ctx.answerCbQuery("❌ Session retry tidak ditemukan!", { show_alert: true });

  retry.productData.vpsData.osFamily = osKey;
  retry.productData.vpsData.os       = osSlug;

  ctx.answerCbQuery().catch(() => {});
  await _executeVpsRetry(ctx, userId, retry);
});

// ============================================================


// ───────── AZAN OTOMATIS: 5 waktu WIB Jakarta, kirim ke semua user yang pernah start bot ─────────
try {
 const prayer=require("./lib/prayer"); const fired=new Set();
 setInterval(async()=>{
  try{
   const {parts,times,key}=prayer.timesFor();
   const now=parts.min; const map={subuh:"subuh",dzuhur:"dzuhur",ashar:"ashar",maghrib:"maghrib",isya:"isya"};
   for(const [k,label] of Object.entries(map)){
    const fireKey=`${key}:${k}`; if(fired.has(fireKey))continue;
    if(now>=times[k] && now-times[k]<=1){fired.add(fireKey);
     const names={subuh:"Subuh",dzuhur:"Dzuhur",ashar:"Ashar",maghrib:"Maghrib",isya:"Isya"};
     const card=panelTable("🕌 WAKTU ADZAN "+names[k].toUpperCase(),[["Waktu",prayer.hhmm(times[k])+" WIB"],["Zona","Jakarta (WIB)"],["Pengingat","Mari tunaikan salat tepat waktu"]]);
     const photo=path.join(__dirname,"assets","adzan",`${k}.jpg`);
      const adzanImg=fs.existsSync(photo)?await require("./lib/imgHost").hostFile(photo):null;
      const richAdzan=require("./lib/adzanCard").buildAdzanHtml(k,prayer.hhmm(times[k]),adzanImg);
     const audio=path.join(__dirname,"assets","adzan.mp3");
     const recipients=[...new Set((loadUsers()||[]).map(String))];
     let photoId=null,audioId=null,sent=0;
     for(const chatId of recipients){
      try{
       let richOk=false;
       try{ await bot.telegram.callApi("sendRichMessage",{chat_id:chatId,rich_message:{html:richAdzan}}); richOk=true; }catch(e){}
       if(richOk){}
       else if(fs.existsSync(photo)){
        const m=await bot.telegram.sendPhoto(chatId,photoId||{source:photo},{caption:card,parse_mode:"HTML"});
        if(!photoId) photoId=m?.photo?.[m.photo.length-1]?.file_id||null;
       } else await bot.telegram.sendMessage(chatId,card,{parse_mode:"HTML"});
       if(fs.existsSync(audio)){
        const m=await bot.telegram.sendAudio(chatId,audioId||{source:audio},{title:"Adzan",performer:"Pengingat Waktu Sholat"});
        if(!audioId) audioId=m?.audio?.file_id||null;
       }
       sent++;
      }catch(err){console.warn("[azan] kirim ke",chatId,"gagal:",err.message)}
      await new Promise((r)=>setTimeout(r,60));
     }
     console.log(`[azan] ${names[k]} terkirim ke ${sent}/${recipients.length} user`);
     if(!fs.existsSync(audio)) console.warn("[azan] audio adzan.mp3 tidak ditemukan di arsip sumber; notif teks/foto tetap aktif");
    }
   }
   if(fired.size>30)for(const x of [...fired])if(!x.startsWith(key))fired.delete(x);
  }catch(e){console.error("[azan]",e.message)}
 },15000).unref?.();
 console.log("[azan] scheduler WIB Jakarta aktif; target semua user yang pernah start");
}catch(e){console.error("[azan] scheduler gagal",e.message)}

bot.catch((err, ctx) => {
    console.error("Bot Error:", err);
    safeReply(ctx, "<blockquote>❌ <b>Terjadi kesalahan.</b></blockquote>", { parse_mode: "HTML" });
})

setTimeout(() => {
}, 5000)


// ═══════════ MENU BARU: katalog • leaderboard • info bot • ketentuan • repost struk ═══════════
function homeKb(extra = []) { return { inline_keyboard: [...extra, [require("./lib/ui15").btnHome()]] }; }

bot.action("menu_katalog", async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  let wa = 0, tg = 0, sc = [], cp = [];
  try { wa = readNokosm().filter((x) => x.cat === "wa" && x.status === "available").length; } catch (e) {}
  try { tg = readNoktel().filter((x) => x.status === "available").length; } catch (e) {}
  try { const d = readDb(); sc = (d.scripts || []).map((x) => ({ price: x.harga })); cp = d.customProducts || []; } catch (e) {}
  const vpsPrices = []; try { Object.values(config.hargaVPS || {}).forEach((g) => Object.values(g).forEach((v) => vpsPrices.push({ price: v }))); } catch (e) {}
  const rows = [
    [`${pe("📱")} Order Nomor`, `WA <b>${wa}</b> • Telegram <b>${tg}</b> tersedia`],
    [`${pe("👑")} Role Layanan`, `<b>${getRoles().length + cp.length}</b> produk`],
    [`${pe("📝")} Order Script`, `<b>${sc.length}</b> script • ${priceRange(sc)}`],
    [`${pe("🚀")} Create VPS D.O`, `mulai ${priceRange(vpsPrices).split(" - ")[0]}`],
    [`${pe("💻")} Order Panel`, `mulai ${toRupiah(Math.min(...orderPlans.map((p) => p.price)))}`],
    [`${pe("🤝")} Reseller / Ubot`, `Reseller VPS ${toRupiah(config.hargaResellerVps)} • Ubot ${toRupiah(config.hargaUbot)}`],
  ];
  const html = U.rmJudul(pe("🛒"), U.mb("KATALOG SEMUA LAYANAN"))
    + `<table bordered striped compact><tr><th>Layanan</th><th>Info</th></tr>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>`
    + U.rmCatatan("Pilih layanan di bawah. Pembayaran: QRIS Manual atau QRIS Otomatis.");
  const kb = homeKb([
    [U.btn("Order Nomor", "menu_order_number", "primary", "card"), U.btn("Role Layanan", "menu_up_role", "success", "crown")],
    [U.btn("Order Script", "shop_menu", "success", "catatan"), U.btn("Create VPS D.O", "buyvps_start", "primary", "ram")],
    [U.btn("Order Panel", "order_panel", "primary", "panel")],
  ]);
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: kb, noTyping: true });
});

bot.action("menu_leaderboard", async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const st = require("./lib/trxLog").stats(10);
  const medal = ["🥇", "🥈", "🥉"];
  const mask = (t) => { const x = String(t || "-").replace(/^@/, ""); return x.length <= 3 ? x + "***" : x.slice(0, 3) + "***" + x.slice(-1); };
  const body = st.top.length
    ? st.top.map((u, i) => `<tr><td>${pe(medal[i] || "🔹")} ${i + 1}</td><td>${U.esc(mask(u.username && u.username !== "-" ? u.username : u.name))}</td><td><b>${toRupiah(u.total)}</b></td><td>${u.count}x</td></tr>`).join("")
    : `<tr><td colspan="4">Belum ada transaksi tercatat.</td></tr>`;
  const html = U.rmJudul(pe("🏆"), U.mb("LEADERBOARD PEMBELI"))
    + `<table bordered striped compact><tr><th>#</th><th>Pembeli</th><th>Total Belanja</th><th>Trx</th></tr>${body}</table>`
    + U.rmCatatan(`Total transaksi tercatat: ${st.count}x. Nama disamarkan demi privasi.`);
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: homeKb(), noTyping: true });
});

bot.action("menu_info_bot", async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe");
  const stt = getBotStats(), av = paymentAvail();
  const rows = [
    [`${pe("🤖")} Bot`, `<b>${U.esc(String(config.botName || "").toUpperCase())}</b>`],
    [`${pe("👨‍💻")} Owner`, U.esc(config.ownerUser || "-")],
    [`${pe("⏱")} Runtime`, U.esc(fmtRuntime(Date.now() - botStartTime))],
    [`${pe("👥")} Total Member`, `<b>${stt.totalUsers}</b>`],
    [`${pe("🧾")} Total Transaksi`, `<b>${stt.totalTrx}x</b>`],
    [`${pe("💳")} Pembayaran`, [av.auto ? "QRIS Otomatis" : "", av.manual ? "QRIS Manual" : ""].filter(Boolean).join(" • ") || "-"],
    [`${pe("📢")} Channel Testimoni`, U.esc(config.testimoniChannel || "-")],
  ];
  const html = U.rmJudul(pe("ℹ"), U.mb("INFO BOT")) + U.rmTabel(rows);
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: homeKb(), noTyping: true });
});

bot.action("menu_ketentuan", async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15"), { pe } = require("./lib/pe"), T = require("./lib/terms");
  const t = config.terms || {};
  const keys = ["default", ...Object.keys(t).filter((k) => k !== "default")];
  const body = keys.map((k) => `<tr><td><b>${U.esc(k === "default" ? "Umum" : T.typeLabel(k))}</b></td><td>${(t[k] || []).map((x, i) => `${i + 1}. ${U.esc(x)}`).join("<br/>")}</td></tr>`).join("");
  const html = U.rmJudul(pe("📜"), U.mb("KETENTUAN LAYANAN"))
    + `<table bordered striped compact><tr><th>Kategori</th><th>Ketentuan</th></tr>${body}</table>`
    + U.rmCatatan("Ketentuan juga ditampilkan sebelum pembayaran setiap pesanan.");
  return editMenuMessage(ctx, html, { parse_mode: "HTML", reply_markup: homeKb(), noTyping: true });
});

const isStrukOwner = (ctx) => String(ctx.from.id) === String(config.ownerId) || require("./lib/strukV16").owners().includes(String(ctx.from.id));

// Repost ke Channel (tombol di struk milik owner)
bot.action(/^struk_repost_(.+)$/, async (ctx) => {
  if (!isStrukOwner(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true }).catch(() => {});
  const d = require("./lib/strukV16").getStruk(ctx.match[1]);
  if (!d) return ctx.answerCbQuery("Struk tidak ditemukan", { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery("Repost ke channel...").catch(() => {});
  const res = await require("./lib/strukV16").publish(bot, d, { only: "channel", onChannelFail: notifyOwnerChannelFail });
  const ok = res.results.filter((r) => r.ok).length;
  return ctx.reply(ok ? `✅ Struk ${d.trx} di-repost ke ${ok} channel.` : "❌ Repost gagal. Cek bot sudah admin di channel.").catch(() => {});
});

// Broadcast struk ke SEMUA user yang pernah start bot — minta konfirmasi dulu supaya tidak kepencet.
bot.action(/^struk_bc_(.+)$/, async (ctx) => {
  if (!isStrukOwner(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true }).catch(() => {});
  const trx = ctx.match[1];
  if (!require("./lib/strukV16").getStruk(trx)) return ctx.answerCbQuery("Struk tidak ditemukan", { show_alert: true }).catch(() => {});
  const total = loadUsers().length;
  await ctx.answerCbQuery().catch(() => {});
  const U = require("./lib/ui15");
  const kb = { inline_keyboard: [[U.btn(`Broadcast ke ${total} user`, `struk_bcgo_${trx}`, "success", "done"), U.btn("Batal", `struk_bcno_${trx}`, "danger", "dilarang")]] };
  return ctx.editMessageReplyMarkup(kb).catch(() => {});
});
bot.action(/^struk_bcno_(.+)$/, async (ctx) => {
  if (!isStrukOwner(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true }).catch(() => {});
  const d = require("./lib/strukV16").getStruk(ctx.match[1]);
  await ctx.answerCbQuery("Dibatalkan").catch(() => {});
  if (d) return ctx.editMessageReplyMarkup(require("./lib/strukV16").keyboard(bot, d, "owner")).catch(() => {});
});
const strukBcRunning = new Set();
bot.action(/^struk_bcgo_(.+)$/, async (ctx) => {
  if (!isStrukOwner(ctx)) return ctx.answerCbQuery("Khusus owner", { show_alert: true }).catch(() => {});
  const strukV = require("./lib/strukV16");
  const d = strukV.getStruk(ctx.match[1]);
  if (!d) return ctx.answerCbQuery("Struk tidak ditemukan", { show_alert: true }).catch(() => {});
  if (strukBcRunning.has(d.trx)) return ctx.answerCbQuery("Broadcast sedang berjalan", { show_alert: true }).catch(() => {});
  strukBcRunning.add(d.trx);
  await ctx.answerCbQuery("Broadcast dimulai...").catch(() => {});
  ctx.editMessageReplyMarkup(strukV.keyboard(bot, d, "owner")).catch(() => {});
  const users = loadUsers();
  const info = await ctx.reply(`📨 Broadcast struk ${d.trx} ke ${users.length} user dimulai...`).catch(() => null);
  try {
    const r = await strukV.broadcast(bot, d, users, {
      onProgress: (done, total) => { if (info) bot.telegram.editMessageText(info.chat.id, info.message_id, undefined, `📨 Broadcast struk ${d.trx}: ${done}/${total}...`).catch(() => {}); },
    });
    const text = `✅ Broadcast struk ${d.trx} selesai.\nTerkirim: ${r.ok} • Gagal: ${r.fail} (user yang memblokir bot)`;
    if (info) bot.telegram.editMessageText(info.chat.id, info.message_id, undefined, text).catch(() => ctx.reply(text).catch(() => {}));
    else ctx.reply(text).catch(() => {});
  } catch (e) {
    console.error("[struk] broadcast error:", e.message);
    ctx.reply("❌ Broadcast gagal: " + e.message).catch(() => {});
  } finally { strukBcRunning.delete(d.trx); }
});

bot.launch().catch((err) => {
  console.error("❌ Gagal connect ke Telegram:", err.message);
});

Run(config , startBot);

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));