'use strict';
// Emoji premium untuk teks Rich HTML. pe("✅") -> <tg-emoji emoji-id="...">✅</tg-emoji>
// Sumber ID: premium_emoji.json (map emoji -> id). Kalau emoji belum ada di map, dikembalikan apa adanya.
const fs = require('fs');
const path = require('path');

let MAP = null;
function load() {
  if (MAP) return MAP;
  try { MAP = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'premium_emoji.json'), 'utf8')).map || {}; } catch (_) { MAP = {}; }
  return MAP;
}
const strip = (e) => String(e).replace(/\uFE0F/g, '');
function pe(emoji) {
  const m = load();
  const id = m[emoji] || m[strip(emoji)];
  return id ? `<tg-emoji emoji-id="${id}">${emoji}</tg-emoji>` : emoji;
}
module.exports = { pe };
