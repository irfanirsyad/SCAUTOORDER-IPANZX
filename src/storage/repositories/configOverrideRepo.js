import { DB_PATHS } from '../paths.js';
import { readJsonSync, writeJsonAtomicSync, updateJsonLocked } from '../jsonStore.js';

export const FORBIDDEN_KEYS = Object.freeze(new Set(['BOT_TOKEN', 'OWNER_ID', 'OWNER_IDS']));

const DEFAULT_VPS_SPECS = Object.freeze([
  '2c2',
  '4c2',
  '8c4',
  '2c2_intel',
  '4c2_intel',
  '8c4_intel',
]);

export function deriveWatermark(username, user, fallbackName) {
  const cleanUsername = String(username || '').trim().replace(/^@+/, '');
  if (cleanUsername) return `@${cleanUsername}`;

  const cleanUser = String(user || '').trim();
  if (cleanUser) return cleanUser.startsWith('@') ? cleanUser : `@${cleanUser}`;

  return String(fallbackName || 'Auto Order Ipanzx').trim() || 'Auto Order Ipanzx';
}

export function deriveScriptSlug(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'auto-order';
}

export function deriveScriptPrefix(name) {
  const prefix = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return prefix.length >= 3 ? prefix : 'bot';
}

export const CONFIG_CATEGORIES = Object.freeze({
  branding: Object.freeze({
    id: 'branding',
    label: 'Branding & Audio',
    icon: '🏷️',
    keys: Object.freeze(['BOT_NAME', 'START_AUDIO_URL', 'START_AUDIO_TITLE']),
  }),
  channel: Object.freeze({
    id: 'channel',
    label: 'Channel & Force Join',
    icon: '📢',
    keys: Object.freeze([
      'TESTIMONI_CHANNEL',
      'NOTIF_CHANNEL',
      'CHANNEL_NAME',
      'GRUB_NAME',
      'FORCE_JOIN_ENABLED',
      'FORCE_JOIN_EXEMPT_OWNER',
      'FORCE_JOIN_CHANNELS',
    ]),
  }),
  pricing: Object.freeze({
    id: 'pricing',
    label: 'Harga Layanan & VPS',
    icon: '💰',
    keys: Object.freeze([
      'HARGA_ADMIN_PANEL',
      'HARGA_RESELLER_PANEL',
      'HARGA_RESELLER_VPS',
      'HARGA_UBOT',
      'HARGA_RESELLER_PANEL_LEGAL',
      'HARGA_VPS',
    ]),
  }),
  links: Object.freeze({
    id: 'links',
    label: 'Link Grup & Role',
    icon: '🔗',
    keys: Object.freeze([
      'LINK_RESELLER_VPS',
      'LINK_RESELLER_PANEL_LEGAL',
      'LINK_UBOT',
      'LINK_RESELLER_PANEL',
    ]),
  }),
  panel: Object.freeze({
    id: 'panel',
    label: 'Pterodactyl Panel',
    icon: '🖥️',
    keys: Object.freeze([
      'PANEL_DOMAIN',
      'PANEL_PLTA',
      'PANEL_PLTC',
      'PANEL_NEST_ID',
      'PANEL_EGG_ID',
      'PANEL_LOCATION_ID',
      'PANEL_STARTUP',
      'PANEL_IMAGE',
      'PANEL_LEGAL_DOMAIN',
      'PANEL_LEGAL_NEST_ID',
      'PANEL_LEGAL_EGG_ID',
      'PANEL_LEGAL_LOCATION_ID',
    ]),
  }),
  api: Object.freeze({
    id: 'api',
    label: 'API Key & QRIS',
    icon: '🔑',
    keys: Object.freeze(['GEMINI_API_KEY', 'MANUAL_QRIS_URL', 'MANUAL_QRIS_PHOTO']),
  }),
  media: Object.freeze({
    id: 'media',
    label: 'Media & Aset',
    icon: '🖼️',
    keys: Object.freeze([
      'START_IMAGE_URL',
      'ASSET_START_TOP',
      'ASSET_ALBUM',
      'ASSET_STRUK_STRIP',
      'ASSET_STRUK_BG',
      'PPTHUMB',
      'MANUAL_QRIS_PHOTO',
    ]),
  }),
});

