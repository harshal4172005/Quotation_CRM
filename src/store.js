import {DatabaseSync} from 'node:sqlite';
import {createHash, randomBytes, scryptSync} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');

export function passwordHash(password) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex');
}

export function openStore(directory) {
  mkdirSync(directory, {recursive: true, mode: 0o700});
  const db = new DatabaseSync(join(directory, 'operations.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','employee')), password TEXT, active INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS invites (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS removed_users (
      user_id TEXT PRIMARY KEY REFERENCES users(id), removed_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS email_verified_users (
      user_id TEXT PRIMARY KEY REFERENCES users(id), verified_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS login_codes (
      user_id TEXT PRIMARY KEY REFERENCES users(id), hash TEXT NOT NULL, expires INTEGER NOT NULL,
      requested INTEGER NOT NULL, window_start INTEGER NOT NULL, sent INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quotes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, owner TEXT NOT NULL REFERENCES users(id),
      number TEXT UNIQUE, status TEXT DEFAULT 'Draft', revision INTEGER DEFAULT 0,
      data TEXT NOT NULL, messages TEXT DEFAULT '[]', review TEXT DEFAULT '',
      created TEXT DEFAULT CURRENT_TIMESTAMP, updated TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS quotes_owner ON quotes(owner, updated);
    CREATE TABLE IF NOT EXISTS access (
      id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id), user_id TEXT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL, status TEXT DEFAULT 'Pending', expires INTEGER,
      reason TEXT NOT NULL, note TEXT DEFAULT '', created TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS access_permission ON access(quote_id, user_id, kind, status, expires);
    CREATE TABLE IF NOT EXISTS rate_workbook (
      id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL DEFAULT 0,
      draft_rows TEXT NOT NULL DEFAULT '[]', published_rows TEXT NOT NULL DEFAULT '[]',
      published_version INTEGER NOT NULL DEFAULT 0, updated TEXT DEFAULT CURRENT_TIMESTAMP
    );
    INSERT OR IGNORE INTO rate_workbook (id) VALUES (1);
    CREATE TABLE IF NOT EXISTS rate_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sheets TEXT NOT NULL,
      document BLOB NOT NULL, uploaded TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS quotation_knowledge (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL,
      imported TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), client_key TEXT NOT NULL,
      client TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 0,
      created TEXT DEFAULT CURRENT_TIMESTAMP, updated TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(client_key)
    );
    CREATE TABLE IF NOT EXISTS lead_members (
      lead_id TEXT NOT NULL REFERENCES leads(id), user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY(lead_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS lead_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, lead_id TEXT NOT NULL REFERENCES leads(id),
      actor TEXT NOT NULL REFERENCES users(id), source TEXT NOT NULL, message TEXT NOT NULL,
      snapshot TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS lead_events_lead ON lead_events(lead_id, seq);
    CREATE TABLE IF NOT EXISTS activity (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL REFERENCES users(id), quote_id TEXT REFERENCES quotes(id),
      event TEXT NOT NULL, detail TEXT NOT NULL, attention INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  let depth = 0;
  function transaction(fn) {
    const nested = depth > 0;
    const savepoint = 'nested_' + depth;
    db.exec(nested ? 'SAVEPOINT ' + savepoint : 'BEGIN IMMEDIATE');
    depth++;
    try {
      const result = fn();
      db.exec(nested ? 'RELEASE ' + savepoint : 'COMMIT');
      return result;
    } catch (error) {
      db.exec(nested ? 'ROLLBACK TO ' + savepoint : 'ROLLBACK');
      if (nested) db.exec('RELEASE ' + savepoint);
      throw error;
    } finally {
      depth--;
    }
  }
  return {
    db, transaction,
    get: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    activity: (user, id, event, detail = '', attention = false) =>
      db.prepare('INSERT INTO activity (actor, quote_id, event, detail, attention) VALUES (?,?,?,?,?)')
        .run(user.id, id, event, detail, Number(attention)),
  };
}
