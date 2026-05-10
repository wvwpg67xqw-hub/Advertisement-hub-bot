'use strict';

const express  = require('express');
const session  = require('express-session');
const path     = require('path');

const CLIENT_ID      = process.env.CLIENT_ID;
const CLIENT_SECRET  = process.env.DISCORD_CLIENT_SECRET;
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-me-in-production';
const STAFF_GUILD_ID = process.env.STAFF_GUILD_ID;
const PORT           = process.env.PORT || 3000;

const DISCORD_API = 'https://discord.com/api/v10';

function getBaseUrl() {
  if (process.env.REPLIT_DEV_DOMAIN) return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  return `http://localhost:${PORT}`;
}

function hasManageGuild(permissions) {
  const p = BigInt(permissions);
  return (p & 0x8n) !== 0n || (p & 0x20n) !== 0n;
}

function requireAuth(req, res, next) {
  if (!req.session?.user) return res.redirect('/');
  next();
}

// All configurable channels/roles shown on the dashboard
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
  {
    name: 'Jail',
    commands: ['jail','unjail'],
  },
  {
    name: 'Requests',
    commands: ['ban-request','blacklist-request','network-ban-request','partnership-request'],
  },
  {
    name: 'Stats & Utility',
    commands: ['messages','message-leaderboard','case-info','balance','snipe','current-breaks'],
  },
  {
    name: 'Break System',
    commands: ['request-break','break-end'],
  },
  {
    name: 'Staff Actions',
    commands: ['fire','promote','demote-user','reset-messages','reset-messages-all'],
  },
  {
    name: 'Setup',
    commands: ['setup','setup-roles','setup-roles-extra','setup-status','setup-edit'],
  },
];

module.exports = function startWebServer(client, db) {
  const app = express();

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 4 * 60 * 60 * 1000, sameSite: 'lax' },
  }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // ── ROOT ─────────────────────────────────────────────────
  app.get('/', (req, res) => {
    if (req.session?.user) return res.redirect('/dashboard.html');
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  // ── AUTH ─────────────────────────────────────────────────
  app.get('/auth/discord', (req, res) => {
    if (!CLIENT_SECRET) {
      return res.send('<h2>DISCORD_CLIENT_SECRET is not set. Add it in Replit Secrets.</h2>');
    }
    const redirectUri = `${getBaseUrl()}/auth/callback`;
    const url = `https://discord.com/api/oauth2/authorize?client_id=${CLIENT_ID}`
      + `&redirect_uri=${encodeURIComponent(redirectUri)}`
      + `&response_type=code&scope=identify%20guilds`;
    res.redirect(url);
  });

  app.get('/auth/callback', async (req, res) => {
    const { code } = req.query;
    if (!code) return res.redirect('/?error=no_code');
    const redirectUri = `${getBaseUrl()}/auth/callback`;

    try {
      const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        }),
      });
      const tokens = await tokenRes.json();
      if (!tokens.access_token) throw new Error('No access_token in response');

      const [userRes, guildsRes] = await Promise.all([
        fetch(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${tokens.access_token}` } }),
        fetch(`${DISCORD_API}/users/@me/guilds`, { headers: { Authorization: `Bearer ${tokens.access_token}` } }),
      ]);

      const user   = await userRes.json();
      const guilds = await guildsRes.json();

      req.session.user   = { id: user.id, username: user.username, discriminator: user.discriminator, avatar: user.avatar };
      req.session.guilds = Array.isArray(guilds) ? guilds : [];

      res.redirect('/dashboard.html');
    } catch (err) {
      console.error('[OAuth]', err.message);
      res.redirect('/?error=oauth_failed');
    }
  });

  app.get('/auth/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/'));
  });

  // ── API: ME ───────────────────────────────────────────────
  app.get('/api/me', requireAuth, (req, res) => res.json(req.session.user));

  // ── API: GUILDS ──────────────────────────────────────────
  app.get('/api/guilds', requireAuth, (req, res) => {
    const userGuilds = req.session.guilds || [];
    const mainGuildIds = [
      ...(process.env.MAIN_GUILD_IDS || process.env.MAIN_GUILD_ID || '').split(',').map(s => s.trim()).filter(Boolean),
      ...db.getMainGuildIds(),
    ];
    const uniqueMainIds = new Set(mainGuildIds);

    const accessible = userGuilds
      .filter(g => client.guilds.cache.has(g.id) && hasManageGuild(g.permissions))
      .map(g => {
        const cfg  = db.getGuild(g.id);
        let type   = cfg?.type || 'network';
        if (g.id === STAFF_GUILD_ID) type = 'staff';
        else if (uniqueMainIds.has(g.id) && type !== 'main') type = 'main';

        return {
          id:   g.id,
          name: g.name,
          icon: g.icon,
          type,
        };
      });

    res.json(accessible);
  });

  // ── API: GUILD DATA ──────────────────────────────────────
  app.get('/api/guild/:id', requireAuth, async (req, res) => {
    const { id } = req.params;
    const userGuild = (req.session.guilds || []).find(g => g.id === id);
    if (!userGuild || !hasManageGuild(userGuild.permissions)) {
      return res.status(403).json({ error: 'No permission' });
    }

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
  app.post('/api/guild/:id/config', requireAuth, (req, res) => {
    const { id } = req.params;
    const userGuild = (req.session.guilds || []).find(g => g.id === id);
    if (!userGuild || !hasManageGuild(userGuild.permissions)) {
      return res.status(403).json({ error: 'No permission' });
    }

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

  // ── API: SAVE PERMISSIONS ────────────────────────────────
  app.post('/api/guild/:id/permissions', requireAuth, (req, res) => {
    const { id } = req.params;
    const userGuild = (req.session.guilds || []).find(g => g.id === id);
    if (!userGuild || !hasManageGuild(userGuild.permissions)) {
      return res.status(403).json({ error: 'No permission' });
    }

    const { command, roleIds } = req.body;
    if (!command) return res.status(400).json({ error: 'Missing command' });
    const field = command.replace(/-/g, '_') + '_roles';
    db.setGuildRoles(id, field, Array.isArray(roleIds) ? roleIds : []);
    res.json({ success: true });
  });

  // ── API: SAVE ALL PERMISSIONS (batch) ───────────────────
  app.post('/api/guild/:id/permissions/batch', requireAuth, (req, res) => {
    const { id } = req.params;
    const userGuild = (req.session.guilds || []).find(g => g.id === id);
    if (!userGuild || !hasManageGuild(userGuild.permissions)) {
      return res.status(403).json({ error: 'No permission' });
    }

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