export const CONFIG_FIELDS = Object.freeze({
  // Branding
  BOT_NAME: Object.freeze({
    key: 'BOT_NAME',
    label: 'Nama Bot / Script',
    category: 'branding',
    type: 'string',
    hint: 'Nama toko/bot (contoh: Rara Store). Mengubah nama menu, slug, prefix, dan watermark.',
  }),
  START_AUDIO_URL: Object.freeze({
    key: 'START_AUDIO_URL',
    label: 'URL Audio /start',
    category: 'branding',
    type: 'url',
    hint: 'URL audio MP3/TikTok untuk /start (kosongkan untuk menonaktifkan).',
  }),
  START_AUDIO_TITLE: Object.freeze({
    key: 'START_AUDIO_TITLE',
    label: 'Judul Audio /start',
    category: 'branding',
    type: 'string',
    hint: 'Judul tampilan lagu /start di Telegram.',
  }),

  // Channel & Force Join
  TESTIMONI_CHANNEL: Object.freeze({
    key: 'TESTIMONI_CHANNEL',
    label: 'Channel Testimoni',
    category: 'channel',
    type: 'string',
    hint: 'Username (@channel) atau ID (-100...) channel testimoni.',
  }),
  NOTIF_CHANNEL: Object.freeze({
    key: 'NOTIF_CHANNEL',
    label: 'Channel Notif Admin',
    category: 'channel',
    type: 'string',
    hint: 'Username (@channel) atau ID (-100...) channel notifikasi admin.',
  }),
  CHANNEL_NAME: Object.freeze({
    key: 'CHANNEL_NAME',
    label: 'Nama Channel',
    category: 'channel',
    type: 'string',
    hint: 'Username atau nama tampilan channel utama toko.',
  }),
  GRUB_NAME: Object.freeze({
    key: 'GRUB_NAME',
    label: 'Nama Grup',
    category: 'channel',
    type: 'string',
    hint: 'Nama grup komunitas / testimoni toko.',
  }),
  FORCE_JOIN_ENABLED: Object.freeze({
    key: 'FORCE_JOIN_ENABLED',
    label: 'Wajib Join Aktif',
    category: 'channel',
    type: 'boolean',
    hint: 'Aktifkan/nonaktifkan gerbang wajib join channel (true/false).',
  }),
  FORCE_JOIN_EXEMPT_OWNER: Object.freeze({
    key: 'FORCE_JOIN_EXEMPT_OWNER',
    label: 'Owner Bebas Wajib Join',
    category: 'channel',
    type: 'boolean',
    hint: 'Jika true, owner/admin melewati pengecekan wajib join.',
  }),
  FORCE_JOIN_CHANNELS: Object.freeze({
    key: 'FORCE_JOIN_CHANNELS',
    label: 'Daftar Channel Wajib Join',
    category: 'channel',
    type: 'force_join_channels',
    hint: 'Format: @username, Nama|@username, Nama|-100123456|https://t.me/+invite, atau JSON.',
  }),

  // Pricing
  HARGA_ADMIN_PANEL: Object.freeze({
    key: 'HARGA_ADMIN_PANEL',
    label: 'Harga Admin Panel',
    category: 'pricing',
    type: 'number',
    hint: 'Angka nominal dalam Rupiah (contoh: 50000).',
  }),
  HARGA_RESELLER_PANEL: Object.freeze({
    key: 'HARGA_RESELLER_PANEL',
    label: 'Harga Reseller Panel',
    category: 'pricing',
    type: 'number',
    hint: 'Angka nominal dalam Rupiah (contoh: 25000).',
  }),
  HARGA_RESELLER_VPS: Object.freeze({
    key: 'HARGA_RESELLER_VPS',
    label: 'Harga Reseller VPS',
    category: 'pricing',
    type: 'number',
    hint: 'Angka nominal dalam Rupiah (contoh: 30000).',
  }),
  HARGA_UBOT: Object.freeze({
    key: 'HARGA_UBOT',
    label: 'Harga Akses Ubot',
    category: 'pricing',
    type: 'number',
    hint: 'Angka nominal dalam Rupiah (contoh: 25000).',
  }),
  HARGA_RESELLER_PANEL_LEGAL: Object.freeze({
    key: 'HARGA_RESELLER_PANEL_LEGAL',
    label: 'Harga Reseller Panel Legal',
    category: 'pricing',
    type: 'number',
    hint: 'Angka nominal dalam Rupiah (contoh: 35000).',
  }),
  HARGA_VPS: Object.freeze({
    key: 'HARGA_VPS',
    label: 'Daftar Harga VPS',
    category: 'pricing',
    type: 'harga_vps',
    hint: 'Atur harga per tier (low/medium/high) dan spek (2c2, 4c2, 8c4, *_intel).',
  }),

  // Links
  LINK_RESELLER_VPS: Object.freeze({
    key: 'LINK_RESELLER_VPS',
    label: 'Link Grup Reseller VPS',
    category: 'links',
    type: 'url',
    hint: 'URL invite grup Telegram untuk pembeli Reseller VPS.',
  }),
  LINK_RESELLER_PANEL_LEGAL: Object.freeze({
    key: 'LINK_RESELLER_PANEL_LEGAL',
    label: 'Link Grup Reseller Panel Legal',
    category: 'links',
    type: 'url',
    hint: 'URL invite grup Telegram untuk pembeli Reseller Panel Legal.',
  }),
  LINK_UBOT: Object.freeze({
    key: 'LINK_UBOT',
    label: 'Link Grup Ubot',
    category: 'links',
    type: 'url',
    hint: 'URL invite grup Telegram untuk pembeli Akses Ubot.',
  }),
  LINK_RESELLER_PANEL: Object.freeze({
    key: 'LINK_RESELLER_PANEL',
    label: 'Link Grup Reseller Panel',
    category: 'links',
    type: 'url',
    hint: 'URL invite grup Telegram untuk pembeli Reseller/Admin Panel.',
  }),

  // Panel
  PANEL_DOMAIN: Object.freeze({
    key: 'PANEL_DOMAIN',
    label: 'Domain Panel Reguler',
    category: 'panel',
    type: 'url',
    hint: 'URL panel Pterodactyl tanpa trailing slash (contoh: https://panel.domain.com).',
  }),
  PANEL_PLTA: Object.freeze({
    key: 'PANEL_PLTA',
    label: 'Application API Key (PLTA)',
    category: 'panel',
    type: 'string',
    secret: true,
    hint: 'Application API Key Pterodactyl (diawali ptla_).',
  }),
  PANEL_PLTC: Object.freeze({
    key: 'PANEL_PLTC',
    label: 'Client API Key (PLTC)',
    category: 'panel',
    type: 'string',
    secret: true,
    hint: 'Client API Key Pterodactyl (diawali ptlc_).',
  }),
  PANEL_NEST_ID: Object.freeze({
    key: 'PANEL_NEST_ID',
    label: 'Nest ID Panel',
    category: 'panel',
    type: 'number',
    hint: 'ID Nest Pterodactyl (angka integer, contoh: 5).',
  }),
  PANEL_EGG_ID: Object.freeze({
    key: 'PANEL_EGG_ID',
    label: 'Egg ID Panel',
    category: 'panel',
    type: 'number',
    hint: 'ID Egg Pterodactyl (angka integer, contoh: 15).',
  }),
  PANEL_LOCATION_ID: Object.freeze({
    key: 'PANEL_LOCATION_ID',
    label: 'Location ID Panel',
    category: 'panel',
    type: 'number',
    hint: 'ID Location Pterodactyl (angka integer, contoh: 1).',
  }),
  PANEL_STARTUP: Object.freeze({
    key: 'PANEL_STARTUP',
    label: 'Startup Command Panel',
    category: 'panel',
    type: 'string',
    hint: 'Perintah startup server Pterodactyl (contoh: npm start).',
  }),
  PANEL_IMAGE: Object.freeze({
    key: 'PANEL_IMAGE',
    label: 'Docker Image Panel',
    category: 'panel',
    type: 'string',
    hint: 'Docker image server (contoh: ghcr.io/parkervcp/yolks:nodejs_24).',
  }),
  PANEL_LEGAL_DOMAIN: Object.freeze({
    key: 'PANEL_LEGAL_DOMAIN',
    label: 'Domain Panel Legal',
    category: 'panel',
    type: 'url',
    hint: 'URL panel Pterodactyl Legal (contoh: https://legal.domain.com).',
  }),
  PANEL_LEGAL_NEST_ID: Object.freeze({
    key: 'PANEL_LEGAL_NEST_ID',
    label: 'Nest ID Panel Legal',
    category: 'panel',
    type: 'number',
    hint: 'ID Nest Panel Legal (angka integer, contoh: 5).',
  }),
  PANEL_LEGAL_EGG_ID: Object.freeze({
    key: 'PANEL_LEGAL_EGG_ID',
    label: 'Egg ID Panel Legal',
    category: 'panel',
    type: 'number',
    hint: 'ID Egg Panel Legal (angka integer, contoh: 15).',
  }),
  PANEL_LEGAL_LOCATION_ID: Object.freeze({
    key: 'PANEL_LEGAL_LOCATION_ID',
    label: 'Location ID Panel Legal',
    category: 'panel',
    type: 'number',
    hint: 'ID Location Panel Legal (angka integer, contoh: 1).',
  }),

  // API & QRIS
  GEMINI_API_KEY: Object.freeze({
    key: 'GEMINI_API_KEY',
    label: 'Gemini API Key',
    category: 'api',
    type: 'string',
    secret: true,
    hint: 'API Key Google Gemini AI untuk fitur AI tools.',
  }),
  MANUAL_QRIS_URL: Object.freeze({
    key: 'MANUAL_QRIS_URL',
    label: 'URL Gambar QRIS Manual',
    category: 'api',
    type: 'url',
    hint: 'URL gambar QRIS statis untuk pembayaran manual.',
  }),
  MANUAL_QRIS_PHOTO: Object.freeze({
    key: 'MANUAL_QRIS_PHOTO',
    label: 'Foto / Path QRIS Manual',
    category: 'api',
    type: 'photo',
    hint: 'Kirim foto QRIS atau path lokal/URL (contoh: ./assets/qris-manual.jpg).',
  }),

  // Media
  START_IMAGE_URL: Object.freeze({
    key: 'START_IMAGE_URL',
    label: 'URL Foto /start',
    category: 'media',
    type: 'url',
    hint: 'URL langsung gambar banner /start.',
  }),
  ASSET_START_TOP: Object.freeze({
    key: 'ASSET_START_TOP',
    label: 'Asset Banner /start',
    category: 'media',
    type: 'photo',
    hint: 'Kirim foto atau path lokal banner /start (contoh: ./assets/foto/top.jpg).',
  }),
  ASSET_ALBUM: Object.freeze({
    key: 'ASSET_ALBUM',
    label: 'Asset Album /start',
    category: 'media',
    type: 'album',
    hint: 'Daftar URL/path foto album /start (pisahkan baris/koma atau kirim foto).',
  }),
  ASSET_STRUK_STRIP: Object.freeze({
    key: 'ASSET_STRUK_STRIP',
    label: 'Asset Strip Struk',
    category: 'media',
    type: 'photo',
    hint: 'Kirim foto atau path lokal strip header struk.',
  }),
  ASSET_STRUK_BG: Object.freeze({
    key: 'ASSET_STRUK_BG',
    label: 'Asset Background Struk',
    category: 'media',
    type: 'photo',
    hint: 'Kirim foto atau path lokal background struk.',
  }),
  PPTHUMB: Object.freeze({
    key: 'PPTHUMB',
    label: 'Thumbnail Profil / PP',
    category: 'media',
    type: 'photo',
    hint: 'Kirim foto, URL, atau path lokal thumbnail profil bot.',
  }),
});

