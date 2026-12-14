AUTO ORDER RARA V16
Jalankan: npm install && npm start
Syarat: token bot (BOT_TOKEN / config.botToken) harus terdaftar di database lisensi Rara. Tidak ada password.

SEMUA PENGATURAN ADA DI config.js
- license   : link daftar lisensi token
- kipay     : apikey QRIS otomatis (KiPay)
- apikeys   : gemini, ralzz
- ownerIds  : semua owner penerima struk
- assets    : foto /start, album slide, hiasan struk (folder assets/foto/)
- terms     : isi ketentuan pembeli per produk

ALUR BELI
pilih produk -> pilih harga -> KETENTUAN PEMBELI (No. Reff, sekali kirim, dll) -> pilih QRIS Manual / QRIS Otomatis -> bayar -> STRUK.

STRUK TRANSAKSI
Kartu foto + tabel emoji premium, dikirim otomatis ke pembeli, semua owner, dan channel testimoni.
Tombol Bagikan; owner punya tombol Repost ke Channel. Tes: /testnotif

PAYMENT OTOMATIS (KiPay)
Tes: /tesqris (owner). Apikey sandbox: /simqris TRX_ID untuk simulasi bayar.
Wajib pakai apikey project PRODUCTION agar pembayaran nyata terdeteksi.


PERUBAHAN V16 (perbaikan)
- /start: foto jadi ALBUM SLIDE 2 foto (geser kiri/kanan) di paling atas. Foto: assets/foto/start-1-graffiti.jpg & start-2-rara.jpg (config.assets.album).
- Struk transaksi berhasil: masuk ke OWNER saja, foto struk + detail = 1 pesan. Tombol: Broadcast (semua user yang pernah start, ada konfirmasi) | Repost Channel | Bagikan (kirim ke kontak sendiri).
  Pembeli tetap dapat salinan struk; matikan dengan config.strukKePembeli = false.
- QRIS manual / otomatis: foto QR + teks tagihan = 1 caption (1 pesan).
- Notif start: detail berupa tabel + emoji premium.
- Setting Owner > Kelola Layanan: tambah / hapus Produk Custom, Role Layanan, Script, Apps, Nomor.
- Foto + caption yang tidak boleh dipecah memakai opsi keep_caption: true (lihat lib/richButtons.js).
- Struk: foto + TABEL detail (emoji premium tiap baris) dalam 1 Rich Message; cadangan foto + caption.
- Struk mode "lipat" (config.strukMode): foto + teks atas, garis, lipatan "STRUK DETAILS (tap)" tabel emoji premium. Teks bawah struk juga beremoji premium.
- Link lisensi terkunci: lib/license.lock.json (bertanda tangan). config.license.listUrl dihapus. Diubah tanpa tanda tangan sah = script menolak jalan.
  Ganti link hanya lewat OWNER_license_tool (wajib password, JANGAN ikut dikirim ke pembeli).

PERUBAHAN FIX 11
- Foto di Rich Message: <img src="tg://photo?id=..."> sekarang otomatis dipendekkan jadi id pendek + array rich_message.media
  (lib/imgHost.js > fixRichMedia, dipasang di callApi lib/richButtons.js). Ini penyebab RICH_MESSAGE_PHOTO_URL_INVALID dulu
  (file_id Telegram > 64 karakter) -> slide album /start & foto di notif start sekarang bisa ditanam di 1 Rich Message.
- Struk: jalur utama = 1 pesan Rich HTML (foto + teks atas + garis + lipatan), emoji premium di teks atas DAN di dalam lipatan.
  Perbaikan: node emoji premium di "blocks" memakai custom_emoji_id + alternative_text (dulu salah nama -> selalu jatuh ke emoji biasa).
- Notif start: Rich Message tabel + emoji premium (1 pesan). Cadangan: kartu foto + tabel rich. Terakhir baru foto + caption.
- /start: foto = <tg-slideshow> album (geser kiri/kanan) di dalam Rich Message. Tambah foto di config.assets.album.
- QRIS otomatis: kartu QR baru (putih bersih, QR digambar dari matriks modul, quiet zone 4 modul, nominal persis).
  Kalau API key KiPay masih SANDBOX, pembeli biasa TIDAK dikasih QR (dialihkan ke QRIS manual) + owner dapat notif error.
  QRIS sandbox = merchant "TESTING PEMBAYARAN" -> di e-wallet selalu "Transaksi gagal". Pakai apikey project PRODUCTION.

FIX 11b
- Foto struk: kartu memenuhi seluruh foto (tanpa tepi putih/ungu, tanpa sudut bulat).
- Teks sebelum lipatan: hanya judul "STRUK TRANSAKSI"; rincian ada di foto + di dalam lipatan "STRUK DETAILS".

FIX 11c
- Struk untuk owner: tombol hanya "Share ke semua user" (= Broadcast, tetap ada konfirmasi). Tombol Repost Channel & Bagikan dihapus di pesan owner.
- Struk untuk owner dikirim sebagai foto biasa (bukan blok di Rich Message) supaya bisa langsung di-share ke Story / di-forward.
- Foto struk: gambar bawah full lebar & mentok bawah (tidak ada putih di samping / bawah).

FIX 11d
- Struk (mode lipat): SATU pesan = foto struk + lipatan (caption blockquote expandable) beremoji premium. Judul "STRUK TRANSAKSI" dihapus,
  langsung lipatan. Lebar teks = lebar foto (karena caption). Batas 1024 karakter: baris detail produk dibuang dulu bila kepanjangan.
- Owner: tombol "Broadcast" dikirim sebagai pesan TERPISAH setelah foto. Channel/user: tombol menempel di pesan foto.

FIX 11e
- Setting Owner: hanya Broadcast, Kelola Layanan, List VPS Orders, Manual Pay, Setting Bot, Backup DB. Semua Add/Delete pindah ke Kelola Layanan:
  Script, Produk, API Panel, API DO, Nomor WhatsApp, Nomor Telegram (+ App, Produk Custom, Role Layanan, Stok Nomor tetap ada).
  Layar hapus baru (Delete Produk / API Panel / API DO) selalu minta konfirmasi dulu.
- Caption struk: satu lipatan berjudul "STRUK TRANSAKSI SELESAI" (judul ikut terlipat), lebar = lebar foto.
