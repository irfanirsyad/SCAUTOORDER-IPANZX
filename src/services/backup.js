import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import { ROOT_DIR } from '../storage/paths.js';
import config from '../config/index.js';

/**
 * Strict ignore patterns for source-code backup archives so secrets, dependencies,
 * git history, temporary files, and previous archives are never included.
 */
export const BACKUP_IGNORE_PATTERNS = Object.freeze([
  '.env',
  '.env.*',
  '**/.env',
  '**/.env.*',
  'node_modules/**',
  '.git/**',
  'session.json',
  'backups/**',
  '*.zip',
  '**/*.zip',
  '*.tmp',
  '**/*.tmp',
  'database/panel_api.json',
  'database/config_overrides.json',
  'database/*.tmp',
  'database/**/*.tmp',
]);

function cleanupTempFile(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn('[BACKUP] Gagal hapus file sementara:', err?.message || err);
  }
}

/**
 * Create a ZIP backup of the project (excluding secrets & artifacts) and send it via Telegram.
 * @param {import('telegraf').Telegraf} bot
 * @param {number | string} [targetChatId=config.ownerId]
 * @param {{ ctx?: import('telegraf').Context | null, isAuto?: boolean } | boolean} [options={}]
 * @returns {Promise<boolean>}
 */
export async function createAndSendFullBackup(bot, targetChatId = config.ownerId, options = {}) {
  const opts = typeof options === 'boolean' ? { isAuto: options } : options || {};
  const { ctx = null, isAuto = false } = opts;
  const chatId = targetChatId ?? config.ownerId;

  if (!bot?.telegram?.sendDocument) {
    throw new Error('Bot instance tidak valid untuk mengirim backup.');
  }
  if (!chatId) {
    throw new Error('Target chat ID backup kosong.');
  }

  const timestamp = new Date()
    .toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
    .replace(/[\/\\:*?"<>|]/g, '-')
    .replace(/, /g, '_');

  const safeBotName = String(config.botName || 'Bot').replace(/[\\/:*?"<>|]/g, '_');
  const backupName = `${safeBotName}_${timestamp}.zip`;
  const backupPath = path.join(ROOT_DIR, backupName);
  const output = fs.createWriteStream(backupPath);
  const archive = archiver('zip', { zlib: { level: 9 } });

  console.log('[BACKUP] Memulai proses zip full SC...');

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanupTempFile(backupPath);
      reject(err);
    };

    output.on('close', async () => {
      if (settled) return;
      console.log(`[BACKUP] Selesai. Size: ${(archive.pointer() / 1024 / 1024).toFixed(2)} MB`);

      try {
        const caption = isAuto
          ? `♻️ <b>AUTO BACKUP SC</b>\n📅 ${timestamp}`
          : `📦 <b>BACKUP SOURCE CODE</b>\n📅 ${timestamp}`;

        await bot.telegram.sendDocument(
          chatId,
          { source: backupPath, filename: backupName },
          { caption, parse_mode: 'HTML' }
        );

        cleanupTempFile(backupPath);
        if (ctx && typeof ctx.reply === 'function') {
          await ctx.reply('✅ <b>Backup SC Terkirim ke Owner!</b>', { parse_mode: 'HTML' }).catch(() => {});
        }
        settled = true;
        resolve(true);
      } catch (err) {
        console.error('[BACKUP FAIL]', err);
        if (ctx && typeof ctx.reply === 'function') {
          await ctx.reply('❌ Gagal kirim backup.').catch(() => {});
        }
        fail(err);
      }
    });

    output.on('error', fail);
    archive.on('error', fail);
    archive.pipe(output);

    archive.glob('**/*', {
      cwd: ROOT_DIR,
      ignore: [...BACKUP_IGNORE_PATTERNS],
    });

    archive.finalize();
  });
}

export default {
  BACKUP_IGNORE_PATTERNS,
  createAndSendFullBackup,
};
