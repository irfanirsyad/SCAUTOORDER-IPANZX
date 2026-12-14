import axios from 'axios';
import config from '../config/index.js';
import { premiumUsers, userLimits } from '../core/state.js';
import { isOwner } from '../core/auth.js';

function getGeminiApiKey() {
  return String(config.GEMINI_API_KEY || config.apikeys?.gemini || '').trim();
}

function getDefaultUserLimit() {
  const n = Number(config.USER_LIMIT);
  return Number.isFinite(n) && n >= 0 ? n : 3;
}

function isPremiumOrOwner(userId) {
  if (userId === undefined || userId === null || userId === '') return false;
  return isOwner(userId) || premiumUsers.has(userId) || premiumUsers.has(String(userId));
}

/**
 * Determine syntax highlighting language / archive marker from filename.
 * @param {string} name
 */
export function getFileExtension(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (['js'].includes(ext)) return 'javascript';
  if (['py'].includes(ext)) return 'python';
  if (['html', 'htm'].includes(ext)) return 'html';
  if (['css'].includes(ext)) return 'css';
  if (['json'].includes(ext)) return 'json';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'archive';
  return 'text';
}

/**
 * Download a file from Telegram by fileId.
 * Supports both `downloadFile(botOrTelegram, fileId)` and `downloadFile(fileId, botOrTelegram)`.
 */
export async function downloadFile(botOrFileId, fileIdOrBot) {
  let tg;
  let fileId;
  if (typeof botOrFileId === 'string') {
    fileId = botOrFileId;
    tg = fileIdOrBot?.telegram || fileIdOrBot;
  } else {
    tg = botOrFileId?.telegram || botOrFileId;
    fileId = fileIdOrBot;
  }

  if (!tg || typeof tg.getFileLink !== 'function') {
    throw new Error('Gagal download file: Telegram instance tidak valid.');
  }

  try {
    const fileLink = await tg.getFileLink(fileId);
    const res = await axios.get(String(fileLink), {
      responseType: 'arraybuffer',
      timeout: 30000,
    });
    return res.data;
  } catch (err) {
    throw new Error(`Gagal download file: ${err.message}`);
  }
}

/**
 * Decode a downloaded file buffer to UTF-8 text.
 * @param {Buffer | ArrayBuffer | Uint8Array} buffer
 */
export function getFileContent(buffer) {
  try {
    return Buffer.from(buffer).toString('utf8');
  } catch (err) {
    throw new Error(`Gagal membaca file: ${err.message}`);
  }
}

/**
 * Analyze code errors via Gemini 2.0 Flash.
 * @param {string} codeContent
 * @param {string} fileName
 */
export async function analyzeCodeError(codeContent, fileName) {
  try {
    if (getFileExtension(fileName) === 'archive') {
      return '❌ <b>File adalah arsip (zip/rar), bukan file kode.</b>\nSilakan ekstrak dulu dan kirim file kode individual (js, py, html, css, json).';
    }

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY belum dikonfigurasi.');
    }

    const res = await axios.post(
      `https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        contents: [
          {
            parts: [
              {
                text: `Deteksi error pada file bernama ${fileName}. Berikan hasilnya dalam format:

\`\`\`${getFileExtension(fileName)}
(kode atau analisis singkat di sini)
\`\`\`

JANGAN beri penjelasan panjang. Singkat & jelas saja.

Isi file:
${codeContent}
`,
              },
            ],
          },
        ],
      },
      { timeout: 60000 }
    );

    const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new Error('Respons Gemini kosong.');
    }
    return text;
  } catch (err) {
    throw new Error(`Gemini error: ${err.message}`);
  }
}

/**
 * Fix code errors via Gemini 2.0 Flash and return the corrected code.
 * @param {string} codeContent
 * @param {string} fileName
 */
export async function fixCodeError(codeContent, fileName) {
  try {
    if (getFileExtension(fileName) === 'archive') {
      throw new Error('File adalah arsip (zip/rar), bukan file kode. Silakan ekstrak dulu.');
    }

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY belum dikonfigurasi.');
    }

    const res = await axios.post(
      `https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        contents: [
          {
            parts: [
              {
                text: `Perbaiki error dalam file ${fileName} dan kirimkan hanya kode final:\n\n${codeContent}`,
              },
            ],
          },
        ],
      },
      { timeout: 60000 }
    );

    const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new Error('Respons Gemini kosong.');
    }
    return text;
  } catch (err) {
    throw new Error(`Gemini error: ${err.message}`);
  }
}

export const analyzeErrorWithGemini = analyzeCodeError;
export const fixErrorWithGemini = fixCodeError;

/**
 * Decrement and return remaining limit for `userId` (`999` for owner/premium, `< 0` when exhausted).
 * @param {number | string} userId
 */
export function updateUserLimit(userId) {
  if (isPremiumOrOwner(userId)) return 999;
  const key = String(userId);
  const current = userLimits.has(key) ? Number(userLimits.get(key)) : getDefaultUserLimit();
  if (current <= 0) {
    userLimits.set(key, 0);
    return -1;
  }
  const sisa = current - 1;
  userLimits.set(key, sisa);
  return sisa;
}

/**
 * Get remaining limit display value (`"Unlimited"` or number) for `userId`.
 * @param {number | string} userId
 */
export function getUserLimit(userId) {
  if (isPremiumOrOwner(userId)) return 'Unlimited';
  const key = String(userId);
  return userLimits.has(key) ? userLimits.get(key) : getDefaultUserLimit();
}

/**
 * Check and consume one rate-limit unit for `/checkerror` or `/fixerror`.
 * @param {number | string} userId
 * @returns {{ allowed: boolean, remaining: number, unlimited: boolean, limitText: string }}
 */
export function checkRateLimit(userId) {
  if (isPremiumOrOwner(userId)) {
    return { allowed: true, remaining: 999, unlimited: true, limitText: 'Unlimited' };
  }
  const remaining = updateUserLimit(userId);
  if (remaining < 0) {
    return { allowed: false, remaining: 0, unlimited: false, limitText: '0' };
  }
  return {
    allowed: true,
    remaining,
    unlimited: false,
    limitText: String(remaining),
  };
}

export default {
  getFileExtension,
  downloadFile,
  getFileContent,
  analyzeCodeError,
  fixCodeError,
  analyzeErrorWithGemini,
  fixErrorWithGemini,
  updateUserLimit,
  getUserLimit,
  checkRateLimit,
};
