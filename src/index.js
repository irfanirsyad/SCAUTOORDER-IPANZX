import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import config from './config/index.js';
import { createBot } from './core/bot.js';
import { premiumUsers } from './core/state.js';
import { ensureAndMigrateDatabases } from './storage/migrate.js';
import * as usersRepo from './storage/repositories/usersRepo.js';
import { premiumEmoji } from './ui/emoji.js';
import { validateBotConfig, runWithBanner } from './utils/banner.js';
import { registerMiddlewares } from './bot/middlewares/index.js';
import { registerStartHandlers } from './bot/handlers/start.js';
import { registerCatalogHandlers } from './bot/handlers/catalog.js';
import { registerPaymentHandlers } from './bot/handlers/payment.js';
import { registerNokosHandlers } from './bot/handlers/nokos.js';
import { registerPanelHandlers } from './bot/handlers/panel.js';
import { registerVpsHandlers } from './bot/handlers/vps.js';
import { registerOwnerHandlers } from './bot/handlers/owner.js';
import { registerGrowthHandlers } from './bot/handlers/growth.js';
import { registerConfigEditorHandlers } from './bot/handlers/configEditor.js';
import { registerLiveChatHandlers } from './bot/handlers/livechat.js';
import { registerToolsHandlers } from './bot/handlers/tools.js';
import { registerTextRouter } from './bot/handlers/textRouter.js';
import { startAdzanScheduler, stopAdzanScheduler } from './jobs/adzanScheduler.js';

/**
 * Bangun instance Telegraf lengkap dengan migrasi DB, middleware, dan seluruh handler
 * tanpa langsung menjalankan network polling (aman untuk pengujian/inspeksi).
 * @param {{ config?: typeof config, token?: string, migrate?: boolean, validate?: boolean, botOptions?: object, middlewareOptions?: object }} [options]
 * @returns {import('telegraf').Telegraf}
 */
export function createConfiguredBot(options = {}) {
  const cfg = options.config || config;
  const token = options.token ?? cfg.botToken;

  if (options.migrate !== false) {
    ensureAndMigrateDatabases();
    usersRepo.resetUsersCache();
  }

  if (options.validate) {
    validateBotConfig({ ...cfg, botToken: token });
  }

  if (
    cfg?.ownerId !== undefined &&
    cfg?.ownerId !== null &&
    String(cfg.ownerId).trim() !== '' &&
    !Number.isNaN(Number(cfg.ownerId))
  ) {
    premiumUsers.add(Number(cfg.ownerId));
  }

  const bot = createBot(token, { premiumEmoji, ...(options.botOptions || {}) });
  registerMiddlewares(bot, options.middlewareOptions);

  // Urutan registrasi handler: spesifik lebih dulu, textRouter paling akhir
  registerStartHandlers(bot);
  registerCatalogHandlers(bot);
  registerPaymentHandlers(bot);
  registerNokosHandlers(bot);
  registerPanelHandlers(bot);
  registerVpsHandlers(bot);
  registerOwnerHandlers(bot);
  registerGrowthHandlers(bot);
  registerConfigEditorHandlers(bot);
  registerLiveChatHandlers(bot);
  registerToolsHandlers(bot);
  registerTextRouter(bot);

  return bot;
}

/**
 * Jalankan inisialisasi database, validasi konfigurasi, scheduler Adzan, banner, dan bot polling.
 * @param {{ config?: typeof config, launch?: boolean, startScheduler?: boolean, botOptions?: object, middlewareOptions?: object }} [options]
 */
export function bootstrap(options = {}) {
  const cfg = options.config || config;

  ensureAndMigrateDatabases();
  usersRepo.resetUsersCache();
  validateBotConfig(cfg);

  const bot = createConfiguredBot({
    ...options,
    config: cfg,
    migrate: false,
    validate: false,
  });

  if (options.startScheduler !== false) {
    startAdzanScheduler(bot);
  }

  let launchPromise = null;
  if (options.launch !== false) {
    launchPromise = runWithBanner(cfg, () =>
      Promise.resolve(bot.launch()).catch((err) => {
        console.error('❌ Gagal connect ke Telegram:', err?.message || err);
      })
    );

    const shutdown = (signal) => {
      try {
        stopAdzanScheduler();
      } catch (err) {
        console.error('[shutdown] stopAdzanScheduler error:', err?.message || err);
      }
      try {
        bot.stop(signal);
      } catch (err) {
        console.error('[shutdown] bot.stop error:', err?.message || err);
      }
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  }

  return { bot, launchPromise };
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    const entryPath = fs.realpathSync(path.resolve(process.argv[1]));
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    return pathToFileURL(entryPath).href === pathToFileURL(selfPath).href;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  bootstrap();
}

export default {
  bootstrap,
  createConfiguredBot,
};
