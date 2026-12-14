# Auto Order Ipanzx V16 — ES6 Modular Edition

[![Node.js](https://img.shields.io/badge/Node.js-24%2B%20ESM-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Telegraf](https://img.shields.io/badge/Telegraf-4.15-26A5E4?logo=telegram&logoColor=white)](https://telegraf.js.org/)
[![License](https://img.shields.io/badge/Edition-V16%20Modular-blueviolet)](#11-ringkasan-perombakan-v16-modular-changelog)

Bot Telegram **Auto Order Storefront & Provisioning** berbasis **Node.js Native ESM (`"type": "module"`)**, **Telegraf 4**, **Canvas Graphics Engine**, dan **Atomic Locked JSON Storage**. Dirancang ulang dari arsitektur monolith CommonJS (`app.js`) menjadi modul ES6 yang terstruktur, aman terhadap race condition, dan siap produksi untuk toko digital otomatis 24/7.

### Sorotan Utama (Highlights)
- **Arsitektur ES6 Modular (`src/`)**: Pemisahan tegas antara `config/`, `core/`, `storage/repositories/`, `services/`, `bot/middlewares/`, `bot/handlers/`, `ui/`, `jobs/`, dan `utils/`.
- **Atomic & Locked JSON Storage**: Seluruh operasi tulis database memakai `writeJsonAtomicSync` (temp file + rename) dan antrean lock per-file (`withFileLock` / `updateJsonLocked`) untuk mencegah korupsi data saat request paralel.
- **Dual Payment Engine**: Mendukung **QRIS Otomatis (KiPay)** dengan deteksi key sandbox/production, serta **QRIS Manual** dengan nominal unik dan persetujuan admin.
- **Auto Provisioning Server**: Integrasi penuh dengan **Pterodactyl Panel** (Panel Reguler, Panel Legal, Admin Panel) dan **DigitalOcean API** (multi-key pool + auto-retry droplet).
- **Rich UI & Canvas Receipt**: Struk transaksi V16 (kartu gambar + HTML expandable/lipatan), kartu notifikasi restok, kartu admin, kartu jadwal adzan, serta `Rich Buttons` & `Typing Draft`.
- **Backup ZIP Aman**: Pembuatan arsip `.zip` ke Telegram owner secara otomatis mengecualikan `.env`, `database/panel_api.json`, `node_modules/`, `.git/`, dan arsip lama.

---

## 1. Daftar Fitur Lengkap

### A. Storefront & Produk Digital
- **Script & Apps**: Penjualan script bot dan aplikasi digital dengan pengiriman file/link otomatis setelah pembayaran terverifikasi.
- **Game & Custom Product**: Katalog game dan produk kustom fleksibel (kelola nama, deskripsi, harga, dan stok melalui panel owner).
- **Up-Role, Reseller & Ubot**: Pendaftaran otomatis atau link grup khusus untuk *Reseller Panel*, *Reseller Panel Legal*, *Reseller VPS*, *Admin Panel*, *Ubot*, dan role layanan kustom (`ROLES`).

### B. Virtual Number (NOKTEL & NOKOSM)
- **NOKTEL (Nomor Telegram)** & **NOKOSM (Nomor Kosong/Sosial Media)**: Manajemen stok nomor berdasarkan kategori, pemesanan mandiri oleh user, permintaan kode OTP oleh pembeli, dan pengiriman kode OTP langsung oleh admin/owner via bot.

### C. Pterodactyl Panel Provisioning
- **Order Panel, Panel Reguler, Panel Legal & Admin Panel**:
  - Mendukung paket RAM 1–10 GB, Unlimited, dan Admin Panel.
  - Auto-discovery Egg & Nest Node.js (`discoverBotEgg`), pengecekan stok, serta dukungan panel terpisah (`PANEL_DOMAIN` dan `PANEL_LEGAL_DOMAIN`).
  - Konfigurasi domain & PLTA tersimpan di `database/panel_api.json` (dapat diperbarui dari menu Owner tanpa menyentuh source code).

### D. VPS DigitalOcean
- **Auto Provisioning**: Pembuatan droplet otomatis berdasarkan region (`sgp1`, `syd1`, `nyc3`, `sfo3`, `ams3`, `lon1`, `fra1`, `blr1`, `tor1`), pilihan OS (*Ubuntu, Debian, CentOS Stream, Fedora, AlmaLinux, Rocky Linux*), dan ukuran spec (`2c2_regular`, `4c2_regular`, `8c4_regular`, `2c2_intel`, `4c2_intel`, `8c4_intel`).
- **Multi-Key Pool & Retry**: Rotasi/pengecekan kapasitas droplet per API key (`MAX_DROPLET_PER_KEY`), penyimpanan key di `database/do_keys.json`, serta tombol **Retry Provisioning** jika pembuatan droplet gagal.

### E. Sistem Pembayaran (QRIS Auto & Manual)
- **QRIS Otomatis (KiPay)**: Generate QR dinamis dari matriks modul (`qrcode` + `canvas`) dengan nominal persis, polling status otomatis (`KIPAY_POLL_SECONDS` & `KIPAY_MAX_MINUTES`), serta proteksi anti-sandbox (pembeli non-owner otomatis dialihkan jika API key masih sandbox).
- **QRIS Manual**: Penambahan nominal/kode unik pada tagihan, pengiriman foto QR (`MANUAL_QRIS_PHOTO` / `assets/qris-manual.jpg`), upload bukti transfer oleh pembeli, serta tombol **Terima / Tolak** untuk owner/admin.

### F. Canvas & Rich UI Engine
- **Struk V16 (`src/ui/strukV16.js`)**: Render kartu struk bergaya e-receipt dengan hiasan/strip anime + pesan caption *expandable blockquote* mode `lipat` dengan custom emoji premium, dikirim ke owner, channel testimoni, dan pembeli (`STRUK_KE_PEMBELI`).
- **Kartu Visual**: Kartu **Restok/Produk Baru** (`restokCard.js`), **Notifikasi Admin** (`notifCard.js`), **Adzan** (`adzanCard.js`), **Blue Card** (`blueCard.js`), dan **QRIS** (`qrisCanvas.js`).
- **Rich Interactions**: Dukungan `sendRichMessage` (`richStart.js`), tombol berwarna/ikon emoji kustom (`richButtons.js`), dan animasi ketik (`richTyping.js`), lengkap dengan fallback HTML standar Telegram jika metode Rich tidak didukung.

### G. Live Chat
- Komunikasi dua arah antara pembeli dan owner melalui `/pesan <isi_pesan>` dan `/batal`, serta penerusan balasan (*reply*) langsung dari owner ke user terkait.

### H. Gemini AI Code Debugger
- `/checkerror`: Menganalisis file atau cuplikan kode/error menggunakan **Google Gemini API** (dengan batas kuota harian `USER_LIMIT`).
- `/fixerror`: Memperbaiki kode error dan memberikan hasil perbaikan siap pakai (mendukung reply ke file `.js`/teks maupun input argumen langsung).

### I. Public Utility Tools
11 command utilitas publik siap pakai:
- `/ytsearch`, `/ssweb`, `/makeqr`, `/tiktokmp4`, `/ytmp3`, `/shorten`, `/checkerror`, `/fixerror`, `/qc`, `/brat`, `/tourl`.

### J. Adzan Scheduler WIB
- Penjadwal waktu salat otomatis (`src/jobs/adzanScheduler.js` & `src/services/prayer.js`) untuk **Subuh, Dzuhur, Ashar, Maghrib, dan Isya** zona **WIB (`Asia/Jakarta`)**, menyiarkan kartu/foto pengingat (dan audio jika `assets/adzan.mp3` tersedia) ke seluruh pengguna terdaftar.

### K. Owner Admin Panel & Backup ZIP Aman
- Menu kelola layanan (Script, Apps, Produk Custom, Role Layanan, API Panel, API DO, Stok NOKTEL/NOKOSM), kontrol toggle notifikasi/pembayaran/restok, broadcast ke semua user, daftar order VPS, serta backup ZIP project sekali klik.

---

## 2. Arsitektur Sistem

```mermaid
flowchart TD
    TG["Telegram Bot API / User & Owner"] --> MW["Middlewares (Session, Emoji Wrapper, ForceJoin, Restok Guard)"]
    MW --> HD["Feature Handlers (start, catalog, payment, nokos, panel, vps, owner, livechat, tools)"]
    MW --> TR["Unified TextRouter (Multi-step State & Reply Handler)"]
    HD --> SV["Domain Services (payment, kipay, delivery, pterodactyl, digitalOcean, gemini, testimoni, backup, prayer, reactions)"]
    TR --> SV
    HD --> UI["UI & Canvas Engine (strukV16, qrisCanvas, richStart, richButtons, richTyping, adzanCard, restokCard, notifCard, ui15)"]
    SV --> UI
    JOB["Adzan Scheduler WIB (src/jobs/adzanScheduler.js)"] --> SV
    JOB --> UI
    SV --> REPO["Atomic Locked Repositories (src/storage/repositories/*)"]
    UI --> REPO
    REPO --> STORE["jsonStore (writeJsonAtomicSync + withFileLock)"]
    STORE --> DB["database/*.json & database/vps/*"]
    SV --> EXT["External APIs (KiPay, DigitalOcean, Pterodactyl, Gemini, Ralzz, Catbox)"]
```

---

## 3. Struktur Folder & Modul

```text
.
├── .env.example                 # Template konfigurasi environment
├── .gitignore                   # Pengecualian git (.env, node_modules, *.zip, *.tmp)
├── package.json                 # Metadata ESM ("type": "module") & skrip npm
├── premium_emoji.json           # Peta pemetaan emoji standar ke Telegram custom_emoji_id
├── assets/
│   ├── qris-manual.jpg          # Gambar QRIS manual bawaan
│   ├── adzan/                   # Foto waktu salat (subuh, dzuhur, ashar, maghrib, isya.jpg)
│   └── foto/                    # Aset visual /start, slide album, dan hiasan/bg struk
├── database/                    # Seluruh data JSON terpusat + penanda migrasi
│   ├── .migrated.json           # Marker idempoten hasil auto-migrasi
│   ├── database.json            # Data toko (scripts, apps, customProducts, pendapatan)
│   ├── users.json               # Daftar chat/user ID terdaftar
│   ├── user_meta.json           # Metadata profil user
│   ├── manual_payments.json     # Antrean & riwayat pembayaran manual
│   ├── games.json               # Katalog layanan/produk game
│   ├── data_vps.json            # Riwayat & order VPS
│   ├── do_keys.json             # Pool API Key DigitalOcean (persistensi runtime)
│   ├── order_panel.json         # Order & delivery panel
│   ├── panel_api.json           # Override konfigurasi API Pterodactyl
│   ├── noktel.json              # Stok & transaksi nomor Telegram
│   ├── nokosm.json              # Stok & transaksi nomor aplikasi/sosmed
│   ├── settings.json            # Toggle pengaturan bot & pembayaran runtime
│   ├── start_media.json         # Cache file_id media /start
│   ├── img_cache.json           # Cache upload gambar rich media
│   ├── saldoOtp.json            # Saldo/riwayat OTP
│   ├── struk.json               # Arsip struk transaksi (maks 300 terbaru)
│   ├── trx_log.json             # Log jumlah & riwayat transaksi per user
│   └── vps/                     # Direktori penyimpanan order VPS per user
├── test/                        # Direktori unit test (node --test test/*.test.js)
└── src/
    ├── index.js                 # Entry point utama (createConfiguredBot & bootstrap)
    ├── config/
    │   ├── env.js               # Parser .env bebas dependensi (str, num, bool, json, csv)
    │   └── index.js             # Objek konfigurasi terpusat & setDoApiKeys()
    ├── core/
    │   ├── auth.js              # Guard akses: isOwner, requireOwner, requirePrivateChat
    │   ├── bot.js               # Factory Telegraf, safeReply, editMenuMessage, enhanceExtra
    │   └── state.js             # State in-memory (userState, activeTransactions, liveChatState, dll)
    ├── storage/
    │   ├── paths.js             # Konstanta path ROOT_DIR, DATABASE_DIR, DB_PATHS
    │   ├── jsonStore.js         # readJsonSync, writeJsonAtomicSync, withFileLock, updateJsonLocked
    │   ├── migrate.js           # Seeding default DB & auto-migrasi aman dari JSON root lama
    │   └── repositories/        # Akses data per domain (11 repository)
    │       ├── doKeysRepo.js
    │       ├── gamesRepo.js
    │       ├── manualPaymentsRepo.js
    │       ├── nokosRepo.js
    │       ├── panelRepo.js
    │       ├── saldoOtpRepo.js
    │       ├── settingsRepo.js
    │       ├── storeRepo.js
    │       ├── trxLogRepo.js
    │       ├── usersRepo.js
    │       └── vpsRepo.js
    ├── services/
    │   ├── backup.js            # Backup ZIP terfilter (BACKUP_IGNORE_PATTERNS)
    │   ├── delivery.js          # Pengiriman produk digital, role, & kategori nokos
    │   ├── digitalOcean.js      # Integrasi DigitalOcean v2 API & retry provisioning
    │   ├── gemini.js            # Integrasi Gemini AI (/checkerror, /fixerror) & limit user
    │   ├── kipay.js             # Client API KiPay (create, status, simulate)
    │   ├── payment.js           # Orkestrasi pembayaran QRIS Auto/Manual & verifikasi
    │   ├── prayer.js            # Perhitungan jadwal waktu salat WIB
    │   ├── pterodactyl.js       # Integrasi Pterodactyl Application API & auto-egg discovery
    │   ├── reactions.js         # Auto-reaction emoji terjadwal pada pesan
    │   └── testimoni.js         # Pengiriman testimoni & notifikasi admin/restok
    ├── bot/
    │   ├── middlewares/
    │   │   ├── index.js         # Session, wrapper emoji HTML, ForceJoin, & Restok guard
    │   │   └── forceJoin.js     # Verifikasi wajib join channel (fail-closed)
    │   └── handlers/
    │       ├── start.js         # /start, back_home, menu info, leaderboard, terms
    │       ├── catalog.js       # Storefront Script, Apps, Game, Custom Product, Up-Role
    │       ├── payment.js       # Handler upload bukti manual & /cancel
    │       ├── nokos.js         # Flow pembelian & OTP NOKTEL / NOKOSM
    │       ├── panel.js         # Flow order Panel, Panel Legal, & Admin Panel
    │       ├── vps.js           # Flow pemesanan VPS DigitalOcean & retry
    │       ├── owner.js         # Panel admin owner & command test (/testrestok, /tesqris, dll)
    │       ├── livechat.js      # /pesan, /batal, & reply forwarding
    │       ├── tools.js         # 11 public tools (/ytsearch s.d. /tourl)
    │       └── textRouter.js    # Router terpadu input teks, foto, dokumen, & reply state
    ├── ui/
    │   ├── adzanCard.js         # Rich HTML kartu jadwal adzan
    │   ├── blueCard.js          # Kartu grafis/HTML bertema biru
    │   ├── emoji.js             # Converter emoji standar -> <tg-emoji> premium
    │   ├── imgHost.js           # Helper upload/pemendek media untuk Rich Message
    │   ├── notifCard.js         # Kartu notifikasi merah untuk admin channel
    │   ├── qrisCanvas.js        # Generator gambar QRIS + kartu notif user baru
    │   ├── restokCard.js        # Kartu pengumuman restok / produk baru ke channel
    │   ├── richButtons.js       # Pembersih & pemformat style/icon tombol Telegram
    │   ├── richStart.js         # Rich welcome message & statistik /start
    │   ├── richTyping.js        # Animasi efek mengetik progresif
    │   ├── startMedia.js        # Pengelola file_id foto & audio /start
    │   ├── strukV16.js          # Generator gambar struk V16 & publish ke owner/channel/user
    │   ├── terms.js             # Tampilan & konfirmasi syarat/ketentuan pembeli
    │   └── ui15.js              # Utilitas layout HTML, tabel Rich Message, & tombol
    ├── jobs/
    │   └── adzanScheduler.js    # Cron/interval loop pengecekan waktu adzan setiap menit
    └── utils/
        ├── banner.js            # Validasi config startup & banner konsol
        └── format.js            # Helper toRupiah, escapeHtml, maskNumber, dll
```

> **Catatan Direktori `test/`**: Skrip `npm test` pada `package.json` menjalankan `node --test test/*.test.js`. Jika folder `test/` belum ada atau kosong pada paket distribusi tertentu, buat folder `test/` dengan berkas `*.test.js` sebelum menjalankan `npm test`.

---

## 4. Prasyarat & Instalasi

### Prasyarat Sistem
- **Node.js**: Minimum versi **20.x** (direkomendasikan **Node.js 24 LTS** dengan dukungan penuh Native ESM & `node --test`).
- **Build Tools Native (untuk paket `canvas` ^3.2.1)**:
  - **Linux (Ubuntu/Debian)**:
    ```bash
    sudo apt-get update && sudo apt-get install -y build-essential libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev pkg-config python3
    ```
  - **Windows**: Umumnya tersedia *prebuilt binary* dari npm untuk Node.js LTS. Jika kompilasi dari sumber diperlukan, pasang **Visual Studio Build Tools (Desktop development with C++)**, **Python 3**, dan **GTK/Cairo** sesuai dokumentasi `node-canvas`. *(Catatan: modul `strukV16.js` memiliki fallback aman apabila `canvas` gagal dimuat, namun kartu gambar tidak akan ter-render).*

### Langkah Instalasi

1. **Masuk ke direktori proyek dan pasang dependensi:**
   ```bash
   npm install
   ```

2. **Salin template environment dan lengkapi nilainya:**
   - Linux / macOS:
     ```bash
     cp .env.example .env
     ```
   - Windows PowerShell:
     ```powershell
     Copy-Item .env.example .env
     ```
   Edit `.env` dan isi minimal `BOT_TOKEN`, `OWNER_ID`, dan variabel layanan yang kamu gunakan.

3. **Verifikasi sintaks & jalankan pengujian:**
   ```bash
   npm run check
   npm test
   ```

4. **Jalankan bot:**
   ```bash
   npm start
   ```

### Menjalankan di Produksi

#### Menggunakan PM2
```bash
npm install -g pm2
pm2 start src/index.js --name "ipanzx-auto-order-v16"
pm2 save
pm2 startup
```
Untuk melihat log:
```bash
pm2 logs ipanzx-auto-order-v16
```

#### Menggunakan `systemd` (Linux)
Buat file `/etc/systemd/system/ipanzx-bot.service`:
```ini
[Unit]
Description=Auto Order Ipanzx V16 Telegram Bot
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/path/to/auto-order-ipanzx-v16
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```
Aktifkan dan jalankan service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable ipanzx-bot
sudo systemctl start ipanzx-bot
sudo systemctl status ipanzx-bot
```

---

## 5. Referensi Lengkap Environment Variables

Semua variabel dibaca dari `.env` (atau environment sistem) melalui `src/config/env.js` dan dipetakan di `src/config/index.js`. Nilai bertipe array/objek ditulis sebagai JSON valid satu baris.

### 5.1. Telegram, Owner & Struk

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `BOT_TOKEN` | **Wajib** | `""` | Token bot Telegram dari `@BotFather`. Proses keluar jika kosong. |
| `OWNER_ID` | **Wajib** | `7936048379` | ID numerik Telegram owner utama. |
| `OWNER_IDS` | Opsional | `[OWNER_ID]` | Daftar ID semua owner (JSON array atau CSV). Menerima struk & akses penuh. |
| `OWNER_NAME` | Opsional | `""` | Nama tampilan owner. |
| `OWNER_WA` | Opsional | `""` | Nomor WhatsApp kontak owner (format `628...`). |
| `BOT_LIMIT` | Opsional | `""` | Username/kontak limit bot pada informasi layanan. |
| `OWNER_USERNAME` | Opsional | `""` | Username Telegram owner tanpa `@` (dipakai untuk watermark). |
| `OWNER_USER` | Opsional | `""` | Username Telegram owner dengan/tanpa `@` (fallback watermark). |
| `STRUK_KE_PEMBELI` | Opsional | `true` | Kirim salinan struk V16 ke pembeli setelah transaksi sukses (`true`/`false`). |
| `STRUK_MODE` | Opsional | `lipat` | Mode tampilan caption struk (`lipat` menggunakan expandable blockquote). |

### 5.2. Lisensi Token

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `LICENSE_GRACE_DAYS` | Opsional | `7` | Masa tenggang lisensi token (dalam hari). |
| `LICENSE_RECHECK_MIN` | Opsional | `15` | Interval pengecekan ulang status lisensi (dalam menit). |

### 5.3. API Keys

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Opsional | `""` | API Key Google Gemini untuk fitur `/checkerror` & `/fixerror`. |
| `RALZZ_API_KEY` | Opsional | `ubot` | API Key layanan `api-ralzz.vercel.app` untuk fitur public tools. |

### 5.4. Aset / Foto

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `ASSET_START_TOP` | Opsional | `""` | Path/URL gambar banner atas `/start`. |
| `ASSET_ALBUM` | Opsional | `[]` | JSON array berisi path/URL foto album slideshow pada `/start`. |
| `ASSET_STRUK_STRIP` | Opsional | `""` | Path/URL gambar strip hiasan pada kartu struk canvas. |
| `ASSET_STRUK_BG` | Opsional | `""` | Path/URL gambar latar belakang kartu struk canvas. |

### 5.5. Ketentuan Pembeli (Terms)

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `TERMS_DEFAULT` | Opsional | `[]` | JSON array poin ketentuan pembeli default sebelum bayar. |
| `TERMS_PANEL` | Opsional | `[]` | JSON array ketentuan khusus produk Panel Pterodactyl. |
| `TERMS_UP_ROLE` | Opsional | `[]` | JSON array ketentuan khusus produk Up-Role / Reseller. |
| `TERMS_VPS` | Opsional | `[]` | JSON array ketentuan khusus order VPS DigitalOcean. |
| `TERMS_NOKTEL` | Opsional | `[]` | JSON array ketentuan khusus pembelian nomor NOKTEL. |
| `TERMS_NOKOSM` | Opsional | `[]` | JSON array ketentuan khusus pembelian nomor NOKOSM. |

### 5.6. Channel, Notifikasi & Identitas Bot

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `BOT_NAME` | Opsional | `Auto Order Ipanzx` | Nama toko/bot pada banner, struk, dan kartu notifikasi. |
| `GRUB_NAME` | Opsional | `""` | Nama grup komunitas/testimoni. |
| `CHANNEL_NAME` | Opsional | `""` | Username/nama channel utama toko. |
| `TESTIMONI_CHANNEL` | Opsional | `""` | Username/ID channel tujuan posting struk & restok (contoh: `@channel_testi`). |
| `NOTIF_CHANNEL` | Opsional | `""` | Username/ID channel tujuan notifikasi kartu merah admin. |
| `START_IMAGE_URL` | Opsional | `""` | URL foto fallback untuk perintah `/start`. |
| `START_AUDIO_URL` | Opsional | `""` | URL audio opsional yang dikirim saat `/start`. |
| `START_AUDIO_TITLE` | Opsional | `""` | Judul metadata audio `/start`. |
| `START_AUDIO` | Opsional | `""` | Path/file_id audio `/start`. |
| `START_AUDIO_CAPTION` | Opsional | `""` | Caption HTML yang menyertai audio `/start`. |

### 5.7. Emoji Reaction

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `REACTIONS_ENABLED` | Opsional | `true` | Aktifkan/matikan reaksi emoji otomatis (`true`/`false`). |
| `REACTION_EMOJIS` | Opsional | `[]` | JSON array emoji reaksi yang digunakan (contoh: `["👍","❤️","🔥","🎉"]`). |
| `REACTION_MIN_DELAY_MS` | Opsional | `1500` | Jeda minimal (ms) sebelum mengirim reaction. |
| `REACTION_MAX_DELAY_MS` | Opsional | `6000` | Jeda maksimal (ms) sebelum mengirim reaction. |
| `REACTION_BOTS` | Opsional | `[]` | JSON array token bot tambahan untuk reaksi massal (opsional). |

### 5.8. Tombol & Animasi Ketik (Rich UI)

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `BUTTON_EMOJI_MODE` | Opsional | `icon` | Mode emoji pada tombol inline (`icon`, dll). |
| `TYPING_ENABLED` | Opsional | `true` | Aktifkan animasi efek mengetik (`richTyping`). |
| `TYPING_DELAY_MS` | Opsional | `350` | Jeda antar tahapan animasi mengetik (ms). |
| `TYPING_MAX_STAGES` | Opsional | `12` | Jumlah maksimal tahap animasi mengetik. |

### 5.9. Wajib Join Channel (Force Join)

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `FORCE_JOIN_ENABLED` | Opsional | `false` | Aktifkan gate wajib join channel sebelum memakai bot. |
| `FORCE_JOIN_EXEMPT_OWNER` | Opsional | `false` | Jika `true`, owner/admin melewati gate Force Join. Default tetap mewajibkan semua akun. |
| `FORCE_JOIN_CHANNELS` | Opsional | `[]` | JSON array daftar channel wajib join (string username atau objek `{ username, id, url, name }`). |

### 5.10. Pembayaran (KiPay & QRIS Manual)

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `PAYMENT_MODE` | Opsional | `manual` | Mode pembayaran default (`manual` atau `auto`/`kipay`). |
| `KIPAY_BASE_URL` | Opsional | `""` | Base URL API KiPay (fallback ke `https://api.kipay.biz.id` jika kosong di runtime). |
| `KIPAY_API_KEY` | Opsional | `""` | API Key project KiPay (wajib **Production** untuk transaksi riil). |
| `KIPAY_PAYMENT_URL` | Opsional | `""` | URL halaman bayar KiPay (API key otomatis diekstrak dari `/pay/<key>` jika `KIPAY_API_KEY` kosong). |
| `KIPAY_POLL_SECONDS` | Opsional | `5` | Interval polling pengecekan status pembayaran KiPay (detik). |
| `KIPAY_MAX_MINUTES` | Opsional | `15` | Batas waktu tunggu pembayaran KiPay sebelum kedaluwarsa (menit). |
| `PPTHUMB` | Opsional | `""` | Thumbnail/logo opsional pada kartu pembayaran. |
| `MANUAL_QRIS_PHOTO` | Opsional | `""` | Path/file_id/URL gambar QRIS manual (default lokal `assets/qris-manual.jpg`). |
| `MANUAL_QRIS_URL` | Opsional | `""` | URL alternatif gambar/link QRIS manual. |

### 5.11. VPS / DigitalOcean

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `API_DO` | Opsional | `[]` | JSON array token API DigitalOcean awal (disinkronkan dengan `database/do_keys.json`). |
| `MAX_DROPLET_PER_KEY` | Opsional | `10` | Batas maksimal droplet aktif per API key DigitalOcean. |
| `COSTUM_PASS_VPS` | Opsional | `""` | Password root default untuk droplet VPS yang baru dibuat. |
| `HARGA_VPS` | Opsional | `{}` | JSON object daftar harga paket VPS. |
| `USER_LIMIT` | Opsional | `3` | Batas kuota harian penggunaan AI debugger (`/checkerror` & `/fixerror`) per user. |

### 5.12. Pterodactyl Panel & Panel Legal

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `PANEL_DOMAIN` | Opsional | `""` | URL domain panel Pterodactyl reguler (contoh: `https://panel.domain.com`). |
| `PANEL_PLTA` | Opsional | `""` | Application API Key (`ptla_...`) Pterodactyl untuk reguler & legal. |
| `PANEL_NEST_ID` | Opsional | `0` | ID Nest default untuk panel reguler. |
| `PANEL_EGG_ID` | Opsional | `0` | ID Egg default untuk panel reguler. |
| `PANEL_LOCATION_ID` | Opsional | `0` | ID Location node default untuk panel reguler. |
| `PANEL_STARTUP` | Opsional | `npm start` | Command startup container default. |
| `PANEL_IMAGE` | Opsional | `ghcr.io/parkervcp/yolks:nodejs_24` | Docker image container default untuk server panel. |
| `PANEL_LEGAL_DOMAIN` | Opsional | `https://` | URL domain Pterodactyl untuk layanan Panel Legal. |
| `PANEL_LEGAL_NEST_ID` | Opsional | `5` | ID Nest untuk Panel Legal. |
| `PANEL_LEGAL_EGG_ID` | Opsional | `15` | ID Egg untuk Panel Legal. |
| `PANEL_LEGAL_LOCATION_ID` | Opsional | `1` | ID Location untuk Panel Legal. |

### 5.13. Harga Layanan

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `HARGA_ADMIN_PANEL` | Opsional | `0` | Harga pendaftaran/pembelian Admin Panel. |
| `HARGA_RESELLER_PANEL` | Opsional | `0` | Harga pendaftaran Reseller Panel Reguler. |
| `HARGA_RESELLER_VPS` | Opsional | `0` | Harga pendaftaran Reseller VPS. |
| `HARGA_UBOT` | Opsional | `0` | Harga layanan Ubot. |
| `HARGA_RESELLER_PANEL_LEGAL` | Opsional | `0` | Harga pendaftaran Reseller Panel Legal. |
| `HARGA_PANEL` | Opsional | `{}` | JSON object peta harga per paket RAM Panel Reguler. |
| `HARGA_PANEL_LEGAL` | Opsional | `{}` | JSON object peta harga per paket RAM Panel Legal. |

### 5.14. Menu Layanan & Role

| Nama Variabel | Wajib/Opsional | Default | Deskripsi |
| :--- | :--- | :--- | :--- |
| `ROLES` | Opsional | `[]` | JSON array daftar grup/paket role kustom pada menu Up-Role. |
| `LINK_RESELLER_VPS` | Opsional | `""` | Link grup/channel tujuan setelah membeli Reseller VPS. |
| `LINK_RESELLER_PANEL_LEGAL` | Opsional | `""` | Link grup/channel tujuan setelah membeli Reseller Panel Legal. |
| `LINK_UBOT` | Opsional | `""` | Link grup/bot tujuan setelah membeli akses Ubot. |
| `LINK_RESELLER_PANEL` | Opsional | `""` | Link grup/channel tujuan setelah membeli Reseller Panel. |

---

## 6. Sistem Database, Atomic Write & Auto-Migrasi

Seluruh data persisten dikonsolidasikan di dalam folder `database/` dan dikelola oleh `src/storage/jsonStore.js`, `src/storage/paths.js`, dan `src/storage/migrate.js`.

### Mekanisme Atomic Write & File Lock
1. **Atomic Write (`writeJsonAtomicSync`)**:
   - Data di-serialize ke JSON, ditulis terlebih dahulu ke file sementara unik (`<target>.<pid>.<timestamp>.<rand>.tmp`), lalu dipindahkan ke target utama dengan `fs.renameSync`.
   - Jika terjadi kegagalan saat penulisan atau rename, file `.tmp` otomatis dibersihkan sehingga file database utama tidak pernah terpotong setengah jalan (*corrupt*).
2. **Per-File Async Mutex (`withFileLock` & `updateJsonLocked`)**:
   - Setiap operasi baca-ubah-tulis asinkron pada file yang sama diantrekan berdasarkan path absolut (`fileLocks` Map).
   - Menjamin tidak ada *lost update* atau *race condition* ketika dua transaksi atau proses berjalan bersamaan.

### Auto-Migrasi Idempoten (`ensureAndMigrateDatabases`)
Saat `bootstrap()` atau `createConfiguredBot()` dijalankan:
1. Membuat folder `database/` dan `database/vps/`, lalu men-*seed* file JSON yang belum ada menggunakan struktur bawaan (`DB_DEFAULTS`).
2. Mengecek penanda `database/.migrated.json`. Jika belum selesai (`completed !== true`), sistem memigrasikan file legacy dari root proyek **tanpa menghapus file asli di root**:
   - `users.json` → digabung (*unique merge*) ke `database/users.json`.
   - `database.json` → dimigrasikan ke `database/database.json` apabila data root lebih kaya/berisi dibanding target kosong.
   - `manual_payments.json` → digabung berbasis fingerprint unik (`id` atau `userId:timestamp:amount:itemName`) ke `database/manual_payments.json`.
3. Menulis status migrasi ke `database/.migrated.json` agar proses berikutnya langsung dilewati (*idempotent*).

### Daftar File di `database/`

| File / Direktori | Repository Terkait | Fungsi Utama |
| :--- | :--- | :--- |
| `database/database.json` | `storeRepo.js` | Data utama toko (`scripts`, `apps`, `customProducts`, `isPanelOpen`, `isPanelLegalOpen`, `totalPendapatan`). |
| `database/users.json` | `usersRepo.js` | Daftar ID seluruh user Telegram yang pernah berinteraksi dengan bot. |
| `database/user_meta.json` | `usersRepo.js` | Metadata tambahan profil user. |
| `database/manual_payments.json` | `manualPaymentsRepo.js` | Antrean verifikasi dan riwayat pembayaran QRIS manual. |
| `database/games.json` | `gamesRepo.js` | Daftar produk/layanan kategori Game. |
| `database/data_vps.json` | `vpsRepo.js` | Daftar order dan riwayat VPS DigitalOcean. |
| `database/vps/` | `vpsRepo.js` | Penyimpanan detail order VPS per user ID. |
| `database/do_keys.json` | `doKeysRepo.js` | Pool API Key DigitalOcean (diperbarui dari panel owner tanpa ubah source code). |
| `database/order_panel.json` | `panelRepo.js` | Data order & status delivery layanan Order Panel. |
| `database/panel_api.json` | `panelRepo.js` | Konfigurasi domain & PLTA Pterodactyl yang disimpan dari panel owner. |
| `database/noktel.json` | `nokosRepo.js` | Stok & transaksi nomor virtual Telegram (NOKTEL). |
| `database/nokosm.json` | `nokosRepo.js` | Stok & transaksi nomor virtual aplikasi (NOKOSM). |
| `database/settings.json` | `settingsRepo.js` | Toggle pengaturan runtime (`qrisManual`, `qrisAuto`, `adzanEnabled`, notifikasi, dll). |
| `database/start_media.json` | `startMedia.js` | Cache `file_id` foto dan audio untuk pesan `/start`. |
| `database/img_cache.json` | `imgHost.js` | Cache mapping gambar pendek (`tg://photo`) untuk Rich Message. |
| `database/saldoOtp.json` | `saldoOtpRepo.js` | Penyimpanan data saldo/status OTP. |
| `database/trx_log.json` | `trxLogRepo.js` | Counter transaksi dan riwayat per user (sumber leaderboard). |
| `database/struk.json` | `strukV16.js` | Arsip struk transaksi V16 (otomatis menyimpan 300 data terbaru). |
| `database/.migrated.json` | `migrate.js` | Penanda status migrasi otomatis dari file JSON root lama. |

---

## 7. Daftar Command & Alur Utama

### Tabel Command Bot

| Kategori | Command | Akses | Deskripsi |
| :--- | :--- | :--- | :--- |
| **User** | `/start` | Semua (via ForceJoin jika aktif) | Membuka menu utama bot (slideshow album / fallback foto + statistik & tombol katalog). |
| **User** | `/cancel` | Semua (Private Chat) | Membatalkan transaksi atau sesi pembayaran yang sedang berjalan. |
| **User** | `/pesan <teks>` | Semua | Mengirim pesan live chat langsung ke owner. |
| **User** | `/batal` | Semua | Keluar dari sesi live chat aktif. |
| **Public Tools** | `/ytsearch <query>` | Semua | Mencari hingga 10 video YouTube (judul, channel, durasi, views, link). |
| **Public Tools** | `/ssweb <url>` | Semua | Mengambil tangkapan layar website (`http://` atau `https://`). |
| **Public Tools** | `/makeqr <teks>` | Semua | Membuat gambar QR Code dari teks atau URL. |
| **Public Tools** | `/tiktokmp4 <url>` | Semua | Mengunduh video TikTok MP4 tanpa watermark. |
| **Public Tools** | `/ytmp3 <url>` | Semua | Mengonversi dan mengunduh audio MP3 dari YouTube. |
| **Public Tools** | `/shorten <url>` | Semua | Memendekkan tautan panjang. |
| **Public Tools** | `/qc <teks>` | Semua | Membuat stiker quote chat bergaya Telegram. |
| **Public Tools** | `/brat <teks>` | Semua | Membuat stiker teks bergaya *brat*. |
| **Public Tools** | `/tourl` | Semua | Mengunggah foto/media (reply media) menjadi URL Catbox. |
| **AI Debugger** | `/checkerror` | Semua (Kuota `USER_LIMIT`) | Menganalisis error/kode (reply file `.js`/teks) menggunakan Gemini AI. |
| **AI Debugger** | `/fixerror` | Semua (Kuota `USER_LIMIT`) | Memperbaiki kode yang error menggunakan Gemini AI. |
| **Owner** | `/testrestok` | Owner (`requireOwner`) | Menguji pengiriman kartu restok/produk baru ke `TESTIMONI_CHANNEL`. |
| **Owner** | `/testadmin` | Owner (`requireOwner`) | Menguji pengiriman kartu merah notifikasi admin ke `NOTIF_CHANNEL`. |
| **Owner** | `/testnotif` | Owner (`requireOwner`) | Menguji pengiriman struk V16 ke owner, channel testimoni, dan tombol broadcast. |
| **Owner** | `/tesqris` | Owner (`requireOwner`) | Menguji koneksi API KiPay & pengecekan status key (Sandbox vs Production). |
| **Owner** | `/simqris <TRX_ID>` | Owner (`requireOwner`) | Mensimulasikan pembayaran sukses pada transaksi KiPay mode Sandbox. |

### Alur Utama Transaksi (Checkout → Delivery → Struk)
1. **Pemilihan Produk**: Pembeli memilih produk dari katalog (*Script, Apps, Game, Custom Product, NOKTEL, NOKOSM, Panel, VPS, atau Up-Role*) dan menentukan varian/paket.
2. **Ketentuan Pembeli (`terms.js`)**: Bot menampilkan poin ketentuan sesuai kategori produk (`TERMS_PANEL`, `TERMS_VPS`, `TERMS_NOKTEL`, dll). Pembeli menekan setuju untuk lanjut.
3. **Pemilihan Metode Bayar**:
   - **QRIS Otomatis (KiPay)**: Bot membuat tagihan ke KiPay dan merender kartu QR dari matriks modul (`qrisCanvas.js`), lalu melakukan polling berkala hingga status `paid` atau kedaluwarsa.
   - **QRIS Manual**: Bot menampilkan gambar QRIS dengan tambahan angka/kode unik, lalu menunggu pembeli mengirim foto bukti transfer (`PAYMENT_MANUAL_PENDING`) untuk disetujui/ditolak oleh owner.
4. **Auto-Delivery / Provisioning**:
   - Setelah lunas, `delivery.js` / `pterodactyl.js` / `digitalOcean.js` langsung mengirimkan aset digital, membuat akun panel, atau mem-provisioning droplet VPS.
5. **Testimoni & Struk V16**:
   - Bot mengirim kartu/pesan testimoni ke `TESTIMONI_CHANNEL`, merender struk gambar + caption lipatan via `strukV16.publish()` ke owner (dengan tombol *Broadcast*), pembeli (jika `STRUK_KE_PEMBELI=true`), dan channel testimoni, serta mencatat transaksi di `trx_log.json` & `struk.json`.

---

## 8. Panduan Developer

### A. Menambah Handler Baru (`src/bot/handlers/`)
Buat file ES6 baru, misalnya `src/bot/handlers/promo.js`:
```js
import { safeReply } from '../../core/bot.js';
import { requireOwner } from '../../core/auth.js';

export function registerPromoHandlers(bot) {
  bot.command('promo', async (ctx) => {
    await safeReply(ctx, '<blockquote>🎁 <b>Promo aktif hari ini!</b></blockquote>', {
      parse_mode: 'HTML',
    });
  });

  bot.action('owner_promo', async (ctx) => {
    if (!(await requireOwner(ctx))) return;
    await ctx.answerCbQuery().catch(() => {});
    // logika owner
  });
}

export default { registerPromoHandlers };
```
Lalu daftarkan di `src/index.js` **sebelum** `registerTextRouter(bot)`:
```js
import { registerPromoHandlers } from './bot/handlers/promo.js';
// ...
registerToolsHandlers(bot);
registerPromoHandlers(bot);
registerTextRouter(bot); // Selalu di paling akhir
```

### B. Menambah Repository Baru (`src/storage/repositories/`)
Gunakan `DB_PATHS` dan helper dari `jsonStore.js` agar setiap perubahan data bersifat atomik dan terkunci:
```js
import { DB_PATHS } from '../paths.js';
import { readJsonSync, updateJsonLocked } from '../jsonStore.js';

const DEFAULT_PROMO = { codes: [] };

export function loadPromo() {
  return readJsonSync(DB_PATHS.settings, DEFAULT_PROMO);
}

export async function addPromoCode(code) {
  return updateJsonLocked(DB_PATHS.settings, DEFAULT_PROMO, (data) => {
    const codes = Array.isArray(data.codes) ? data.codes : [];
    codes.push(code);
    return { ...data, codes };
  });
}
```
*(Jangan lupa mendaftarkan path & default-nya di `src/storage/paths.js` dan `src/storage/migrate.js` jika membuat file JSON baru).*

### C. Menambah & Menjalankan Unit Test (`node --test`)
Gunakan test runner bawaan Node.js (`node:test` dan `node:assert/strict`) di `test/*.test.js`:
```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { toRupiah } from '../src/utils/format.js';

test('toRupiah memformat nominal IDR dengan benar', () => {
  assert.match(toRupiah(15000), /15\.000/);
});
```
Jalankan pengecekan sintaks & seluruh unit test:
```bash
npm run check
npm test
```

---

## 9. Keamanan & Best Practices

- **Proteksi Rahasia (`.env`)**: Jangan pernah meng-commit `.env`, token bot, `PANEL_PLTA`, atau API key ke Git. Gunakan selalu `.env.example` sebagai template.
- **Filter Ketat Backup ZIP (`src/services/backup.js`)**: `BACKUP_IGNORE_PATTERNS` otomatis memblokir `.env`, `.env.*`, `node_modules/**`, `.git/**`, `session.json`, `backups/**`, `*.zip`, `*.tmp`, dan `database/panel_api.json` agar kredensial sensitif tidak ikut terkirim dalam arsip backup.
- **Guard Otorisasi (`src/core/auth.js`)**: Semua endpoint admin/owner wajib lolos `requireOwner(ctx)`, dan alur transaksi sensitif memakai `requirePrivateChat(ctx)`.
- **Force Join Fail-Closed (`src/bot/middlewares/forceJoin.js`)**: Jika verifikasi `getChatMember` gagal (misalnya bot belum jadi admin channel), akses tetap dikunci (*fail-closed*), tidak otomatis diloloskan.
- **Anti Race Condition**: Mutasi database paralel (pembayaran, stok, user, transaksi) dilindungi `withFileLock` dan `updateJsonLocked` + `writeJsonAtomicSync`.
- **Validasi URL (`src/bot/handlers/tools.js`)**: Perintah seperti `/ssweb` memvalidasi skema URL dengan `HTTP_URL_RE` (`/^https?:\/\/\S+$/i`) sebelum meneruskan permintaan ke API eksternal.
- **Tanpa Self-Modifying Code**: Perubahan API Key DigitalOcean (`setDoApiKeys`) dan Pterodactyl dari menu Telegram disimpan ke `database/do_keys.json` dan `database/panel_api.json`, tidak lagi menulis ulang file `.js` sumber.

---

## 10. Troubleshooting

| Gejala / Error | Penyebab Umum | Solusi |
| :--- | :--- | :--- |
| `❌ Token bot tidak ditemukan. Isi BOT_TOKEN di Environment panel.` | File `.env` belum dibuat atau `BOT_TOKEN` masih kosong. | Salin `.env.example` menjadi `.env` lalu isi `BOT_TOKEN` yang valid dari `@BotFather`. |
| Error instalasi/load `canvas` (`ERR_DLOPEN_FAILED` / `node-gyp`) | Dependensi C++/Cairo/Pango sistem belum terpasang atau versi Node tidak cocok dengan prebuild. | Gunakan Node.js 24 LTS. Di Linux install `libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev build-essential`. Di Windows pastikan VS Build Tools C++ terpasang. |
| Force Join selalu menolak padahal user sudah bergabung | Bot belum dijadikan **Administrator** di channel target `FORCE_JOIN_CHANNELS`. | Jadikan bot sebagai Admin di seluruh channel wajib join (dengan izin membaca anggota). |
| QRIS KiPay gagal dibayar di e-wallet (`Transaksi gagal` / merchant `TESTING PEMBAYARAN`) | `KIPAY_API_KEY` masih memakai key mode **Sandbox**. | Ganti `KIPAY_API_KEY` ke API key project **Production** di dashboard KiPay, lalu uji ulang dengan `/tesqris`. |
| KiPay timeout atau tidak terhubung | Koneksi jaringan server ke `KIPAY_BASE_URL` terganggu atau URL salah. | Periksa `KIPAY_BASE_URL` di `.env` dan pastikan server bot dapat mengakses API KiPay tanpa terblokir firewall. |
| Pembuatan server Pterodactyl gagal / `Egg` tidak ditemukan | `PANEL_DOMAIN`, `PANEL_PLTA` (harus `ptla_...`), `PANEL_NEST_ID`, atau `PANEL_EGG_ID` tidak cocok. | Periksa kredensial Application API (`ptla_...`) dan ID Nest/Egg/Location di panel Pterodactyl atau menu Kelola Layanan Owner. |
| Perintah `cp` atau `&&` gagal di terminal Windows | Menggunakan **Windows PowerShell 5.1** yang tidak mendukung operator bash `&&`. | Gunakan cmdlet PowerShell (`Copy-Item .env.example .env`) dan pisahkan perintah dengan `;` atau jalankan satu per satu. |

---

## 11. Ringkasan Perombakan V16 Modular (Changelog)

Perombakan besar dilakukan dari basis kode monolith CommonJS (`app.js` berjumlah 8.376 baris + `config.js` + `lib/*.js`) menjadi arsitektur **ES6 Native Module (`src/`)**:

### Perbaikan Arsitektur
- Memecah monolith `app.js` (8.376 baris) menjadi modul-modul terfokus di `src/config/`, `src/core/`, `src/storage/`, `src/services/`, `src/bot/`, `src/ui/`, `src/jobs/`, dan `src/utils/`.
- Mengganti `require` / `module.exports` ke standar ESM (`import` / `export`) dengan ekstensi `.js` eksplisit untuk Node.js 24+.
- Memisahkan akses data ke 11 repository domain (`src/storage/repositories/*`) dan memusatkan seluruh file JSON ke direktori `database/` dengan migrasi otomatis (`database/.migrated.json`).
- Memindahkan seluruh konfigurasi dari file kode sumber ke `.env` melalui parser bebas dependensi (`src/config/env.js`).

### Perbaikan Bug & Celah Keamanan
- **Anti Korupsi & Race Condition**: Mengganti `fs.writeFileSync` langsung menjadi `writeJsonAtomicSync` (temp file + rename) yang dibungkus antrean mutex `withFileLock` / `updateJsonLocked`.
- **Penghentian Self-Editing Source Code**: Menghapus pola lama penulisan ulang file sumber JS saat mengubah API Key DigitalOcean/Panel; kini disimpan aman di `database/do_keys.json` dan `database/panel_api.json`.
- **Proteksi Kebocoran Rahasia pada Backup**: Menambahkan `BACKUP_IGNORE_PATTERNS` pada `src/services/backup.js` agar `.env`, `database/panel_api.json`, `.git/`, dan arsip lama tidak pernah ikut terkirim dalam backup ZIP.
- **Force Join Fail-Closed**: Memastikan kegagalan API Telegram saat verifikasi channel tidak meloloskan user secara diam-diam.
- **Guard Otorisasi & Validasi Input**: Penerapan konsisten `requireOwner` pada seluruh aksi admin, `requirePrivateChat` pada checkout, validasi skema URL (`HTTP_URL_RE`) pada public tools, serta penanganan error eksplisit menggantikan blok `catch` senyap.
- **Perbaikan UI & Struk V16**: Penanganan panjang caption lipatan struk (1024 karakter), penyingkatan media `tg://photo` untuk Rich Message, deteksi Sandbox KiPay agar pembeli dialihkan ke manual jika key belum Production, serta fallback aman apabila fitur `sendRichMessage` atau `canvas` tidak tersedia.
