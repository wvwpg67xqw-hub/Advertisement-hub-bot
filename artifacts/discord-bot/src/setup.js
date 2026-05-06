'use strict';

const { SlashCommandBuilder, EmbedBuilder, Colors } = require('discord.js');

const ALL_COMMANDS = [
  'warn', 'warns', 'warn-leaderboard', 'ad-warn', 'remove-ad-warn',
  'mute', 'unmute', 'ban', 'fire', 'promote', 'demote-user',
  'strike', 'strike-remove', 'jail', 'unjail',
  'ban-request', 'blacklist-request', 'network-ban-request', 'partnership-request',
  'setup-status', 'setup-edit', 'messages', 'message-leaderboard',
  'case-info', 'balance', 'snipe', 'current-breaks', 'reset-messages', 'reset-messages-all',
  'delete',
];

// ── Helpers ─────────────────────────────────────────────────────────────────

function promptEmbed(title, description, step, total) {
  return new EmbedBuilder()
    .setColor(Colors.Blurple)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: `${step ? `Step ${step}/${total} • ` : ''}Type your answer, or type skip to skip • 60s to respond` });
}

function timeoutEmbed() {
  return new EmbedBuilder()
    .setColor(Colors.Red)
    .setTitle('⏱️ Setup Timed Out')
    .setDescription('No response received within 60 seconds.\nRun the command again to restart.');
}

async function ask(channel, userId, title, description, step, total) {
  const sent = await channel.send({ embeds: [promptEmbed(title, description, step, total)] });
  try {
    const collected = await channel.awaitMessages({
      filter: m => m.author.id === userId,
      max: 1,
      time: 60_000,
      errors: ['time'],
    });
    const reply = collected.first();
    await reply.delete().catch(() => {});
    return reply.content.trim();
  } catch {
    await sent.edit({ embeds: [timeoutEmbed()] }).catch(() => {});
    return null;
  }
}

function isSkip(content) {
  return content.toLowerCase() === 'skip';
}

function parseChannelId(content) {
  const fromMention = /<#(\d+)>/.exec(content);
  if (fromMention) return fromMention[1];
  const bareId = /^\d{17,20}$/.exec(content.trim());
  return bareId ? bareId[0] : null;
}

function parseRoleIds(content) {
  const ids = [];
  const re = /<@&(\d+)>/g;
  let m;
  while ((m = re.exec(content)) !== null) ids.push(m[1]);
  if (ids.length === 0 && /^\d{17,20}$/.test(content.trim())) ids.push(content.trim());
  return ids;
}

