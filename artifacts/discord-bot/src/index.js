'use strict';

const {
  Client,
  GatewayIntentBits,
  Collection,
  REST,
  Routes,
  Events,
  EmbedBuilder
} = require('discord.js');

const express = require('express');

const db = require('./database');
const utils = require('./utils');
const setupCommands = require('./setup');
const commands = require('./commands');
const extraCommands = require('./extraCommands');

const { injectHandlers } = require('./handlers/injectHandlers');

const TOKEN = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const PORT = process.env.PORT || 3000;

if (!TOKEN || !CLIENT_ID) {
  console.error('[FATAL] Missing env variables');
  process.exit(1);
}

// ── BREAK SYSTEM ────────────────────────────────────────────
const BREAK_REQUEST_CHANNEL_ID =
  '1502595936952516709';

const MAIN_BREAK_ROLE_ID =
  '1502596275521060884';

const STAFF_BREAK_ROLE_ID =
  '1502596491745693758';

// ── EXPRESS ─────────────────────────────────────────────────
const app = express();

app.get('/', (_req, res) =>
  res.json({ status: 'ok' })
);

app.get('/health', (_req, res) =>
  res.json({ status: 'ok' })
);

app.listen(PORT, () =>
  console.log(`[Health] Running on ${PORT}`)
);

// ── CLIENT ──────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildBans,
    GatewayIntentBits.GuildModeration,
  ],
});

const lastPromoMessage = new Map();

// ── COMMANDS ────────────────────────────────────────────────
client.commands = new Collection();

const allCommands = [
  ...setupCommands,
  ...commands,
  ...extraCommands
];

injectHandlers(allCommands);

for (const cmd of allCommands) {
  if (!cmd?.data?.name) continue;
  client.commands.set(cmd.data.name, cmd);
}

// ── COMMAND SCOPES ───────────────────────────────────────────
const MAIN_GUILD_COMMANDS = new Set([
  // Moderation
  'warn', 'warns', 'warn-leaderboard',
  'ad-warn', 'remove-ad-warn',
  'mute', 'unmute', 'ban',
  'strike', 'strike-remove',
  'jail', 'unjail',
  // Requests
  'ban-request', 'blacklist-request', 'network-ban-request', 'partnership-request',
  // Stats / economy
  'messages', 'message-leaderboard', 'case-info', 'balance',
  // Utility
  'snipe', 'current-breaks',
  // Break system (user side)
  'request-break', 'break-end',
  // Cleanup
  'delete',
  // Setup
  'setup', 'setup-roles-all', 'setup-roles-wizard',
  'setup-roles', 'setup-roles-extra', 'setup-status', 'setup-edit', 'setup-ad-channel',
]);

const STAFF_GUILD_COMMANDS = new Set([
  // Staff management
  'fire', 'promote', 'demote-user',
  // Internal punishment control
  'strike-remove', 'remove-ad-warn',
  // Database / resets
  'reset-messages', 'reset-messages-all',
  // Analytics / audit
  'messages', 'message-leaderboard', 'case-info', 'warn-leaderboard',
  // Monitoring
  'current-breaks', 'snipe',
  // Cleanup
  'delete',
  // Setup
  'setup', 'setup-roles-all', 'setup-roles-wizard',
  'setup-roles', 'setup-roles-extra', 'setup-status', 'setup-edit', 'setup-ad-channel',
]);

// ── REGISTER ────────────────────────────────────────────────
async function registerCommands() {

  const rest =
    new REST({ version: '10' })
      .setToken(TOKEN);

  const allJson =
    allCommands.filter(c => c?.data?.toJSON);

  // Network commands go global — available in every server the bot is in
  const globalBody =
    allJson
      .filter(c => MAIN_GUILD_COMMANDS.has(c.data.name))
      .map(c => c.data.toJSON());

  // Staff commands are locked to the staff server only
  const staffBody =
    allJson
      .filter(c => STAFF_GUILD_COMMANDS.has(c.data.name))
      .map(c => c.data.toJSON());

  // Wipe old guild-specific commands from both servers (cleanup from previous registration)
  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, process.env.MAIN_GUILD_ID),
    { body: [] }
  );

  // Register global network commands
  await rest.put(
    Routes.applicationCommands(CLIENT_ID),
    { body: globalBody }
  );

  // Register staff-only commands to staff server
  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, process.env.STAFF_GUILD_ID),
    { body: staffBody }
  );

  console.log(`[Slash Commands] Global (network): ${globalBody.length} | Staff server: ${staffBody.length} | Old guild commands cleared`);
}

// ── READY ───────────────────────────────────────────────────
client.once(Events.ClientReady, async (c) => {
  console.log(`[Bot] Logged in as ${c.user.tag}`);
  await registerCommands();
  processExpiredBreaks();
  setInterval(processExpiredBreaks, 5 * 60 * 1000);
});

// ── COMMAND HANDLER ─────────────────────────────────────────
client.on(Events.InteractionCreate, async (interaction) => {

  if (!interaction.isChatInputCommand()) return;

  const cmd =
    client.commands.get(interaction.commandName);

  if (!cmd) return;

  try {
    await cmd.execute(interaction, db, utils, client);
  } catch (err) {
    console.error(err);

    await utils.safeReply(interaction, {
      content: '❌ Error occurred.',
      ephemeral: true
    });
  }
});

