'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

// ─────────────────────────────────────────────
// DATA DIRECTORY
// ─────────────────────────────────────────────

const DATA_DIR = path.join(__dirname, '..', 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'bot.db');

// ─────────────────────────────────────────────
// SINGLE DATABASE INSTANCE
// ─────────────────────────────────────────────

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

  console.log('[Database] Connected');
} catch (err) {
  console.error('[Database Error]', err);
}

// ─────────────────────────────────────────────
// SAFE HELPERS
// ─────────────────────────────────────────────

function safeRun(query, params = []) {
  try {
    return db.prepare(query).run(...params);
  } catch (err) {
    console.error('[SQLite RUN]', err);
    return null;
  }
}

function safeGet(query, params = []) {
  try {
    return db.prepare(query).get(...params);
  } catch (err) {
    console.error('[SQLite GET]', err);
    return null;
  }
}

function safeAll(query, params = []) {
  try {
    return db.prepare(query).all(...params);
  } catch (err) {
    console.error('[SQLite ALL]', err);
    return [];
  }
}

function parseJSON(value) {
  try {
    return JSON.parse(value);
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
// TABLES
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
// MIGRATIONS
// ─────────────────────────────────────────────

try {
  safeRun(`
    ALTER TABLE guilds
    ADD COLUMN ad_channels TEXT DEFAULT '[]'
  `);
} catch {}

try {
  safeRun(`
    ALTER TABLE ad_warns
    ADD COLUMN deleted_message_id TEXT
  `);
} catch {}

try {
  safeRun(`
    ALTER TABLE ad_warns
    ADD COLUMN deleted_content TEXT
  `);
} catch {}

try {
  safeRun(`
    ALTER TABLE breaks
    ADD COLUMN completed INTEGER DEFAULT 0
  `);
} catch {}

// ─────────────────────────────────────────────
// GUILD CONFIG
// ─────────────────────────────────────────────

function getGuild(guildId) {
  return safeGet(
    `
    SELECT *
    FROM guild_config
    WHERE guild_id = ?
  `,
    [guildId]
  );
}

function upsertGuild(guildId, data) {
  const fields = Object.keys(data);

  if (!fields.length) return;

  const values = Object.values(data);

  const updates = fields
    .map(f => `${f} = excluded.${f}`)
    .join(', ');

  safeRun(
    `
    INSERT INTO guild_config (
      guild_id,
      ${fields.join(', ')}
    )
    VALUES (
      ?,
      ${fields.map(() => '?').join(', ')}
    )

    ON CONFLICT(guild_id)
    DO UPDATE SET
      ${updates},
      updated_at = strftime('%s','now')
  `,
    [guildId, ...values]
  );
}

function getMainGuildIds() {
  return safeAll(`
    SELECT guild_id
    FROM guild_config
    WHERE type = 'main'
  `).map(r => r.guild_id);
}

// ─────────────────────────────────────────────
// GUILD ROLES
// ─────────────────────────────────────────────

function getGuildRoles(guildId, field) {
  const row = safeGet(
    `
    SELECT role_ids
    FROM guild_roles
    WHERE guild_id = ?
    AND field = ?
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
      JSON.stringify(roleIds || []),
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
// BREAK SYSTEM
// ─────────────────────────────────────────────

function startBreak(
  guildId,
  userId,
  reason
) {
  safeRun(
    `
    INSERT INTO breaks (
      guild_id,
      user_id,
      reason
    )
    VALUES (?, ?, ?)
  `,
    [guildId, userId, reason || '']
  );
}

function endBreak(guildId, userId) {
  safeRun(
    `
    UPDATE breaks
    SET ended_at = strftime('%s','now')
    WHERE guild_id = ?
    AND user_id = ?
    AND ended_at IS NULL
    AND completed = 0
  `,
    [guildId, userId]
  );
}

function getCurrentBreaks(guildId) {
  return safeAll(
    `
    SELECT *
    FROM breaks
    WHERE guild_id = ?
    AND completed = 0
    AND ended_at IS NULL
  `,
    [guildId]
  );
}

function getExpiredBreaks() {
  return safeAll(
    `
    SELECT *
    FROM breaks
    WHERE completed = 0
    AND ended_at IS NOT NULL
    AND ended_at <= ?
  `,
    [Math.floor(Date.now() / 1000)]
  );
}

function markBreakCompleted(id) {
  safeRun(
    `
    UPDATE breaks
    SET completed = 1
    WHERE id = ?
  `,
    [id]
  );
}

// ─────────────────────────────────────────────
// MESSAGE COUNTS
// ─────────────────────────────────────────────

function incrementMessageCount(
  guildId,
  userId
) {
  safeRun(
    `
    INSERT INTO message_counts (
      guild_id,
      user_id,
      count
    )
    VALUES (?, ?, 1)

    ON CONFLICT(guild_id, user_id)
    DO UPDATE SET
      count = count + 1
  `,
    [guildId, userId]
  );
}

function getMessageCount(
  guildId,
  userId
) {
  const row = safeGet(
    `
    SELECT count
    FROM message_counts
    WHERE guild_id = ?
    AND user_id = ?
  `,
    [guildId, userId]
  );

  return row?.count || 0;
}

// ─────────────────────────────────────────────
// SNIPE
// ─────────────────────────────────────────────

function setSnipe(
  guildId,
  channelId,
  userId,
  content
) {
  safeRun(
    `
    INSERT OR REPLACE INTO snipe_cache
    VALUES (?, ?, ?, ?, ?)
  `,
    [
      guildId,
      channelId,
      userId,
      content,
      Math.floor(Date.now() / 1000),
    ]
  );
}

function getSnipe(
  guildId,
  channelId
) {
  return safeGet(
    `
    SELECT *
    FROM snipe_cache
    WHERE guild_id = ?
    AND channel_id = ?
  `,
    [guildId, channelId]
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

  getGuild,
  upsertGuild,
  getMainGuildIds,

  getGuildRoles,
  setGuildRoles,
  getGuildCommandPermissions,

  startBreak,
  endBreak,
  getCurrentBreaks,
  getExpiredBreaks,
  markBreakCompleted,

  incrementMessageCount,
  getMessageCount,

  setSnipe,
  getSnipe,
};

global.__BOT_DATABASE__ = exported;

module.exports = exported;