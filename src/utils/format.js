/**
 * Format angka menjadi Rupiah Indonesia (`Rp 10.000`).
 */
export function toRupiah(n) {
  const v = Math.round(Number(n) || 0);
  return 'Rp ' + v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Escape karakter HTML untuk Telegram parse_mode `HTML`.
 */
export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Samarkan nomor telepon di channel publik, misalnya `+62812****7890`.
 */
export function maskNumber(num) {
  const t = String(num ?? '');
  return t.length > 8 ? `${t.slice(0, 6)}****${t.slice(-4)}` : t;
}

/**
 * Format durasi milidetik menjadi teks uptime Indonesia.
 */
export function formatUptime(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} hari`);
  if (hours > 0) parts.push(`${hours} jam`);
  if (minutes > 0) parts.push(`${minutes} menit`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} detik`);
  return parts.join(' ');
}

/**
 * Format tanggal/timestamp ke zona waktu Jakarta (WIB).
 */
export function formatDateWib(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date ?? Date.now());
  if (Number.isNaN(d.getTime())) return '-';
  return (
    d
      .toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
      .replace(/\./g, ':') + ' WIB'
  );
}