function ensureNestedContainers(targetConfig) {
  if (!targetConfig.forceJoin || typeof targetConfig.forceJoin !== 'object') {
    targetConfig.forceJoin = { enabled: false, exemptOwner: false, channels: [] };
  }
  if (!targetConfig.panel || typeof targetConfig.panel !== 'object') {
    targetConfig.panel = {};
  }
  if (!targetConfig.panellegal || typeof targetConfig.panellegal !== 'object') {
    targetConfig.panellegal = {};
  }
  if (!targetConfig.assets || typeof targetConfig.assets !== 'object') {
    targetConfig.assets = { startTop: '', album: [], strukStrip: '', strukBg: '' };
  }
  if (!targetConfig.apikeys || typeof targetConfig.apikeys !== 'object') {
    targetConfig.apikeys = { gemini: '', ralzz: 'ubot' };
  }
}

function simpleField(getFn, setFn, baseFn) {
  return {
    get: getFn,
    apply: setFn,
    restore: (cfg, base) => setFn(cfg, baseFn(base)),
  };
}

const FIELD_BINDINGS = {
  BOT_NAME: {
    get: (cfg) => cfg.botName ?? '',
    apply: (cfg, val) => {
      const name = String(val ?? '').trim();
      cfg.botName = name;
      cfg.scriptName = name;
      cfg.scriptSlug = deriveScriptSlug(name);
      cfg.scriptPrefix = deriveScriptPrefix(name);
      if (!String(cfg.ownerUsername || '').trim() && !String(cfg.ownerUser || '').trim()) {
        cfg.watermark = deriveWatermark(cfg.ownerUsername, cfg.ownerUser, name);
      }
    },
    restore: (cfg, base) => {
      const baseName = base?.botName ?? '';
      cfg.botName = baseName;
      cfg.scriptName = base?.scriptName ?? baseName;
      cfg.scriptSlug = base?.scriptSlug ?? deriveScriptSlug(baseName);
      cfg.scriptPrefix = base?.scriptPrefix ?? deriveScriptPrefix(baseName);
      cfg.watermark = base?.watermark ?? deriveWatermark(cfg.ownerUsername, cfg.ownerUser, baseName);
    },
  },
  START_AUDIO_URL: simpleField(
    (c) => c.startAudioUrl ?? '',
    (c, v) => { c.startAudioUrl = v; },
    (b) => b?.startAudioUrl ?? ''
  ),
  START_AUDIO_TITLE: simpleField(
    (c) => c.startAudioTitle ?? '',
    (c, v) => { c.startAudioTitle = v; },
    (b) => b?.startAudioTitle ?? ''
  ),
  TESTIMONI_CHANNEL: simpleField(
    (c) => c.testimoniChannel ?? '',
    (c, v) => { c.testimoniChannel = v; },
    (b) => b?.testimoniChannel ?? ''
  ),
  NOTIF_CHANNEL: simpleField(
    (c) => c.notifChannel ?? '',
    (c, v) => { c.notifChannel = v; },
    (b) => b?.notifChannel ?? ''
  ),
  CHANNEL_NAME: simpleField(
    (c) => c.channelName ?? '',
    (c, v) => { c.channelName = v; },
    (b) => b?.channelName ?? ''
  ),
  GRUB_NAME: simpleField(
    (c) => c.grubName ?? '',
    (c, v) => { c.grubName = v; },
    (b) => b?.grubName ?? ''
  ),
  FORCE_JOIN_ENABLED: simpleField(
    (c) => Boolean(c.forceJoin?.enabled),
    (c, v) => { c.forceJoin.enabled = Boolean(v); },
    (b) => Boolean(b?.forceJoin?.enabled)
  ),
  FORCE_JOIN_EXEMPT_OWNER: simpleField(
    (c) => Boolean(c.forceJoin?.exemptOwner),
    (c, v) => { c.forceJoin.exemptOwner = Boolean(v); },
    (b) => Boolean(b?.forceJoin?.exemptOwner)
  ),
  FORCE_JOIN_CHANNELS: simpleField(
    (c) => (Array.isArray(c.forceJoin?.channels) ? c.forceJoin.channels : []),
    (c, v) => { c.forceJoin.channels = structuredClone(Array.isArray(v) ? v : []); },
    (b) => (Array.isArray(b?.forceJoin?.channels) ? b.forceJoin.channels : [])
  ),
  HARGA_ADMIN_PANEL: simpleField(
    (c) => Number(c.hargaAdminPanel ?? 0),
    (c, v) => { c.hargaAdminPanel = Number(v ?? 0); },
    (b) => Number(b?.hargaAdminPanel ?? 0)
  ),
  HARGA_RESELLER_PANEL: simpleField(
    (c) => Number(c.hargaResellerPanel ?? 0),
    (c, v) => { c.hargaResellerPanel = Number(v ?? 0); },
    (b) => Number(b?.hargaResellerPanel ?? 0)
  ),
  HARGA_RESELLER_VPS: simpleField(
    (c) => Number(c.hargaResellerVps ?? 0),
    (c, v) => { c.hargaResellerVps = Number(v ?? 0); },
    (b) => Number(b?.hargaResellerVps ?? 0)
  ),
  HARGA_UBOT: simpleField(
    (c) => Number(c.hargaUbot ?? 0),
    (c, v) => { c.hargaUbot = Number(v ?? 0); },
    (b) => Number(b?.hargaUbot ?? 0)
  ),
  HARGA_RESELLER_PANEL_LEGAL: simpleField(
    (c) => Number(c.hargaResellerPanelLegal ?? 0),
    (c, v) => { c.hargaResellerPanelLegal = Number(v ?? 0); },
    (b) => Number(b?.hargaResellerPanelLegal ?? 0)
  ),
  HARGA_VPS: simpleField(
    (c) => (c.hargaVPS && typeof c.hargaVPS === 'object' && !Array.isArray(c.hargaVPS) ? c.hargaVPS : {}),
    (c, v) => {
      c.hargaVPS = structuredClone(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    },
    (b) => (b?.hargaVPS && typeof b.hargaVPS === 'object' && !Array.isArray(b.hargaVPS) ? b.hargaVPS : {})
  ),
  LINK_RESELLER_VPS: simpleField(
    (c) => c.linkResellerVps ?? '',
    (c, v) => { c.linkResellerVps = v; },
    (b) => b?.linkResellerVps ?? ''
  ),
  LINK_RESELLER_PANEL_LEGAL: simpleField(
    (c) => c.linkResellerPanelLegal ?? '',
    (c, v) => { c.linkResellerPanelLegal = v; },
    (b) => b?.linkResellerPanelLegal ?? ''
  ),
  LINK_UBOT: simpleField(
    (c) => c.linkUbot ?? '',
    (c, v) => { c.linkUbot = v; },
    (b) => b?.linkUbot ?? ''
  ),
  LINK_RESELLER_PANEL: simpleField(
    (c) => c.linkResellerPanel ?? '',
    (c, v) => { c.linkResellerPanel = v; },
    (b) => b?.linkResellerPanel ?? ''
  ),
  PANEL_DOMAIN: simpleField(
    (c) => c.panel?.domain ?? '',
    (c, v) => { c.panel.domain = v; },
    (b) => b?.panel?.domain ?? ''
  ),
  PANEL_PLTA: {
    get: (c) => c.panel?.apikey ?? '',
    apply: (c, v) => {
      c.panel.apikey = v;
      c.panellegal.apikey = v;
    },
    restore: (c, b) => {
      c.panel.apikey = b?.panel?.apikey ?? '';
      c.panellegal.apikey = b?.panellegal?.apikey ?? b?.panel?.apikey ?? '';
    },
  },
  PANEL_PLTC: simpleField(
    (c) => c.panel?.clientKey ?? '',
    (c, v) => { c.panel.clientKey = v; },
    (b) => b?.panel?.clientKey ?? ''
  ),
  PANEL_NEST_ID: simpleField(
    (c) => Number(c.panel?.nestId ?? 0),
    (c, v) => { c.panel.nestId = Number(v ?? 0); },
    (b) => Number(b?.panel?.nestId ?? 0)
  ),
  PANEL_EGG_ID: simpleField(
    (c) => Number(c.panel?.eggId ?? 0),
    (c, v) => { c.panel.eggId = Number(v ?? 0); },
    (b) => Number(b?.panel?.eggId ?? 0)
  ),
  PANEL_LOCATION_ID: simpleField(
    (c) => Number(c.panel?.locationId ?? 0),
    (c, v) => { c.panel.locationId = Number(v ?? 0); },
    (b) => Number(b?.panel?.locationId ?? 0)
  ),
  PANEL_STARTUP: {
    get: (c) => c.panel?.startup ?? '',
    apply: (c, v) => {
      c.panel.startup = v;
      c.panellegal.startup = v;
    },
    restore: (c, b) => {
      c.panel.startup = b?.panel?.startup ?? '';
      c.panellegal.startup = b?.panellegal?.startup ?? b?.panel?.startup ?? '';
    },
  },
  PANEL_IMAGE: {
    get: (c) => c.panel?.image ?? '',
    apply: (c, v) => {
      c.panel.image = v;
      c.panellegal.image = v;
    },
    restore: (c, b) => {
      c.panel.image = b?.panel?.image ?? '';
      c.panellegal.image = b?.panellegal?.image ?? b?.panel?.image ?? '';
    },
  },
  PANEL_LEGAL_DOMAIN: simpleField(
    (c) => c.panellegal?.domain ?? '',
    (c, v) => { c.panellegal.domain = v; },
    (b) => b?.panellegal?.domain ?? ''
  ),
  PANEL_LEGAL_NEST_ID: simpleField(
    (c) => Number(c.panellegal?.nestId ?? 0),
    (c, v) => { c.panellegal.nestId = Number(v ?? 0); },
    (b) => Number(b?.panellegal?.nestId ?? 0)
  ),
  PANEL_LEGAL_EGG_ID: simpleField(
    (c) => Number(c.panellegal?.eggId ?? 0),
    (c, v) => { c.panellegal.eggId = Number(v ?? 0); },
    (b) => Number(b?.panellegal?.eggId ?? 0)
  ),
  PANEL_LEGAL_LOCATION_ID: simpleField(
    (c) => Number(c.panellegal?.locationId ?? 0),
    (c, v) => { c.panellegal.locationId = Number(v ?? 0); },
    (b) => Number(b?.panellegal?.locationId ?? 0)
  ),
  GEMINI_API_KEY: {
    get: (c) => c.apikeys?.gemini ?? c.GEMINI_API_KEY ?? '',
    apply: (c, v) => {
      c.apikeys.gemini = v;
      c.GEMINI_API_KEY = v;
    },
    restore: (c, b) => {
      const baseGem = b?.apikeys?.gemini ?? b?.GEMINI_API_KEY ?? '';
      c.apikeys.gemini = baseGem;
      c.GEMINI_API_KEY = b?.GEMINI_API_KEY ?? baseGem;
    },
  },
  MANUAL_QRIS_URL: simpleField(
    (c) => c.manualQrisUrl ?? '',
    (c, v) => { c.manualQrisUrl = v; },
    (b) => b?.manualQrisUrl ?? ''
  ),
  MANUAL_QRIS_PHOTO: simpleField(
    (c) => c.manualQrisPhoto ?? '',
    (c, v) => { c.manualQrisPhoto = v; },
    (b) => b?.manualQrisPhoto ?? ''
  ),
  START_IMAGE_URL: simpleField(
    (c) => c.startImageUrl ?? '',
    (c, v) => { c.startImageUrl = v; },
    (b) => b?.startImageUrl ?? ''
  ),
  ASSET_START_TOP: simpleField(
    (c) => c.assets?.startTop ?? '',
    (c, v) => { c.assets.startTop = v; },
    (b) => b?.assets?.startTop ?? ''
  ),
  ASSET_ALBUM: simpleField(
    (c) => (Array.isArray(c.assets?.album) ? c.assets.album : []),
    (c, v) => { c.assets.album = structuredClone(Array.isArray(v) ? v : []); },
    (b) => (Array.isArray(b?.assets?.album) ? b.assets.album : [])
  ),
  ASSET_STRUK_STRIP: simpleField(
    (c) => c.assets?.strukStrip ?? '',
    (c, v) => { c.assets.strukStrip = v; },
    (b) => b?.assets?.strukStrip ?? ''
  ),
  ASSET_STRUK_BG: simpleField(
    (c) => c.assets?.strukBg ?? '',
    (c, v) => { c.assets.strukBg = v; },
    (b) => b?.assets?.strukBg ?? ''
  ),
  PPTHUMB: simpleField(
    (c) => c.ppthumb ?? '',
    (c, v) => { c.ppthumb = v; },
    (b) => b?.ppthumb ?? ''
  ),
};

function assertWhitelistedKey(key) {
  if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || !Object.hasOwn(CONFIG_FIELDS, key)) {
    throw new Error(`Key config tidak diizinkan atau tidak dikenal: ${String(key)}`);
  }
}

