// Neon Postgres persistence. The local SQLite database remains the fast,
// synchronous working store; every write is mirrored into Neon so login data,
// LLM config, profile data and related records survive host restarts.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Pool } = require('pg');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = process.env.DATABASE_PATH || path.join(DATA_DIR, 'tria.sqlite');
const ENV_FILE = path.join(ROOT, '.env');
const RESTORE_WORKER = path.join(__dirname, 'neon-restore.mjs');

const TABLES = [
  'users',
  'sessions',
  'password_resets',
  'usage',
  'user_documents',
  'user_profiles',
  'user_llm_configs',
  'profile_photos',
  'migrations',
];

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL DEFAULT 'free',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    login_id TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_activity TEXT,
    remember INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_resets_expiry ON password_resets(expires_at);

  CREATE TABLE IF NOT EXISTS usage (
    user_id TEXT NOT NULL,
    month TEXT NOT NULL,
    feature TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month, feature)
  );

  CREATE TABLE IF NOT EXISTS user_documents (
    user_id TEXT NOT NULL,
    doc_key TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, doc_key)
  );

  CREATE TABLE IF NOT EXISTS user_profiles (
    user_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_llm_configs (
    user_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS profile_photos (
    user_id TEXT PRIMARY KEY,
    ext TEXT NOT NULL,
    mime TEXT NOT NULL,
    original_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    data BYTEA NOT NULL,
    uploaded_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
`;

function readEnvFile() {
  const out = {};
  try {
    const text = fs.readFileSync(ENV_FILE, 'utf8');
    text.split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eq = trimmed.indexOf('=');
      if (eq < 0) return;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      out[key] = value;
    });
  } catch (e) {
    // No .env file is fine; hosting platforms provide the variable directly.
  }
  return out;
}

function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  return readEnvFile().DATABASE_URL || '';
}

let pool = null;
function getPool() {
  const cs = connectionString();
  if (!cs) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: cs,
      ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 10000,
    });
    pool.on('error', err => console.error('[neon] pool error:', err && err.message ? err.message : err));
  }
  return pool;
}

function enabled() {
  return !!connectionString();
}

function readSqlite() {
  if (!fs.existsSync(DB_PATH)) return {};
  const db = new Database(DB_PATH, { readonly: true });
  const out = {};
  try {
    TABLES.forEach(table => {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
      if (exists) out[table] = db.prepare(`SELECT * FROM ${table}`).all();
    });
  } finally {
    db.close();
  }
  return out;
}

function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

async function replaceTable(client, table, rows) {
  await client.query(`DELETE FROM ${quoteIdent(table)}`);
  if (!rows || !rows.length) return;
  const columns = Object.keys(rows[0]).filter(col => col !== undefined);
  const columnSql = columns.map(quoteIdent).join(', ');
  const BATCH_SIZE = 25;
  for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
    const batch = rows.slice(offset, offset + BATCH_SIZE);
    const tuples = batch.map((_, rowIndex) =>
      '(' + columns.map((__, colIndex) => `$${rowIndex * columns.length + colIndex + 1}`).join(', ') + ')'
    ).join(', ');
    const sql = `INSERT INTO ${quoteIdent(table)} (${columnSql}) VALUES ${tuples}`;
    const values = [];
    batch.forEach(row => columns.forEach(col => {
      const value = row[col];
      values.push(value === undefined ? null : value);
    }));
    await client.query(sql, values);
  }
}

let syncChain = Promise.resolve();

async function runSync() {
  const activePool = getPool();
  if (!activePool) return { skipped: true, reason: 'DATABASE_URL not configured' };
  // The mirror replaces whole tables, so pushing an empty workspace would
  // destroy the only surviving copy. Skip until there is something real.
  if (localUserCount() <= 0) {
    return { skipped: true, reason: 'local database has no users; refusing to overwrite the cloud mirror' };
  }
  const data = readSqlite();
  const counts = {};
  const client = await activePool.connect();
  client.on('error', err => console.error('[neon] client error:', err && err.message ? err.message : err));
  try {
    await client.query('BEGIN');
    await client.query(SCHEMA_SQL);
    for (const table of TABLES) {
      const rows = data[table] || [];
      await replaceTable(client, table, rows);
      counts[table] = rows.length;
    }
    await client.query('COMMIT');
    return { ok: true, counts };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Serialize syncs inside this process so two write bursts cannot deadlock the
// same Neon transaction.
function syncNow() {
  const result = syncChain.then(runSync, runSync);
  syncChain = result.catch(() => {});
  return result;
}

let initPromise = null;
function initNeon() {
  if (!enabled()) return Promise.resolve({ skipped: true, reason: 'DATABASE_URL not configured' });
  if (!initPromise) {
    initPromise = (async () => {
      const activePool = getPool();
      await activePool.query(SCHEMA_SQL);
      return syncNow();
    })().catch(err => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

let syncTimer = null;
let syncing = false;
let syncQueued = false;

function scheduleSync() {
  if (!enabled()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    syncTimer = null;
    if (syncing) {
      syncQueued = true;
      return;
    }
    syncing = true;
    try {
      const needsInitialSync = !initPromise;
      const initResult = await initNeon();
      const result = needsInitialSync ? initResult : await syncNow();
      if (result.ok) console.log('[neon] synced tables:', JSON.stringify(result.counts));
    } catch (err) {
      console.error('[neon] sync failed:', err && err.message ? err.message : err);
    } finally {
      syncing = false;
      if (syncQueued) {
        syncQueued = false;
        scheduleSync();
      }
    }
  }, 1200);
  if (syncTimer.unref) syncTimer.unref();
}

async function neonStats() {
  const activePool = getPool();
  if (!activePool) return { skipped: true, reason: 'DATABASE_URL not configured' };
  const counts = {};
  for (const table of TABLES) {
    const result = await activePool.query(`SELECT COUNT(*)::int AS n FROM ${quoteIdent(table)}`);
    counts[table] = result.rows[0].n;
  }
  return { ok: true, counts };
}

// ---------- cloud -> local recovery ----------
// The runtime sync above is one-way (SQLite replaces Neon). If the host comes
// up with an empty disk, pushing first would wipe the only good copy, so this
// runs before the app opens the database and only when there are no local
// users. The heavy lifting lives in neon-restore.mjs so it can run
// synchronously via a child process before auth bootstraps an owner account.
function localUserCount() {
  if (!fs.existsSync(DB_PATH)) return -1;
  let db;
  try {
    db = new Database(DB_PATH, { readonly: true });
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get();
    if (!table) return -1;
    return db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  } catch (e) {
    return -1;
  } finally {
    if (db) db.close();
  }
}

function restoreSync() {
  if (!enabled()) return { skipped: true, reason: 'DATABASE_URL not configured' };
  const existing = localUserCount();
  if (existing > 0) return { skipped: true, reason: `local database already has ${existing} users` };
  try {
    const out = execFileSync(process.execPath, [RESTORE_WORKER], {
      stdio: 'pipe',
      timeout: 90000,
      env: process.env,
    });
    return JSON.parse(String(out || '{}'));
  } catch (e) {
    const detail = String((e && (e.stdout || e.stderr)) || (e && e.message) || e).slice(0, 400);
    let parsed = null;
    try { parsed = JSON.parse(detail); } catch (err) { /* not JSON */ }
    return parsed || { ok: false, error: detail };
  }
}

async function close() {
  if (pool) await pool.end();
  pool = null;
}

module.exports = {
  enabled,
  connectionString,
  SCHEMA_SQL,
  initNeon,
  syncNow,
  scheduleSync,
  neonStats,
  restoreSync,
  localUserCount,
  close,
};
