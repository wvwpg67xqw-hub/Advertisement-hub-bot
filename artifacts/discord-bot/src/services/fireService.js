const config = require("../config");

async function fireUser(client, user, actorTag) {
  // ---------------- MAIN SERVER ----------------
  try {
    const mainGuild = await client.guilds.fetch(config.MAIN_GUILD_ID);

    const member = await mainGuild.members
      .fetch(user.id)
      .catch(() => null);

    if (member) {
      // Keep ONLY protected role + managed roles
      const rolesToKeep = member.roles.cache.filter(
        role =>
          role.id === config.PROTECTED_ROLE_ID ||
          role.managed
      );

      await member.roles.set(rolesToKeep);

      console.log(`[FIRE] Removed roles from ${user.tag}`);
    }
  } catch (err) {
    console.error("[FIRE] Main guild error:", err);
  }

  // ---------------- STAFF SERVER ----------------
  try {
    const staffGuild = await client.guilds.fetch(
      config.STAFF_GUILD_ID
    );

    const staffMember = await staffGuild.members
      .fetch(user.id)
      .catch(() => null);

    if (staffMember) {
      await staffMember.kick(
        `Fired by ${actorTag}`
      );

      console.log(`[FIRE] Kicked ${user.tag} from staff server`);
    }
  } catch (err) {
    console.error("[FIRE] Staff guild error:", err);
  }
}

module.exports = {
  fireUser,
};