// ── /setup ──────────────────────────────────────────────────────────────────
const setupCommand = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Interactive step-by-step wizard to configure all log channels and the jail role'),

  async execute(interaction, db, utils) {
    if (!utils.hasSetupPermission(interaction.member)) {
      return utils.replyNoPermission(interaction, 'setup');
    }

    const channel = interaction.channel;
    const userId = interaction.user.id;

    await utils.safeReply(interaction, {
      embeds: [utils.buildEmbed({
        title: '🔧 Setup Wizard Starting...',
        description: 'I\'ll ask you about each channel and role one at a time.\nMention the channel/role, or type `skip` to leave it unchanged.\n\n**You have 60 seconds per step.**',
        color: Colors.Blurple,
      })],
      ephemeral: true,
    });

    const STEPS = [
      {
        key: 'general_log_channel',
        title: '📋 General Log Channel',
        description: 'This channel receives **all** bot action logs — warns, bans, mutes, jails, etc.\n\nMention the channel (e.g. `#mod-logs`) or type `skip`',
        isRole: false,
      },
      {
        key: 'warn_log_channel',
        title: '⚠️ Warn Log Channel',
        description: 'This channel receives **warning** logs only.\n\nMention the channel or type `skip`',
        isRole: false,
      },
      {
        key: 'ad_warn_log_channel',
        title: '📢 Ad-Warn Log Channel',
        description: 'This channel receives **advertisement warning** logs, including deleted message content.\n\nMention the channel or type `skip`',
        isRole: false,
      },
      {
        key: 'ban_request_channel',
        title: '🔨 Ban Request Channel',
        description: 'This channel receives **/ban-request** submissions from staff.\n\nMention the channel or type `skip`',
        isRole: false,
      },
      {
        key: 'blacklist_request_channel',
        title: '🚫 Blacklist Request Channel',
        description: 'This channel receives **/blacklist-request** submissions.\n\nMention the channel or type `skip`',
        isRole: false,
      },
      {
        key: 'network_ban_request_channel',
        title: '🌐 Network Ban Request Channel',
        description: 'This channel receives **/network-ban-request** submissions.\n\nMention the channel or type `skip`',
        isRole: false,
      },
      {
        key: 'partnership_request_channel',
        title: '🤝 Partnership Request Channel',
        description: 'This channel receives **/partnership-request** applications.\n\nMention the channel or type `skip`',
        isRole: false,
      },
      {
        key: 'jail_role',
        title: '🔒 Jail Role',
        description: 'This role is assigned to jailed members — all their other roles are removed and restored on `/unjail`.\n\nMention the role (e.g. `@Jailed`) or type `skip`',
        isRole: true,
      },
    ];

    const data = {};
    const summary = [];
    const total = STEPS.length + 1; // +1 for the ad channels step

    for (let i = 0; i < STEPS.length; i++) {
      const step = STEPS[i];
      const response = await ask(channel, userId, step.title, step.description, i + 1, total);
      if (response === null) return;

      if (isSkip(response)) {
        summary.push(`${step.title}: \`skipped\``);
        continue;
      }

      const id = step.isRole ? parseRoleIds(response)[0] : parseChannelId(response);
      if (!id) {
        summary.push(`${step.title}: ⚠️ could not read — skipped`);
        continue;
      }

      data[step.key] = id;
      const display = step.isRole ? `<@&${id}>` : `<#${id}>`;
      summary.push(`${step.title}: ${display}`);
    }

    if (Object.keys(data).length > 0) db.upsertGuild(interaction.guildId, data);

    // ── Ad channels step ──────────────────────────────────────────────────
    const adResponse = await ask(
      channel, userId,
      '📣 Ad Channels (Cloudy Promotions)',
      'Mention all channels where members post advertisements.\nThe bot will auto-send a **Cloudy Promotions** invite after every post.\n\nYou can mention **multiple channels** at once (e.g. `#ads #promo #advertising`)\nOr type `skip` to set this up later with `/setup-ad-channel`.',
      total, total,
    );

    if (adResponse === null) return;

    if (!isSkip(adResponse)) {
      const re = /<#(\d+)>/g;
      const adIds = [];
      let m;
      while ((m = re.exec(adResponse)) !== null) adIds.push(m[1]);
      if (adIds.length > 0) {
        db.setAdChannels(interaction.guildId, adIds);
        summary.push(`📣 **Ad Channels:** ${adIds.map(id => `<#${id}>`).join(', ')}`);
      } else {
        summary.push('📣 **Ad Channels:** ⚠️ no valid channels found — skipped');
      }
    } else {
      summary.push('📣 **Ad Channels:** `skipped`');
    }

    await channel.send({
      embeds: [new EmbedBuilder()
        .setColor(Colors.Green)
        .setTitle('✅ Setup Complete')
        .setDescription(summary.join('\n'))
        .setFooter({ text: 'Run /setup-roles-wizard to configure command permissions, or /setup-status to review.' })
      ],
    });
  },
};

// ── /setup-roles-wizard ─────────────────────────────────────────────────────
const setupRolesWizardCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-roles-wizard')
    .setDescription('Interactive wizard — walks through every command and sets which roles can use it'),

  async execute(interaction, db, utils) {
    if (!utils.hasSetupPermission(interaction.member)) {
      return utils.replyNoPermission(interaction, 'setup-roles-wizard');
    }

    const channel = interaction.channel;
    const userId = interaction.user.id;
    const total = ALL_COMMANDS.length;

    await utils.safeReply(interaction, {
      embeds: [utils.buildEmbed({
        title: '🛡️ Role Setup Wizard Starting...',
        description: `I'll walk through all **${total} commands** one at a time.\n\nFor each one, mention the role(s) that should be able to use it — you can mention **multiple roles** in one message.\n\nType \`skip\` to leave a command open to everyone.\n\n**You have 60 seconds per step.**`,
        color: Colors.Blurple,
      })],
      ephemeral: true,
    });

    const summary = [];

    for (let i = 0; i < ALL_COMMANDS.length; i++) {
      const cmd = ALL_COMMANDS[i];
      const response = await ask(
        channel,
        userId,
        `🛡️ /${cmd}`,
        `Mention the role(s) that can use **/${cmd}**.\nYou can mention multiple: \`@Moderator @Admin\`\n\nType \`skip\` to leave it open to everyone.`,
        i + 1,
        total,
      );

      if (response === null) return;

      if (isSkip(response)) {
        summary.push(`\`/${cmd}\` — open to everyone`);
        continue;
      }

      const roleIds = parseRoleIds(response);
      if (roleIds.length === 0) {
        summary.push(`\`/${cmd}\` — ⚠️ no valid roles found, skipped`);
        continue;
      }

      const field = cmd.replace(/-/g, '_') + '_roles';
      db.setGuildRoles(interaction.guildId, field, roleIds);
      summary.push(`\`/${cmd}\` — ${roleIds.map(id => `<@&${id}>`).join(', ')}`);
    }

    const CHUNK = 15;
    for (let c = 0; c < summary.length; c += CHUNK) {
      const chunk = summary.slice(c, c + CHUNK);
      const isLast = c + CHUNK >= summary.length;
      await channel.send({
        embeds: [new EmbedBuilder()
          .setColor(isLast ? Colors.Green : Colors.Blurple)
          .setTitle(c === 0 ? '✅ Role Setup Complete' : '✅ Role Setup (continued)')
          .setDescription(chunk.join('\n'))
          .setFooter(isLast ? { text: 'All permissions saved. Run /setup-status to review your channels.' } : null)
        ],
      });
    }
  },
};