// ── BREAK BUTTON SYSTEM ─────────────────────────────────────
client.on(Events.InteractionCreate, async (interaction) => {

  if (!interaction.isButton()) return;

  // ================= ACCEPT BREAK =================
  if (interaction.customId.startsWith('break_accept_')) {

    try {

      // NEW FORMAT:
      // break_accept_userId_endTime
      const parts =
        interaction.customId.split('_');

      const userId = parts[2];
      const endTime = parts[3] ? Number(parts[3]) : null;

      const mainGuild =
        client.guilds.cache.get(process.env.MAIN_GUILD_ID);

      const staffGuild =
        client.guilds.cache.get(process.env.STAFF_GUILD_ID);

      const mainMember =
        await mainGuild.members.fetch(userId).catch(() => null);

      const staffMember =
        await staffGuild.members.fetch(userId).catch(() => null);

      // MAIN SERVER ROLE
      if (mainMember) {
        await mainMember.roles.add(MAIN_BREAK_ROLE_ID);
      }

      // STAFF SERVER ROLE HANDLING
      if (staffMember) {

        const removeRoles =
          staffMember.roles.cache.filter(
            r =>
              r.id !== staffGuild.id &&
              !r.managed &&
              r.id !== STAFF_BREAK_ROLE_ID
          );

        // SAVE ROLES BEFORE REMOVAL
        const roleIds =
          removeRoles.map(r => r.id);

        await db.saveBreakRoles(userId, roleIds);

        await staffMember.roles.remove(removeRoles);

        await staffMember.roles.add(STAFF_BREAK_ROLE_ID);
      }

      // STORE BREAK IN DB (FOR AUTO END)
      if (endTime) {
        db.db.prepare(`
          INSERT INTO breaks (guild_id, user_id, reason, started_at, ended_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(
          process.env.STAFF_GUILD_ID,
          userId,
          'Approved break',
          Date.now(),
          endTime
        );
      }

      const embed =
        EmbedBuilder.from(interaction.message.embeds[0])
          .setColor(0x57F287)
          .addFields({
            name: 'Accepted By',
            value: `${interaction.user}`
          });

      await interaction.update({
        embeds: [embed],
        components: []
      });

    } catch (err) {
      console.error(err);
    }
  }

  // ================= DENY BREAK =================
  if (interaction.customId.startsWith('break_deny_')) {

    const userId =
      interaction.customId.replace('break_deny_', '');

    const embed =
      EmbedBuilder.from(interaction.message.embeds[0])
        .setColor(0xED4245)
        .addFields({
          name: 'Denied By',
          value: `${interaction.user}`
        });

    await interaction.update({
      embeds: [embed],
      components: []
    });
  }
});

// ── MESSAGE TRACKING ────────────────────────────────────────
client.on(Events.MessageCreate, async (message) => {

  if (!message.guild || message.author.bot) return;

  try {
    db.incrementMessageCount(
      message.guild.id,
      message.author.id
    );
  } catch {}
});

// ── SNIPE ───────────────────────────────────────────────────
client.on(Events.MessageDelete, (message) => {

  if (!message.guild || message.author?.bot) return;

  try {
    db.setSnipe(
      message.guild.id,
      message.channel.id,
      message.author?.id,
      message.content || '[No content]'
    );
  } catch {}
});

// ── BREAK AUTO-EXPIRY ────────────────────────────────────────
async function processExpiredBreaks() {
  const expired = db.getExpiredBreaks();
  if (expired.length === 0) return;

  const mainGuild =
    client.guilds.cache.get(process.env.MAIN_GUILD_ID);

  const staffGuild =
    client.guilds.cache.get(process.env.STAFF_GUILD_ID);

  for (const row of expired) {
    const { id, user_id } = row;

    try {
      // ── Remove break role from main server ──
      if (mainGuild) {
        const mainMember =
          await mainGuild.members.fetch(user_id).catch(() => null);

        if (mainMember) {
          await mainMember.roles
            .remove(MAIN_BREAK_ROLE_ID)
            .catch(() => {});
        }
      }

      // ── Restore saved roles in staff server ──
      if (staffGuild) {
        const staffMember =
          await staffGuild.members.fetch(user_id).catch(() => null);

        if (staffMember) {
          const savedRoles = db.getBreakRoles(user_id);

          if (savedRoles.length > 0) {
            const validRoles = savedRoles.filter(
              rid => staffGuild.roles.cache.has(rid)
            );
            await staffMember.roles.set(validRoles).catch(() => {});
          } else {
            // No saved roles — just remove the break role
            await staffMember.roles
              .remove(STAFF_BREAK_ROLE_ID)
              .catch(() => {});
          }
        }
      }

      // ── Clean up DB ──
      db.deleteBreakRoles(user_id);
      db.markBreakCompleted(id);

      // ── Notify user via DM ──
      const user =
        await client.users.fetch(user_id).catch(() => null);

      if (user) {
        await user
          .send('☕ Your break has ended and your roles have been restored. Welcome back!')
          .catch(() => {});
      }

      // ── Log to break request channel ──
      const breakCh =
        await client.channels
          .fetch(BREAK_REQUEST_CHANNEL_ID)
          .catch(() => null);

      if (breakCh) {
        await breakCh
          .send(`✅ Break auto-ended for <@${user_id}> — roles restored.`)
          .catch(() => {});
      }

      console.log(`[Break Auto-Expiry] Processed break #${id} for user ${user_id}`);

    } catch (err) {
      console.error(`[Break Auto-Expiry] Error processing break #${id}:`, err);
    }
  }
}


// ── ERROR HANDLING ──────────────────────────────────────────
process.on('unhandledRejection', console.error);
process.on('uncaughtException', console.error);

// ── LOGIN ───────────────────────────────────────────────────
client.login(TOKEN);