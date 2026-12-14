import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import config, {
  applyConfigOverride,
  resetConfigOverride,
  resetAllConfigOverrides,
  getBaseConfigSnapshot,
} from '../src/config/index.js';
import { userState } from '../src/core/state.js';
import { BACKUP_IGNORE_PATTERNS } from '../src/services/backup.js';
import { DB_PATHS } from '../src/storage/paths.js';
import {
  FORBIDDEN_KEYS,
  readOverrides,
  applyOverridesToConfig,
  formatFieldValue,
  parseForceJoinChannelEntry,
  updateHargaVpsSpec,
  deriveScriptSlug,
  deriveScriptPrefix,
} from '../src/storage/repositories/configOverrideRepo.js';
import { classifyUpdate } from '../src/utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

describe('live config editor & override repository', () => {
  let hadOverridesFile = false;
  let originalOverridesRaw = null;
  let baseSnapshot = null;

  before(async () => {
    baseSnapshot = getBaseConfigSnapshot();
    hadOverridesFile = fs.existsSync(DB_PATHS.configOverrides);
    if (hadOverridesFile) {
      originalOverridesRaw = fs.readFileSync(DB_PATHS.configOverrides, 'utf8');
    }
    await resetAllConfigOverrides();
  });

  after(() => {
    if (hadOverridesFile) {
      fs.mkdirSync(path.dirname(DB_PATHS.configOverrides), { recursive: true });
      fs.writeFileSync(DB_PATHS.configOverrides, originalOverridesRaw, 'utf8');
      applyOverridesToConfig(config, readOverrides(), baseSnapshot);
    } else {
      if (fs.existsSync(DB_PATHS.configOverrides)) {
        fs.unlinkSync(DB_PATHS.configOverrides);
      }
      applyOverridesToConfig(config, {}, baseSnapshot);
    }
  });

  describe('applyConfigOverride & resetConfigOverride', () => {
    it('updates BOT_NAME live (syncing scriptName/scriptSlug/scriptPrefix) and resets cleanly', async () => {
      await applyConfigOverride('BOT_NAME', 'Nova Shop Pro');
      assert.equal(config.botName, 'Nova Shop Pro');
      assert.equal(config.scriptName, 'Nova Shop Pro');
      assert.equal(config.scriptSlug, deriveScriptSlug('Nova Shop Pro'));
      assert.equal(config.scriptPrefix, deriveScriptPrefix('Nova Shop Pro'));
      assert.equal(readOverrides().BOT_NAME, 'Nova Shop Pro');

      await resetConfigOverride('BOT_NAME');
      assert.equal(config.botName, baseSnapshot.botName);
      assert.equal(config.scriptName, baseSnapshot.scriptName);
      assert.equal(config.scriptSlug, baseSnapshot.scriptSlug);
      assert.equal(config.scriptPrefix, baseSnapshot.scriptPrefix);
      assert.equal(Object.hasOwn(readOverrides(), 'BOT_NAME'), false);
    });

    it('updates HARGA_ADMIN_PANEL live and resets cleanly', async () => {
      await applyConfigOverride('HARGA_ADMIN_PANEL', '75000');
      assert.equal(config.hargaAdminPanel, 75000);
      assert.match(formatFieldValue(config, 'HARGA_ADMIN_PANEL'), /75\.000/);

      await resetConfigOverride('HARGA_ADMIN_PANEL');
      assert.equal(config.hargaAdminPanel, baseSnapshot.hargaAdminPanel);
    });

    it('updates LINK_RESELLER_VPS live, validates http/https URL, and resets cleanly', async () => {
      await assert.rejects(
        () => applyConfigOverride('LINK_RESELLER_VPS', 'not-a-valid-url'),
        /URL/i
      );

      await applyConfigOverride('LINK_RESELLER_VPS', 'https://t.me/+ResellerVpsInvite');
      assert.equal(config.linkResellerVps, 'https://t.me/+ResellerVpsInvite');

      await resetConfigOverride('LINK_RESELLER_VPS');
      assert.equal(config.linkResellerVps, baseSnapshot.linkResellerVps);
    });

    it('updates PANEL_PLTA live, masks secret in formatFieldValue, and resets cleanly', async () => {
      const secretVal = 'ptla_super_secret_token_987654';
      await applyConfigOverride('PANEL_PLTA', secretVal);
      assert.equal(config.panel.apikey, secretVal);
      assert.equal(config.panellegal.apikey, secretVal);

      const formatted = formatFieldValue(config, 'PANEL_PLTA');
      assert.doesNotMatch(formatted, /super_secret/);
      assert.match(formatted, /^ptla…7654$/);

      await resetConfigOverride('PANEL_PLTA');
      assert.equal(config.panel.apikey, baseSnapshot.panel.apikey);
    });

    it('updates FORCE_JOIN_ENABLED live and resets cleanly', async () => {
      const nextVal = !Boolean(baseSnapshot.forceJoin.enabled);
      await applyConfigOverride('FORCE_JOIN_ENABLED', nextVal);
      assert.equal(config.forceJoin.enabled, nextVal);

      await resetConfigOverride('FORCE_JOIN_ENABLED');
      assert.equal(config.forceJoin.enabled, Boolean(baseSnapshot.forceJoin.enabled));
    });

    it('parses FORCE_JOIN_CHANNELS via parseForceJoinChannelEntry, applies live, and resets cleanly', async () => {
      const ch1 = parseForceJoinChannelEntry('@toko_resmi');
      assert.deepEqual(ch1, {
        name: 'toko_resmi',
        username: 'toko_resmi',
        url: 'https://t.me/toko_resmi',
      });

      const ch2 = parseForceJoinChannelEntry('Info Promo|@promo_store');
      assert.deepEqual(ch2, {
        name: 'Info Promo',
        username: 'promo_store',
        url: 'https://t.me/promo_store',
      });

      const ch3 = parseForceJoinChannelEntry('VIP Channel|-1001234567890|https://t.me/+AbCdEf');
      assert.deepEqual(ch3, {
        name: 'VIP Channel',
        id: -1001234567890,
        url: 'https://t.me/+AbCdEf',
      });

      assert.equal(parseForceJoinChannelEntry('https://t.me/+OnlyInviteWithoutId'), null);
      assert.equal(parseForceJoinChannelEntry('123456789'), null);

      await applyConfigOverride('FORCE_JOIN_CHANNELS', [ch1, ch3]);
      assert.equal(config.forceJoin.channels.length, 2);
      assert.equal(config.forceJoin.channels[1].id, -1001234567890);

      await resetConfigOverride('FORCE_JOIN_CHANNELS');
      assert.deepEqual(config.forceJoin.channels, baseSnapshot.forceJoin.channels);
    });

    it('updates HARGA_VPS via updateHargaVpsSpec (single & all), applies live, and resets cleanly', async () => {
      const step1 = updateHargaVpsSpec(config.hargaVPS, 'low', '2c2', 18000);
      assert.equal(step1.low['2c2'], 18000);

      const step2 = updateHargaVpsSpec(step1, 'medium', 'all', 45000);
      assert.equal(step2.medium['2c2'], 45000);
      assert.equal(step2.medium['8c4_intel'], 45000);

      await applyConfigOverride('HARGA_VPS', step2);
      assert.equal(config.hargaVPS.low['2c2'], 18000);
      assert.equal(config.hargaVPS.medium['8c4_intel'], 45000);

      await resetConfigOverride('HARGA_VPS');
      assert.deepEqual(config.hargaVPS, baseSnapshot.hargaVPS);
    });
  });

  describe('security & backup guarantees', () => {
    it('rejects forbidden keys (BOT_TOKEN, OWNER_ID, OWNER_IDS)', async () => {
      for (const forbidden of ['BOT_TOKEN', 'OWNER_ID', 'OWNER_IDS']) {
        assert.equal(FORBIDDEN_KEYS.has(forbidden), true);
        await assert.rejects(
          () => applyConfigOverride(forbidden, 'hacked'),
          /tidak diizinkan/i
        );
        await assert.rejects(
          () => resetConfigOverride(forbidden),
          /tidak diizinkan/i
        );
      }
    });

    it('BACKUP_IGNORE_PATTERNS includes database/config_overrides.json', () => {
      assert.ok(
        BACKUP_IGNORE_PATTERNS.includes('database/config_overrides.json'),
        'Expected BACKUP_IGNORE_PATTERNS to exclude database/config_overrides.json'
      );
    });

    it('logger.classifyUpdate redacts WAITING_CONFIG_VALUE when isSecret is true', () => {
      const uid = 888777666;
      try {
        userState[uid] = {
          step: 'WAITING_CONFIG_VALUE',
          key: 'PANEL_PLTA',
          isSecret: true,
        };
        const redacted = classifyUpdate({
          from: { id: uid },
          message: { text: 'ptla_very_secret_api_key_xyz' },
        });
        assert.equal(redacted.tag, 'MSG');
        assert.match(redacted.detail, /REDACTED/);
        assert.doesNotMatch(redacted.detail, /very_secret/);

        userState[uid] = {
          step: 'WAITING_CONFIG_VALUE',
          key: 'BOT_NAME',
          isSecret: false,
        };
        const visible = classifyUpdate({
          from: { id: uid },
          message: { text: 'My Public Store' },
        });
        assert.equal(visible.tag, 'MSG');
        assert.match(visible.detail, /My Public Store/);
      } finally {
        delete userState[uid];
      }
    });

    it('static security audit: every bot.action(...) in configEditor.js enforces requireOwner(ctx)', () => {
      const editorPath = path.join(ROOT_DIR, 'src', 'bot', 'handlers', 'configEditor.js');
      const source = fs.readFileSync(editorPath, 'utf8');

      const actionRegex = /bot\.action\(([^,]+),\s*async\s*\(ctx\)\s*=>\s*\{([\s\S]*?)\n\s*\}\);/g;
      const matches = [...source.matchAll(actionRegex)];
      assert.ok(matches.length >= 10, `Expected >= 10 bot.action handlers, found ${matches.length}`);

      for (const m of matches) {
        const pattern = m[1].trim();
        const body = m[2];
        assert.match(
          body,
          /^\s*if\s*\(\s*!\s*await\s+requireOwner\(ctx\)\s*\)\s*return\s*;/,
          `Action ${pattern} must start with requireOwner(ctx) guard`
        );
      }

      // Ensure owner.js links to owner_config_menu
      const ownerSource = fs.readFileSync(
        path.join(ROOT_DIR, 'src', 'bot', 'handlers', 'owner.js'),
        'utf8'
      );
      assert.match(ownerSource, /owner_config_menu/);
    });
  });
});
