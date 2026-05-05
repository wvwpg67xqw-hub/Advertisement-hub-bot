# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Contains a Discord.js v14 moderation/staff-network bot and an Express API server.

## Run & Operate

- `pnpm --filter @workspace/discord-bot run dev` — run Discord bot (watch mode)
- `pnpm --filter @workspace/discord-bot run start` — run Discord bot (production)
- `pnpm --filter @workspace/api-server run dev` — run API server locally
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)

**Required secrets:** `TOKEN` (Discord bot token), `CLIENT_ID` (Discord Application ID)

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **Bot framework**: Discord.js v14
- **Database**: SQLite via Node.js built-in `node:sqlite` (experimental, `--experimental-sqlite`)
- **API framework**: Express 5
- **ORM**: Drizzle ORM (api-server)
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Where things live

```
artifacts/discord-bot/
  src/index.js     — bot entry, client setup, event handlers, Express health server
  src/database.js  — SQLite schema + all DB helper functions (node:sqlite)
  src/utils.js     — safe fetchers, permission helpers, embed builders, logging
  src/setup.js     — /setup, /setup-roles, /setup-roles-extra, /setup-status, /setup-edit
  src/commands.js  — all 29 moderation, request, and utility slash commands
  data/bot.db      — SQLite database file (auto-created)
artifacts/api-server/  — Express API server
lib/               — Shared TypeScript libraries
```

## Architecture decisions

- Uses Node.js 24 built-in `node:sqlite` instead of `better-sqlite3` to avoid native build (no Python/node-gyp needed)
- All commands are slash-command-only (no prefix commands)
- Permission system: each command has its own role list stored per-guild in SQLite; configured via `/setup-roles`
- Only role `1495222842365710388` (or Administrator) can run `/setup`
- Jail system stores original roles in DB, restores them on `/unjail`
- Logs go to BOTH the general log channel AND the specific log channel (if different)
- Global error handlers (`unhandledRejection`, `uncaughtException`) prevent crashes
- Discord bot is a registered artifact (`artifacts/discord-bot`, kind=web, port 20320) so it can be deployed via Replit Publish

## Product

**Discord Bot (34 slash commands):**
- Setup system: `/setup`, `/setup-roles`, `/setup-roles-extra`, `/setup-status`, `/setup-edit`
- Moderation: `/warn`, `/warns`, `/warn-leaderboard`, `/ad-warn`, `/remove-ad-warn`, `/mute`, `/unmute`, `/ban`, `/fire`, `/promote`, `/demote-user`, `/strike`, `/strike-remove`, `/jail`, `/unjail`
- Requests (image required): `/ban-request`, `/blacklist-request`, `/network-ban-request`, `/partnership-request`
- Utility: `/messages`, `/message-leaderboard`, `/case-info`, `/balance`, `/snipe`, `/current-breaks`, `/break`, `/break-end`, `/reset-messages`, `/reset-messages-all`

## User preferences

- Discord.js v14 only, slash commands only
- SQLite for all persistence
- Never crash on undefined values; always validate user/role/channel safely

## Gotchas

- Slash commands registered globally — may take up to 1 hour to appear in all servers (instant in DMs)
- `node:sqlite` requires `--experimental-sqlite` flag on Node 24 (harmless warning)
- The `setup-roles` command only has 25 choices (Discord limit); use `setup-roles-extra` for the remaining commands
- Bot needs `MODERATE_MEMBERS`, `BAN_MEMBERS`, and `MANAGE_ROLES` Discord permissions to function fully
- Old `Discord Bot` workflow still exists but points to deleted `bot/` — use `artifacts/discord-bot: web` instead
- Bot Express health server listens on `PORT` env var (20320 in dev, set by artifact.toml)

## Pointers

- Discord.js v14 docs: https://discord.js.org/
- node:sqlite docs: https://nodejs.org/api/sqlite.html
