'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'bot.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// Migrate existing tables — add new columns if missing
try { db.exec('ALTER TABLE ad_warns ADD COLUMN deleted_message_id TEXT'); } catch { /* already exists */ }
try { db.exec('ALTER TABLE ad_warns ADD COLUMN deleted_content TEXT'); } catch { /* already exists */ }
try { db.exec("ALTER TABLE guilds ADD COLUMN ad_channels TEXT DEFAULT '[]'"); } catch { /* already exists */ }
try { db.exec("ALTER TABLE guilds ADD COLUMN delete_roles TEXT DEFAULT '[]'"); } catch { /* already exists */ }
try { db.exec('ALTER TABLE guilds ADD COLUMN partnership_accepted_channel TEXT'); } catch { /* already exists */ }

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
`);

// ── Helpers ────────────────────────────────────────────────────────────────
function generateCaseId() {
  return `#${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substr(2, 4).toUpperCase()}`;
}

function parseRoles(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try { return JSON.parse(val); } catch { return []; }
}

// ── Guild ──────────────────────────────────────────────────────────────────
function getGuild(guildId) {
  return db.prepare('SELECT * FROM guilds WHERE guild_id = ?').get(guildId) || null;
}

function upsertGuild(guildId, data) {
  const existing = getGuild(guildId);
  const keys = Object.keys(data);
  if (!existing) {
    const cols = ['guild_id', ...keys].join(', ');
    const phs = Array(keys.length + 1).fill('?').join(', ');
    db.prepare(`INSERT INTO guilds (${cols}) VALUES (${phs})`).run(guildId, ...Object.values(data));
  } else {
    if (keys.length === 0) return;
    const sets = keys.map(k => `${k} = ?`).join(', ');
    db.prepare(`UPDATE guilds SET ${sets}, updated_at = strftime('%s','now') WHERE guild_id = ?`).run(...Object.values(data), guildId);
  }
}

function getGuildRoles(guildId, field) {
  const g = getGuild(guildId);
  if (!g) return [];
  return parseRoles(g[field] || '[]');
}

function setGuildRoles(guildId, field, roles) {
  if (!getGuild(guildId)) upsertGuild(guildId, {});
  db.prepare(`UPDATE guilds SET ${field} = ?, updated_at = strftime('%s','now') WHERE guild_id = ?`).run(JSON.stringify(roles), guildId);
}

// ── Warns ──────────────────────────────────────────────────────────────────
function addWarn(guildId, userId, moderatorId, reason) {
  const caseId = generateCaseId();
  db.prepare('INSERT INTO warns (case_id, guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?, ?)').run(caseId, guildId, userId, moderatorId, reason);
  return caseId;
}

function getWarns(guildId, userId) {
  return db.prepare('SELECT * FROM warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC').all(guildId, userId);
}

function getWarnLeaderboard(guildId, limit = 10) {
  return db.prepare('SELECT user_id, COUNT(*) as count FROM warns WHERE guild_id = ? GROUP BY user_id ORDER BY count DESC LIMIT ?').all(guildId, limit);
}

