'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

// ─────────────────────────────────────────────
// DATA PATH
// ─────────────────────────────────────────────

const DATA_DIR = path.join(__dirname, '..', 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'bot.db');

// ─────────────────────────────────────────────
// SINGLETON DB (prevents double locking)
// ─────────────────────────────────────────────

if (global.__BOT_DATABASE__) {
  module.exports = global.__BOT_DATABASE__;
  return;
}

const db = new DatabaseSync(DB_PATH);

// ─────────────────────────────────────────────
// SQLITE SETTINGS
// ─────────────────────────────────────────────

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 10000;
  PRAGMA temp_store = MEMORY;
`);

// ─────────────────────────────────────────────
// SAFE QUERY HELPERS
// ─────────────────────────────────────────────

function safeRun(query, params = []) {
  try {
    return db.prepare(query).run(...params);
  } catch (err) {
    console.error('[SQLite RUN]', err.message);
    return null;
  }
}

function safeGet(query, params = []) {
  try {
    return db.prepare(query).get(...params);
  } catch (err) {
    console.error('[SQLite GET]', err.message);
    return null;
  }
}

function safeAll(query, params = []) {
  try {
    return db.prepare(query).all(...params);
  } catch (err) {
    console.error('[SQLite ALL]', err.message);
    return [];
  }
}

function parseJSON(v) {
  try {
    return JSON.parse(v);
  } catch {
    return [];
  }
}

function generateCaseId() {
  return `#${Date.now().toString(36).toUpperCase()}`;
}

// ─────────────────────────────────────────────
// TABLES (NO MIGRATIONS → NO CRASHES)
// ─────────────────────────────────────────────

db.exec(`
CREATE TABLE IF NOT EXISTS guild_config (
  guild_id TEXT PRIMARY KEY,
  type TEXT DEFAULT 'network',
  general_log_channel TEXT,
  warn_log_channel TEXT,
  ad_warn_log_channel TEXT,
  ban_request_channel TEXT,
  blacklist_request_channel TEXT,
  network_ban_request_channel TEXT,
  partnership_request_channel TEXT,
  partnership_accepted_channel TEXT,
  jail_role TEXT,
  updated_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS guild_roles (
  guild_id TEXT,
  field TEXT,
  role_ids TEXT DEFAULT '[]',
  PRIMARY KEY (guild_id, field)
);

CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  ad_channels TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS warns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT UNIQUE,
  guild_id TEXT,
  user_id TEXT,
  moderator_id TEXT,
  reason TEXT,
  timestamp INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS strikes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT UNIQUE,
  guild_id TEXT,
  user_id TEXT,
  moderator_id TEXT,
  reason TEXT,
  timestamp INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS ad_warns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT UNIQUE,
  guild_id TEXT,
  user_id TEXT,
  moderator_id TEXT,
  reason TEXT,
  deleted_message_id TEXT,
  deleted_content TEXT,
  timestamp INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS message_counts (
  guild_id TEXT,
  user_id TEXT,
  count INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS snipe_cache (
  guild_id TEXT,
  channel_id TEXT,
  user_id TEXT,
  content TEXT,
  timestamp INTEGER,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS breaks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT,
  user_id TEXT,
  reason TEXT,
  started_at INTEGER DEFAULT (strftime('%s','now')),
  ended_at INTEGER,
  completed INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS break_roles (
  user_id TEXT PRIMARY KEY,
  role_ids TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS jail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT,
  user_id TEXT,
  moderator_id TEXT,
  reason TEXT,
  roles TEXT DEFAULT '[]',
  jailed_at INTEGER DEFAULT (strftime('%s','now')),
  unjailed_at INTEGER
);

CREATE TABLE IF NOT EXISTS balance (
  guild_id TEXT,
  user_id TEXT,
  amount INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
`);

// ─────────────────────────────────────────────
// BREAK SYSTEM
// ─────────────────────────────────────────────

function startBreak(guildId, userId, reason) {
  safeRun(
    `INSERT INTO breaks (guild_id, user_id, reason) VALUES (?, ?, ?)`,
    [guildId, userId, reason || '']
  );
}

function endBreak(guildId, userId) {
  safeRun(
    `UPDATE breaks
     SET ended_at = strftime('%s','now')
     WHERE guild_id = ?
     AND user_id = ?
     AND ended_at IS NULL
     AND completed = 0`,
    [guildId, userId]
  );
}

function getCurrentBreaks(guildId) {
  return safeAll(
    `SELECT * FROM breaks WHERE guild_id = ? AND completed = 0 AND ended_at IS NULL`,
    [guildId]
  );
}

function getExpiredBreaks() {
  return safeAll(
    `SELECT * FROM breaks WHERE completed = 0 AND ended_at IS NOT NULL AND ended_at <= ?`,
    [Math.floor(Date.now() / 1000)]
  );
}

function markBreakCompleted(id) {
  safeRun(
    `UPDATE breaks SET completed = 1 WHERE id = ?`,
    [id]
  );
}

// ─────────────────────────────────────────────
// EXPORTS
// ─────────────────────────────────────────────

const exported = {
  db,

  safeRun,
  safeGet,
  safeAll,

  parseJSON,
  generateCaseId,

  startBreak,
  endBreak,
  getCurrentBreaks,
  getExpiredBreaks,
  markBreakCompleted,
};

global.__BOT_DATABASE__ = exported;
module.exports = exported;