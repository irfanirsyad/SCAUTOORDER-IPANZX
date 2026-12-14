import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getOwnerIdList, isOwner, requireOwner } from '../src/core/auth.js';
import { BACKUP_IGNORE_PATTERNS } from '../src/services/backup.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

describe('auth & security guarantees', () => {
  describe('isOwner & requireOwner', () => {
    const owners = getOwnerIdList();
    const ownerId = owners[0];
    const nonOwnerId = '999999999999999';

    it('isOwner recognizes configured owner IDs and rejects non-owners/empty values', () => {
      assert.ok(owners.length > 0, 'Expected at least one configured owner ID');
      assert.equal(owners.includes(nonOwnerId), false);

      assert.equal(isOwner(ownerId), true);
      if (/^\d+$/.test(ownerId)) {
        assert.equal(isOwner(Number(ownerId)), true);
      }
      assert.equal(isOwner(nonOwnerId), false);
      assert.equal(isOwner(null), false);
      assert.equal(isOwner(undefined), false);
      assert.equal(isOwner(''), false);
    });

    it('requireOwner rejects non-owner callback query with alert and returns false', async () => {
      const alerts = [];
      const replies = [];
      const mockCtx = {
        from: { id: Number(nonOwnerId) },
        callbackQuery: { id: 'cb-unauth-1' },
        async answerCbQuery(text, opts) {
          alerts.push({ text, opts });
        },
        async reply(text) {
          replies.push(text);
        },
      };

      const allowed = await requireOwner(mockCtx);
      assert.equal(allowed, false);
      assert.equal(alerts.length, 1);
      assert.equal(alerts[0].opts?.show_alert, true);
      assert.equal(replies.length, 0);
    });

    it('requireOwner rejects non-owner message with reply and returns false', async () => {
      const replies = [];
      const mockCtx = {
        from: { id: Number(nonOwnerId) },
        async reply(text) {
          replies.push(text);
        },
      };

      const allowed = await requireOwner(mockCtx, 'Akses ditolak');
      assert.equal(allowed, false);
      assert.deepEqual(replies, ['Akses ditolak']);
    });

    it('requireOwner allows owner and returns true without sending rejection', async () => {
      const alerts = [];
      const replies = [];
      const mockCtx = {
        from: { id: ownerId },
        callbackQuery: { id: 'cb-owner-1' },
        async answerCbQuery(text, opts) {
          alerts.push({ text, opts });
        },
        async reply(text) {
          replies.push(text);
        },
      };

      const allowed = await requireOwner(mockCtx);
      assert.equal(allowed, true);
      assert.equal(alerts.length, 0);
      assert.equal(replies.length, 0);
    });
  });

  describe('BACKUP_IGNORE_PATTERNS', () => {
    it('explicitly excludes .env, .env.*, node_modules/**, .git/**, and *.zip', () => {
      assert.ok(Array.isArray(BACKUP_IGNORE_PATTERNS));
      for (const requiredPattern of ['.env', '.env.*', 'node_modules/**', '.git/**', '*.zip']) {
        assert.ok(
          BACKUP_IGNORE_PATTERNS.includes(requiredPattern),
          `Expected BACKUP_IGNORE_PATTERNS to include "${requiredPattern}"`
        );
      }
    });
  });

  describe('static security audit across src/**/*.js', () => {
    const srcFiles = collectJsFiles(SRC_DIR);

    it('contains zero occurrences of @ispanzxiorzy across all src/**/*.js files', () => {
      assert.ok(srcFiles.length > 0);
      const hits = [];
      for (const file of srcFiles) {
        const content = fs.readFileSync(file, 'utf8');
        if (content.toLowerCase().includes('@ispanzxiorzy')) {
          hits.push(path.relative(ROOT_DIR, file));
        }
      }
      assert.deepEqual(hits, [], `Found forbidden @ispanzxiorzy in: ${hits.join(', ')}`);
    });

    it('contains zero occurrences of legacy typo PURCHase_APP across all src/**/*.js files', () => {
      const hits = [];
      for (const file of srcFiles) {
        const content = fs.readFileSync(file, 'utf8');
        if (content.includes('PURCHase_APP')) {
          hits.push(path.relative(ROOT_DIR, file));
        }
      }
      assert.deepEqual(hits, [], `Found legacy typo PURCHase_APP in: ${hits.join(', ')}`);
    });

    it('enforces requireOwner inside delete_sc_ handler in src/bot/handlers/owner.js', () => {
      const ownerPath = path.join(SRC_DIR, 'bot', 'handlers', 'owner.js');
      const source = fs.readFileSync(ownerPath, 'utf8');

      const match = source.match(/bot\.action\(\/\^delete_sc_\(\\d\+\)\$\/,\s*async\s*\(ctx\)\s*=>\s*\{([\s\S]*?)\n\s*\}\);/);
      assert.ok(match, 'Expected bot.action(/^delete_sc_(\\d+)$/) handler in owner.js');

      const body = match[1];
      assert.match(body, /if\s*\(\s*!\s*await\s+requireOwner\(ctx\)\s*\)\s*return\s*;/);
    });

    it('wires all owner settings button actions with requireOwner guards', () => {
      const ownerPath = path.join(SRC_DIR, 'bot', 'handlers', 'owner.js');
      const source = fs.readFileSync(ownerPath, 'utf8');
      const requiredActions = [
        'owner_audio_menu',
        'owner_audio_set',
        'owner_audio_del',
        'owner_test_menu',
        'owner_run_testrestok',
        'owner_run_testadmin',
        'owner_run_testnotif',
        'kipay_sim_prompt',
      ];
      for (const action of requiredActions) {
        const re = new RegExp(`bot\\.action\\('${action}',\\s*async\\s*\\(ctx\\)\\s*=>\\s*\\{([\\s\\S]*?)\\n\\s*\\}\\);`);
        const m = source.match(re);
        assert.ok(m, `Expected bot.action('${action}') handler in owner.js`);
        assert.match(m[1], /if\s*\(\s*!\s*await\s+requireOwner\(ctx\)\s*\)\s*return\s*;/);
      }
      const simNow = source.match(/bot\.action\(\/\^kipay_sim_now:\(\.\+\)\$\/,\s*async\s*\(ctx\)\s*=>\s*\{([\s\S]*?)\n\s*\}\);/);
      assert.ok(simNow, 'Expected kipay_sim_now regex handler in owner.js');
      assert.match(simNow[1], /if\s*\(\s*!\s*await\s+requireOwner\(ctx\)\s*\)\s*return\s*;/);
    });
  });
});
