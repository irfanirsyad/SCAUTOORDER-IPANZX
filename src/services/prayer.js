// Jadwal sholat Jakarta (WIB) dihitung LOKAL (tanpa API / internet), parameter Kemenag RI:
// Subuh -20°, Isya -18°, Ashar mazhab Syafi'i, + ihtiyath (pembulatan ke atas).
// Bisa disetel lewat globalThis.adzanConfig.

const D2R = Math.PI / 180;
const sin = (d) => Math.sin(d * D2R);
const cos = (d) => Math.cos(d * D2R);
const tan = (d) => Math.tan(d * D2R);
const asin = (x) => Math.asin(x) / D2R;
const acos = (x) => Math.acos(x) / D2R;
const atan2 = (y, x) => Math.atan2(y, x) / D2R;
const acot = (x) => Math.atan(1 / x) / D2R;
const fix = (a, b) => {
  let v = a - b * Math.floor(a / b);
  return v < 0 ? v + b : v;
};
const fixAngle = (a) => fix(a, 360);
const fixHour = (a) => fix(a, 24);

export const DEFAULT = {
  lat: -6.2088, // Jakarta
  lng: 106.8456,
  tz: 7, // WIB = UTC+7
  fajrAngle: 20,
  ishaAngle: 18,
  asrFactor: 1, // 1 = Syafi'i (Kemenag), 2 = Hanafi
  ihtiyathMin: 2, // tambahan menit pengaman (Kemenag = 2)
  // koreksi manual per waktu (menit), mis. { dzuhur: 1 }
  adjust: { subuh: 0, terbit: 0, dzuhur: 0, ashar: 0, maghrib: 0, isya: 0 },
};

/**
 * Return merged adzan calculation configuration.
 */
export const cfg = () => {
  const custom = globalThis.adzanConfig || {};
  return {
    ...DEFAULT,
    ...custom,
    adjust: { ...DEFAULT.adjust, ...(custom.adjust || {}) },
  };
};

function julian(y, m, d) {
  let yy = y;
  let mm = m;
  if (mm <= 2) {
    yy -= 1;
    mm += 12;
  }
  const A = Math.floor(yy / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (yy + 4716)) + Math.floor(30.6001 * (mm + 1)) + d + B - 1524.5;
}

function sunPos(jd) {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * sin(g) + 0.02 * sin(2 * g));
  const e = 23.439 - 0.00000036 * D;
  const RA = fixHour(atan2(cos(e) * sin(L), cos(L)) / 15);
  return { decl: asin(sin(e) * sin(L)), eqt: q / 15 - RA };
}

/**
 * Compute prayer times (minutes since 00:00 local WIB) for date y-m-d.
 */
export function compute(y, m, d, c = cfg()) {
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

  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, sunset: 18, isha: 18 };
  for (let i = 0; i < 2; i += 1) {
    t = {
      fajr: angleTime(c.fajrAngle, t.fajr / 24, true),
      sunrise: angleTime(0.833, t.sunrise / 24, true),
      dhuhr: midDay(t.dhuhr / 24),
      asr: asrTime(t.asr / 24),
      sunset: angleTime(0.833, t.sunset / 24, false),
      isha: angleTime(c.ishaAngle, t.isha / 24, false),
    };
  }

  const off = c.tz - c.lng / 15;
  const out = {};
  const map = {
    subuh: 'fajr',
    terbit: 'sunrise',
    dzuhur: 'dhuhr',
    ashar: 'asr',
    maghrib: 'sunset',
    isya: 'isha',
  };

  for (const [k, src] of Object.entries(map)) {
    const hours = t[src] + off;
    const ih = k === 'terbit' ? -c.ihtiyathMin : c.ihtiyathMin;
    const minutes = Math.ceil(hours * 60 - 1e-9) + ih + (c.adjust[k] || 0);
    out[k] = fix(minutes, 1440);
  }
  return out;
}

// ── Utilitas WIB ──
const WIB_MS = 7 * 3600 * 1000;

export function wibParts(ms) {
  const d = new Date((ms == null ? Date.now() : ms) + WIB_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    dow: d.getUTCDay(),
    min: d.getUTCHours() * 60 + d.getUTCMinutes(),
    sec: d.getUTCSeconds(),
  };
}

export const pad = (n) => String(n).padStart(2, '0');
export const hhmm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
export const dateKey = (p) => `${p.y}-${pad(p.m)}-${pad(p.d)}`;

export const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const BULAN = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];
export const BULAN3 = ['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'];

export const ORDER = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];

/**
 * Prayer schedule for a given timestamp in WIB (defaults to now).
 * @param {number} [ms]
 */
export function timesFor(ms) {
  const p = wibParts(ms);
  return { parts: p, key: dateKey(p), times: compute(p.y, p.m, p.d, cfg()) };
}

/**
 * Determine the next upcoming prayer from `ms` (wrapping to tomorrow's Subuh if past Isya).
 * @param {number} [ms]
 */
export function nextPrayer(ms) {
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

/**
 * Format remaining minutes as human-readable Indonesian duration, e.g. "3 jam 23 menit lagi".
 * @param {number} totalMin
 */
export function humanLeft(totalMin) {
  const t = Math.max(0, Math.round(totalMin));
  const h = Math.floor(t / 60);
  const m = t % 60;
  if (h && m) return `${h} jam ${m} menit lagi`;
  if (h) return `${h} jam lagi`;
  return `${m} menit lagi`;
}

export default {
  timesFor,
  nextPrayer,
  humanLeft,
  wibParts,
  hhmm,
  dateKey,
  pad,
  HARI,
  BULAN,
  BULAN3,
  ORDER,
  compute,
  cfg,
};
