'use strict';
// Jadwal sholat Jakarta (WIB) dihitung LOKAL (tanpa API / internet), parameter Kemenag RI:
// Subuh -20°, Isya -18°, Ashar mazhab Syafi'i, + ihtiyath (pembulatan ke atas).
// Bisa disetel di settings.js lewat global.adzanConfig.

const D2R = Math.PI / 180;
const sin = (d) => Math.sin(d * D2R);
const cos = (d) => Math.cos(d * D2R);
const tan = (d) => Math.tan(d * D2R);
const asin = (x) => Math.asin(x) / D2R;
const acos = (x) => Math.acos(x) / D2R;
const atan2 = (y, x) => Math.atan2(y, x) / D2R;
const acot = (x) => Math.atan(1 / x) / D2R;
const fix = (a, b) => { a -= b * Math.floor(a / b); return a < 0 ? a + b : a; };
const fixAngle = (a) => fix(a, 360);
const fixHour = (a) => fix(a, 24);

const DEFAULT = {
  lat: -6.2088,          // Jakarta
  lng: 106.8456,
  tz: 7,                 // WIB = UTC+7
  fajrAngle: 20,
  ishaAngle: 18,
  asrFactor: 1,          // 1 = Syafi'i (Kemenag), 2 = Hanafi
  ihtiyathMin: 2,        // tambahan menit pengaman (Kemenag = 2)
  // koreksi manual per waktu (menit), mis. { dzuhur: 1 }
  adjust: { subuh: 0, terbit: 0, dzuhur: 0, ashar: 0, maghrib: 0, isya: 0 },
};
const cfg = () => ({ ...DEFAULT, ...(global.adzanConfig || {}), adjust: { ...DEFAULT.adjust, ...((global.adzanConfig || {}).adjust || {}) } });

function julian(y, m, d) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
}

function sunPos(jd) {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * sin(g) + 0.020 * sin(2 * g));
  const e = 23.439 - 0.00000036 * D;
  const RA = fixHour(atan2(cos(e) * sin(L), cos(L)) / 15);
  return { decl: asin(sin(e) * sin(L)), eqt: q / 15 - RA };
}

// Hitung waktu (jam desimal, waktu lokal) untuk tanggal y-m-d
function compute(y, m, d, c) {
  const jd = julian(y, m, d) - c.lng / (15 * 24);
  const midDay = (t) => fixHour(12 - sunPos(jd + t).eqt);
  const angleTime = (angle, t, ccw) => {
    const decl = sunPos(jd + t).decl;
    const v = (-sin(angle) - sin(decl) * sin(c.lat)) / (cos(decl) * cos(c.lat));
    const T = acos(Math.max(-1, Math.min(1, v))) / 15;
    return midDay(t) + (ccw ? -T : T);
  };
  const asrTime = (t) => {
    const decl = sunPos(jd + t).decl;
    const angle = -acot(c.asrFactor + tan(Math.abs(c.lat - decl)));
    return angleTime(angle, t, false);
  };
  // iterasi 1x supaya porsi hari akurat
  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, sunset: 18, isha: 18 };
  for (let i = 0; i < 2; i++) {
    t = {
      fajr: angleTime(c.fajrAngle, t.fajr / 24, true),
      sunrise: angleTime(0.833, t.sunrise / 24, true),
      dhuhr: midDay(t.dhuhr / 24),
      asr: asrTime(t.asr / 24),
      sunset: angleTime(0.833, t.sunset / 24, false),
      isha: angleTime(c.ishaAngle, t.isha / 24, false),
    };
  }
  const off = c.tz - c.lng / 15; // geser ke zona waktu
  const out = {};
  const map = { subuh: 'fajr', terbit: 'sunrise', dzuhur: 'dhuhr', ashar: 'asr', maghrib: 'sunset', isya: 'isha' };
  for (const [k, src] of Object.entries(map)) {
    const hours = t[src] + off;
    // Terbit: dikurangi ihtiyath (lebih awal). Lainnya: ditambah.
    const ih = k === 'terbit' ? -c.ihtiyathMin : c.ihtiyathMin;
    let minutes = Math.ceil(hours * 60 - 1e-9) + ih + (c.adjust[k] || 0);
    // pembulatan ke atas dilakukan sebelum ihtiyath, supaya hasil sama dengan jadwal Kemenag
    out[k] = fix(minutes, 1440);
  }
  return out; // menit sejak 00:00 WIB
}

// ── Utilitas WIB ──
const WIB_MS = 7 * 3600 * 1000;
function wibParts(ms) {
  const d = new Date((ms == null ? Date.now() : ms) + WIB_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), sec: d.getUTCSeconds() };
}
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const dateKey = (p) => `${p.y}-${pad(p.m)}-${pad(p.d)}`;

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BULAN3 = ['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'];

const ORDER = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];

// Jadwal untuk tanggal WIB tertentu (default hari ini)
function timesFor(ms) {
  const p = wibParts(ms);
  return { parts: p, key: dateKey(p), times: compute(p.y, p.m, p.d, cfg()) };
}

// Waktu sholat berikutnya dari sekarang (bisa Subuh besok)
function nextPrayer(ms) {
  const now = ms == null ? Date.now() : ms;
  const today = timesFor(now);
  for (const k of ORDER) {
    if (today.times[k] * 60 > today.parts.min * 60 + today.parts.sec) {
      return { key: k, min: today.times[k], inMin: today.times[k] - today.parts.min, tomorrow: false };
    }
  }
  const tm = timesFor(now + 24 * 3600 * 1000);
  return { key: 'subuh', min: tm.times.subuh, inMin: 1440 - today.parts.min + tm.times.subuh, tomorrow: true };
}

// "3 jam 23 menit lagi"
function humanLeft(totalMin) {
  const t = Math.max(0, Math.round(totalMin));
  const h = Math.floor(t / 60), m = t % 60;
  if (h && m) return `${h} jam ${m} menit lagi`;
  if (h) return `${h} jam lagi`;
  return `${m} menit lagi`;
}

module.exports = { timesFor, nextPrayer, humanLeft, wibParts, hhmm, dateKey, pad, HARI, BULAN, BULAN3, ORDER, compute, cfg };
