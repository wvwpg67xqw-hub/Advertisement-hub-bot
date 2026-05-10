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
// GUILD CONFIG
// ─────────────────────────────────────────────

function getGuild(guildId) {
  return safeGet(`SELECT * FROM guild_config WHERE guild_id = ?`, [guildId]);
}

function upsertGuild(guildId, data) {
  const fields = Object.keys(data);
  if (fields.length === 0) return;
  if (data.type === 'staff') {
    safeRun(`UPDATE guild_config SET type = 'network' WHERE type = 'staff' AND guild_id != ?`, [guildId]);
  }
  const sets = fields.map(f => `${f} = ?`).join(', ');
  const values = fields.map(f => data[f]);
  safeRun(
    `INSERT INTO guild_config (guild_id, ${fields.join(', ')})
     VALUES (?, ${fields.map(() => '?').join(', ')})
     ON CONFLICT(guild_id) DO UPDATE SET ${sets}, updated_at = strftime('%s','now')`,
    [guildId, ...values, ...values]
  );
}

function getMainGuildIds() {
  const rows = safeAll(`SELECT guild_id FROM guild_config WHERE type = 'main'`);
  return rows.map(r => r.guild_id);
}

function getStaffGuildId() {
  const row = safeGet(`SELECT guild_id FROM guild_config WHERE type = 'staff' LIMIT 1`);
  return row ? row.guild_id : null;
}

// ─────────────────────────────────────────────
// GUILD ROLES
// ─────────────────────────────────────────────

function getGuildRoles(guildId, field) {
  const row = safeGet(`SELECT role_ids FROM guild_roles WHERE guild_id = ? AND field = ?`, [guildId, field]);
  return row ? parseJSON(row.role_ids) : [];
}

function setGuildRoles(guildId, field, roleIds) {
  safeRun(
    `INSERT INTO guild_roles (guild_id, field, role_ids) VALUES (?, ?, ?)
     ON CONFLICT(guild_id, field) DO UPDATE SET role_ids = ?`,
    [guildId, field, JSON.stringify(roleIds), JSON.stringify(roleIds)]
  );
}

function getGuildCommandPermissions(guildId) {
  const rows = safeAll(`SELECT field, role_ids FROM guild_roles WHERE guild_id = ?`, [guildId]);
  const result = {};
  for (const row of rows) {
    const cmd = row.field.replace(/_roles$/, '').replace(/_/g, '-');
    result[cmd] = parseJSON(row.role_ids);
  }
  return result;
}

// ─────────────────────────────────────────────
// AD CHANNELS
// ─────────────────────────────────────────────

function getAdChannels(guildId) {
  const row = safeGet(`SELECT ad_channels FROM guilds WHERE guild_id = ?`, [guildId]);
  return row ? parseJSON(row.ad_channels) : [];
}

function addAdChannel(guildId, channelId) {
  const existing = getAdChannels(guildId);
  if (existing.includes(channelId)) return false;
  const updated = [...existing, channelId];
  safeRun(
    `INSERT INTO guilds (guild_id, ad_channels) VALUES (?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET ad_channels = ?`,
    [guildId, JSON.stringify(updated), JSON.stringify(updated)]
  );
  return true;
}

function removeAdChannel(guildId, channelId) {
  const existing = getAdChannels(guildId);
  const updated = existing.filter(id => id !== channelId);
  safeRun(
    `INSERT INTO guilds (guild_id, ad_channels) VALUES (?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET ad_channels = ?`,
    [guildId, JSON.stringify(updated), JSON.stringify(updated)]
  );
}

// ─────────────────────────────────────────────
// WARNS
// ─────────────────────────────────────────────

function addWarn(guildId, userId, moderatorId, reason) {
  const caseId = generateCaseId();
  safeRun(
    `INSERT INTO warns (case_id, guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?, ?)`,
    [caseId, guildId, userId, moderatorId, reason]
  );
  return caseId;
}

