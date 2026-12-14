'use strict';
// ═══════════════════════════════════════════════════════════════════════════════
// KONFIGURASI — adapter .env
// Semua nilai hidup di file .env. File ini hanya membaca, mengetik, dan
// merakitnya menjadi objek dengan bentuk yang sama seperti sebelumnya, supaya
// app.js dan seluruh lib/ tidak perlu diubah.
// ═══════════════════════════════════════════════════════════════════════════════
const fs = require('fs'); // Modul filesystem untuk membaca .env
const path = require('path'); // Modul path untuk menyusun lokasi file

const ENV_FILE = path.join(__dirname, '.env'); // Lokasi file konfigurasi

// ── Pembaca .env mandiri (tanpa dependency) ────────────────────────────────────
// Mendukung: komentar '#', baris kosong, "export KEY=", tanda kutip, dan
// komentar inline setelah spasi. Variabel process.env yang sudah ada menang.
function readEnvFile(file) {
  const out = {}; // Hasil pasangan kunci-nilai
  let text = ''; // Isi mentah file .env

  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return out; } // File tidak ada -> kosong

  for (const raw of text.split(/\r?\n/)) { // Proses per baris (LF/CRLF)
    let line = raw.trim(); // Buang spasi di ujung baris
    if (!line || line.startsWith('#')) continue; // Lewati baris kosong & komentar
    if (line.startsWith('export ')) line = line.slice(7).trim(); // Dukung "export KEY="

    const eq = line.indexOf('='); // Posisi tanda sama dengan
    if (eq < 0) continue; // Baris bukan KEY=VALUE

    const key = line.slice(0, eq).trim(); // Nama variabel
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue; // Abaikan key tidak valid

    let value = line.slice(eq + 1).trim(); // Nilai mentah
    const quoted = (value.startsWith('"') && value.endsWith('"')) || // Tanda kutip ganda
                   (value.startsWith("'") && value.endsWith("'")); // Tanda kutip tunggal
    if (quoted) value = value.slice(1, -1); // Buang tanda kutip pembungkus
    else {
      const comment = value.indexOf(' #'); // Mulai komentar inline
      if (comment >= 0) value = value.slice(0, comment).trim(); // Potong komentar inline
    }
    out[key] = value; // Simpan nilai bersih
  }
  return out; // Kembalikan semua pasangan kunci-nilai
}

const fileEnv = readEnvFile(ENV_FILE); // Nilai dari file .env
const raw = (key) => (process.env[key] !== undefined ? process.env[key] : fileEnv[key]); // process.env menang

// ── Konversi tipe ──────────────────────────────────────────────────────────────
const str = (key, fallback = '') => { // Ambil nilai sebagai teks
  const v = raw(key); // Nilai mentah
  return v === undefined || v === null ? fallback : String(v); // Fallback bila kosong
};
const num = (key, fallback = 0) => { // Ambil nilai sebagai angka
  const v = str(key, ''); // Nilai teks
  if (v === '') return fallback; // Kosong -> fallback
  const n = Number(v); // Konversi ke angka
  return Number.isFinite(n) ? n : fallback; // Valid -> pakai, selain itu fallback
};
const bool = (key, fallback = false) => { // Ambil nilai sebagai boolean
  const v = str(key, '').trim().toLowerCase(); // Normalisasi teks
  if (['1', 'true', 'yes', 'on'].includes(v)) return true; // Nilai benar
  if (['0', 'false', 'no', 'off'].includes(v)) return false; // Nilai salah
  return fallback; // Nilai tidak dikenal -> fallback
};
const json = (key, fallback) => { // Ambil nilai JSON (array/object)
  const v = str(key, ''); // Nilai teks
  if (!v) return fallback; // Kosong -> fallback
  try { return JSON.parse(v); } catch (_) { return fallback; } // Parse gagal -> fallback
};

// ── Nilai turunan (dipakai lebih dari satu tempat) ─────────────────────────────
const geminiKey = str('GEMINI_API_KEY'); // Kunci Gemini (dipakai dua field)
const panelKey = str('PANEL_PLTA'); // Kunci panel (dipakai panel & panellegal)
const ownerId = num('OWNER_ID', 7936048379); // ID owner (juga jadi default ownerIds)
const panelStartup = str('PANEL_STARTUP', 'npm start'); // Perintah startup container
const panelImage = str('PANEL_IMAGE', 'ghcr.io/parkervcp/yolks:nodejs_24'); // Image Docker panel

