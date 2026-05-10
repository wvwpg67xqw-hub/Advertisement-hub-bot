'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

// ─────────────────────────────────────────────
// DATA FOLDER
// ─────────────────────────────────────────────

const DATA_DIR = path.join(__dirname, '..', 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ─────────────────────────────────────────────
// SINGLE DATABASE CONNECTION
// ─────────────────────────────────────────────

const DB_PATH = path.join(DATA_DIR, 'bot.db');

if (global.__BOT_DATABASE__) {
  module.exports = global.__BOT_DATABASE__;
  return;
}

const db = new DatabaseSync(DB_PATH);

// ─────────────────────────────────────────────
// SQLITE SETTINGS
// ─────────────────────────────────────────────

try {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 10000;
    PRAGMA temp_store = MEMORY;
  `);

  console.log('[Database] SQLite initialized');
} catch (err) {
  console.error('[Database Init Error]', err);
}

// ─────────────────────────────────────────────
// SAFE HELPERS
// ─────────────────────────────────────────────

function safeRun(query, params = []) {
  try {
    const stmt = db.prepare(query);
    return stmt.run(...params);
  } catch (err) {
    console.error('[SQLite RUN Error]', err);
    return null;
  }
}

function safeGet(query, params = []) {
  try {
    const stmt = db.prepare(query);
    return stmt.get(...params);
  } catch (err) {
    console.error('[SQLite GET Error]', err);
    return null;
  }
}

function safeAll(query, params = []) {
  try {
    const stmt = db.prepare(query);
    return stmt.all(...params);
  } catch (err) {
    console.error('[SQLite ALL Error]', err);
    return [];
  }
}

function parseJSON(val) {
  try {
    return JSON.parse(val);
  } catch {
    return [];
  }
}

function generateCaseId() {
  return `#${Date.now()
    .toString(36)
    .toUpperCase()}`;
}

// ─────────────────────────────────────────────
// MIGRATIONS
// ─────────────────────────────────────────────

try {
  safeRun(
    "ALTER TABLE guilds ADD COLUMN ad_channels TEXT DEFAULT '[]'"
  );
} catch {}

try {
  safeRun(
    "ALTER TABLE ad_warns ADD COLUMN deleted_message_id TEXT"
  );
} catch {}

try {
  safeRun(
    "ALTER TABLE ad_warns ADD COLUMN deleted_content TEXT"
  );
} catch {}

try {
  safeRun(
    "ALTER TABLE breaks ADD COLUMN completed INTEGER DEFAULT 0"
  );
} catch {}

// ─────────────────────────────────────────────
// TABLES
// ─────────────────────────────────────────────

db.exec(`
CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  ad_channels TEXT DEFAULT '[]'
);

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
// CONFIG FIELDS
// ─────────────────────────────────────────────

const GUILD_CONFIG_FIELDS = [
  'type',

  'general_log_channel',
  'warn_log_channel',
  'ad_warn_log_channel',

  'ban_request_channel',
  'blacklist_request_channel',
  'network_ban_request_channel',

  'partnership_request_channel',
  'partnership_accepted_channel',

  'jail_role',
];

// ─────────────────────────────────────────────
// GUILD CONFIG
// ─────────────────────────────────────────────

function getGuild(guildId) {
  return (
    safeGet(
      'SELECT * FROM guild_config WHERE guild_id = ?',
      [guildId]
    ) || null
  );
}

function upsertGuild(guildId, data) {
  const entries = Object.entries(data)
    .filter(([k]) =>
      GUILD_CONFIG_FIELDS.includes(k)
    );

  if (!entries.length) return;

  const fields = entries.map(([k]) => k);
  const values = entries.map(
    ([, v]) => v ?? null
  );

  const setClause = fields
    .map(f => `${f} = excluded.${f}`)
    .join(', ');

  safeRun(
    `
    INSERT INTO guild_config (
      guild_id,
      ${fields.join(', ')},
      updated_at
    )
    VALUES (
      ?,
      ${fields.map(() => '?').join(', ')},
      strftime('%s','now')
    )
    ON CONFLICT(guild_id)
    DO UPDATE SET
      ${setClause},
      updated_at = strftime('%s','now')
  `,
    [guildId, ...values]
  );
}

function getMainGuildIds() {
  return safeAll(
    "SELECT guild_id FROM guild_config WHERE type = 'main'"
  ).map(r => r.guild_id);
}

// ─────────────────────────────────────────────
// GUILD ROLES
// ─────────────────────────────────────────────

function getGuildRoles(guildId, field) {
  const row = safeGet(
    `
    SELECT role_ids
    FROM guild_roles
    WHERE guild_id = ? AND field = ?
  `,
    [guildId, field]
  );

  return parseJSON(
    row?.role_ids || '[]'
  );
}

function setGuildRoles(
  guildId,
  field,
  roleIds
) {
  safeRun(
    `
    INSERT INTO guild_roles (
      guild_id,
      field,
      role_ids
    )
    VALUES (?, ?, ?)

    ON CONFLICT(guild_id, field)
    DO UPDATE SET
      role_ids = excluded.role_ids
  `,
    [
      guildId,
      field,
      JSON.stringify(
        Array.isArray(roleIds)
          ? roleIds
          : []
      ),
    ]
  );
}

function getGuildCommandPermissions(
  guildId
) {
  const rows = safeAll(
    `
    SELECT field, role_ids
    FROM guild_roles
    WHERE guild_id = ?
  `,
    [guildId]
  );

  const result = {};

  for (const row of rows) {
    result[row.field] = parseJSON(
      row.role_ids
    );
  }

  return result;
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

  getGuild,
  upsertGuild,
  getMainGuildIds,

  getGuildRoles,
  setGuildRoles,
  getGuildCommandPermissions,
};

global.__BOT_DATABASE__ = exported;

module.exports = exported;