// One-shot worker: rebuild a missing or empty local SQLite database from the
// Neon mirror. Runs before auth/store open the database, so a wiped container
// disk no longer means a blank workspace.
//
// Direction is strictly Neon -> SQLite and only when the local database has no
// users. That guard matters: the normal runtime sync is SQLite -> Neon and it
// replaces whole tables, so restoring in the wrong order would erase the cloud
// copy instead of recovering from it.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DB_PATH = process.env.DATABASE_PATH || path.join(ROOT, 'data', 'tria.sqlite');

// Sessions are deliberately excluded: they belong to one host and restoring
// them would resurrect stale cookies on a different deployment.
const TABLES = [
  'users',
  'password_resets',
  'usage',
  'user_documents',
  'user_profiles',
  'user_llm_configs',
  'profile_photos',
  'migrations',
];

const SQLITE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL DEFAULT 'free',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    login_id TEXT
  );
  CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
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
    data BLOB NOT NULL,
    uploaded_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
`;

function envValue(key) {
  if (process.env[key]) return process.env[key];
  try {
    const text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      if (trimmed.slice(0, eq).trim() !== key) continue;
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      return value;
    }
  } catch (e) {
    // No .env file: hosting platforms inject the variable directly.
  }
  return '';
}

function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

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

function toSqliteValue(value) {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value;
}

async function main() {
  const existing = localUserCount();
  if (existing > 0) {
    return { skipped: true, reason: `local database already has ${existing} users` };
  }

  const connectionString = envValue('DATABASE_URL');
  if (!connectionString) {
    return { skipped: true, reason: 'DATABASE_URL not configured' };
  }

  const pool = new pg.Pool({
    connectionString,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
    max: 1,
    connectionTimeoutMillis: 15000,
  });
  const client = await pool.connect();
  const data = {};
  try {
    // Make sure the mirror tables exist before reading them.
    await client.query(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'free', password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL, login_id TEXT
    );`);
    for (const table of TABLES) {
      const result = await client.query(`SELECT * FROM ${quoteIdent(table)}`);
      data[table] = result.rows;
    }
  } finally {
    client.release();
    await pool.end();
  }

  const remoteUsers = data.users || [];
  if (!remoteUsers.length) {
    return { skipped: true, reason: 'cloud mirror has no users' };
  }

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new Database(DB_PATH);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.exec(SQLITE_SCHEMA);
    const restored = {};
    const tx = db.transaction(() => {
      for (const table of TABLES) {
        const rows = data[table] || [];
        restored[table] = rows.length;
        if (!rows.length) continue;
        const columns = Object.keys(rows[0]);
        const stmt = db.prepare(
          `INSERT OR REPLACE INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')}) ` +
          `VALUES (${columns.map(c => '@' + c).join(', ')})`
        );
        for (const row of rows) {
          const params = {};
          for (const column of columns) params[column] = toSqliteValue(row[column]);
          stmt.run(params);
        }
      }
    });
    tx();
    return { ok: true, path: DB_PATH, restored };
  } finally {
    db.close();
  }
}

main()
  .then(result => {
    process.stdout.write(JSON.stringify(result));
  })
  .catch(err => {
    process.stdout.write(JSON.stringify({ ok: false, error: String((err && err.message) || err) }));
    process.exitCode = 1;
  });