/**
 * Parse a Force Join channel entry from string (`@username`, `Nama|@username`,
 * `Nama|-100123456|https://t.me/+invite`) or JSON/object.
 * Returns `null` when the entry cannot be parsed into a valid channel config.
 * @param {string | Record<string, any>} rawText
 * @returns {{ name?: string, username?: string, id?: number|string, url?: string } | null}
 */
export function parseForceJoinChannelEntry(rawText) {
  if (rawText === null || rawText === undefined) return null;

  if (typeof rawText === 'object' && !Array.isArray(rawText)) {
    const name = rawText.name !== undefined ? String(rawText.name).trim() : '';
    const uname = String(rawText.username || '')
      .replace(/^@/, '')
      .replace(/^https?:\/\/t\.me\//i, '')
      .trim();
    const idRaw = rawText.id;
    const id =
      idRaw !== undefined && idRaw !== null && String(idRaw).trim() !== ''
        ? /^-?\d+$/.test(String(idRaw).trim()) && Number.isSafeInteger(Number(idRaw))
          ? Number(idRaw)
          : String(idRaw).trim()
        : undefined;
    const url = rawText.url
      ? String(rawText.url).trim()
      : uname
        ? `https://t.me/${uname}`
        : '';

    if ((!uname && id === undefined) || !url) return null;
    const out = {};
    if (name) out.name = name;
    if (uname) out.username = uname;
    if (id !== undefined) out.id = id;
    out.url = url;
    return out;
  }

  const trimmed = String(rawText).trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parseForceJoinChannelEntry(parsed);
    } catch {
      return null;
    }
  }

  if (trimmed.includes('|')) {
    const parts = trimmed.split('|').map((p) => p.trim());
    if (parts.length === 2) {
      const [name, target] = parts;
      if (!name || !target) return null;
      const base = parseForceJoinChannelEntry(target);
      if (!base) return null;
      return { ...base, name };
    }
    if (parts.length >= 3) {
      const [name, idOrUser, url] = parts;
      if (!name || !idOrUser || !url) return null;
      if (/^-?\d+$/.test(idOrUser)) {
        const idVal = Number.isSafeInteger(Number(idOrUser)) ? Number(idOrUser) : idOrUser;
        return { name, id: idVal, url };
      }
      const uname = idOrUser
        .replace(/^@/, '')
        .replace(/^https?:\/\/t\.me\//i, '')
        .trim();
      if (!uname) return null;
      return { name, username: uname, url };
    }
    return null;
  }

  // Single token: @username, username, or https://t.me/username (not invite +link without id)
  if (/^https?:\/\/t\.me\/\+/i.test(trimmed) || /^t\.me\/\+/i.test(trimmed)) {
    return null;
  }
  if (/^-?\d+$/.test(trimmed)) {
    return null;
  }

  const uname = trimmed
    .replace(/^https?:\/\/t\.me\//i, '')
    .replace(/^t\.me\//i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '')
    .trim();
  if (!uname || /\s/.test(uname)) return null;

  return {
    name: uname,
    username: uname,
    url: `https://t.me/${uname}`,
  };
}

function coerceHargaVps(value) {
  let obj = value;
  if (typeof obj === 'string') {
    const trimmed = obj.trim();
    obj = trimmed ? JSON.parse(trimmed) : {};
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('HARGA_VPS harus berupa object JSON');
  }
  const next = {};
  for (const [tier, specs] of Object.entries(obj)) {
    if (!specs || typeof specs !== 'object' || Array.isArray(specs)) continue;
    next[tier] = {};
    for (const [spec, price] of Object.entries(specs)) {
      const numVal = Number(price);
      if (!Number.isFinite(numVal) || numVal < 0) {
        throw new Error(`Harga VPS tidak valid untuk ${tier}.${spec}`);
      }
      next[tier][spec] = numVal;
    }
  }
  return next;
}

function coerceOverrideValue(key, value) {
  assertWhitelistedKey(key);
  const meta = CONFIG_FIELDS[key];

  switch (meta.type) {
    case 'number': {
      if (value === '' || value === null || value === undefined) {
        throw new Error(`Nilai ${key} harus berupa angka >= 0`);
      }
      const n = Number(typeof value === 'string' ? value.trim() : value);
      if (!Number.isFinite(n) || n < 0) {
        throw new Error(`Nilai ${key} harus berupa angka valid >= 0`);
      }
      return n;
    }
    case 'boolean': {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'number') {
        if (value === 1) return true;
        if (value === 0) return false;
      }
      const norm = String(value ?? '').trim().toLowerCase();
      if (['true', '1', 'yes', 'y', 'on', 'aktif'].includes(norm)) return true;
      if (['false', '0', 'no', 'n', 'off', 'nonaktif'].includes(norm)) return false;
      throw new Error(`Nilai ${key} harus berupa boolean (true/false)`);
    }
    case 'url': {
      const s = String(value ?? '').trim();
      if (s !== '' && !/^https?:\/\/\S+/i.test(s)) {
        throw new Error(`Nilai ${key} harus berupa URL http:// atau https:// yang valid`);
      }
      return s;
    }
    case 'photo':
    case 'string': {
      return String(value ?? '').trim();
    }
    case 'album': {
      let arr = value;
      if (typeof arr === 'string') {
        const trimmed = arr.trim();
        if (!trimmed) {
          arr = [];
        } else if (trimmed.startsWith('[')) {
          arr = JSON.parse(trimmed);
        } else {
          arr = trimmed.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
        }
      }
      if (!Array.isArray(arr)) {
        throw new Error(`${key} harus berupa array URL/path`);
      }
      return arr.map((x) => String(x ?? '').trim()).filter(Boolean);
    }
    case 'force_join_channels': {
      let arr = value;
      if (typeof arr === 'string') {
        const trimmed = arr.trim();
        if (!trimmed) {
          arr = [];
        } else if (trimmed.startsWith('[')) {
          arr = JSON.parse(trimmed);
        } else {
          arr = trimmed.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
        }
      }
      if (!Array.isArray(arr)) {
        throw new Error(`${key} harus berupa array channel`);
      }
      return arr.map((entry) => {
        const parsed = parseForceJoinChannelEntry(entry);
        if (!parsed) {
          throw new Error(`Format channel force join tidak valid: ${JSON.stringify(entry)}`);
        }
        return parsed;
      });
    }
    case 'harga_vps': {
      return coerceHargaVps(value);
    }
    default:
      return value;
  }
}

function sanitizeOverridesMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(CONFIG_FIELDS, k)) continue;
    try {
      clean[k] = coerceOverrideValue(k, v);
    } catch (err) {
      console.warn(`[configOverrideRepo] Override '${k}' diabaikan karena tidak valid: ${err.message}`);
    }
  }
  return clean;
}

