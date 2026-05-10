'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(path.join(DATA_DIR, 'bot.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');


// ─────────────────────────────────────────────
// MIGRATIONS
// ─────────────────────────────────────────────
try { db.exec("ALTER TABLE guilds ADD COLUMN ad_channels TEXT DEFAULT '[]'"); } catch {}
try { db.exec("ALTER TABLE ad_warns ADD COLUMN deleted_message_id TEXT"); } catch {}
try { db.exec("ALTER TABLE ad_warns ADD COLUMN deleted_content TEXT"); } catch {}
try { db.exec("ALTER TABLE breaks ADD COLUMN completed INTEGER DEFAULT 0"); } catch {}


// ─────────────────────────────────────────────
// TABLES
// ─────────────────────────────────────────────
db.exec(`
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
  ended_at INTEGER
);

-- 🔥 NEW: BREAK ROLE STORAGE
CREATE TABLE IF NOT EXISTS break_roles (
  user_id TEXT PRIMARY KEY,
  role_ids TEXT,
  created_at INTEGER
);
`);


// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────
function generateCaseId() {
  return `#${Date.now().toString(36).toUpperCase()}`;
}

function parseJSON(val) {
  try { return JSON.parse(val); } catch { return []; }
}


// ─────────────────────────────────────────────
// GUILD
// ─────────────────────────────────────────────
function getAdChannels(guildId) {
  const row = db.prepare('SELECT ad_channels FROM guilds WHERE guild_id = ?').get(guildId);
  return parseJSON(row?.ad_channels || '[]');
}

function setAdChannels(guildId, channels) {
  db.prepare(`
    INSERT INTO guilds (guild_id, ad_channels)
    VALUES (?, ?)
    ON CONFLICT(guild_id)
    DO UPDATE SET ad_channels = excluded.ad_channels
  `).run(guildId, JSON.stringify(channels));
}


// ─────────────────────────────────────────────
// BREAK SYSTEM (tracking)
// ─────────────────────────────────────────────
function startBreak(guildId, userId, reason) {
  db.prepare(`
    INSERT INTO breaks (guild_id, user_id, reason)
    VALUES (?, ?, ?)
  `).run(guildId, userId, reason || '');
}

function endBreak(guildId, userId) {
  db.prepare(`
    UPDATE breaks
    SET ended_at = strftime('%s','now')
    WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL
  `).run(guildId, userId);
}

function getCurrentBreaks(guildId) {
  const nowMs = Date.now();
  return db.prepare(`
    SELECT * FROM breaks
    WHERE guild_id = ?
      AND completed = 0
      AND (ended_at IS NULL OR ended_at > ?)
  `).all(guildId, nowMs);
}

function getExpiredBreaks() {
  const nowMs = Date.now();
  return db.prepare(`
    SELECT * FROM breaks
    WHERE ended_at IS NOT NULL
      AND ended_at <= ?
      AND completed = 0
  `).all(nowMs);
}

function markBreakCompleted(id) {
  db.prepare(`
    UPDATE breaks SET completed = 1 WHERE id = ?
  `).run(id);
}


// ─────────────────────────────────────────────
// BREAK ROLE STORAGE (FIXED - THIS WAS YOUR ISSUE)
// ─────────────────────────────────────────────
function saveBreakRoles(userId, roleIds) {
  db.prepare(`
    INSERT INTO break_roles (user_id, role_ids, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id)
    DO UPDATE SET role_ids = excluded.role_ids
  `).run(userId, JSON.stringify(roleIds), Date.now());
}

function getBreakRoles(userId) {
  const row = db.prepare(`
    SELECT role_ids FROM break_roles WHERE user_id = ?
  `).get(userId);

  return row ? parseJSON(row.role_ids) : [];
}

function deleteBreakRoles(userId) {
  db.prepare(`
    DELETE FROM break_roles WHERE user_id = ?
  `).run(userId);
}


// ─────────────────────────────────────────────
// MESSAGES
// ─────────────────────────────────────────────
function incrementMessageCount(guildId, userId) {
  db.prepare(`
    INSERT INTO message_counts (guild_id, user_id, count)
    VALUES (?, ?, 1)
    ON CONFLICT(guild_id, user_id)
    DO UPDATE SET count = count + 1
  `).run(guildId, userId);
}


// ─────────────────────────────────────────────
// SNIPE
// ─────────────────────────────────────────────
function setSnipe(guildId, channelId, userId, content) {
  db.prepare(`
    INSERT OR REPLACE INTO snipe_cache
    VALUES (?, ?, ?, ?, strftime('%s','now'))
  `).run(guildId, channelId, userId, content);
}


// ─────────────────────────────────────────────
// EXPORTS (IMPORTANT FIX)
// ─────────────────────────────────────────────
module.exports = {
  db,

  generateCaseId,

  getAdChannels,
  setAdChannels,

  startBreak,
  endBreak,
  getCurrentBreaks,
  getExpiredBreaks,
  markBreakCompleted,

  saveBreakRoles,
  getBreakRoles,
  deleteBreakRoles,

  incrementMessageCount,
  setSnipe
};