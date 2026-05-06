'use strict';

const { Client, GatewayIntentBits, Collection, REST, Routes, Events } = require('discord.js');
const express = require('express');

const db = require('./database');
const utils = require('./utils');
const setupCommands = require('./setup');
const commands = require('./commands');

const TOKEN = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const PORT = process.env.PORT || 3000;

if (!TOKEN) { console.error('[FATAL] Missing TOKEN environment variable'); process.exit(1); }
if (!CLIENT_ID) { console.error('[FATAL] Missing CLIENT_ID environment variable'); process.exit(1); }

// ── Express health server ──────────────────────────────────────────────────
const app = express();
app.get('/', (_req, res) => res.json({ status: 'ok', message: 'Discord bot is running' }));
app.get('/health', (_req, res) => res.json({ status: 'ok' }));
app.listen(PORT, '0.0.0.0', () => console.log(`[Health] Server listening on port ${PORT}`));

// ── Discord client ─────────────────────────────────────────────────────────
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

// ── Load all commands ──────────────────────────────────────────────────────
client.commands = new Collection();
const allCommands = [...setupCommands, ...commands];

for (const cmd of allCommands) {
  if (!cmd?.data?.name) { console.warn('[Warn] Skipping invalid command:', cmd); continue; }
  client.commands.set(cmd.data.name, cmd);
}

console.log(`[Commands] Loaded ${client.commands.size} command(s)`);

// ── Register slash commands globally ──────────────────────────────────────
async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    const body = allCommands.filter(c => c?.data?.toJSON).map(c => c.data.toJSON());
    console.log(`[Register] Registering ${body.length} slash command(s)...`);
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body });
    console.log('[Register] Slash commands registered globally (may take up to 1 hour to appear everywhere).');
  } catch (err) {
    console.error('[Register] Failed to register commands:', err?.message || err);
  }
}

// ── Events ─────────────────────────────────────────────────────────────────
client.once(Events.ClientReady, async (c) => {
  console.log(`[Bot] Logged in as ${c.user.tag} (${c.user.id})`);
  await registerCommands();
});

client.on(Events.InteractionCreate, async (interaction) => {
  // ── Button interactions ────────────────────────────────────────────────
  if (interaction.isButton()) {
    const { customId, guild, member, message } = interaction;

    if (customId.startsWith('pr_accept:') || customId.startsWith('pr_deny:')) {
      // Only owner/co-owner or users with partnership_request permission may act
      const roles = db.getGuildRoles(guild.id, 'partnership_request_roles');
      if (!utils.hasPermission(member, roles)) {
        return interaction.reply({ content: '❌ You do not have permission to action partnership requests.', ephemeral: true });
      }

      const isAccept = customId.startsWith('pr_accept:');
      const requesterId = customId.split(':')[1];

      if (isAccept) {
        const cfg = db.getGuild(guild.id);
        const acceptedChannelId = cfg?.partnership_accepted_channel;

        if (!acceptedChannelId) {
          return interaction.reply({ content: '❌ No "Partnership Accepted" channel configured. Use **/setup** `partnership_accepted` to set one.', ephemeral: true });
        }

        // Build accepted embed from the original request embed
        const originalEmbed = message.embeds?.[0];
        const acceptedEmbed = {
          color: 0x57F287,
          title: '🤝 Partnership Accepted!',
          description: originalEmbed?.description || 'A partnership request was accepted.',
          fields: [
            ...(originalEmbed?.fields || []),
            { name: '✅ Accepted By', value: `${interaction.user}`, inline: true },
          ],
          image: originalEmbed?.image ? { url: originalEmbed.image.url } : undefined,
          timestamp: new Date().toISOString(),
        };

        try {
          const acceptedCh = await guild.channels.fetch(acceptedChannelId).catch(() => null);
          if (acceptedCh?.isTextBased()) await acceptedCh.send({ embeds: [acceptedEmbed] });
        } catch { /* non-critical */ }

        // Disable the buttons and mark accepted
        const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
        const disabledRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('pr_accept_done').setLabel('✅ Accepted').setStyle(ButtonStyle.Success).setDisabled(true),
          new ButtonBuilder().setCustomId('pr_deny_done').setLabel('❌ Deny').setStyle(ButtonStyle.Danger).setDisabled(true),
        );
        await message.edit({ components: [disabledRow] }).catch(() => {});
        await message.delete().catch(() => {});

        return interaction.reply({ content: `✅ Partnership accepted. Posted to <#${acceptedChannelId}>.`, ephemeral: true });
      } else {
        // Deny — disable buttons then delete
        const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
        const disabledRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('pr_accept_done').setLabel('✅ Accept').setStyle(ButtonStyle.Success).setDisabled(true),
          new ButtonBuilder().setCustomId('pr_deny_done').setLabel('❌ Denied').setStyle(ButtonStyle.Danger).setDisabled(true),
        );
        await message.edit({ components: [disabledRow] }).catch(() => {});
        await message.delete().catch(() => {});

        return interaction.reply({ content: `🗑️ Partnership request from <@${requesterId}> has been denied and removed.`, ephemeral: true });
      }
    }
    return;
  }

  // ── Slash command interactions ─────────────────────────────────────────
  if (!interaction.isChatInputCommand()) return;
  if (!interaction.guildId) {
    return interaction.reply({ content: 'This bot only works in servers.', ephemeral: true }).catch(() => {});
  }

  const cmd = client.commands.get(interaction.commandName);
  if (!cmd) return;

  try {
    await cmd.execute(interaction, db, utils, client);
  } catch (err) {
    console.error(`[Error] /${interaction.commandName}:`, err?.message || err);
    await utils.safeReply(interaction, {
      embeds: [utils.buildEmbed({
        title: '❌ Unexpected Error',
        description: 'An internal error occurred. Please try again.',
        color: 0xff0000,
      })],
      ephemeral: true,
    });
  }
});

// Track deleted messages for /snipe
client.on(Events.MessageDelete, (message) => {
  if (!message.guild || !message.author || message.author.bot) return;
  try {
    const content = message.content || '[No text content]';
    db.setSnipe(message.guild.id, message.channel.id, message.author.id, content);
  } catch { /* non-critical */ }
});

const CLOUDY_PROMOTIONS_URL = 'https://discord.gg/cloudy-promotions-1354147690518417449';

// Track messages for /messages leaderboard + auto-promote in ad channels
client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || !message.author || message.author.bot) return;

  try { db.incrementMessageCount(message.guild.id, message.author.id); } catch { /* non-critical */ }

  // Auto-promote Cloudy Promotions when someone posts in a configured ad channel or category
  try {
    const adChannels = db.getAdChannels(message.guild.id);
    if (adChannels.includes(message.channel.id) || (message.channel.parentId && adChannels.includes(message.channel.parentId))) {
      await message.channel.send({
        embeds: [{
          color: 0x5865F2,
          description: `📣 **Thanks for advertising, ${message.author}!**\nWant even more eyes on your server? Join **Cloudy Promotions** and reach thousands of members!\n\n🔗 ${CLOUDY_PROMOTIONS_URL}`,
        }],
      });
    }
  } catch { /* non-critical */ }
});

// Global error safety — never crash on unhandled rejections
process.on('unhandledRejection', (err) => {
  console.error('[UnhandledRejection]', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[UncaughtException]', err?.message || err);
});

// ── Login ──────────────────────────────────────────────────────────────────
client.login(TOKEN).catch(err => {
  console.error('[Fatal] Login failed:', err?.message || err);
  process.exit(1);
});
