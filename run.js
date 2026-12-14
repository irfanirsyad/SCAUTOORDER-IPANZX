const chalk = require("chalk");
const fs = require("fs");
const path = require("path");

const DB_DIR = "./database";
const DB_DEFAULTS = {
  "database.json": { isPanelOpen: true, scripts: [], apps: [], customProducts: [] },
  "users.json": [],
  "manual_payments.json": [],
  "data_vps.json": [],
};

// Pastikan folder & file database ada
function ensureDatabase() {
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
  for (const [file, data] of Object.entries(DB_DEFAULTS)) {
    const filePath = path.join(DB_DIR, file);
    if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  }
}

function startBot() {
  const config = require("./config");
  if (!config.botToken) {
    console.log("  " + chalk.red("❌ Token bot tidak ditemukan. Isi BOT_TOKEN di Environment panel."));
    process.exit(1);
  }
  console.log("  " + chalk.green("✅ Token bot ditemukan"));
  console.log("  " + chalk.green("✅ Database siap"));
  console.log("  " + chalk.hex("#e879ff").bold(`✨ ${config.botName || "AUTO ORDER RARA"} berjalan`) + "\n");
}

function Run(config, onReady) {
  try {
    ensureDatabase();
  } catch (error) {
    console.log("  " + chalk.red(`❌ Gagal menyiapkan database: ${error.message}`));
    process.exit(1);
  }
  onReady();
}

module.exports = { Run, startBot };
