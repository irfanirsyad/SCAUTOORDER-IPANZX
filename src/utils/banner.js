import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DB_DIR = path.join(ROOT_DIR, 'database');

const DB_DEFAULTS = {
  'database.json': { isPanelOpen: true, scripts: [], apps: [], customProducts: [] },
  'users.json': [],
  'manual_payments.json': [],
  'data_vps.json': [],
};

function ensureDatabase(dbDir = DB_DIR) {
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
  for (const [file, data] of Object.entries(DB_DEFAULTS)) {
    const filePath = path.join(dbDir, file);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    }
  }
}

export function validateBotConfig(config) {
  if (!config?.botToken) {
    console.log('  ' + chalk.red('❌ Token bot tidak ditemukan. Isi BOT_TOKEN di Environment panel.'));
    process.exit(1);
  }
  return true;
}

export function showBanner(config) {
  console.log('  ' + chalk.green('✅ Token bot ditemukan'));
  console.log('  ' + chalk.green('✅ Database siap'));
  console.log('  ' + chalk.hex('#e879ff').bold(`✨ ${config?.botName || 'Auto Order Ipanzx'} berjalan`) + '\n');
}

export function runWithBanner(config, onReady) {
  try {
    ensureDatabase();
  } catch (error) {
    console.log('  ' + chalk.red(`❌ Gagal menyiapkan database: ${error.message}`));
    process.exit(1);
  }
  validateBotConfig(config);
  showBanner(config);
  if (typeof onReady === 'function') {
    return onReady(config);
  }
  return undefined;
}