// ═══════════════════════════════════════════════════════════════════════════════
module.exports = {
  // 1. Telegram & owner
  botToken: str('BOT_TOKEN'), // Token bot Telegram
  ownerId, // ID owner utama
  ownerName: str('OWNER_NAME'), // Nama owner di tampilan
  ownerWa: str('OWNER_WA'), // Nomor WhatsApp owner
  botLimit: str('BOT_LIMIT'), // Username tombol kontak owner
  ownerUsername: str('OWNER_USERNAME'), // Username owner (tanpa @)
  ownerUser: str('OWNER_USER'), // Username owner (dengan @)
  ownerIds: json('OWNER_IDS', [ownerId]), // Daftar penerima struk & notif
  strukKePembeli: bool('STRUK_KE_PEMBELI', true), // Kirim struk ke pembeli
  strukMode: str('STRUK_MODE', 'lipat'), // Mode tampilan struk

  // 2. Lisensi token (link tetap di lib/license.lock.json)
  license: {
    graceDays: num('LICENSE_GRACE_DAYS', 7), // Toleransi gangguan DB lisensi
    recheckMin: num('LICENSE_RECHECK_MIN', 15), // Interval cek ulang lisensi
  },

  // 3. API key
  apikeys: {
    gemini: geminiKey, // Kunci API Gemini
    ralzz: str('RALZZ_API_KEY', 'ubot'), // Kunci API Ralzz
  },

  // 4. Aset / foto
  assets: {
    startTop: str('ASSET_START_TOP'), // Foto cadangan /start
    album: json('ASSET_ALBUM', []), // Slide foto /start
    strukStrip: str('ASSET_STRUK_STRIP'), // Hiasan header struk
    strukBg: str('ASSET_STRUK_BG'), // Hiasan footer struk
  },

  // 5. Ketentuan pembeli
  terms: {
    default: json('TERMS_DEFAULT', []), // Ketentuan umum
    panel: json('TERMS_PANEL', []), // Ketentuan panel
    up_role: json('TERMS_UP_ROLE', []), // Ketentuan role
    vps: json('TERMS_VPS', []), // Ketentuan VPS
    noktel: json('TERMS_NOKTEL', []), // Ketentuan nomor Telegram
    nokosm: json('TERMS_NOKOSM', []), // Ketentuan nomor WhatsApp
  },

  // 6. Channel, notif & identitas bot
  grubName: str('GRUB_NAME'), // Nama grup testimoni
  channelName: str('CHANNEL_NAME'), // Username channel testi
  botName: str('BOT_NAME', 'AUTO ORDER RARA'), // Nama toko
  startImageUrl: str('START_IMAGE_URL'), // Link foto /start (opsional)
  startAudioUrl: str('START_AUDIO_URL'), // Link lagu /start
  startAudioTitle: str('START_AUDIO_TITLE'), // Judul lagu /start
  startAudio: str('START_AUDIO'), // file_id lagu /start
  startAudioCaption: str('START_AUDIO_CAPTION'), // Caption lagu /start
  testimoniChannel: str('TESTIMONI_CHANNEL'), // Tujuan notif transaksi
  notifChannel: str('NOTIF_CHANNEL'), // Tujuan notif admin & error

  // 7. Emoji reaction
  reactions: {
    enabled: bool('REACTIONS_ENABLED', true), // Aktif/nonaktif reaction
    emojis: json('REACTION_EMOJIS', []), // Daftar emoji reaction
    minDelayMs: num('REACTION_MIN_DELAY_MS', 1500), // Jeda minimum (ms)
    maxDelayMs: num('REACTION_MAX_DELAY_MS', 6000), // Jeda maksimum (ms)
  },
  reactionBots: json('REACTION_BOTS', []), // Token bot reaction tambahan

  // 8. Tombol & animasi ketik
  buttonEmojiMode: str('BUTTON_EMOJI_MODE', 'icon'), // Mode ikon tombol
  typing: {
    enabled: bool('TYPING_ENABLED', true), // Aktif/nonaktif animasi ketik
    delayMs: num('TYPING_DELAY_MS', 350), // Jeda tiap tahap (ms)
    maxStages: num('TYPING_MAX_STAGES', 12), // Batas tahap /start
  },

  // 9. Wajib join channel
  forceJoin: {
    enabled: bool('FORCE_JOIN_ENABLED', false), // Wajib join channel
    exemptOwner: bool('FORCE_JOIN_EXEMPT_OWNER', false), // Owner ikut verifikasi
    channels: json('FORCE_JOIN_CHANNELS', []), // Daftar channel wajib
  },

  // 10. Pembayaran
  paymentMode: str('PAYMENT_MODE', 'manual'), // Mode pembayaran lama
  kipay: {
    baseUrl: str('KIPAY_BASE_URL'), // Base URL API KiPay
    apiKey: str('KIPAY_API_KEY'), // API key KiPay
    paymentUrl: str('KIPAY_PAYMENT_URL'), // URL pembayaran KiPay
    pollSeconds: num('KIPAY_POLL_SECONDS', 5), // Interval cek status (detik)
    maxMinutes: num('KIPAY_MAX_MINUTES', 15), // Batas waktu bayar (menit)
  },
  ppthumb: str('PPTHUMB'), // Thumbnail produk
  manualQrisPhoto: str('MANUAL_QRIS_PHOTO'), // Gambar QRIS manual
  manualQrisUrl: str('MANUAL_QRIS_URL'), // Link QRIS manual (opsional)

  // 11. VPS / Digital Ocean
  ApiDO: json('API_DO', []), // Daftar API key Digital Ocean
  maxDropletPerKey: num('MAX_DROPLET_PER_KEY', 10), // Batas droplet per key
  CostumPassVps: str('COSTUM_PASS_VPS'), // Password default VPS
  hargaVPS: json('HARGA_VPS', {}), // Harga VPS per tipe
  USER_LIMIT: num('USER_LIMIT', 3), // Batas user umum
  GEMINI_API_KEY: geminiKey, // Alias kunci Gemini

  // 12. Pterodactyl panel
  panel: {
    domain: str('PANEL_DOMAIN'), // Domain panel utama
    apikey: panelKey, // Application API key
    nestId: num('PANEL_NEST_ID', 0), // ID nest
    eggId: num('PANEL_EGG_ID', 0), // ID egg
    locationId: num('PANEL_LOCATION_ID', 0), // ID lokasi
    startup: panelStartup, // Perintah startup
    image: panelImage, // Image Docker
  },
  panellegal: {
    domain: str('PANEL_LEGAL_DOMAIN', 'https://'), // Domain panel legal
    apikey: panelKey, // Application API key (sama)
    nestId: num('PANEL_LEGAL_NEST_ID', 5), // ID nest legal
    eggId: num('PANEL_LEGAL_EGG_ID', 15), // ID egg legal
    locationId: num('PANEL_LEGAL_LOCATION_ID', 1), // ID lokasi legal
    startup: panelStartup, // Perintah startup
    image: panelImage, // Image Docker
  },

  // 13. Harga
  hargaAdminPanel: num('HARGA_ADMIN_PANEL', 0), // Harga panel admin
  hargaResellerPanel: num('HARGA_RESELLER_PANEL', 0), // Harga panel reseller
  hargaResellerVps: num('HARGA_RESELLER_VPS', 0), // Harga reseller VPS
  hargaUbot: num('HARGA_UBOT', 0), // Harga ubot
  hargaResellerPanelLegal: num('HARGA_RESELLER_PANEL_LEGAL', 0), // Harga reseller legal
  hargaPanelLegal: json('HARGA_PANEL_LEGAL', {}), // Harga panel legal
  hargaPanel: json('HARGA_PANEL', {}), // Harga panel biasa

  // 14. Menu layanan & role
  roles: json('ROLES', []), // Daftar role layanan
  linkResellerVps: str('LINK_RESELLER_VPS'), // Link reseller VPS
  linkResellerPanelLegal: str('LINK_RESELLER_PANEL_LEGAL'), // Link reseller legal
  linkUbot: str('LINK_UBOT'), // Link grup ubot
  linkResellerPanel: str('LINK_RESELLER_PANEL'), // Link reseller panel
};
