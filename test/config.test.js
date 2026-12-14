import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadEnvMap, str, num, bool, json, csv } from '../src/config/env.js';

describe('config & env helpers', () => {
  let tmpRoot;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rara-test-config-'));
  });

  after(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  describe('loadEnvMap', () => {
    it('parses comments, quotes, empty values, export prefix, and inline comments', () => {
      const envPath = path.join(tmpRoot, '.env');
      fs.writeFileSync(
        envPath,
        [
          '# Full line comment',
          '   ',
          'PLAIN=hello',
          'DOUBLE_QUOTED="hello world"',
          "SINGLE_QUOTED='single value'",
          'EMPTY_VAL=',
          'EMPTY_QUOTED=""',
          'INLINE_COMMENT=abc # trailing comment',
          'export EXPORTED_KEY=exported_val',
          'INVALID-KEY=ignored',
          'NO_EQUALS_LINE',
        ].join('\n'),
        'utf8'
      );

      const parsed = loadEnvMap(envPath);
      assert.deepEqual(parsed, {
        PLAIN: 'hello',
        DOUBLE_QUOTED: 'hello world',
        SINGLE_QUOTED: 'single value',
        EMPTY_VAL: '',
        EMPTY_QUOTED: '',
        INLINE_COMMENT: 'abc',
        EXPORTED_KEY: 'exported_val',
      });
    });

    it('returns empty object when .env file does not exist', () => {
      const missing = path.join(tmpRoot, 'missing.env');
      assert.deepEqual(loadEnvMap(missing), {});
    });

    it('gives process.env precedence over file envMap values', () => {
      const key = 'RARA_TEST_PRECEDENCE_KEY';
      const envMap = { [key]: 'from_file' };
      const prev = process.env[key];

      try {
        delete process.env[key];
        assert.equal(str(key, 'fallback', envMap), 'from_file');

        process.env[key] = 'from_process_env';
        assert.equal(str(key, 'fallback', envMap), 'from_process_env');
      } finally {
        if (prev === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = prev;
        }
      }
    });
  });

  describe('type parsing helpers (str, num, bool, json, csv)', () => {
    const sampleMap = {
      STR_VAL: 'RaraBot',
      NUM_INT: '123',
      NUM_FLOAT: '45.5',
      NUM_BAD: 'not-a-number',
      BOOL_TRUE_1: 'true',
      BOOL_TRUE_2: 'YES',
      BOOL_TRUE_3: '1',
      BOOL_TRUE_4: 'on',
      BOOL_FALSE_1: 'false',
      BOOL_FALSE_2: 'no',
      BOOL_FALSE_3: '0',
      BOOL_FALSE_4: 'OFF',
      BOOL_UNKNOWN: 'maybe',
      JSON_ARR: '["a", "b", 3]',
      JSON_OBJ: '{"enabled": true, "limit": 5}',
      JSON_BAD: '{broken',
      CSV_LIST: ' alpha , beta , , gamma ',
      CSV_EMPTY: '   ,  ',
    };

    it('str returns string value or fallback', () => {
      assert.equal(str('STR_VAL', 'default', sampleMap), 'RaraBot');
      assert.equal(str('MISSING_KEY', 'default', sampleMap), 'default');
    });

    it('num parses finite numbers and falls back on empty/invalid values', () => {
      assert.equal(num('NUM_INT', 0, sampleMap), 123);
      assert.equal(num('NUM_FLOAT', 0, sampleMap), 45.5);
      assert.equal(num('NUM_BAD', 99, sampleMap), 99);
      assert.equal(num('MISSING_KEY', 77, sampleMap), 77);
    });

    it('bool parses truthy/falsy flags and falls back on unrecognized values', () => {
      assert.equal(bool('BOOL_TRUE_1', false, sampleMap), true);
      assert.equal(bool('BOOL_TRUE_2', false, sampleMap), true);
      assert.equal(bool('BOOL_TRUE_3', false, sampleMap), true);
      assert.equal(bool('BOOL_TRUE_4', false, sampleMap), true);

      assert.equal(bool('BOOL_FALSE_1', true, sampleMap), false);
      assert.equal(bool('BOOL_FALSE_2', true, sampleMap), false);
      assert.equal(bool('BOOL_FALSE_3', true, sampleMap), false);
      assert.equal(bool('BOOL_FALSE_4', true, sampleMap), false);

      assert.equal(bool('BOOL_UNKNOWN', true, sampleMap), true);
      assert.equal(bool('MISSING_KEY', false, sampleMap), false);
    });

    it('json parses valid JSON and falls back cleanly on invalid JSON', () => {
      assert.deepEqual(json('JSON_ARR', [], sampleMap), ['a', 'b', 3]);
      assert.deepEqual(json('JSON_OBJ', {}, sampleMap), { enabled: true, limit: 5 });
      assert.deepEqual(json('MISSING_KEY', { fallback: 1 }, sampleMap), { fallback: 1 });

      const origWarn = console.warn;
      const warnings = [];
      console.warn = (...args) => warnings.push(args.join(' '));
      let parsedBad;
      try {
        parsedBad = json('JSON_BAD', ['safe'], sampleMap);
      } finally {
        console.warn = origWarn;
      }

      assert.deepEqual(parsedBad, ['safe']);
      assert.ok(warnings.some((w) => w.includes('JSON_BAD')));
    });

    it('csv splits comma-separated values cleanly and falls back when empty', () => {
      assert.deepEqual(csv('CSV_LIST', [], sampleMap), ['alpha', 'beta', 'gamma']);
      assert.deepEqual(csv('CSV_EMPTY', ['default'], sampleMap), ['default']);
      assert.deepEqual(csv('MISSING_KEY', ['x'], sampleMap), ['x']);
    });
  });

  describe('config default export', () => {
    it('exposes expected top-level sections and does not hardcode @ispanzxiorzy in watermark', async () => {
      const prevUsername = process.env.OWNER_USERNAME;
      const prevUser = process.env.OWNER_USER;

      // Isolate config code behavior from any local .env owner username
      process.env.OWNER_USERNAME = '';
      process.env.OWNER_USER = '';

      try {
        const mod = await import(`../src/config/index.js?test=${Date.now()}`);
        const cfg = mod.default;

        assert.equal(typeof cfg, 'object');
        assert.notEqual(cfg, null);

        const expectedKeys = [
          'botToken',
          'ownerId',
          'ownerIds',
          'watermark',
          'license',
          'apikeys',
          'assets',
          'terms',
          'reactions',
          'typing',
          'forceJoin',
          'kipay',
          'panel',
          'panellegal',
          'roles',
          'ApiDO',
        ];
        for (const key of expectedKeys) {
          assert.ok(key in cfg, `Expected config.${key} to exist`);
        }

        assert.ok(Array.isArray(cfg.ownerIds));
        assert.ok(Array.isArray(cfg.ApiDO));
        assert.equal(typeof cfg.watermark, 'string');
        assert.ok(cfg.watermark.length > 0);
        assert.equal(cfg.watermark.toLowerCase().includes('@ispanzxiorzy'), false);
      } finally {
        if (prevUsername === undefined) delete process.env.OWNER_USERNAME;
        else process.env.OWNER_USERNAME = prevUsername;

        if (prevUser === undefined) delete process.env.OWNER_USER;
        else process.env.OWNER_USER = prevUser;
      }
    });
  });
});