// ── Ad Warns ───────────────────────────────────────────────────────────────
function addAdWarn(guildId, userId, moderatorId, reason, deletedMessageId = null, deletedContent = null) {
  const caseId = generateCaseId();
  db.prepare('INSERT INTO ad_warns (case_id, guild_id, user_id, moderator_id, reason, deleted_message_id, deleted_content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(caseId, guildId, userId, moderatorId, reason, deletedMessageId, deletedContent);
  return caseId;
}

function getAdWarns(guildId, userId) {
  return db.prepare('SELECT * FROM ad_warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC').all(guildId, userId);
}

function removeAdWarn(caseId, guildId) {
  return db.prepare('DELETE FROM ad_warns WHERE case_id = ? AND guild_id = ?').run(caseId, guildId).changes > 0;
}

function removeLatestAdWarn(guildId, userId) {
  const row = db.prepare('SELECT case_id FROM ad_warns WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC LIMIT 1').get(guildId, userId);
  if (!row) return null;
  db.prepare('DELETE FROM ad_warns WHERE case_id = ?').run(row.case_id);
  return row.case_id;
}

// ── Strikes ────────────────────────────────────────────────────────────────
function addStrike(guildId, userId, moderatorId, reason) {
  const caseId = generateCaseId();
  db.prepare('INSERT INTO strikes (case_id, guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?, ?)').run(caseId, guildId, userId, moderatorId, reason);
  return caseId;
}

function getStrikes(guildId, userId) {
  return db.prepare('SELECT * FROM strikes WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC').all(guildId, userId);
}

function removeStrike(caseId, guildId) {
  return db.prepare('DELETE FROM strikes WHERE case_id = ? AND guild_id = ?').run(caseId, guildId).changes > 0;
}

function removeLatestStrike(guildId, userId) {
  const row = db.prepare('SELECT case_id FROM strikes WHERE guild_id = ? AND user_id = ? ORDER BY timestamp DESC LIMIT 1').get(guildId, userId);
  if (!row) return null;
  db.prepare('DELETE FROM strikes WHERE case_id = ?').run(row.case_id);
  return row.case_id;
}

// ── Case info ──────────────────────────────────────────────────────────────
function getCaseInfo(caseId, guildId) {
  const w = db.prepare("SELECT *, 'warn' as type FROM warns WHERE case_id = ? AND guild_id = ?").get(caseId, guildId);
  if (w) return w;
  const s = db.prepare("SELECT *, 'strike' as type FROM strikes WHERE case_id = ? AND guild_id = ?").get(caseId, guildId);
  if (s) return s;
  return db.prepare("SELECT *, 'ad-warn' as type FROM ad_warns WHERE case_id = ? AND guild_id = ?").get(caseId, guildId) || null;
}

// ── Jail ───────────────────────────────────────────────────────────────────
function jailUser(guildId, userId, moderatorId, reason, roles) {
  db.prepare('INSERT OR REPLACE INTO jailed_users (guild_id, user_id, roles, moderator_id, reason) VALUES (?, ?, ?, ?, ?)').run(guildId, userId, JSON.stringify(roles), moderatorId, reason || '');
}

function getJailedUser(guildId, userId) {
  return db.prepare('SELECT * FROM jailed_users WHERE guild_id = ? AND user_id = ?').get(guildId, userId) || null;
}

function unjailUser(guildId, userId) {
  const row = getJailedUser(guildId, userId);
  if (row) db.prepare('DELETE FROM jailed_users WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
  return row;
}

// ── Snipe ──────────────────────────────────────────────────────────────────
function setSnipe(guildId, channelId, userId, content) {
  db.prepare("INSERT OR REPLACE INTO snipe_cache (guild_id, channel_id, user_id, content, timestamp) VALUES (?, ?, ?, ?, strftime('%s','now'))").run(guildId, channelId, userId || null, content || '');
}

function getSnipe(guildId, channelId) {
  return db.prepare('SELECT * FROM snipe_cache WHERE guild_id = ? AND channel_id = ?').get(guildId, channelId) || null;
}

// ── Message counts ─────────────────────────────────────────────────────────
function incrementMessageCount(guildId, userId) {
  db.prepare('INSERT INTO message_counts (guild_id, user_id, count) VALUES (?, ?, 1) ON CONFLICT(guild_id, user_id) DO UPDATE SET count = count + 1').run(guildId, userId);
}

function getMessageCount(guildId, userId) {
  const r = db.prepare('SELECT count FROM message_counts WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  return r ? r.count : 0;
}

function getMessageLeaderboard(guildId, limit = 10) {
  return db.prepare('SELECT user_id, count FROM message_counts WHERE guild_id = ? ORDER BY count DESC LIMIT ?').all(guildId, limit);
}

function resetMessageCount(guildId, userId) {
  db.prepare('UPDATE message_counts SET count = 0 WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
}

function resetAllMessageCounts(guildId) {
  db.prepare('DELETE FROM message_counts WHERE guild_id = ?').run(guildId);
}

// ── Balance ────────────────────────────────────────────────────────────────
function getBalance(guildId, userId) {
  const r = db.prepare('SELECT balance FROM balances WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  return r ? r.balance : 0;
}

// ── Ad Channels ────────────────────────────────────────────────────────────
function getAdChannels(guildId) {
  const row = db.prepare('SELECT ad_channels FROM guilds WHERE guild_id = ?').get(guildId);
  try { return JSON.parse(row?.ad_channels || '[]'); } catch { return []; }
}

function setAdChannels(guildId, channelIds) {
  db.prepare(`INSERT INTO guilds (guild_id, ad_channels) VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET ad_channels = excluded.ad_channels`
  ).run(guildId, JSON.stringify(channelIds));
}

function addAdChannel(guildId, channelId) {
  const existing = getAdChannels(guildId);
  if (existing.includes(channelId)) return false;
  setAdChannels(guildId, [...existing, channelId]);
  return true;
}

function removeAdChannel(guildId, channelId) {
  setAdChannels(guildId, getAdChannels(guildId).filter(id => id !== channelId));
}

// ── Breaks ─────────────────────────────────────────────────────────────────
function startBreak(guildId, userId, reason) {
  db.prepare('INSERT INTO breaks (guild_id, user_id, reason) VALUES (?, ?, ?)').run(guildId, userId, reason || '');
}

function endBreak(guildId, userId) {
  db.prepare("UPDATE breaks SET ended_at = strftime('%s','now') WHERE guild_id = ? AND user_id = ? AND ended_at IS NULL").run(guildId, userId);
}

function getCurrentBreaks(guildId) {
  return db.prepare('SELECT * FROM breaks WHERE guild_id = ? AND ended_at IS NULL ORDER BY started_at DESC').all(guildId);
}

module.exports = {
  generateCaseId,
  parseRoles,
  getGuild,
  upsertGuild,
  getGuildRoles,
  setGuildRoles,
  addWarn,
  getWarns,
  getWarnLeaderboard,
  addAdWarn,
  getAdWarns,
  removeAdWarn,
  removeLatestAdWarn,
  addStrike,
  getStrikes,
  removeStrike,
  removeLatestStrike,
  getCaseInfo,
  jailUser,
  getJailedUser,
  unjailUser,
  setSnipe,
  getSnipe,
  incrementMessageCount,
  getMessageCount,
  getMessageLeaderboard,
  resetMessageCount,
  resetAllMessageCounts,
  getBalance,
  startBreak,
  endBreak,
  getCurrentBreaks,
  getAdChannels,
  setAdChannels,
  addAdChannel,
  removeAdChannel,
};
