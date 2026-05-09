'use strict';

const {
  Client,
  GatewayIntentBits,
  Collection,
  REST,
  Routes,
  Events
} = require('discord.js');

const express = require('express');

const db = require('./database');
const utils = require('./utils');
const setupCommands = require('./setup');
const commands = require('./commands');

// 🔥 NEW
const { injectHandlers } = require('./handlers/injectHandlers');

const TOKEN = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const PORT = process.env.PORT || 3000;

if (!TOKEN) {
  console.error('[FATAL] Missing TOKEN environment variable');
  process.exit(1);
}

if (!CLIENT_ID) {
  console.error('[FATAL] Missing CLIENT_ID environment variable');
  process.exit(1);
}

// ── Express health server ──────────────────────────────────────────────────
const app = express();

app.get('/', (_req, res) =>
  res.json({
    status: 'ok',
    message: 'Discord bot is running'
  })
);

app.get('/health', (_req, res) =>
  res.json({
    status: 'ok'
  })
);

app.listen(PORT, '0.0.0.0', () =>
  console.log(`[Health] Server listening on port ${PORT}`)
);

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

// ── STORE LAST PROMO MESSAGE PER CHANNEL ───────────────────────────────────
const lastPromoMessage = new Map();

// ── PROMOTION SETTINGS ─────────────────────────────────────────────────────
const CLOUDY_PROMOTIONS_URL =
  'https://discord.gg/cloudy-promotions-1354147690518417449';

const PROMO_PLANET_NAME =
  'Promo Planet | Discord • Ads • YouTube • TikTok • Twitch';

const PROMO_PLANET_URL =
  'https://discord.gg/wRfGnBngTt';

// ── Load commands ──────────────────────────────────────────────────────────
client.commands = new Collection();

const allCommands = [
  ...setupCommands,
  ...commands
];

// 🔥 INJECT CUSTOM HANDLERS
injectHandlers(allCommands);

for (const cmd of allCommands) {
  if (!cmd?.data?.name) continue;

  client.commands.set(cmd.data.name, cmd);
}

console.log(
  `[Commands] Loaded ${client.commands.size} command(s)`
);

// ── Register commands ──────────────────────────────────────────────────────
async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);

  try {
    const body = allCommands
      .filter(c => c?.data?.toJSON)
      .map(c => c.data.toJSON());

    await rest.put(
      Routes.applicationCommands(CLIENT_ID),
      { body }
    );

    console.log('[Register] Slash commands registered');

  } catch (err) {
    console.error('[Register Error]', err);
  }
}

// ── Ready ──────────────────────────────────────────────────────────────────
client.once(Events.ClientReady, async (c) => {
  console.log(`[Bot] Logged in as ${c.user.tag}`);

  await registerCommands();
});

// ── Slash commands ─────────────────────────────────────────────────────────
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (!interaction.guildId) return;

  const cmd = client.commands.get(
    interaction.commandName
  );

  if (!cmd) return;

  try {
    await cmd.execute(
      interaction,
      db,
      utils,
      client
    );

  } catch (err) {
    console.error(err);

    await utils.safeReply(interaction, {
      content: '❌ Error occurred.',
      ephemeral: true
    });
  }
});

// ── Message tracking + auto promo ──────────────────────────────────────────
client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || !message.author || message.author.bot) return;

  // Message leaderboard
  try {
    db.incrementMessageCount(
      message.guild.id,
      message.author.id
    );
  } catch {}

  try {
    const adChannels = db.getAdChannels(
      message.guild.id
    );

    const isAdChannel =
      adChannels.includes(message.channel.id) ||
      (
        message.channel.parentId &&
        adChannels.includes(message.channel.parentId)
      );

    if (!isAdChannel) return;

    // ── DELETE LAST PROMO MESSAGE ─────────────────────────────
    const lastId = lastPromoMessage.get(
      message.channel.id
    );

    if (lastId) {
      try {
        const oldMsg = await message.channel.messages.fetch(
          lastId
        );

        if (oldMsg) {
          await oldMsg.delete();
        }

      } catch {}
    }

    // ── SEND NEW PROMO ───────────────────────────────────────
    const sent = await message.channel.send({
      embeds: [{
        color: 0x5865F2,
        description:
`📣 **Thanks for advertising, ${message.author}!**

Want more members? Join **Cloudy Promotions**!
🔗 ${CLOUDY_PROMOTIONS_URL}

━━━━━━━━━━━━━━━━━━

🚀 Also check out:
**${PROMO_PLANET_NAME}**

📺 YouTube Promotions
🎵 TikTok Promotions
🎥 Twitch Promotions
💬 Discord Ads

🔗 ${PROMO_PLANET_URL}`
      }]
    });

    // ── SAVE NEW MESSAGE ID ─────────────────────────────────
    lastPromoMessage.set(
      message.channel.id,
      sent.id
    );

  } catch {}
});

// ── Snipe ───────────────────────────────────────────────────
client.on(Events.MessageDelete, (message) => {
  if (
    !message.guild ||
    !message.author ||
    message.author.bot
  ) return;

  try {
    db.setSnipe(
      message.guild.id,
      message.channel.id,
      message.author.id,
      message.content || '[No content]'
    );

  } catch {}
});

// ── Safety ──────────────────────────────────────────────────
process.on('unhandledRejection', console.error);
process.on('uncaughtException', console.error);

// ── Login ───────────────────────────────────────────────────
client.login(TOKEN);