/**
 * Read persisted config overrides from `database/config_overrides.json` synchronously.
 * @returns {Record<string, any>}
 */
export function readOverrides() {
  const raw = readJsonSync(DB_PATHS.configOverrides, {});
  return sanitizeOverridesMap(raw);
}

/**
 * Atomically write sanitized config overrides to `database/config_overrides.json`.
 * @param {Record<string, any>} obj
 * @returns {Record<string, any>}
 */
export function writeOverrides(obj) {
  const clean = sanitizeOverridesMap(obj);
  writeJsonAtomicSync(DB_PATHS.configOverrides, clean);
  return clean;
}

/**
 * Atomically set a single whitelisted config override under file lock.
 * @param {string} key
 * @param {any} value
 * @returns {Promise<Record<string, any>>}
 */
export async function setOverride(key, value) {
  const coerced = coerceOverrideValue(key, value);
  return updateJsonLocked(DB_PATHS.configOverrides, {}, (current) => {
    const clean = sanitizeOverridesMap(current);
    clean[key] = coerced;
    return clean;
  });
}

/**
 * Atomically remove a single config override under file lock.
 * @param {string} key
 * @returns {Promise<Record<string, any>>}
 */
export async function resetOverride(key) {
  assertWhitelistedKey(key);
  return updateJsonLocked(DB_PATHS.configOverrides, {}, (current) => {
    const clean = sanitizeOverridesMap(current);
    delete clean[key];
    return clean;
  });
}

