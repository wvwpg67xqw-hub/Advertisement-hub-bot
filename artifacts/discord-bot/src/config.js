const db = require('./database');

const MAIN_GUILD_IDS = (process.env.MAIN_GUILD_IDS || process.env.MAIN_GUILD_ID || '')
  .split(',').map(s => s.trim()).filter(Boolean);

function getStaffGuildId() {
  return db.getStaffGuildId() || process.env.STAFF_GUILD_ID || null;
}

module.exports = {
  MAIN_GUILD_ID:   MAIN_GUILD_IDS[0] || null,
  MAIN_GUILD_IDS,
  get STAFF_GUILD_ID() { return getStaffGuildId(); },
  PROTECTED_ROLE_ID: process.env.PROTECTED_ROLE_ID,
};
