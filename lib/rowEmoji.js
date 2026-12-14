'use strict';
// Emoji imut otomatis di depan label tiap baris tabel (Rich Message / caption).
const MAP = [
  [/pembeli|nama user|^nama$|^user$/i, "👤"], [/produk|item|paket|layanan/i, "🛍️"], [/harga|total|nominal|amount/i, "💰"],
  [/waktu|tanggal|jam/i, "⏰"], [/status/i, "✅"], [/id transaksi|no\.? ?trx|trx|no\.? order|order id/i, "🧾"],
  [/metode|payment|bayar/i, "💳"], [/user id|^id|id produk/i, "🆔"], [/username/i, "🔖"], [/bahasa/i, "🌐"],
  [/premium/i, "👑"], [/pertama/i, "🌸"], [/terakhir/i, "🕒"], [/stok|jumlah|qty/i, "📦"], [/deskripsi|catatan|keterangan/i, "📝"],
  [/jenis|kategori|tipe/i, "🏷️"], [/member/i, "💗"], [/nomor|number/i, "📱"], [/panel/i, "💻"], [/alasan|error/i, "🚨"],
];
const DEFAULT = "🌸";
function em(label) {
  const t = String(label || "");
  for (const [re, e] of MAP) if (re.test(t)) return e;
  return DEFAULT;
}
module.exports = { em, TITLE: "🎀" };