/**
 * Atomically clear all config overrides under file lock.
 * @returns {Promise<Record<string, any>>}
 */
export async function resetAllOverrides() {
  return updateJsonLocked(DB_PATHS.configOverrides, {}, () => ({}));
}

/**
 * Restore all whitelisted paths on `targetConfig` from `baseSnapshot`,
 * then apply each valid override in `overrides` cleanly in-place.
 * @param {Record<string, any>} targetConfig
 * @param {Record<string, any>} overrides
 * @param {Record<string, any>} baseSnapshot
 * @returns {Record<string, any>}
 */
export function applyOverridesToConfig(targetConfig, overrides, baseSnapshot) {
  if (!targetConfig || typeof targetConfig !== 'object') {
    throw new TypeError('targetConfig harus berupa object');
  }
  ensureNestedContainers(targetConfig);
  const safeBase = baseSnapshot ? structuredClone(baseSnapshot) : {};

  for (const key of Object.keys(CONFIG_FIELDS)) {
    FIELD_BINDINGS[key].restore(targetConfig, safeBase);
  }

  const cleanOverrides = sanitizeOverridesMap(overrides);
  for (const [key, val] of Object.entries(cleanOverrides)) {
    FIELD_BINDINGS[key].apply(targetConfig, val);
  }

  return targetConfig;
}

