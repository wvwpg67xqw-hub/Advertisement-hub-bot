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

// ── REGISTER ────────────────────────────────────────────────
async function registerCommands() {

  const rest =
    new REST({ version: '10' })
      .setToken(TOKEN);

  const body =
    allCommands
      .filter(c => c?.data?.toJSON)
      .map(c => c.data.toJSON());

  await rest.put(
    Routes.applicationCommands(CLIENT_ID),
    { body }
  );

  console.log('[Slash Commands Registered]');
}

// ── READY ───────────────────────────────────────────────────
client.once(Events.ClientReady, async (c) => {
  console.log(`[Bot] Logged in as ${c.user.tag}`);
  await registerCommands();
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

// ── ERROR HANDLING ──────────────────────────────────────────
process.on('unhandledRejection', console.error);
process.on('uncaughtException', console.error);

// ── LOGIN ───────────────────────────────────────────────────
client.login(TOKEN);