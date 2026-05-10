const MAIN_GUILD_IDS = (process.env.MAIN_GUILD_IDS || process.env.MAIN_GUILD_ID || '')
  .split(',').map(s => s.trim()).filter(Boolean);

module.exports = {
  MAIN_GUILD_ID:   MAIN_GUILD_IDS[0] || null,
  MAIN_GUILD_IDS,
  STAFF_GUILD_ID:  process.env.STAFF_GUILD_ID,
  PROTECTED_ROLE_ID: process.env.PROTECTED_ROLE_ID,
};
