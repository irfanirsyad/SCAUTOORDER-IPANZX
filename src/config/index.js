import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { str, num, bool, json, csv } from './env.js';
import {
  deriveWatermark,
  deriveScriptSlug,
  deriveScriptPrefix,
  readOverrides,
  setOverride,
  resetOverride,
  resetAllOverrides,
  applyOverridesToConfig,
} from '../storage/repositories/configOverrideRepo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DO_KEYS_FILE = path.join(ROOT_DIR, 'database', 'do_keys.json');

function normalizeOwnerIds(fallbackId) {
  const rawStr = str('OWNER_IDS', '').trim();
  let rawList = [];

  if (rawStr) {
    if (rawStr.startsWith('[') || rawStr.startsWith('"') || /^-?\d+$/.test(rawStr)) {
      const parsed = json('OWNER_IDS', undefined);
      if (Array.isArray(parsed)) {
        rawList = parsed;
      } else if (parsed !== undefined && parsed !== null && String(parsed).trim() !== '') {
        rawList = [parsed];
      }
    } else {
      rawList = csv('OWNER_IDS', []);
    }
  }

  const seen = new Set();
  const normalized = [];

  for (const item of rawList) {
    if (item === null || item === undefined) continue;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) continue;
      const key = String(item);
      if (!seen.has(key)) {
        seen.add(key);
        normalized.push(item);
      }
      continue;
    }

    const s = String(item).trim();
    if (!s) continue;
    if (!seen.has(s)) {
      seen.add(s);
      normalized.push(s);
    }
  }

  if (normalized.length === 0 && fallbackId !== undefined && fallbackId !== null && String(fallbackId).trim() !== '') {
    normalized.push(fallbackId);
  }

  return normalized;
}

function normalizeDoKeyList(keys) {
  if (!Array.isArray(keys)) return [];
  return keys.map((k) => String(k ?? '').trim());
}

function loadDoKeys(envFallback = []) {
  const base = normalizeDoKeyList(envFallback);
  try {
    if (!fs.existsSync(DO_KEYS_FILE)) return base;
    const raw = fs.readFileSync(DO_KEYS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return normalizeDoKeyList(parsed);
    }
  } catch (err) {
    console.warn(`[config] Gagal membaca ${DO_KEYS_FILE}: ${err.message}`);
  }
  return base;
}

// Derived values shared across fields
const geminiKey = str('GEMINI_API_KEY');
const panelKey = str('PANEL_PLTA');
const ownerId = num('OWNER_ID', 7936048379);
const ownerUsername = str('OWNER_USERNAME');
const ownerUser = str('OWNER_USER');
const botName = str('SCRIPT_NAME') || str('BOT_NAME', 'Auto Order Ipanzx');
const scriptSlug = deriveScriptSlug(botName);
const scriptPrefix = deriveScriptPrefix(botName);
const panelStartup = str('PANEL_STARTUP', 'npm start');
const panelImage = str('PANEL_IMAGE', 'ghcr.io/parkervcp/yolks:nodejs_24');

const envDoKeys = json('API_DO', []);
const initialDoKeys = loadDoKeys(Array.isArray(envDoKeys) ? envDoKeys : []);

