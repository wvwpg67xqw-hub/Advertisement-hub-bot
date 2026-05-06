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
