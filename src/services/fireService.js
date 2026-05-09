const config = require("../config");

async function fireUser(client, user, actorTag) {
  // MAIN SERVER
  try {
    const mainGuild = await client.guilds.fetch(config.MAIN_GUILD_ID);
    const member = await mainGuild.members.fetch(user.id).catch(() => null);

    if (member) {
      const rolesToKeep = member.roles.cache.filter(
        r => r.id === config.PROTECTED_ROLE_ID || r.managed
      );

      await member.roles.set(rolesToKeep);
    }
  } catch (err) {
    console.error("[FIRE] main error:", err);
  }

  // STAFF SERVER
  try {
    const staffGuild = await client.guilds.fetch(config.STAFF_GUILD_ID);
    const staffMember = await staffGuild.members.fetch(user.id).catch(() => null);

    if (staffMember) {
      await staffMember.kick(`Fired by ${actorTag}`);
    }
  } catch (err) {
    console.error("[FIRE] staff error:", err);
  }
}

module.exports = { fireUser };