export const config = {
  // 1. Telegram & owner
  botToken: str('BOT_TOKEN'),
  ownerId,
  ownerName: str('OWNER_NAME'),
  ownerWa: str('OWNER_WA'),
  botLimit: str('BOT_LIMIT'),
  ownerUsername,
  ownerUser,
  ownerIds: normalizeOwnerIds(ownerId),
  strukKePembeli: bool('STRUK_KE_PEMBELI', true),
  strukMode: str('STRUK_MODE', 'lipat'),
  scriptName: botName,
  scriptSlug,
  scriptPrefix,
  watermark: deriveWatermark(ownerUsername, ownerUser, botName),

  // 2. Lisensi token
  license: {
    graceDays: num('LICENSE_GRACE_DAYS', 7),
    recheckMin: num('LICENSE_RECHECK_MIN', 15),
  },

  // 3. API key
  apikeys: {
    gemini: geminiKey,
    ralzz: str('RALZZ_API_KEY', 'ubot'),
  },

  // 4. Aset / foto
  assets: {
    startTop: str('ASSET_START_TOP'),
    album: json('ASSET_ALBUM', []),
    strukStrip: str('ASSET_STRUK_STRIP'),
    strukBg: str('ASSET_STRUK_BG'),
  },

  // 5. Ketentuan pembeli
  terms: {
    default: json('TERMS_DEFAULT', []),
    panel: json('TERMS_PANEL', []),
    up_role: json('TERMS_UP_ROLE', []),
    vps: json('TERMS_VPS', []),
    noktel: json('TERMS_NOKTEL', []),
    nokosm: json('TERMS_NOKOSM', []),
  },

  // 6. Channel, notif & identitas bot
  grubName: str('GRUB_NAME'),
  channelName: str('CHANNEL_NAME'),
  botName,
  startImageUrl: str('START_IMAGE_URL'),
  startAudioUrl: str('START_AUDIO_URL'),
  startAudioTitle: str('START_AUDIO_TITLE'),
  startAudio: str('START_AUDIO'),
  startAudioCaption: str('START_AUDIO_CAPTION'),
  testimoniChannel: str('TESTIMONI_CHANNEL'),
  notifChannel: str('NOTIF_CHANNEL'),

  // 7. Emoji reaction
  reactions: {
    enabled: bool('REACTIONS_ENABLED', true),
    emojis: json('REACTION_EMOJIS', []),
    minDelayMs: num('REACTION_MIN_DELAY_MS', 1500),
    maxDelayMs: num('REACTION_MAX_DELAY_MS', 6000),
  },
  reactionBots: json('REACTION_BOTS', []),

  // 8. Tombol & animasi ketik
  buttonEmojiMode: str('BUTTON_EMOJI_MODE', 'icon'),
  typing: {
    enabled: bool('TYPING_ENABLED', true),
    delayMs: num('TYPING_DELAY_MS', 350),
    maxStages: num('TYPING_MAX_STAGES', 12),
  },

  // 9. Wajib join channel
  forceJoin: {
    enabled: bool('FORCE_JOIN_ENABLED', false),
    exemptOwner: bool('FORCE_JOIN_EXEMPT_OWNER', false),
    channels: json('FORCE_JOIN_CHANNELS', []),
  },

  // 10. Pembayaran
  paymentMode: str('PAYMENT_MODE', 'manual'),
  kipay: {
    baseUrl: str('KIPAY_BASE_URL'),
    apiKey: str('KIPAY_API_KEY'),
    paymentUrl: str('KIPAY_PAYMENT_URL'),
    pollSeconds: num('KIPAY_POLL_SECONDS', 5),
    maxMinutes: num('KIPAY_MAX_MINUTES', 15),
  },
  ppthumb: str('PPTHUMB'),
  manualQrisPhoto: str('MANUAL_QRIS_PHOTO'),
  manualQrisUrl: str('MANUAL_QRIS_URL'),

  // 11. VPS / Digital Ocean
  ApiDO: initialDoKeys,
  maxDropletPerKey: num('MAX_DROPLET_PER_KEY', 10),
  CostumPassVps: str('COSTUM_PASS_VPS'),
  hargaVPS: json('HARGA_VPS', {}),
  USER_LIMIT: num('USER_LIMIT', 3),
  GEMINI_API_KEY: geminiKey,

  // 12. Pterodactyl panel
  panel: {
    domain: str('PANEL_DOMAIN'),
    apikey: panelKey,
    clientKey: str('PANEL_PLTC'),
    nestId: num('PANEL_NEST_ID', 0),
    eggId: num('PANEL_EGG_ID', 0),
    locationId: num('PANEL_LOCATION_ID', 0),
    startup: panelStartup,
    image: panelImage,
  },
  panellegal: {
    domain: str('PANEL_LEGAL_DOMAIN', 'https://'),
    apikey: panelKey,
    nestId: num('PANEL_LEGAL_NEST_ID', 5),
    eggId: num('PANEL_LEGAL_EGG_ID', 15),
    locationId: num('PANEL_LEGAL_LOCATION_ID', 1),
    startup: panelStartup,
    image: panelImage,
  },

  // 13. Harga
  hargaAdminPanel: num('HARGA_ADMIN_PANEL', 0),
  hargaResellerPanel: num('HARGA_RESELLER_PANEL', 0),
  hargaResellerVps: num('HARGA_RESELLER_VPS', 0),
  hargaUbot: num('HARGA_UBOT', 0),
  hargaResellerPanelLegal: num('HARGA_RESELLER_PANEL_LEGAL', 0),
  hargaPanelLegal: json('HARGA_PANEL_LEGAL', {}),
  hargaPanel: json('HARGA_PANEL', {}),

  // 14. Menu layanan & role
  roles: json('ROLES', []),
  linkResellerVps: str('LINK_RESELLER_VPS'),
  linkResellerPanelLegal: str('LINK_RESELLER_PANEL_LEGAL'),
  linkUbot: str('LINK_UBOT'),
  linkResellerPanel: str('LINK_RESELLER_PANEL'),
};

/**
 * Update DigitalOcean API keys at runtime and persist to `database/do_keys.json`.
 * Never modifies `.js` source files.
 */
export function setDoApiKeys(keys) {
  if (!Array.isArray(keys)) {
    throw new TypeError('keys harus berupa array');
  }
  const normalized = normalizeDoKeyList(keys);
  config.ApiDO = normalized;

  fs.mkdirSync(path.dirname(DO_KEYS_FILE), { recursive: true });
  fs.writeFileSync(DO_KEYS_FILE, JSON.stringify(normalized, null, 2), 'utf8');

  return config.ApiDO;
}

const BASE_CONFIG_SNAPSHOT = Object.freeze(structuredClone(config));

// Apply persisted bot-config overrides immediately on boot.
applyOverridesToConfig(config, readOverrides(), BASE_CONFIG_SNAPSHOT);

/**
 * Persist a config override atomically and apply it to `config` in memory immediately.
 * @param {string} key
 * @param {any} value
 */
export async function applyConfigOverride(key, value) {
  const overrides = await setOverride(key, value);
  applyOverridesToConfig(config, overrides, BASE_CONFIG_SNAPSHOT);
  return overrides;
}

/**
 * Remove a single config override atomically and restore its `.env` base value in memory.
 * @param {string} key
 */
export async function resetConfigOverride(key) {
  const overrides = await resetOverride(key);
  applyOverridesToConfig(config, overrides, BASE_CONFIG_SNAPSHOT);
  return overrides;
}

/**
 * Clear all config overrides atomically and restore all `.env` base values in memory.
 */
export async function resetAllConfigOverrides() {
  const overrides = await resetAllOverrides();
  applyOverridesToConfig(config, overrides, BASE_CONFIG_SNAPSHOT);
  return overrides;
}

/**
 * Return a deep clone of the initial `.env`-derived config snapshot (before overrides).
 */
export function getBaseConfigSnapshot() {
  return structuredClone(BASE_CONFIG_SNAPSHOT);
}

export default config;