// ── /setup-roles (quick single-command edit) ────────────────────────────────
const setupRolesCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-roles')
    .setDescription('Quickly add or remove a single role from a command\'s permission list')
    .addStringOption(o =>
      o.setName('command')
        .setDescription('The command to configure')
        .setRequired(true)
        .addChoices(...ALL_COMMANDS.slice(0, 25).map(c => ({ name: c, value: c })))
    )
    .addRoleOption(o => o.setName('role').setDescription('The role to add/remove').setRequired(true))
    .addStringOption(o =>
      o.setName('action')
        .setDescription('Add or remove the role')
        .setRequired(true)
        .addChoices({ name: 'add', value: 'add' }, { name: 'remove', value: 'remove' })
    ),

  async execute(interaction, db, utils) {
    if (!utils.hasSetupPermission(interaction.member)) {
      return utils.replyNoPermission(interaction, 'setup-roles');
    }

    const cmd = interaction.options.getString('command');
    const role = interaction.options.getRole('role');
    const action = interaction.options.getString('action');
    if (!role) return utils.replyError(interaction, 'Could not find that role.');

    const field = cmd.replace(/-/g, '_') + '_roles';
    const existing = db.getGuildRoles(interaction.guildId, field);

    let updated;
    if (action === 'add') {
      if (existing.includes(role.id)) return utils.replyError(interaction, `${role} already has permission for **/${cmd}**.`);
      updated = [...existing, role.id];
    } else {
      updated = existing.filter(id => id !== role.id);
    }

    db.setGuildRoles(interaction.guildId, field, updated);
    return utils.replySuccess(interaction, `${action === 'add' ? 'Added' : 'Removed'} ${role} ${action === 'add' ? 'to' : 'from'} **/${cmd}** permissions.`);
  },
};

// ── /setup-roles-extra (commands 26–30) ────────────────────────────────────
const setupRolesExtraCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-roles-extra')
    .setDescription('Quickly add or remove a role for the remaining commands (reset-messages, snipe, etc.)')
    .addStringOption(o =>
      o.setName('command')
        .setDescription('The command to configure')
        .setRequired(true)
        .addChoices(...ALL_COMMANDS.slice(25).map(c => ({ name: c, value: c })))
    )
    .addRoleOption(o => o.setName('role').setDescription('The role to add/remove').setRequired(true))
    .addStringOption(o =>
      o.setName('action')
        .setDescription('Add or remove the role')
        .setRequired(true)
        .addChoices({ name: 'add', value: 'add' }, { name: 'remove', value: 'remove' })
    ),

  async execute(interaction, db, utils) {
    return setupRolesCommand.execute(interaction, db, utils);
  },
};

// ── /setup-status ──────────────────────────────────────────────────────────
const setupStatusCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-status')
    .setDescription('View the current bot configuration for this server'),

  async execute(interaction, db, utils) {
    const cfg = db.getGuild(interaction.guildId);
    if (!cfg) {
      return utils.replyError(interaction, 'This server has not been set up yet. Run **/setup** to get started.');
    }

    const ch = id => id ? `<#${id}>` : '`Not set`';
    const ro = id => id ? `<@&${id}>` : '`Not set`';

    return utils.safeReply(interaction, {
      embeds: [utils.buildEmbed({
        title: '⚙️ Bot Setup Status',
        color: Colors.Blurple,
        fields: [
          { name: '📋 General Log', value: ch(cfg.general_log_channel), inline: true },
          { name: '⚠️ Warn Log', value: ch(cfg.warn_log_channel), inline: true },
          { name: '📢 Ad-Warn Log', value: ch(cfg.ad_warn_log_channel), inline: true },
          { name: '🔨 Ban Request', value: ch(cfg.ban_request_channel), inline: true },
          { name: '🚫 Blacklist Request', value: ch(cfg.blacklist_request_channel), inline: true },
          { name: '🌐 Network Ban Request', value: ch(cfg.network_ban_request_channel), inline: true },
          { name: '🤝 Partnership Request', value: ch(cfg.partnership_request_channel), inline: true },
          { name: '🔒 Jail Role', value: ro(cfg.jail_role), inline: true },
        ],
        footer: cfg.updated_at ? `Last updated: ${new Date(cfg.updated_at * 1000).toLocaleString()}` : 'Never updated',
      })],
      ephemeral: true,
    });
  },
};

