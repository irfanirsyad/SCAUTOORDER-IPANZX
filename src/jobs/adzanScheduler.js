import fs from 'node:fs';
import path from 'node:path';
import * as prayer from '../services/prayer.js';
import * as adzanCard from '../ui/adzanCard.js';
import * as settingsRepo from '../storage/repositories/settingsRepo.js';
import { loadUsers } from '../storage/repositories/usersRepo.js';
import { ASSETS_DIR } from '../storage/paths.js';
import config from '../config/index.js';

const PRAYER_NAMES = Object.freeze({
  subuh: 'Subuh',
  dzuhur: 'Dzuhur',
  ashar: 'Ashar',
  maghrib: 'Maghrib',
  isya: 'Isya',
});

const fired = new Set();
let intervalHandle = null;
let isTickRunning = false;
let cachedImgHost = undefined;

async function getImgHost() {
  if (cachedImgHost !== undefined) return cachedImgHost;
  try {
    const mod = await import('../ui/imgHost.js');
    cachedImgHost = mod?.default && typeof mod.default.hostFile === 'function' ? mod.default : mod;
    return cachedImgHost;
  } catch {
    cachedImgHost = null;
    return null;
  }
}

function escapeHtml(v) {
  return String(v ?? '-')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatAdzanFallbackCard(title, rows) {
  const lines = rows.map(([a, b]) => `<b>${escapeHtml(a)}</b>\n${escapeHtml(b)}`).join('\n\n');
  return `<blockquote><b>✦ ${escapeHtml(title)} ✦</b>\n\n${lines}</blockquote>`;
}

/**
 * Evaluate current WIB prayer times and broadcast adzan notifications if a prayer window hits.
 * @param {import('telegraf').Telegraf} bot
 */
export async function runAdzanCheck(bot) {
  if (!bot?.telegram || isTickRunning) return;
  if (config.adzan?.enabled === false || settingsRepo.get('adzanEnabled') === false) return;

  isTickRunning = true;
  try {
    const { parts, times, key } = prayer.timesFor();
    const now = parts.min;

    for (const [k, label] of Object.entries(PRAYER_NAMES)) {
      const fireKey = `${key}:${k}`;
      if (fired.has(fireKey)) continue;

      if (now >= times[k] && now - times[k] <= 1) {
        fired.add(fireKey);

        const timeLabel = `${prayer.hhmm(times[k])} WIB`;
        const card = formatAdzanFallbackCard(`🕌 WAKTU ADZAN ${label.toUpperCase()}`, [
          ['Waktu', timeLabel],
          ['Zona', 'Jakarta (WIB)'],
          ['Pengingat', 'Mari tunaikan salat tepat waktu'],
        ]);

        const photo = path.join(ASSETS_DIR, 'adzan', `${k}.jpg`);
        let adzanImg = null;
        if (fs.existsSync(photo)) {
          const imgHost = await getImgHost();
          if (imgHost && typeof imgHost.hostFile === 'function') {
            try {
              adzanImg = await imgHost.hostFile(photo);
            } catch {
              adzanImg = null;
            }
          }
        }

        const richAdzan =
          typeof adzanCard.buildAdzanHtml === 'function'
            ? adzanCard.buildAdzanHtml(k, prayer.hhmm(times[k]), adzanImg)
            : card;

        const audio = path.join(ASSETS_DIR, 'adzan.mp3');
        const hasPhoto = fs.existsSync(photo);
        const hasAudio = fs.existsSync(audio);
        const recipients = [...new Set((loadUsers() || []).map(String))];

        let photoId = null;
        let audioId = null;
        let sent = 0;

        for (const chatId of recipients) {
          try {
            let richOk = false;
            try {
              await bot.telegram.callApi('sendRichMessage', {
                chat_id: chatId,
                rich_message: { html: richAdzan },
              });
              richOk = true;
            } catch {
              // Fallback to photo/text below when sendRichMessage is rejected
            }

            if (!richOk) {
              if (hasPhoto) {
                const m = await bot.telegram.sendPhoto(chatId, photoId || { source: photo }, {
                  caption: card,
                  parse_mode: 'HTML',
                });
                if (!photoId) photoId = m?.photo?.[m.photo.length - 1]?.file_id || null;
              } else {
                await bot.telegram.sendMessage(chatId, card, { parse_mode: 'HTML' });
              }
            }

            if (hasAudio) {
              const m = await bot.telegram.sendAudio(chatId, audioId || { source: audio }, {
                title: 'Adzan',
                performer: 'Pengingat Waktu Sholat',
              });
              if (!audioId) audioId = m?.audio?.file_id || null;
            }
            sent += 1;
          } catch (err) {
            console.warn('[azan] kirim ke', chatId, 'gagal:', err.message);
          }
          await new Promise((r) => setTimeout(r, 60));
        }

        console.log(`[azan] ${label} terkirim ke ${sent}/${recipients.length} user`);
        if (!hasAudio) {
          console.warn('[azan] audio adzan.mp3 tidak ditemukan di arsip sumber; notif teks/foto tetap aktif');
        }
      }
    }

    if (fired.size > 30) {
      for (const x of [...fired]) {
        if (!x.startsWith(key)) fired.delete(x);
      }
    }
  } catch (e) {
    console.error('[azan]', e.message);
  } finally {
    isTickRunning = false;
  }
}

/**
 * Start the 15-second Jakarta WIB Adzan broadcast scheduler.
 * @param {import('telegraf').Telegraf} bot
 */
export function startAdzanScheduler(bot) {
  if (!bot?.telegram) {
    console.error('[azan] scheduler gagal: bot belum siap');
    return null;
  }

  stopAdzanScheduler();

  intervalHandle = setInterval(() => {
    runAdzanCheck(bot).catch((err) => {
      console.error('[azan]', err?.message || err);
    });
  }, 15000);
  intervalHandle.unref?.();

  console.log('[azan] scheduler WIB Jakarta aktif; target semua user yang pernah start');
  return intervalHandle;
}

/**
 * Stop the active Adzan broadcast scheduler if running.
 * @returns {boolean}
 */
export function stopAdzanScheduler() {
  if (!intervalHandle) return false;
  clearInterval(intervalHandle);
  intervalHandle = null;
  return true;
}

export default {
  startAdzanScheduler,
  stopAdzanScheduler,
  runAdzanCheck,
};
