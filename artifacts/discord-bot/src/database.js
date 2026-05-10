'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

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

CREATE TABLE IF NOT EXISTS guild_config (
  guild_id    TEXT PRIMARY KEY,
  type        TEXT DEFAULT 'network',
  general_log_channel          TEXT,
  warn_log_channel             TEXT,
  ad_warn_log_channel          TEXT,
  ban_request_channel          TEXT,
  blacklist_request_channel    TEXT,
  network_ban_request_channel  TEXT,
  partnership_request_channel  TEXT,
  partnership_accepted_channel TEXT,
  jail_role   TEXT,
  updated_at  INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS guild_roles (
  guild_id TEXT,
  field    TEXT,
  role_ids TEXT DEFAULT '[]',
  PRIMARY KEY (guild_id, field)
);

CREATE TABLE IF NOT EXISTS warns (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id      TEXT UNIQUE,
  guild_id     TEXT,
  user_id      TEXT,
  moderator_id TEXT,
  reason       TEXT,
  timestamp    INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS strikes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id      TEXT UNIQUE,
  guild_id     TEXT,
  user_id      TEXT,
  moderator_id TEXT,
  reason       TEXT,
  timestamp    INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS ad_warns (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id            TEXT UNIQUE,
  guild_id           TEXT,
  user_id            TEXT,
  moderator_id       TEXT,
  reason             TEXT,
  deleted_message_id TEXT,
  deleted_content    TEXT,
  timestamp          INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS message_counts (
  guild_id TEXT,
  user_id  TEXT,
  count    INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS snipe_cache (
  guild_id   TEXT,
  channel_id TEXT,
  user_id    TEXT,
  content    TEXT,
  timestamp  INTEGER,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS breaks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT,
  user_id    TEXT,
  reason     TEXT,
  started_at INTEGER DEFAULT (strftime('%s','now')),
  ended_at   INTEGER,
  completed  INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS break_roles (
  user_id    TEXT PRIMARY KEY,
  role_ids   TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS jail (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT,
  user_id      TEXT,
  moderator_id TEXT,
  reason       TEXT,
  roles        TEXT DEFAULT '[]',
  jailed_at    INTEGER DEFAULT (strftime('%s','now')),
  unjailed_at  INTEGER
);

CREATE TABLE IF NOT EXISTS balance (
  guild_id TEXT,
  user_id  TEXT,
  amount   INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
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

const GUILD_CONFIG_FIELDS = [
  'type',
  'general_log_channel', 'warn_log_channel', 'ad_warn_log_channel',
  'ban_request_channel', 'blacklist_request_channel',
  'network_ban_request_channel', 'partnership_request_channel',
  'partnership_accepted_channel', 'jail_role',
];

// ─────────────────────────────────────────────
// GUILD CONFIG
// ─────────────────────────────────────────────
function getGuild(guildId) {
  return db.prepare('SELECT * FROM guild_config WHERE guild_id = ?').get(guildId) || null;
}

function upsertGuild(guildId, data) {
  const entries = Object.entries(data).filter(([k]) => GUILD_CONFIG_FIELDS.includes(k));
  if (entries.length === 0) return;
  const fields = entries.map(([k]) => k);
  const vals   = entries.map(([, v]) => v ?? null);
  const setClauses = fields.map(f => `${f} = excluded.${f}`).join(', ');
  db.prepare(`
    INSERT INTO guild_config (guild_id, ${fields.join(', ')}, updated_at)
    VALUES (?, ${fields.map(() => '?').join(', ')}, strftime('%s','now'))
    ON CONFLICT(guild_id) DO UPDATE SET ${setClauses}, updated_at = strftime('%s','now')
  `).run(guildId, ...vals);
}

function getMainGuildIds() {
  return db.prepare("SELECT guild_id FROM guild_config WHERE type = 'main'")
    .all().map(r => r.guild_id);
}

// ─────────────────────────────────────────────
// GUILD ROLES (command permissions)
// ─────────────────────────────────────────────
function getGuildRoles(guildId, field) {
  const row = db.prepare('SELECT role_ids FROM guild_roles WHERE guild_id = ? AND field = ?').get(guildId, field);
  return parseJSON(row?.role_ids || '[]');
}

function setGuildRoles(guildId, field, roleIds) {
  db.prepare(`
    INSERT INTO guild_roles (guild_id, field, role_ids)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id, field) DO UPDATE SET role_ids = excluded.role_ids
  `).run(guildId, field, JSON.stringify(Array.isArray(roleIds) ? roleIds : []));
}

function getGuildCommandPermissions(guildId) {
  const rows = db.prepare('SELECT field, role_ids FROM guild_roles WHERE guild_id = ?').all(guildId);
  const result = {};
  for (const row of rows) result[row.field] = parseJSON(row.role_ids);
  return result;
}

// ─────────────────────────────────────────────
// GUILD AD CHANNELS
// ─────────────────────────────────────────────
function getAdChannels(guildId) {
  const row = db.prepare('SELECT ad_channels FROM guilds WHERE guild_id = ?').get(guildId);
  return parseJSON(row?.ad_channels || '[]');
}

function addAdChannel(guildId, channelId) {
  const current = getAdChannels(guildId);
  if (current.includes(channelId)) return false;
  const updated = [...current, channelId];
  db.prepare(`
    INSERT INTO guilds (guild_id, ad_channels) VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET ad_channels = excluded.ad_channels
  `).run(guildId, JSON.stringify(updated));
  return true;
}

function removeAdChannel(guildId, channelId) {
  const current = getAdChannels(guildId);
  const updated = current.filter(id => id !== channelId);
  db.prepare(`
    INSERT INTO guilds (guild_id, ad_channels) VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET ad_channels = excluded.ad_channels
  `).run(guildId, JSON.stringify(updated));
}

function setAdChannels(guildId, channels) {
  db.prepare(`
    INSERT INTO guilds (guild_id, ad_channels) VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET ad_channels = excluded.ad_channels
  `).run(guildId, JSON.stringify(channels));
}

// ─────────────────────────────────────────────
// WARNS
// ─────────────────────────────────────────────
function addWarn(guildId, userId, moderatorId, reason) {
  const caseId = generateCaseId();
  db.prepare(`
    INSERT INTO warns (case_id, guild_id, user_id, moderator_id, reason)
    VALUES (?, ?, ?, ?, ?)
  `).run(caseId, guildId, userId, moderatorId, reason);
  return caseId;
}

function getWarns(guildId, userId) {
  return db.prepare('SELECT * FROM warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC').all(guildId, userId);
}

function getWarnLeaderboard(guildId) {
  return db.prepare(`
    SELECT user_id, COUNT(*) as count FROM warns
    WHERE guild_id = ? GROUP BY user_id ORDER BY count DESC LIMIT 10
  `).all(guildId);
}

// ─────────────────────────────────────────────
// AD WARNS
// ─────────────────────────────────────────────
function addAdWarn(guildId, userId, moderatorId, reason, deletedMessageId, deletedContent) {
  const caseId = generateCaseId();
  db.prepare(`
    INSERT INTO ad_warns (case_id, guild_id, user_id, moderator_id, reason, deleted_message_id, deleted_content)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(caseId, guildId, userId, moderatorId, reason, deletedMessageId || null, deletedContent || null);
  return caseId;
}

function removeLatestAdWarn(guildId, userId) {
  const row = db.prepare('SELECT id, case_id FROM ad_warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC LIMIT 1').get(guildId, userId);
  if (!row) return null;
  db.prepare('DELETE FROM ad_warns WHERE id = ?').run(row.id);
  return row.case_id;
}

// ─────────────────────────────────────────────
// STRIKES
// ─────────────────────────────────────────────
function addStrike(guildId, userId, moderatorId, reason) {
  const caseId = generateCaseId();
  db.prepare(`
    INSERT INTO strikes (case_id, guild_id, user_id, moderator_id, reason)
    VALUES (?, ?, ?, ?, ?)
  `).run(caseId, guildId, userId, moderatorId, reason);
  return caseId;
}

function getStrikes(guildId, userId) {
  return db.prepare('SELECT * FROM strikes WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC').all(guildId, userId);
}

function removeStrike(caseId, guildId) {
  const row = db.prepare('SELECT id FROM strikes WHERE case_id = ? AND guild_id = ?').get(caseId, guildId);
  if (!row) return false;
  db.prepare('DELETE FROM strikes WHERE id = ?').run(row.id);
  return true;
}

function removeLatestStrike(guildId, userId) {
  const row = db.prepare('SELECT id, case_id FROM strikes WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC LIMIT 1').get(guildId, userId);
  if (!row) return null;
  db.prepare('DELETE FROM strikes WHERE id = ?').run(row.id);
  return row.case_id;
}

// ─────────────────────────────────────────────
// CASE INFO
// ─────────────────────────────────────────────
function getCaseInfo(caseId, guildId) {
  const warn = db.prepare("SELECT *, 'warn' as type FROM warns WHERE case_id = ? AND guild_id = ?").get(caseId, guildId);
  if (warn) return warn;
  const strike = db.prepare("SELECT *, 'strike' as type FROM strikes WHERE case_id = ? AND guild_id = ?").get(caseId, guildId);
  if (strike) return strike;
  return db.prepare("SELECT *, 'ad-warn' as type FROM ad_warns WHERE case_id = ? AND guild_id = ?").get(caseId, guildId) || null;
}

// ─────────────────────────────────────────────
// JAIL
// ─────────────────────────────────────────────
function jailUser(guildId, userId, moderatorId, reason, existingRoles) {
  db.prepare(`
    INSERT OR REPLACE INTO jail (guild_id, user_id, moderator_id, reason, roles, jailed_at, unjailed_at)
    VALUES (?, ?, ?, ?, ?, strftime('%s','now'), NULL)
  `).run(guildId, userId, moderatorId, reason, JSON.stringify(existingRoles || []));
}

function unjailUser(guildId, userId) {
  const row = db.prepare(`
    SELECT * FROM jail WHERE guild_id = ? AND user_id = ? AND unjailed_at IS NULL
    ORDER BY jailed_at DESC LIMIT 1
  `).get(guildId, userId);
  if (!row) return null;
  db.prepare(`UPDATE jail SET unjailed_at = strftime('%s','now') WHERE id = ?`).run(row.id);
  return row;
}

// ─────────────────────────────────────────────
// BREAK SYSTEM
// ─────────────────────────────────────────────
function startBreak(guildId, userId, reason) {
  db.prepare('INSERT INTO breaks (guild_id, user_id, reason) VALUES (?, ?, ?)').run(guildId, userId, reason || '');
}

function endBreak(guildId, userId) {
  db.prepare(`
    UPDATE breaks SET ended_at = strftime('%s','now')
    WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL AND completed = 0
  `).run(guildId, userId);
}

function getCurrentBreaks(guildId) {
  const nowMs = Date.now();
  return db.prepare(`
    SELECT * FROM breaks WHERE guild_id = ? AND completed = 0
    AND (ended_at IS NULL OR ended_at > ?)
  `).all(guildId, nowMs);
}

function getExpiredBreaks() {
  return db.prepare(`
    SELECT * FROM breaks WHERE ended_at IS NOT NULL AND ended_at <= ? AND completed = 0
  `).all(Date.now());
}

function markBreakCompleted(id) {
  db.prepare('UPDATE breaks SET completed = 1 WHERE id = ?').run(id);
}

// ─────────────────────────────────────────────
// BREAK ROLES
// ─────────────────────────────────────────────
function saveBreakRoles(userId, roleIds) {
  db.prepare(`
    INSERT INTO break_roles (user_id, role_ids, created_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET role_ids = excluded.role_ids
  `).run(userId, JSON.stringify(roleIds), Date.now());
}

function getBreakRoles(userId) {
  const row = db.prepare('SELECT role_ids FROM break_roles WHERE user_id = ?').get(userId);
  return row ? parseJSON(row.role_ids) : [];
}

function deleteBreakRoles(userId) {
  db.prepare('DELETE FROM break_roles WHERE user_id = ?').run(userId);
}

// ─────────────────────────────────────────────
// MESSAGES
// ─────────────────────────────────────────────
function incrementMessageCount(guildId, userId) {
  db.prepare(`
    INSERT INTO message_counts (guild_id, user_id, count) VALUES (?, ?, 1)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET count = count + 1
  `).run(guildId, userId);
}

function getMessageCount(guildId, userId) {
  const row = db.prepare('SELECT count FROM message_counts WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  return row?.count || 0;
}

function getMessageLeaderboard(guildId) {
  return db.prepare('SELECT user_id, count FROM message_counts WHERE guild_id = ? ORDER BY count DESC LIMIT 10').all(guildId);
}

function resetMessageCount(guildId, userId) {
  db.prepare('DELETE FROM message_counts WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
}

function resetAllMessageCounts(guildId) {
  db.prepare('DELETE FROM message_counts WHERE guild_id = ?').run(guildId);
}

// ─────────────────────────────────────────────
// BALANCE
// ─────────────────────────────────────────────
function getBalance(guildId, userId) {
  const row = db.prepare('SELECT amount FROM balance WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  return row?.amount || 0;
}

// ─────────────────────────────────────────────
// SNIPE
// ─────────────────────────────────────────────
function getSnipe(guildId, channelId) {
  return db.prepare('SELECT * FROM snipe_cache WHERE guild_id = ? AND channel_id = ?').get(guildId, channelId) || null;
}

function setSnipe(guildId, channelId, userId, content) {
  db.prepare('INSERT OR REPLACE INTO snipe_cache VALUES (?, ?, ?, ?, strftime(\'%s\',\'now\'))').run(guildId, channelId, userId, content);
}

// ─────────────────────────────────────────────
// EXPORTS
// ─────────────────────────────────────────────
module.exports = {
  db,
  generateCaseId,

  getGuild, upsertGuild, getMainGuildIds,
  getGuildRoles, setGuildRoles, getGuildCommandPermissions,

  getAdChannels, setAdChannels, addAdChannel, removeAdChannel,

  addWarn, getWarns, getWarnLeaderboard,
  addAdWarn, removeLatestAdWarn,
  addStrike, getStrikes, removeStrike, removeLatestStrike,
  getCaseInfo,

  jailUser, unjailUser,

  startBreak, endBreak, getCurrentBreaks,
  getExpiredBreaks, markBreakCompleted,

  saveBreakRoles, getBreakRoles, deleteBreakRoles,

  incrementMessageCount, getMessageCount, getMessageLeaderboard,
  resetMessageCount, resetAllMessageCounts,

  getBalance,
  getSnipe, setSnipe,
};
