import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createConfiguredBot } from '../src/index.js';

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
  return results.sort();
}

describe('smoke imports & bot wiring', () => {
  it('discovers and dynamically imports all >= 50 modules under src/', async () => {
    const files = collectJsFiles(SRC_DIR);
    assert.ok(files.length >= 50, `Expected at least 50 modules under src/, found ${files.length}`);

    const loaded = [];
    for (const filePath of files) {
      const mod = await import(pathToFileURL(filePath).href);
      assert.ok(mod && typeof mod === 'object', `Failed to load module: ${filePath}`);
      loaded.push(path.relative(ROOT_DIR, filePath));
    }

    assert.equal(loaded.length, files.length);
  });

  it('createConfiguredBot returns a valid Telegraf bot instance without launching polling', () => {
    const bot = createConfiguredBot({
      token: '123456:TEST_TOKEN',
      migrate: false,
      validate: false,
    });

    assert.ok(bot && typeof bot === 'object');
    assert.equal(typeof bot.launch, 'function');
    assert.equal(typeof bot.stop, 'function');
    assert.equal(typeof bot.handleUpdate, 'function');
    assert.equal(typeof bot.use, 'function');
    assert.ok(bot.telegram && typeof bot.telegram.sendMessage === 'function');
    assert.equal(bot.telegram.token, '123456:TEST_TOKEN');
  });
});
