'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR =
  path.join(__dirname, '..', 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, {
    recursive: true
  });
}

const db =
  new DatabaseSync(
    path.join(DATA_DIR, 'bot.db')
  );

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// ── Migrations ──────────────────────────────────────────────
try {
  db.exec(
    'ALTER TABLE ad_warns ADD COLUMN deleted_message_id TEXT'
  );
} catch {}

try {
  db.exec(
    'ALTER TABLE ad_warns ADD COLUMN deleted_content TEXT'
  );
} catch {}

try {
  db.exec(
    "ALTER TABLE guilds ADD COLUMN ad_channels TEXT DEFAULT '[]'"
  );
} catch {}

try {
  db.exec(
    "ALTER TABLE guilds ADD COLUMN delete_roles TEXT DEFAULT '[]'"
  );
} catch {}

try {
  db.exec(
    'ALTER TABLE guilds ADD COLUMN partnership_accepted_channel TEXT'
  );
} catch {}

// ── Tables ──────────────────────────────────────────────────
db.exec(`

CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  general_log_channel TEXT,
  warn_log_channel TEXT,
  ad_warn_log_channel TEXT,
  ban_request_channel TEXT,
  blacklist_request_channel TEXT,
  network_ban_request_channel TEXT,
  partnership_request_channel TEXT,
  jail_role TEXT,

  warn_roles TEXT DEFAULT '[]',
  warns_roles TEXT DEFAULT '[]',
  warn_leaderboard_roles TEXT DEFAULT '[]',
  ad_warn_roles TEXT DEFAULT '[]',
  remove_ad_warn_roles TEXT DEFAULT '[]',

  mute_roles TEXT DEFAULT '[]',
  unmute_roles TEXT DEFAULT '[]',
  ban_roles TEXT DEFAULT '[]',

  fire_roles TEXT DEFAULT '[]',
  promote_roles TEXT DEFAULT '[]',
  demote_user_roles TEXT DEFAULT '[]',

  strike_roles TEXT DEFAULT '[]',
  strike_remove_roles TEXT DEFAULT '[]',

  jail_roles TEXT DEFAULT '[]',
  unjail_roles TEXT DEFAULT '[]',

  ban_request_roles TEXT DEFAULT '[]',
  blacklist_request_roles TEXT DEFAULT '[]',
  network_ban_request_roles TEXT DEFAULT '[]',
  partnership_request_roles TEXT DEFAULT '[]',

  setup_status_roles TEXT DEFAULT '[]',
  setup_edit_roles TEXT DEFAULT '[]',

  messages_roles TEXT DEFAULT '[]',
  message_leaderboard_roles TEXT DEFAULT '[]',
  case_info_roles TEXT DEFAULT '[]',
  balance_roles TEXT DEFAULT '[]',
  snipe_roles TEXT DEFAULT '[]',

  current_breaks_roles TEXT DEFAULT '[]',

  reset_messages_roles TEXT DEFAULT '[]',
  reset_messages_all_roles TEXT DEFAULT '[]',

  created_at INTEGER DEFAULT (strftime('%s','now')),
  updated_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS warns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT UNIQUE NOT NULL,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  timestamp INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS strikes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT UNIQUE NOT NULL,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  timestamp INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS ad_warns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT UNIQUE NOT NULL,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  deleted_message_id TEXT,
  deleted_content TEXT,
  timestamp INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS jailed_users (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  roles TEXT NOT NULL DEFAULT '[]',
  moderator_id TEXT NOT NULL,
  reason TEXT,
  timestamp INTEGER DEFAULT (strftime('%s','now')),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS snipe_cache (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT,
  content TEXT,
  timestamp INTEGER,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS breaks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  started_at INTEGER DEFAULT (strftime('%s','now')),
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS balances (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  balance INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS message_counts (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  count INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

-- 🔥 BREAK ROLE STORAGE
CREATE TABLE IF NOT EXISTS break_roles (
  user_id TEXT PRIMARY KEY,
  role_ids TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

`);

// ── Helpers ─────────────────────────────────────────────────
function generateCaseId() {

  return `#${
    Date.now()
      .toString(36)
      .toUpperCase()
  }-${
    Math.random()
      .toString(36)
      .substr(2, 4)
      .toUpperCase()
  }`;
}

function parseRoles(val) {

  if (!val) return [];

  if (Array.isArray(val)) {
    return val;
  }

  try {

    return JSON.parse(val);

  } catch {

    return [];
  }
}

// ── Guild ───────────────────────────────────────────────────
function getGuild(guildId) {

  return db.prepare(
    'SELECT * FROM guilds WHERE guild_id = ?'
  ).get(guildId) || null;
}

function upsertGuild(guildId, data) {

  const existing =
    getGuild(guildId);

  const keys =
    Object.keys(data);

  if (!existing) {

    const cols =
      ['guild_id', ...keys]
        .join(', ');

    const phs =
      Array(keys.length + 1)
        .fill('?')
        .join(', ');

    db.prepare(
      `INSERT INTO guilds (${cols}) VALUES (${phs})`
    ).run(
      guildId,
      ...Object.values(data)
    );

  } else {

    if (keys.length === 0) return;

    const sets =
      keys
        .map(k => `${k} = ?`)
        .join(', ');

    db.prepare(
      `UPDATE guilds
       SET ${sets},
       updated_at = strftime('%s','now')
       WHERE guild_id = ?`
    ).run(
      ...Object.values(data),
      guildId
    );
  }
}

function getGuildRoles(guildId, field) {

  const g =
    getGuild(guildId);

  if (!g) return [];

  return parseRoles(
    g[field] || '[]'
  );
}

function setGuildRoles(
  guildId,
  field,
  roles
) {

  if (!getGuild(guildId)) {
    upsertGuild(guildId, {});
  }

  db.prepare(
    `UPDATE guilds
     SET ${field} = ?,
     updated_at = strftime('%s','now')
     WHERE guild_id = ?`
  ).run(
    JSON.stringify(roles),
    guildId
  );
}

// ── BREAK ROLE STORAGE ──────────────────────────────────────
function saveBreakRoles(
  userId,
  roleIds
) {

  db.prepare(`
    INSERT OR REPLACE INTO break_roles
    (
      user_id,
      role_ids,
      created_at
    )
    VALUES (?, ?, ?)
  `).run(
    userId,
    JSON.stringify(roleIds),
    Date.now()
  );
}

function getBreakRoles(userId) {

  const row =
    db.prepare(`
      SELECT *
      FROM break_roles
      WHERE user_id = ?
    `).get(userId);

  if (!row) return [];

  try {

    return JSON.parse(
      row.role_ids
    );

  } catch {

    return [];
  }
}

function deleteBreakRoles(userId) {

  db.prepare(`
    DELETE FROM break_roles
    WHERE user_id = ?
  `).run(userId);
}

// ── Exports ─────────────────────────────────────────────────
module.exports = {

  db,

  generateCaseId,
  parseRoles,

  getGuild,
  upsertGuild,

  getGuildRoles,
  setGuildRoles,

  saveBreakRoles,
  getBreakRoles,
  deleteBreakRoles
};