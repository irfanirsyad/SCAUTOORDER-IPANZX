'use strict';
// Helper pembayaran. QRIS otomatis (KiPay) ada di lib/kipay.js, QRIS manual di assets/.
function toRupiah(n) {
  const v = Math.round(Number(n) || 0);
  return 'Rp ' + v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
module.exports = { toRupiah };