function getWarns(guildId, userId) {
  return safeAll(`SELECT * FROM warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC`, [guildId, userId]);
}

function getWarnLeaderboard(guildId) {
  return safeAll(
    `SELECT user_id, COUNT(*) as count FROM warns WHERE guild_id = ? GROUP BY user_id ORDER BY count DESC LIMIT 10`,
    [guildId]
  );
}

// ─────────────────────────────────────────────
// AD WARNS
// ─────────────────────────────────────────────

function addAdWarn(guildId, userId, moderatorId, reason, deletedMessageId, deletedContent) {
  const caseId = generateCaseId();
  safeRun(
    `INSERT INTO ad_warns (case_id, guild_id, user_id, moderator_id, reason, deleted_message_id, deleted_content) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [caseId, guildId, userId, moderatorId, reason, deletedMessageId || null, deletedContent || null]
  );
  return caseId;
}

function removeLatestAdWarn(guildId, userId) {
  const row = safeGet(
    `SELECT id, case_id FROM ad_warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC LIMIT 1`,
    [guildId, userId]
  );
  if (!row) return null;
  safeRun(`DELETE FROM ad_warns WHERE id = ?`, [row.id]);
  return row.case_id;
}

// ─────────────────────────────────────────────
// STRIKES
// ─────────────────────────────────────────────

function addStrike(guildId, userId, moderatorId, reason) {
  const caseId = generateCaseId();
  safeRun(
    `INSERT INTO strikes (case_id, guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?, ?)`,
    [caseId, guildId, userId, moderatorId, reason]
  );
  return caseId;
}

function getStrikes(guildId, userId) {
  return safeAll(`SELECT * FROM strikes WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC`, [guildId, userId]);
}

function removeStrike(caseId, guildId) {
  const row = safeGet(`SELECT id FROM strikes WHERE case_id = ? AND guild_id = ?`, [caseId, guildId]);
  if (!row) return false;
  safeRun(`DELETE FROM strikes WHERE id = ?`, [row.id]);
  return true;
}

function removeLatestStrike(guildId, userId) {
  const row = safeGet(
    `SELECT id, case_id FROM strikes WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC LIMIT 1`,
    [guildId, userId]
  );
  if (!row) return null;
  safeRun(`DELETE FROM strikes WHERE id = ?`, [row.id]);
  return row.case_id;
}

// ─────────────────────────────────────────────
// JAIL
// ─────────────────────────────────────────────

function jailUser(guildId, userId, moderatorId, reason, roles) {
  safeRun(
    `INSERT INTO jail (guild_id, user_id, moderator_id, reason, roles) VALUES (?, ?, ?, ?, ?)`,
    [guildId, userId, moderatorId, reason, JSON.stringify(roles || [])]
  );
}

function unjailUser(guildId, userId) {
  const row = safeGet(
    `SELECT * FROM jail WHERE guild_id = ? AND user_id = ? AND unjailed_at IS NULL ORDER BY jailed_at DESC LIMIT 1`,
    [guildId, userId]
  );
  if (!row) return null;
  safeRun(`UPDATE jail SET unjailed_at = strftime('%s','now') WHERE id = ?`, [row.id]);
  return { ...row, roles: parseJSON(row.roles) };
}

// ─────────────────────────────────────────────
// MESSAGE COUNTS
// ─────────────────────────────────────────────

function incrementMessageCount(guildId, userId) {
  safeRun(
    `INSERT INTO message_counts (guild_id, user_id, count) VALUES (?, ?, 1)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET count = count + 1`,
    [guildId, userId]
  );
}

function getMessageCount(guildId, userId) {
  const row = safeGet(`SELECT count FROM message_counts WHERE guild_id = ? AND user_id = ?`, [guildId, userId]);
  return row ? row.count : 0;
}

function getMessageLeaderboard(guildId) {
  return safeAll(
    `SELECT user_id, count FROM message_counts WHERE guild_id = ? ORDER BY count DESC LIMIT 10`,
    [guildId]
  );
}

function resetMessageCount(guildId, userId) {
  safeRun(`DELETE FROM message_counts WHERE guild_id = ? AND user_id = ?`, [guildId, userId]);
}

function resetAllMessageCounts(guildId) {
  safeRun(`DELETE FROM message_counts WHERE guild_id = ?`, [guildId]);
}

// ─────────────────────────────────────────────
// SNIPE CACHE
// ─────────────────────────────────────────────

function setSnipe(guildId, channelId, userId, content) {
  safeRun(
    `INSERT INTO snipe_cache (guild_id, channel_id, user_id, content, timestamp) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id, channel_id) DO UPDATE SET user_id = ?, content = ?, timestamp = ?`,
    [guildId, channelId, userId, content, Date.now(), userId, content, Date.now()]
  );
}

function getSnipe(guildId, channelId) {
  return safeGet(`SELECT * FROM snipe_cache WHERE guild_id = ? AND channel_id = ?`, [guildId, channelId]);
}

// ─────────────────────────────────────────────
// BALANCE
// ─────────────────────────────────────────────

function getBalance(guildId, userId) {
  const row = safeGet(`SELECT amount FROM balance WHERE guild_id = ? AND user_id = ?`, [guildId, userId]);
  return row ? row.amount : 0;
}

// ─────────────────────────────────────────────
// CASE INFO
// ─────────────────────────────────────────────

function getCaseInfo(caseId, guildId) {
  const warn = safeGet(`SELECT *, 'warn' as type FROM warns WHERE case_id = ? AND guild_id = ?`, [caseId, guildId]);
  if (warn) return warn;
  const strike = safeGet(`SELECT *, 'strike' as type FROM strikes WHERE case_id = ? AND guild_id = ?`, [caseId, guildId]);
  if (strike) return strike;
  const adWarn = safeGet(`SELECT *, 'ad_warn' as type FROM ad_warns WHERE case_id = ? AND guild_id = ?`, [caseId, guildId]);
  return adWarn || null;
}

// ─────────────────────────────────────────────
// BREAK ROLES
// ─────────────────────────────────────────────

function saveBreakRoles(userId, roleIds) {
  safeRun(
    `INSERT INTO break_roles (user_id, role_ids, created_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET role_ids = ?, created_at = ?`,
    [userId, JSON.stringify(roleIds), Date.now(), JSON.stringify(roleIds), Date.now()]
  );
}

function getBreakRoles(userId) {
  const row = safeGet(`SELECT role_ids FROM break_roles WHERE user_id = ?`, [userId]);
  return row ? parseJSON(row.role_ids) : [];
}

function deleteBreakRoles(userId) {
  safeRun(`DELETE FROM break_roles WHERE user_id = ?`, [userId]);
}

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

  getGuild,
  upsertGuild,
  getMainGuildIds,
  getStaffGuildId,

  getGuildRoles,
  setGuildRoles,
  getGuildCommandPermissions,

  getAdChannels,
  addAdChannel,
  removeAdChannel,

  addWarn,
  getWarns,
  getWarnLeaderboard,

  addAdWarn,
  removeLatestAdWarn,

  addStrike,
  getStrikes,
  removeStrike,
  removeLatestStrike,

  jailUser,
  unjailUser,

  incrementMessageCount,
  getMessageCount,
  getMessageLeaderboard,
  resetMessageCount,
  resetAllMessageCounts,

  setSnipe,
  getSnipe,

  getBalance,

  getCaseInfo,

  saveBreakRoles,
  getBreakRoles,
  deleteBreakRoles,

  startBreak,
  endBreak,
  getCurrentBreaks,
  getExpiredBreaks,
  markBreakCompleted,
};

global.__BOT_DATABASE__ = exported;
module.exports = exported;