/**
 * Read current live value for a whitelisted config key from `targetConfig`.
 * @param {Record<string, any>} targetConfig
 * @param {string} key
 */
export function getConfigFieldValue(targetConfig, key) {
  assertWhitelistedKey(key);
  return FIELD_BINDINGS[key].get(targetConfig || {});
}

/**
 * Format a config field value for safe Telegram/terminal display (masks secrets).
 * @param {Record<string, any>} targetConfig
 * @param {string} key
 * @returns {string}
 */
export function formatFieldValue(targetConfig, key) {
  assertWhitelistedKey(key);
  const meta = CONFIG_FIELDS[key];
  const val = getConfigFieldValue(targetConfig, key);

  if (meta.secret) {
    const raw = String(val ?? '').trim();
    if (!raw) return '(kosong)';
    if (raw.length <= 8) {
      return raw.length >= 4 ? `${raw.slice(0, 2)}…${raw.slice(-2)}` : '****';
    }
    return `${raw.slice(0, 4)}…${raw.slice(-4)}`;
  }

  switch (meta.type) {
    case 'boolean':
      return val ? 'Aktif (true)' : 'Nonaktif (false)';
    case 'number': {
      const n = Number(val ?? 0);
      if (key.startsWith('HARGA_')) {
        return `Rp ${n.toLocaleString('id-ID')}`;
      }
      return String(n);
    }
    case 'album': {
      if (!Array.isArray(val) || val.length === 0) return '(kosong)';
      return `${val.length} foto`;
    }
    case 'force_join_channels': {
      if (!Array.isArray(val) || val.length === 0) return '(kosong)';
      const labels = val.map((c) => {
        if (typeof c === 'string') return c;
        if (c?.username) return `@${String(c.username).replace(/^@/, '')}`;
        return c?.name || String(c?.id || 'Channel');
      });
      return `${val.length} channel (${labels.join(', ')})`;
    }
    case 'harga_vps': {
      if (!val || typeof val !== 'object' || Object.keys(val).length === 0) return '(kosong)';
      const tiers = Object.keys(val).filter((t) => val[t] && Object.keys(val[t]).length > 0);
      return tiers.length > 0 ? `Tier: ${tiers.join(', ')}` : '(kosong)';
    }
    default: {
      const s = String(val ?? '').trim();
      return s || '(kosong)';
    }
  }
}

