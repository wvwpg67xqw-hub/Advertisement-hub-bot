'use strict';

const { SlashCommandBuilder, EmbedBuilder, Colors } = require('discord.js');

const ALL_COMMANDS = [
  'warn', 'warns', 'warn-leaderboard', 'ad-warn', 'remove-ad-warn',
  'mute', 'unmute', 'ban', 'fire', 'promote', 'demote-user',
  'strike', 'strike-remove', 'jail', 'unjail',
  'ban-request', 'blacklist-request', 'network-ban-request', 'partnership-request',
  'setup-status', 'setup-edit', 'messages', 'message-leaderboard',
  'case-info', 'balance', 'snipe', 'current-breaks', 'reset-messages', 'reset-messages-all',
];

// ── /setup ─────────────────────────────────────────────────────────────────
const setupCommand = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Configure bot channels and settings for this server')
    .addChannelOption(o => o.setName('general_log').setDescription('General log channel (used for all logs)').setRequired(false))
    .addChannelOption(o => o.setName('warn_log').setDescription('Warn-specific log channel').setRequired(false))
    .addChannelOption(o => o.setName('ad_warn_log').setDescription('Ad-warn log channel').setRequired(false))
    .addChannelOption(o => o.setName('ban_request').setDescription('Ban request log channel').setRequired(false))
    .addChannelOption(o => o.setName('blacklist_request').setDescription('Blacklist request log channel').setRequired(false))
    .addChannelOption(o => o.setName('network_ban_request').setDescription('Network ban request log channel').setRequired(false))
    .addChannelOption(o => o.setName('partnership_request').setDescription('Partnership request log channel').setRequired(false))
    .addRoleOption(o => o.setName('jail_role').setDescription('Role assigned to jailed members').setRequired(false)),

  async execute(interaction, db, utils) {
    if (!utils.hasSetupPermission(interaction.member)) {
      return utils.replyNoPermission(interaction, 'setup');
    }

    const data = {};
    const general = interaction.options.getChannel('general_log');
    const warnLog = interaction.options.getChannel('warn_log');
    const adWarnLog = interaction.options.getChannel('ad_warn_log');
    const banReq = interaction.options.getChannel('ban_request');
    const blReq = interaction.options.getChannel('blacklist_request');
    const nbReq = interaction.options.getChannel('network_ban_request');
    const partnerReq = interaction.options.getChannel('partnership_request');
    const jailRole = interaction.options.getRole('jail_role');

    if (general) data.general_log_channel = general.id;
    if (warnLog) data.warn_log_channel = warnLog.id;
    if (adWarnLog) data.ad_warn_log_channel = adWarnLog.id;
    if (banReq) data.ban_request_channel = banReq.id;
    if (blReq) data.blacklist_request_channel = blReq.id;
    if (nbReq) data.network_ban_request_channel = nbReq.id;
    if (partnerReq) data.partnership_request_channel = partnerReq.id;
    if (jailRole) data.jail_role = jailRole.id;

    if (Object.keys(data).length === 0) {
      return utils.replyError(interaction, 'Please provide at least one option to configure.');
    }

    db.upsertGuild(interaction.guildId, data);

    const lines = [];
    if (general) lines.push(`**General Log:** ${general}`);
    if (warnLog) lines.push(`**Warn Log:** ${warnLog}`);
    if (adWarnLog) lines.push(`**Ad-Warn Log:** ${adWarnLog}`);
    if (banReq) lines.push(`**Ban Request:** ${banReq}`);
    if (blReq) lines.push(`**Blacklist Request:** ${blReq}`);
    if (nbReq) lines.push(`**Network Ban Request:** ${nbReq}`);
    if (partnerReq) lines.push(`**Partnership Request:** ${partnerReq}`);
    if (jailRole) lines.push(`**Jail Role:** ${jailRole}`);

    return utils.safeReply(interaction, {
      embeds: [utils.buildEmbed({
        title: '✅ Setup Updated',
        description: lines.join('\n'),
        color: Colors.Green,
      })],
      ephemeral: true,
    });
  },
};

// ── /setup-roles ───────────────────────────────────────────────────────────
const setupRolesCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-roles')
    .setDescription('Add or remove a role from a command\'s permission list')
    .addStringOption(o =>
      o.setName('command')
        .setDescription('The command to configure permissions for')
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
      if (existing.includes(role.id)) {
        return utils.replyError(interaction, `${role} already has permission for **/${cmd}**.`);
      }
      updated = [...existing, role.id];
    } else {
      updated = existing.filter(id => id !== role.id);
    }

    db.setGuildRoles(interaction.guildId, field, updated);
    return utils.replySuccess(interaction, `${action === 'add' ? 'Added' : 'Removed'} ${role} ${action === 'add' ? 'to' : 'from'} **/${cmd}** permissions.`);
  },
};

// ── /setup-roles-extra (commands 26-30) ─────────────────────────────────────
const setupRolesExtraCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-roles-extra')
    .setDescription('Configure permissions for extra commands (reset-messages, current-breaks, etc.)')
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
    .setDescription('View the current bot setup configuration for this server'),

  async execute(interaction, db, utils) {
    const guildConfig = db.getGuildRoles ? db.getGuild(interaction.guildId) : null;

    const cfg = db.getGuild(interaction.guildId);
    if (!cfg) {
      return utils.replyError(interaction, 'This server has not been set up yet. Use **/setup** to get started.');
    }

    const ch = id => id ? `<#${id}>` : '`Not set`';
    const ro = id => id ? `<@&${id}>` : '`Not set`';

    const embed = utils.buildEmbed({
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
      footer: `Last updated: ${cfg.updated_at ? new Date(cfg.updated_at * 1000).toLocaleString() : 'Unknown'}`,
    });

    return utils.safeReply(interaction, { embeds: [embed], ephemeral: true });
  },
};

// ── /setup-edit ────────────────────────────────────────────────────────────
const setupEditCommand = {
  data: new SlashCommandBuilder()
    .setName('setup-edit')
    .setDescription('Edit a single setup configuration field')
    .addStringOption(o =>
      o.setName('field')
        .setDescription('The field to edit')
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
    .addRoleOption(o => o.setName('role').setDescription('New role value (for jail_role)').setRequired(false)),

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
    return utils.replySuccess(interaction, `**${field.replace(/_/g, ' ')}** has been updated to ${display}.`);
  },
};

module.exports = [setupCommand, setupRolesCommand, setupRolesExtraCommand, setupStatusCommand, setupEditCommand];
