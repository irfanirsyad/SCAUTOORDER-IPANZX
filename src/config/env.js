import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const DEFAULT_ENV_PATH = path.join(ROOT_DIR, '.env');

/**
 * Dependency-free `.env` parser.
 * Supports `#` comments, empty lines, `export KEY=VALUE`, single/double quotes,
 * and inline comments (` #...`).
 */
export function loadEnvMap(envPath = DEFAULT_ENV_PATH) {
  const out = {};
  let text = '';

  try {
    text = fs.readFileSync(envPath, 'utf8');
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn(`[env] Gagal membaca file env (${envPath}): ${err.message}`);
    }
    return out;
  }

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();

    const eq = line.indexOf('=');
    if (eq < 0) continue;

    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = line.slice(eq + 1).trim();
    const isDoubleQuoted = value.startsWith('"') && value.endsWith('"') && value.length >= 2;
    const isSingleQuoted = value.startsWith("'") && value.endsWith("'") && value.length >= 2;

    if (isDoubleQuoted || isSingleQuoted) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(' #');
      if (commentIdx >= 0) {
        value = value.slice(0, commentIdx).trim();
      }
    }

    out[key] = value;
  }

  return out;
}

const defaultFileEnv = loadEnvMap(DEFAULT_ENV_PATH);

function readRaw(key, envMap = defaultFileEnv) {
  return process.env[key] !== undefined ? process.env[key] : envMap[key];
}

export function str(key, fallback = '', envMap = defaultFileEnv) {
  const v = readRaw(key, envMap);
  return v === undefined || v === null ? fallback : String(v);
}

export function num(key, fallback = 0, envMap = defaultFileEnv) {
  const v = str(key, '', envMap);
  if (v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function bool(key, fallback = false, envMap = defaultFileEnv) {
  const v = str(key, '', envMap).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return fallback;
}

export function json(key, fallback, envMap = defaultFileEnv) {
  const v = str(key, '', envMap).trim();
  if (!v) return fallback;
  try {
    return JSON.parse(v);
  } catch (err) {
    console.warn(`[env] Nilai JSON tidak valid untuk ${key}: ${err.message}`);
    return fallback;
  }
}

export function csv(key, fallback = [], envMap = defaultFileEnv) {
  const v = str(key, '', envMap).trim();
  if (!v) return fallback;
  const items = v
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}
