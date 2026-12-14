import axios from 'axios';
import FormData from 'form-data';
import config from '../../config/index.js';
import { safeReply } from '../../core/bot.js';
import { escapeHtml } from '../../utils/format.js';
import {
  downloadFile,
  getFileContent,
  analyzeErrorWithGemini,
  fixErrorWithGemini,
  updateUserLimit,
  getUserLimit,
} from '../../services/gemini.js';

const HTTP_URL_RE = /^https?:\/\/\S+$/i;
const DEFAULT_AVATAR_URL = 'https://files.catbox.moe/nwvkbt.png';

function extractArgAfterCommand(text) {
  return String(text || '').trim().split(/\s+/).slice(1).join(' ').trim();
}

function extractFirstUrlArg(text) {
  return String(text || '').trim().split(/\s+/)[1]?.trim() || '';
}

async function uploadToCatbox(buffer, filename) {
  const form = new FormData();
  form.append('fileToUpload', buffer, { filename });
  form.append('reqtype', 'fileupload');

  const response = await axios.post('https://catbox.moe/user/api.php', form, {
    headers: { ...form.getHeaders() },
    timeout: 30000,
  });

  return response.data;
}

/**
 * Register all 11 public utility commands:
 * `/ytsearch`, `/ssweb`, `/makeqr`, `/tiktokmp4`, `/ytmp3`, `/shorten`,
 * `/checkerror`, `/fixerror`, `/qc`, `/brat`, `/tourl`.
 * @param {import('telegraf').Telegraf} bot
 */
