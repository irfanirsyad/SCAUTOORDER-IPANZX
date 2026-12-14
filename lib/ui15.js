'use strict';
// ═══════════════════════════════════════════════════════════════════════
//  UI15 — komponen tampilan Rich Message (HTML) + emoji premium.
//  Dipakai semua menu baru: judul, tabel, lipatan, sorotan, catatan kaki,
//  dan tombol kotak berwarna dengan ikon emoji premium.
// ═══════════════════════════════════════════════════════════════════════

// ID emoji premium (sudah dipakai & terbukti tampil di bot ini).
const CE_ID = Object.freeze({
  done: '5212932275376759608', error: '6185984556831611086', warning: '5447644880824181073',
  waktu: '6093456762113888541', password: '5879895758202735862', pin: '5397782960512444700',
  building: '5208573502046610594', card: '6028206863038811654', plus: '5199663364757796538',
  diamond: '5427168083074628963', crown: '5769547529993588669', star: '5438496463044752972',
  fire: '5424972470023104089', lightning: '6030821243991626781', grafik: '5364265190353286344',
  catatan: '5258500400918587241', gear: '4904936030232117798', anno1: '6206385483983883712',
  chat: '5443038326535759644', product: '5373261557700509032', shield: '6028551194861899805',
  ram: '5778505852520501441', hello: '5213124260414889588', url: '5888584382553265934',
  download: '6339081565200452504', refresh: '5127377673596700174', calendar: '5413879192267805083',
  duitkarung: '6089104607328342288', check: '6269285159774720688', persen: '5229064374403998351',
  Qris: '6156788335521040752', online: '6329941823254955742', offline: '6312187137122900065',
  loading: '5213452215527677338', back: '5875082500023258804', verified: '6298432564487001027',
  freeze: '5449449325434266744', dilarang: '5240241223632954241', globe: '5447410659077661506',
  telegram: '5330237710655306682', light: '5456140674028019486', panel: '5260553279321944543',
  sparkle: '5990073381720953601', bel: '5458603043203327669',
});
const CE_FB = Object.freeze({
  done: '✅', error: '❌', warning: '⚠️', waktu: '🕐', password: '🔐', pin: '📌', building: '📦',
  card: '🧾', plus: '➕', diamond: '💎', crown: '👑', star: '⭐', fire: '🔥', lightning: '⚡',
  grafik: '📈', catatan: '📝', gear: '⚙️', anno1: '📢', chat: '💬', product: '📱', shield: '🛡️',
  ram: '💾', hello: '👋', url: '🔗', download: '⬇️', refresh: '🔄', calendar: '🗓️',
  duitkarung: '💰', check: '✔️', persen: '%', Qris: '🔳', online: '🟢', offline: '🔴',
  loading: '⏳', back: '⬅️', verified: '✅', freeze: '🧊', dilarang: '🚫', globe: '🌐',
  telegram: '✈️', light: '💡', panel: '💻', sparkle: '✨', bel: '🔔',
});

// emoji premium di dalam teks HTML
function ce(name) {
  const fb = CE_FB[name] || '⭐';
  const id = CE_ID[name];
  return id ? `<tg-emoji emoji-id="${id}">${fb}</tg-emoji>` : fb;
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const escAttr = (s) => esc(s).replace(/'/g, '&apos;');

// huruf tebal unicode (sans) supaya judul/tombol selalu tebal
function mb(str) {
  return Array.from(String(str ?? '')).map((ch) => {
    const c = ch.codePointAt(0);
    if (c >= 65 && c <= 90) return String.fromCodePoint(0x1D5D4 + c - 65);
    if (c >= 97 && c <= 122) return String.fromCodePoint(0x1D5EE + c - 97);
    if (c >= 48 && c <= 57) return String.fromCodePoint(0x1D7EC + c - 48);
    return ch;
  }).join('');
}

// ── komponen Rich HTML ──
const rmJudul = (iconHtml, title) => `<h2>${iconHtml} ${title}</h2>`;
function rmTabel(rows) {
  const body = (rows || []).filter((r) => Array.isArray(r) && r.length >= 2).map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('');
  return `<table bordered striped compact>${body}</table>`;
}
const rmLipat = (ringkasan, isi) => `<details><summary>${ringkasan}</summary>${String(isi || '').replace(/\n/g, '<br/>')}</details>`;
const rmPeriksa = (items) => `<ul>${(items || []).map((it) => `<li><input type="checkbox"${it.ok ? ' checked' : ''}>${it.teks}</li>`).join('')}</ul>`;
const rmSorot = (html) => `<blockquote><mark>${String(html || '').replace(/\n/g, '<br/>')}</mark></blockquote>`;
const rmCatatan = (teks) => `<footer>${teks}</footer>`;

// ── tombol kotak berwarna + ikon emoji premium ──
// style: primary (ungu/biru) | success (hijau) | danger (merah)
function btn(text, data, style, icon) {
  const b = { text: mb(text), callback_data: data };
  if (style) b.style = style;
  if (icon && CE_ID[icon]) b.icon_custom_emoji_id = CE_ID[icon];
  return b;
}
function urlBtn(text, url, style, icon) {
  const b = { text: mb(text), url };
  if (style) b.style = style;
  if (icon && CE_ID[icon]) b.icon_custom_emoji_id = CE_ID[icon];
  return b;
}
const btnHome = () => btn('Menu Utama', 'back_home', 'primary', 'back');
const btnBack = (data, text = 'Kembali') => btn(text, data, 'primary', 'back');

module.exports = { CE_ID, CE_FB, ce, esc, escAttr, mb, rmJudul, rmTabel, rmLipat, rmPeriksa, rmSorot, rmCatatan, btn, urlBtn, btnHome, btnBack };