// ── /setup-edit ────────────────────────────────────────────────────────────
const setupEditCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-edit')
    .setDescription('Quickly edit a single channel or role in the bot configuration')
    .addStringOption(o =>
      o.setName('field')
        .setDescription('The setting to change')
        .setRequired(true)
        .addChoices(
          { name: 'General Log Channel', value: 'general_log_channel' },
          { name: 'Warn Log Channel', value: 'warn_log_channel' },
          { name: 'Ad-Warn Log Channel', value: 'ad_warn_log_channel' },
          { name: 'Ban Request Channel', value: 'ban_request_channel' },
          { name: 'Blacklist Request Channel', value: 'blacklist_request_channel' },
          { name: 'Network Ban Request Channel', value: 'network_ban_request_channel' },
          { name: 'Partnership Request Channel', value: 'partnership_request_channel' },
          { name: 'Jail Role', value: 'jail_role' },
        )
    )
    .addChannelOption(o => o.setName('channel').setDescription('New channel value').setRequired(false))
    .addRoleOption(o => o.setName('role').setDescription('New role value (for Jail Role only)').setRequired(false)),

  async execute(interaction, db, utils) {
    const allowedRoles = db.getGuildRoles(interaction.guildId, 'setup_edit_roles');
    if (!utils.hasSetupPermission(interaction.member) && !utils.hasPermission(interaction.member, allowedRoles)) {
      return utils.replyNoPermission(interaction, 'setup-edit');
    }

    const field = interaction.options.getString('field');
    const channel = interaction.options.getChannel('channel');
    const role = interaction.options.getRole('role');
    const isRoleField = field === 'jail_role';

    if (isRoleField && !role) return utils.replyError(interaction, 'Please provide a role for this field.');
    if (!isRoleField && !channel) return utils.replyError(interaction, 'Please provide a channel for this field.');

    const value = isRoleField ? role.id : channel.id;
    db.upsertGuild(interaction.guildId, { [field]: value });

    const display = isRoleField ? `<@&${value}>` : `<#${value}>`;
    return utils.replySuccess(interaction, `**${field.replace(/_/g, ' ')}** updated to ${display}.`);
  },
};

// ── /setup-ad-channel ──────────────────────────────────────────────────────
const setupAdChannelCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-ad-channel')
    .setDescription('Add or remove a channel from the auto-promotion ad channels list')
    .addStringOption(o =>
      o.setName('action')
        .setDescription('Add or remove the channel')
        .setRequired(true)
        .addChoices({ name: 'add', value: 'add' }, { name: 'remove', value: 'remove' }, { name: 'list', value: 'list' })
    )
    .addChannelOption(o => o.setName('channel').setDescription('Channel to add or remove (not needed for list)').setRequired(false)),

  async execute(interaction, db, utils) {
    if (!utils.hasSetupPermission(interaction.member)) {
      return utils.replyNoPermission(interaction, 'setup-ad-channel');
    }

    const action = interaction.options.getString('action');
    const channel = interaction.options.getChannel('channel');
    const current = db.getAdChannels(interaction.guildId);

    if (action === 'list') {
      const display = current.length > 0
        ? current.map(id => `<#${id}>`).join('\n')
        : '`No ad channels configured.`';
      return utils.safeReply(interaction, {
        embeds: [utils.buildEmbed({
          title: '📣 Ad Channels',
          description: `The bot will auto-send a Cloudy Promotions invite when anyone posts in these channels:\n\n${display}`,
          color: Colors.Blurple,
        })],
        ephemeral: true,
      });
    }

    if (!channel) return utils.replyError(interaction, 'Please provide a channel.');

    if (action === 'add') {
      const added = db.addAdChannel(interaction.guildId, channel.id);
      if (!added) return utils.replyError(interaction, `${channel} is already an ad channel.`);
      return utils.replySuccess(interaction, `${channel} added to ad channels. The bot will now auto-promote Cloudy Promotions when anyone posts there.`);
    }

    if (action === 'remove') {
      if (!current.includes(channel.id)) return utils.replyError(interaction, `${channel} is not in the ad channels list.`);
      db.removeAdChannel(interaction.guildId, channel.id);
      return utils.replySuccess(interaction, `${channel} removed from ad channels.`);
    }
  },
};

module.exports = [
  setupCommand,
  setupRolesWizardCommand,
  setupRolesCommand,
  setupRolesExtraCommand,
  setupStatusCommand,
  setupEditCommand,
  setupAdChannelCommand,
];
