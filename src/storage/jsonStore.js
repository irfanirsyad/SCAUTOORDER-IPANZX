import fs from 'node:fs';
import path from 'node:path';

/** Per-file async mutex queues keyed by resolved absolute path */
const fileLocks = new Map();

/**
 * Deep-clone a JSON-compatible fallback value.
 * @template T
 * @param {T} value
 * @returns {T}
 */
function cloneFallback(value) {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  return structuredClone(value);
}

/**
 * Ensure a directory exists synchronously.
 * @param {string} dirPath
 */
export function ensureDirSync(dirPath) {
  if (!dirPath) return;
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

/**
 * Read and parse a JSON file synchronously.
 * Returns a deep-cloned fallback on ENOENT or JSON parse failure (logging parse errors).
 * @template T
 * @param {string} filePath
 * @param {T} fallback
 * @returns {T}
 */
export function readJsonSync(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed === undefined ? cloneFallback(fallback) : parsed;
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      console.error(`[jsonStore] Gagal membaca/parse JSON (${filePath}): ${err.message}`);
    }
    return cloneFallback(fallback);
  }
}

/**
 * Atomically write JSON data to a file via a unique temp file + rename.
 * Cleans up temp file on write/rename failure.
 * @param {string} filePath
 * @param {unknown} data
 * @param {{ pretty?: boolean }} [options]
 */
function renameWithRetrySync(tmpPath, filePath) {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      const retryable = err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES');
      if (!retryable) throw err;
      if (attempt === maxAttempts) {
        // Fallback aman di Windows ketika AV/indexer mengunci rename sesaat
        fs.copyFileSync(tmpPath, filePath);
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Best-effort cleanup
        }
        return;
      }
    }
  }
}

export function writeJsonAtomicSync(filePath, data, options = {}) {
  const { pretty = true } = options;
  ensureDirSync(path.dirname(filePath));
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  const payload = JSON.stringify(data, null, pretty ? 2 : 0);

  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    renameWithRetrySync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch (cleanupErr) {
      console.error(`[jsonStore] Gagal hapus file tmp (${tmpPath}): ${cleanupErr.message}`);
    }
    throw err;
  }
}

/**
 * Serialize async operations targeting the same file path using a per-file promise queue.
 * @template T
 * @param {string} filePath
 * @param {() => Promise<T> | T} asyncFn
 * @returns {Promise<T>}
 */
export async function withFileLock(filePath, asyncFn) {
  const key = path.resolve(filePath);
  const prev = fileLocks.get(key) || Promise.resolve();
  const run = prev.then(() => asyncFn(), () => asyncFn());
  const settled = run.then(
    () => {},
    () => {}
  );
  fileLocks.set(key, settled);

  try {
    return await run;
  } finally {
    if (fileLocks.get(key) === settled) {
      fileLocks.delete(key);
    }
  }
}

/**
 * Perform a locked read -> mutate -> atomic write cycle on a JSON file.
 * Supports mutators that mutate in-place (returning void) or return a new value.
 * @template T
 * @param {string} filePath
 * @param {T} fallback
 * @param {(current: T) => T | void | Promise<T | void>} mutator
 * @returns {Promise<T>}
 */
export async function updateJsonLocked(filePath, fallback, mutator) {
  return withFileLock(filePath, async () => {
    const current = readJsonSync(filePath, fallback);
    const result = await mutator(current);
    const nextData = result === undefined ? current : result;
    writeJsonAtomicSync(filePath, nextData);
    return nextData;
  });
}