/**
 * Return a new cloned `hargaVPS` object with updated price for a tier & spec (or `'all'` specs).
 * @param {Record<string, Record<string, number>>} currentHargaVps
 * @param {string} tier
 * @param {string} specOrAll
 * @param {number|string} price
 * @returns {Record<string, Record<string, number>>}
 */
export function updateHargaVpsSpec(currentHargaVps, tier, specOrAll, price) {
  const numPrice = Number(price);
  if (!Number.isFinite(numPrice) || numPrice < 0) {
    throw new Error('Harga VPS harus berupa angka valid >= 0');
  }

  const tierKey = String(tier || '').trim();
  const specKey = String(specOrAll || '').trim();
  if (!tierKey || !specKey) {
    throw new Error('Tier dan spesifikasi VPS wajib diisi');
  }

  const baseObj =
    currentHargaVps && typeof currentHargaVps === 'object' && !Array.isArray(currentHargaVps)
      ? structuredClone(currentHargaVps)
      : {};

  const targetTiers = tierKey === 'all' ? ['low', 'medium', 'high'] : [tierKey];
  for (const t of targetTiers) {
    if (!baseObj[t] || typeof baseObj[t] !== 'object' || Array.isArray(baseObj[t])) {
      baseObj[t] = {};
    }
    if (specKey === 'all' || specKey === '*') {
      const keys = new Set([...DEFAULT_VPS_SPECS, ...Object.keys(baseObj[t])]);
      for (const k of keys) {
        baseObj[t][k] = numPrice;
      }
    } else {
      baseObj[t][specKey] = numPrice;
    }
  }

  return baseObj;
}

export default {
  FORBIDDEN_KEYS,
  CONFIG_CATEGORIES,
  CONFIG_FIELDS,
  readOverrides,
  writeOverrides,
  setOverride,
  resetOverride,
  resetAllOverrides,
  applyOverridesToConfig,
  getConfigFieldValue,
  formatFieldValue,
  parseForceJoinChannelEntry,
  updateHargaVpsSpec,
};
