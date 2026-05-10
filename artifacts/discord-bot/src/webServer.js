'use strict';

const express = require('express');
const path    = require('path');

const STAFF_GUILD_ID = process.env.STAFF_GUILD_ID;
const PORT           = process.env.PORT || 3000;

const CHANNEL_FIELDS = [
  { key: 'general_log_channel',          label: 'General Log Channel' },
  { key: 'warn_log_channel',             label: 'Warn Log Channel' },
  { key: 'ad_warn_log_channel',          label: 'Ad-Warn Log Channel' },
  { key: 'ban_request_channel',          label: 'Ban Request Channel' },
  { key: 'blacklist_request_channel',    label: 'Blacklist Request Channel' },
  { key: 'network_ban_request_channel',  label: 'Network Ban Request Channel' },
  { key: 'partnership_request_channel',  label: 'Partnership Request Channel' },
  { key: 'partnership_accepted_channel', label: 'Partnership Accepted Channel' },
];

const ROLE_FIELDS = [
  { key: 'jail_role', label: 'Jail Role' },
];

const COMMAND_GROUPS = [
  {
    name: 'Moderation',
    commands: ['warn','warns','warn-leaderboard','ad-warn','remove-ad-warn','mute','unmute','ban','strike','strike-remove'],
  },
  { name: 'Jail',     commands: ['jail','unjail'] },
  { name: 'Requests', commands: ['ban-request','blacklist-request','network-ban-request','partnership-request'] },
  { name: 'Stats & Utility', commands: ['messages','message-leaderboard','case-info','balance','snipe','current-breaks'] },
  { name: 'Break System',    commands: ['request-break','break-end'] },
  { name: 'Staff Actions',   commands: ['fire','promote','demote-user','reset-messages','reset-messages-all'] },
  { name: 'Setup',           commands: ['setup','setup-roles','setup-roles-extra','setup-status','setup-edit'] },
];

module.exports = function startWebServer(client, db) {
  const app = express();

  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // ── ROOT ─────────────────────────────────────────────────
  app.get('/', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  // ── API: ALL GUILDS ──────────────────────────────────────
  app.get('/api/guilds', (_req, res) => {
    const mainGuildIds = new Set([
      ...(process.env.MAIN_GUILD_IDS || process.env.MAIN_GUILD_ID || '').split(',').map(s => s.trim()).filter(Boolean),
      ...db.getMainGuildIds(),
    ]);

    const guilds = [...client.guilds.cache.values()].map(g => {
      const cfg  = db.getGuild(g.id);
      let type   = cfg?.type || 'network';
      if (g.id === STAFF_GUILD_ID) type = 'staff';
      else if (mainGuildIds.has(g.id)) type = 'main';

      return {
        id:   g.id,
        name: g.name,
        icon: g.icon,
        type,
        memberCount: g.memberCount,
      };
    }).sort((a, b) => {
      const order = { staff: 0, main: 1, network: 2 };
      return (order[a.type] ?? 3) - (order[b.type] ?? 3) || a.name.localeCompare(b.name);
    });

    res.json(guilds);
  });

  // ── API: SINGLE GUILD ────────────────────────────────────
  app.get('/api/guild/:id', async (req, res) => {
    const { id } = req.params;
    const botGuild = client.guilds.cache.get(id);
    if (!botGuild) return res.status(404).json({ error: 'Bot is not in this server' });

    try {
      const [channels, roles] = await Promise.all([
        botGuild.channels.fetch(),
        botGuild.roles.fetch(),
      ]);

      const textChannels = [...channels.values()]
        .filter(c => [0, 5].includes(c.type))
        .map(c => ({ id: c.id, name: c.name }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const guildRoles = [...roles.values()]
        .filter(r => !r.managed && r.id !== botGuild.id)
        .map(r => ({ id: r.id, name: r.name, color: r.hexColor }))
        .sort((a, b) => b.rawPosition - a.rawPosition);

      const cfg = db.getGuild(id) || {};
      const permissions = db.getGuildCommandPermissions(id);

      let type = cfg.type || 'network';
      if (id === STAFF_GUILD_ID) type = 'staff';

      res.json({
        id,
        name: botGuild.name,
        icon: botGuild.iconURL({ size: 128 }),
        type,
        config: cfg,
        channels: textChannels,
        roles: guildRoles,
        permissions,
        channelFields: CHANNEL_FIELDS,
        roleFields: ROLE_FIELDS,
        commandGroups: COMMAND_GROUPS,
      });
    } catch (err) {
      console.error('[API guild]', err);
      res.status(500).json({ error: 'Failed to fetch guild data' });
    }
  });

  // ── API: SAVE CONFIG ─────────────────────────────────────
  app.post('/api/guild/:id/config', (req, res) => {
    const { id } = req.params;
    if (!client.guilds.cache.has(id)) return res.status(404).json({ error: 'Guild not found' });

    const allowed = ['type', ...CHANNEL_FIELDS.map(f => f.key), ...ROLE_FIELDS.map(f => f.key)];
    const data = {};
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(req.body, key)) {
        data[key] = req.body[key] || null;
      }
    }

    db.upsertGuild(id, data);
    res.json({ success: true });
  });

  // ── API: SAVE PERMISSIONS (batch) ────────────────────────
  app.post('/api/guild/:id/permissions/batch', (req, res) => {
    const { id } = req.params;
    if (!client.guilds.cache.has(id)) return res.status(404).json({ error: 'Guild not found' });

    const { permissions } = req.body;
    if (!permissions || typeof permissions !== 'object') {
      return res.status(400).json({ error: 'Invalid permissions object' });
    }

    for (const [command, roleIds] of Object.entries(permissions)) {
      const field = command.replace(/-/g, '_') + '_roles';
      db.setGuildRoles(id, field, Array.isArray(roleIds) ? roleIds : []);
    }

    res.json({ success: true });
  });

  app.listen(PORT, () => console.log(`[Dashboard] Running on port ${PORT}`));
};