export function registerToolsHandlers(bot) {
  bot.command('ytsearch', async (ctx) => {
    const query = extractArgAfterCommand(ctx.message?.text);
    if (!query) {
      return safeReply(
        ctx,
        '<blockquote>❌ <b>Gunakan:</b> <code>/ytsearch judul lagu / keyword</code></blockquote>',
        { parse_mode: 'HTML' }
      );
    }

    try {
      await safeReply(ctx, '<blockquote>🔍 <b>Mencari video di YouTube...</b></blockquote>', {
        parse_mode: 'HTML',
      });

      const api = `https://api-ralzz.vercel.app/search/youtube?apikey=${encodeURIComponent(config.apikeys.ralzz)}&q=${encodeURIComponent(query)}`;
      const res = await axios.get(api, { timeout: 20000 });

      if (!res.data?.result?.length) {
        return safeReply(ctx, '<blockquote>❌ <b>Tidak ada hasil ditemukan.</b></blockquote>', {
          parse_mode: 'HTML',
        });
      }

      const results = res.data.result.slice(0, 10);
      for (const vid of results) {
        const text =
          `<b>🎬 ${escapeHtml(vid.title || '-')}</b>\n` +
          `<b>👤 Channel:</b> ${escapeHtml(vid.author?.name || '-')}\n` +
          `<b>⏱ Durasi:</b> ${escapeHtml(vid.duration?.timestamp || '-')}\n` +
          `<b>👁 Views:</b> ${escapeHtml(vid.views?.toLocaleString() || '-')}\n\n` +
          `<b>🔗</b> ${escapeHtml(vid.url || '-')}`;

        await safeReply(ctx, text, { parse_mode: 'HTML' });
      }
    } catch (err) {
      console.error('[tools] ytsearch error:', err?.message || err);
      await safeReply(
        ctx,
        '<blockquote>❌ <b>Error mengambil data pencarian YouTube.</b></blockquote>',
        { parse_mode: 'HTML' }
      );
    }
    return undefined;
  });

  bot.command('ssweb', async (ctx) => {
    const url = extractFirstUrlArg(ctx.message?.text);
    if (!url) {
      return safeReply(ctx, '<blockquote>❌ <b>Gunakan:</b> <code>/ssweb url</code></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    if (!HTTP_URL_RE.test(url)) {
      return safeReply(
        ctx,
        '<blockquote>❌ <b>URL tidak valid!</b> Gunakan awalan <code>http://</code> atau <code>https://</code>.\nContoh: <code>/ssweb https://example.com</code></blockquote>',
        { parse_mode: 'HTML' }
      );
    }

    try {
      await safeReply(ctx, '<blockquote>⏳ <b>Mengambil screenshot...</b></blockquote>', {
        parse_mode: 'HTML',
      });

      const api = `https://api-ralzz.vercel.app/tools/ssweb?apikey=${encodeURIComponent(config.apikeys.ralzz)}&url=${encodeURIComponent(url)}`;
      const res = await axios.get(api, { timeout: 30000 });

      if (!res.data?.result) {
        return safeReply(ctx, '<blockquote>❌ <b>Gagal mengambil screenshot.</b></blockquote>', {
          parse_mode: 'HTML',
        });
      }

      await ctx.replyWithPhoto(res.data.result, {
        caption: '<blockquote>✅ <b>Screenshot berhasil!</b></blockquote>',
        parse_mode: 'HTML',
      });
    } catch (err) {
      console.error('[tools] ssweb error:', err?.message || err);
      await safeReply(ctx, '<blockquote>❌ <b>Error: tidak bisa mengambil screenshot.</b></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    return undefined;
  });

  bot.command('makeqr', async (ctx) => {
    const txt = String(ctx.message?.text || '').replace(/^\/makeqr(@\w+)?\s*/i, '').trim();
    if (!txt) {
      return safeReply(ctx, '<blockquote><b>Gunakan:</b> <code>/makeqr teks</code></blockquote>', {
        parse_mode: 'HTML',
      });
    }

    try {
      await ctx.replyWithPhoto(
        `https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(txt)}`
      );
    } catch (err) {
      console.error('[tools] makeqr error:', err?.message || err);
      await safeReply(ctx, '<blockquote>❌ <b>Gagal membuat QR code.</b></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    return undefined;
  });

  bot.command('tiktokmp4', async (ctx) => {
    const url = extractFirstUrlArg(ctx.message?.text);
    if (!url) {
      return safeReply(ctx, '<blockquote>❌ <b>Gunakan:</b> <code>/tiktok url</code></blockquote>', {
        parse_mode: 'HTML',
      });
    }

    try {
      await safeReply(ctx, '<blockquote>⏳ <b>Mengambil video TikTok...</b></blockquote>', {
        parse_mode: 'HTML',
      });
      const res = await axios.get(
        `https://api-ralzz.vercel.app/download/tiktok?apikey=${encodeURIComponent(config.apikeys.ralzz)}&url=${encodeURIComponent(url)}`,
        { timeout: 30000 }
      );
      const videoUrl = res.data?.result?.video_sd || res.data?.video_sd;
      if (!videoUrl) {
        return safeReply(ctx, '<blockquote>❌ <b>Gagal mengambil video!</b></blockquote>', {
          parse_mode: 'HTML',
        });
      }
      await ctx.replyWithVideo(videoUrl, {
        caption: '<blockquote>✅ <b>TikTok Tanpa Watermark</b></blockquote>',
        parse_mode: 'HTML',
      });
    } catch (err) {
      console.error('[tools] tiktokmp4 error:', err?.message || err);
      await safeReply(ctx, '<blockquote>❌ <b>Error: tidak bisa download TikTok.</b></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    return undefined;
  });

  bot.command('ytmp3', async (ctx) => {
    const url = extractFirstUrlArg(ctx.message?.text);
    if (!url) {
      return safeReply(ctx, '<blockquote><b>Gunakan:</b> <code>/ytmp3 url</code></blockquote>', {
        parse_mode: 'HTML',
      });
    }

    await safeReply(ctx, '<blockquote>⏳ <b>Mengambil audio...</b></blockquote>', {
      parse_mode: 'HTML',
    });

    try {
      const res = await axios.get(
        `https://api-ralzz.vercel.app/download/ytmp3v2?apikey=${encodeURIComponent(config.apikeys.ralzz)}&url=${encodeURIComponent(url)}`,
        { timeout: 30000 }
      );
      if (!res.data?.result) {
        return safeReply(ctx, '<blockquote>❌ <b>Gagal mengambil audio.</b></blockquote>', {
          parse_mode: 'HTML',
        });
      }
      await ctx.replyWithAudio(res.data.result, {
        caption: '<blockquote>🎵 <b>YouTube Audio Downloaded</b></blockquote>',
        parse_mode: 'HTML',
      });
    } catch (err) {
      console.error('[tools] ytmp3 error:', err?.message || err);
      await safeReply(ctx, '<blockquote>❌ <b>Gagal mengambil audio.</b></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    return undefined;
  });

  bot.command('shorten', async (ctx) => {
    const url = extractFirstUrlArg(ctx.message?.text);
    if (!url) {
      return safeReply(ctx, '<blockquote><b>Gunakan:</b> <code>/shorten url</code></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    if (!HTTP_URL_RE.test(url)) {
      return safeReply(
        ctx,
        '<blockquote>❌ <b>URL tidak valid!</b> Gunakan awalan <code>http://</code> atau <code>https://</code>.\nContoh: <code>/shorten https://example.com</code></blockquote>',
        { parse_mode: 'HTML' }
      );
    }

    try {
      const res = await axios.get(
        `https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`,
        { timeout: 15000 }
      );
      await safeReply(
        ctx,
        `<blockquote><b>🔗 Shortened URL:</b>\n${escapeHtml(res.data)}</blockquote>`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      console.error('[tools] shorten error:', err?.message || err);
      await safeReply(ctx, '<blockquote>❌ <b>Gagal memendekkan URL.</b></blockquote>', {
        parse_mode: 'HTML',
      });
    }
    return undefined;
  });

  bot.command('checkerror', async (ctx) => {
    const doc = ctx.message?.reply_to_message?.document;
    if (!doc) {
      return safeReply(ctx, '<blockquote>❌ <b>Reply file untuk dianalisa!</b></blockquote>', {
        parse_mode: 'HTML',
      });
    }

    const limit = updateUserLimit(ctx.from.id);
    if (limit < 0) {
      return safeReply(ctx, '<blockquote>❌ <b>Limit habis!</b> Upgrade ke premium.</blockquote>', {
        parse_mode: 'HTML',
      });
    }

    try {
      await safeReply(ctx, '<blockquote>📥 <b>Mengunduh & menganalisa file...</b></blockquote>', {
        parse_mode: 'HTML',
      });

      const buff = await downloadFile(ctx.telegram, doc.file_id);
      const content = getFileContent(buff);
      const analysis = await analyzeErrorWithGemini(content, doc.file_name || 'file.txt');

      await safeReply(
        ctx,
        `<b>📄 Hasil Analisis:</b>\n\n${escapeHtml(analysis)}\n\n<b>Sisa limit:</b> ${getUserLimit(ctx.from.id)}`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      console.error('[tools] checkerror error:', err?.message || err);
      await safeReply(
        ctx,
        `<blockquote>❌ <b>Error:</b></blockquote>${escapeHtml(err.message)}`,
        { parse_mode: 'HTML' }
      );
    }
    return undefined;
  });

  bot.command('fixerror', async (ctx) => {
    const doc = ctx.message?.reply_to_message?.document;
    if (!doc) {
      return safeReply(ctx, '❌ <b>Reply file untuk diperbaiki!</b>', { parse_mode: 'HTML' });
    }

    const fileName = doc.file_name || 'file.txt';
    const limit = updateUserLimit(ctx.from.id);
    if (limit < 0) {
      return safeReply(ctx, '❌ <b>Limit habis!</b> Upgrade ke premium.', { parse_mode: 'HTML' });
    }

    try {
      await safeReply(ctx, '🔧 <b>Memperbaiki error dengan Gemini...</b>', { parse_mode: 'HTML' });

      const buff = await downloadFile(ctx.telegram, doc.file_id);
      const content = getFileContent(buff);
      const fixed = await fixErrorWithGemini(content, fileName);

      await ctx.replyWithDocument(
        { source: Buffer.from(fixed), filename: `fixed_${fileName}` },
        {
          caption: `✔ <b>Error berhasil diperbaiki!</b>\n<b>Sisa limit:</b> ${getUserLimit(ctx.from.id)}`,
          parse_mode: 'HTML',
        }
      );
    } catch (err) {
      console.error('[tools] fixerror error:', err?.message || err);
      await safeReply(ctx, `❌ <b>Error:</b> ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
    return undefined;
  });

  bot.command('qc', async (ctx) => {
    try {
      const reply = ctx.message?.reply_to_message;
      if (!reply) {
        return safeReply(
          ctx,
          '❌ <b>Contoh penggunaan:</b> <code>/qc (reply pesan)</code>',
          { parse_mode: 'HTML' }
        );
      }

      const target = reply.forward_from || reply.from;
      const username = target?.first_name || 'User';
      let avatarUrl = DEFAULT_AVATAR_URL;

      try {
        if (target?.id) {
          const photos = await ctx.telegram.getUserProfilePhotos(target.id, 0, 1);
          if (photos.total_count > 0) {
            const file = await ctx.telegram.getFileLink(photos.photos[0][0].file_id);
            avatarUrl = file.href;
          }
        }
      } catch (err) {
        console.warn('[tools] qc avatar fetch warning:', err?.message || err);
      }

      const messageText = reply.text || reply.caption || '(pesan tidak berisi teks)';
      const payload = {
        type: 'quote',
        format: 'png',
        backgroundColor: '#000000',
        width: 512,
        height: 768,
        scale: 2,
        messages: [
          {
            entities: [],
            avatar: true,
            from: {
              id: target?.id || 0,
              name: username,
              photo: { url: avatarUrl },
            },
            text: messageText,
            replyMessage: {},
          },
        ],
      };

      const loading = await ctx.reply(
        '<blockquote>⏳ <b>Membuat sticker quote...</b></blockquote>',
        { parse_mode: 'HTML' }
      );

      const result = await axios.post('https://bot.lyo.su/quote/generate', payload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 30000,
      });

      const buffer = Buffer.from(result.data.result.image, 'base64');
      await ctx.telegram.deleteMessage(ctx.chat.id, loading.message_id).catch(() => {});
      await ctx.replyWithSticker({ source: buffer });
    } catch (err) {
      console.error('[tools] qc error:', err?.message || err);
      await safeReply(
        ctx,
        '<blockquote>❌ <b>Terjadi kesalahan saat membuat sticker.</b></blockquote>',
        { parse_mode: 'HTML' }
      );
    }
    return undefined;
  });

  bot.command('brat', async (ctx) => {
    const text = extractArgAfterCommand(ctx.message?.text);
    if (!text) {
      return safeReply(ctx, '❌ <b>Contoh:</b> <code>/brat (kata-kata)</code>', {
        parse_mode: 'HTML',
      });
    }

    try {
      await ctx.reply('<blockquote>⏳ <b>Membuat sticker, tunggu sebentar...</b></blockquote>', {
        parse_mode: 'HTML',
      });

      const imageUrl = `https://kepolu-brat.hf.space/brat?q=${encodeURIComponent(text)}`;
      const response = await axios.get(imageUrl, {
        responseType: 'arraybuffer',
        timeout: 30000,
      });

      await ctx.replyWithSticker({ source: Buffer.from(response.data) });
    } catch (err) {
      console.error('[tools] brat error:', err?.message || err);
      await safeReply(
        ctx,
        '<blockquote>❌ <b>Terjadi kesalahan saat membuat sticker. Coba lagi nanti.</b></blockquote>',
        { parse_mode: 'HTML' }
      );
    }
    return undefined;
  });

  bot.command('tourl', async (ctx) => {
    try {
      const replyMsg = ctx.message?.reply_to_message;
      if (!replyMsg) {
        return safeReply(
          ctx,
          '<blockquote>❌ <b>Balas sebuah pesan yang berisi file/audio/video dengan perintah /tourl</b></blockquote>',
          { parse_mode: 'HTML' }
        );
      }

      if (
        !replyMsg.document &&
        !replyMsg.photo &&
        !replyMsg.video &&
        !replyMsg.audio &&
        !replyMsg.voice
      ) {
        return safeReply(
          ctx,
          '<blockquote>❌ <b>Pesan yang kamu balas tidak mengandung file/audio/video yang bisa diupload.</b></blockquote>',
          { parse_mode: 'HTML' }
        );
      }

      let fileId;
      let filename;

      if (replyMsg.document) {
        fileId = replyMsg.document.file_id;
        filename = replyMsg.document.file_name || 'file';
      } else if (replyMsg.photo) {
        const photoArray = replyMsg.photo;
        fileId = photoArray[photoArray.length - 1].file_id;
        filename = 'photo.jpg';
      } else if (replyMsg.video) {
        fileId = replyMsg.video.file_id;
        filename = replyMsg.video.file_name || 'video.mp4';
      } else if (replyMsg.audio) {
        fileId = replyMsg.audio.file_id;
        filename = replyMsg.audio.file_name || 'audio.mp3';
      } else if (replyMsg.voice) {
        fileId = replyMsg.voice.file_id;
        filename = 'voice.ogg';
      }

      const rawData = await downloadFile(ctx.telegram, fileId);
      const buffer = Buffer.from(rawData);
      const catboxUrl = await uploadToCatbox(buffer, filename);

      await safeReply(
        ctx,
        `<blockquote>✅ <b>File berhasil diupload ke Catbox:</b>\n<code>${escapeHtml(catboxUrl)}</code></blockquote>`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      console.error('[tools] tourl error:', err?.message || err);
      const cleanError = escapeHtml(err?.message || 'Unknown error');
      await safeReply(
        ctx,
        `<blockquote>❌ <b>Gagal upload file:</b> ${cleanError}</blockquote>`,
        { parse_mode: 'HTML' }
      );
    }
    return undefined;
  });
}

export default registerToolsHandlers;
