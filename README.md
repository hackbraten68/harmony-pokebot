![Pokébot: Kanto Adventures](assets/banners/pokebot-kanto-adventures-600x240-electric-v2.gif)

# harmony-bot

[![Join Pokébot: Kanto Adventures](https://chat.examinator.dev/api/federation/widget/invite/92Z00B3S/badge.svg?lang=de)](https://chat.examinator.dev/invite/92Z00B3S)

A casual Generation I Pokémon collection bot for
[Harmony](https://github.com/y4my4my4m/harmony). The current MVP includes the
local Generation I catalog, persistent player registration, automatic spawns,
ball-based catching, the economy and a private Pokédex with mini sprites.
Players join with `/start`; spawns and their catch/flee results are public, all
status commands answer privately.

New to the bot? Start with the [player guide](docs/PLAYER_GUIDE.md), then use
[game mechanics](docs/GAME_MECHANICS.md) for the exact rules. Operators should
read [setup](#setup), [configuration](#configuration) and
[operations](#operations). Planned features are tracked in
[`ROADMAP.md`](ROADMAP.md).

## Requirements

- Node.js 22 or later (uses the built-in `WebSocket` and `fetch`)
- A Harmony account and a server where you can add bots

## Setup

1. In Harmony, open **User settings -> My bots -> New bot**, create the bot and
   copy the token (it is shown only once).
2. Add the bot to a server from the bot page or under
   **Server settings -> Advanced -> Server bots**.
3. Configure the environment:

   ```bash
   cp .env.example .env
   # edit .env: HARMONY_URL and HARMONY_BOT_TOKEN
   ```

   The script reads the variables from the shell. Export them, for example:

   ```bash
   set -a; source .env; set +a
   ```
   Alternatively Node can load the file directly: `node --env-file=.env src/index.mjs`.
   All optional settings (spawn intervals, ball emoji names, Pokédex asset host,
   economy values) are documented in `.env.example`.

4. Run it:

   ```bash
   npm start     # or: npm run dev  (restarts on file changes)
   ```

In a server channel where the bot can post, use `/start` to register. The bot
also provides `/bal`, `/bag`, `/inv`, `/stats`, `/shop`, `/buy`, `/daily`, `/dex`,
`/catch`, `/top`, `/whoami` and `/help`; every slash-command reply is ephemeral
(`flags: 64`), while public spawn, catch and flee events update the channel's
spawn message directly. Harmony only supports ephemeral replies on
interaction callbacks, so the bot has no `!` prefix commands.

Server admins can start from
[`pokebot-kanto-adventures.harmony-template.json`](pokebot-kanto-adventures.harmony-template.json)
and follow [`docs/SERVER_TEMPLATE.md`](docs/SERVER_TEMPLATE.md) for the Kanto
category/channel layout, the game zone configuration and an import checklist.

## Running in Docker (e.g. on a Raspberry Pi)

The bot only makes outgoing connections to the Harmony bot gateway, so the
container needs no published ports - just network access to your instance.

```bash
cp .env.example .env   # fill in HARMONY_URL and HARMONY_BOT_TOKEN
docker compose up -d --build
docker compose logs -f
```

`restart: unless-stopped` brings the bot back after a reboot or crash. Docker
Compose stores the SQLite database and backups in the persistent named volume
`harmony-bot-data`, mounted at `/app/data`. Keep the Compose project name stable
to keep using the same volume.

On a Raspberry Pi with a 64-bit OS (`uname -m` shows `aarch64`) the image builds
natively. To build it on an x86 machine for the Pi:

```bash
docker buildx build --platform linux/arm64 -t harmony-bot:latest .
```

Then either run the container directly:

```bash
docker run -d --name harmony-bot --restart unless-stopped \
  --mount source=harmony-bot-data,target=/app/data \
  --env-file .env harmony-bot:latest
```

or push the image to a registry and pull it on the Pi.

> A 32-bit Raspberry Pi OS (`armv7l`) is not supported by `node:22-alpine`;
> use a 64-bit OS.

After the container is running, add the bot to your Harmony server (bot page
or **Server settings -> Advanced -> Server bots**). The bot token is the same
one you put in `.env`.

## Structure

```
harmony-bot/
├── .env.example        # Harmony credentials + optional game overrides
├── .dockerignore
├── Dockerfile          # node:22-alpine, amd64/arm64
├── docker-compose.yml  # service plus persistent /app/data volume
├── assets/
│   ├── animations/     # catch/ and events/<event>/ GIFs (v2 active, v1 archived)
│   ├── banners/        # README and invite banners
│   ├── balls/          # ball emoji source images
│   ├── emotes/         # emote GIFs
│   ├── pokedex/        # 151 tracked sprites + unknown.png placeholder
│   └── source/         # unprocessed source art and sprite archives
├── docs/
│   ├── PLAYER_GUIDE.md   # quickstart and command reference for players
│   ├── GAME_MECHANICS.md # implemented rules and balancing tables
│   ├── POKEDEX.md        # sprite assets, layout and filters
│   ├── SERVER_TEMPLATE.md # Kanto server template for admins
│   └── ...               # concept, catalog, spawn, catch and test details
├── ROADMAP.md          # loose Next/Later/Someday list of planned features
├── pokebot-kanto-adventures.harmony-template.json # importable Harmony server
├── package.json        # type: module, Node >=22, start/dev/test/db:backup
├── scripts/
│   ├── backup-database.mjs # manual online SQLite backup
│   └── sync-pokemon.mjs    # refresh local Pokémon catalog
├── src/
│   ├── index.mjs        # config, persistence, command and gateway wiring
│   ├── config.mjs       # environment and game settings
│   ├── api.mjs          # Harmony REST helper
│   ├── db.mjs           # SQLite migrations, transactions and online backup
│   ├── player-store.mjs # registration, inventory, balance and stats
│   ├── catch-service.mjs # throw limits, catch chance, rewards, Pokédex
│   ├── spawn-store.mjs # activity tracking and durable spawn state
│   ├── spawn-selection.mjs # weighted rarity, anti-repeat and shiny rolls
│   ├── spawn-scheduler.mjs # timers, announcement, recovery and expiry
│   ├── channel-activity.mjs # filters human text-channel messages
│   ├── cards.mjs        # native Harmony card parts and capability check
│   ├── items.mjs        # consumable catalog and resolution
│   ├── item-service.mjs # atomic /use: inventory plus channel effect
│   ├── effect-store.mjs # spawn-rate effects (channel and server scope)
│   ├── grants.mjs       # one-time item grants for existing players
│   ├── emoji-catalog.mjs # resolves configured ball emojis through GET /emojis
│   ├── pokedex-assets.mjs # sprite URL mapping and detail limit
│   ├── digest.mjs       # optional daily catch digest (restart-safe)
│   ├── trade-service.mjs # escrow trades: locks, fees, 1:1 swap, Pokédex
│   ├── trade-announcer.mjs # public trade invite and completion messages
│   ├── dex-milestones.mjs # shared Dex milestone payouts + Unique Collector
│   ├── slash-commands.mjs # all player, game and admin commands
│   ├── gateway.mjs      # WebSocket identify, heartbeat and reconnect
│   └── data/            # checked-in Gen 1 catalog JSON
└── test/               # node:test suites for every subsystem above
```

## Pokémon catalog

The Gen 1 catalog is imported into a local JSON file; normal gameplay does not
call PokéAPI. Run `npm run pokemon:sync` to refresh it and `npm test` to validate
it. The per-species rarity assignments are explicitly mapped and approved. See
[`docs/POKEMON_CATALOG.md`](docs/POKEMON_CATALOG.md) and
[`docs/GEN1_RARITY_PROPOSAL.md`](docs/GEN1_RARITY_PROPOSAL.md).

## Player persistence

SQLite uses Node.js 22's built-in `node:sqlite`. The default database path is
`./data/harmony-bot.db`; `docker-compose.yml` persists that directory in a named
volume. The schema is versioned, uses WAL and foreign keys, and has an online
backup helper. Run `docker compose exec bot npm run db:backup` for a manual
snapshot. Copy backups off the volume for disk-loss recovery. See
[`docs/PLAYER_PERSISTENCE.md`](docs/PLAYER_PERSISTENCE.md).

Run `npm test` for the database, registration, slash-command and catalog tests.

## Commands and player guide

Use `/start` once to register (200 coins + 10 Poké Balls). `/help` lists the
commands in chat; the full player-facing walkthrough is in
[`docs/PLAYER_GUIDE.md`](docs/PLAYER_GUIDE.md). All replies are private except
spawn announcements and their public catch/flee edits.

| Command | Visibility | Purpose |
|---|---|---|
| `/start` | private | Register and receive the starting kit |
| `/bal` | private | Coin balance and item totals |
| `/bag`, `/inv` | private | Every ball and item you own |
| `/stats` | private | Trainer profile, collection and records |
| `/shop`, `/buy <ball\|item> [count]` | private | Prices and buying 1–100 balls or items |
| `/use <item>` | private | Boost spawns in this channel with a berry or lure |
| `/daily` | private | 100 coins once per 24 h |
| `/dex [filter] [detail] [grid]` | private | Summary, filtered sprite list or 151 grid |
| `/catch [ball]` | private reply, public result | Throw at the active spawn |
| `/top [coins\|dex\|shinies\|streak]` | private | Server leaderboard |
| `/research [claim]` | private | Daily field research quests and rewards |
| `/exchange [item]` | private | Spend research points on berries and lures |
| `/craft [recipe]` | private | Craft lures from berries and balls |
| `/trade [action] [user] [pokemon] [code] [version]` | private | Escrow trade with another trainer (see [Trading](#trading)) |
| `/whoami` | private | Show your Harmony user ID |
| `/spawn [species]` | admin | Force a spawn in the current channel |
| `/announce post:<slug> [channel]` | admin | Post a Markdown announcement to the announcement, guide or trainer chat channel |

## Configuration

Everything optional lives in `.env.example`; `.env` itself is never committed.
The most useful overrides for a live server:

| Variable | Default | Purpose |
|---|---|---|
| `SPAWN_MODE` | `both` | `ambient`, `gamezone` or `both` |
| `SPAWN_MIN_MINUTES` / `SPAWN_MAX_MINUTES` | `20` / `40` | Randomized interval between ambient spawn attempts |
| `GAME_SPAWN_MIN_MINUTES` / `GAME_SPAWN_MAX_MINUTES` | `1` / `2` | Game zone interval |
| `GAME_CHANNEL_IDS` | empty | Explicit game zone channels; wins over `GAME_CATEGORY_ID` |
| `GAME_CATEGORY_ID` + `HARMONY_SERVER_ID` | empty | Resolve game zone text channels from a category |
| `QUICK_SPAWN_MIN_MINUTES` / `QUICK_SPAWN_MAX_MINUTES` | `5` / `10` | One shortened attempt after inactivity; `0` disables it |
| `SPAWN_WINDOW_SECONDS` | `180` | Catch window before the Pokémon flees |
| `GAME_MAX_ACTIVE_SPAWNS` | `2` | Concurrent game zone spawns (1–4) |
| `SPAWN_CHANNELS` | empty (all visible text channels) | Optional channel-ID allow-list; `*` also means all |
| `ANTI_REPEAT_HISTORY` | `10` | Recent species excluded from the next spawn |
| `SAFARI_CHANNEL_IDS` | empty | Channels where Safari Zone flee lines may appear |
| `LURE_ANNOUNCEMENT_CHANNEL_IDS` | empty | Channels notified when a lure is activated |
| `ANNOUNCEMENT_CHANNEL_ID` | empty | Channel for `/announce` release notes |
| `TRAINER_GUIDE_CHANNEL_ID` | empty | Channel for trainer guide updates |
| `TRAINER_CHAT_CHANNEL_ID` | empty | Trainer chat for short season-event broadcasts |
| `DIGEST_ENABLED` / `DIGEST_CHANNEL_ID` / `DIGEST_HOUR_UTC` | `false` / empty / `8` | Daily catch digest of the previous UTC day, posted at the configured hour |
| `TRADE_FEE_COMMON` / `TRADE_FEE_UNCOMMON` / `TRADE_FEE_RARE` / `TRADE_FEE_LEGENDARY` | `100` / `250` / `750` / `2500` | Coins each trainer pays per trade, by rarity |
| `TRADE_SHINY_FEE_MULTIPLIER` | `2` | Fee multiplier when both Pokémon are shiny |
| `TRADE_DAILY_LIMIT` / `TRADE_LEGENDARY_DAILY_LIMIT` | `10` / `1` | Completed trades per UTC day per trainer |
| `TRADE_TTL_MINUTES` | `10` | How long an open trade stays valid |
| `TRADE_MIN_ACCOUNT_AGE_HOURS` / `TRADE_MIN_OWN_CATCHES` | `24` / `10` | Anti-alt-account requirements |
| `SPAWN_EFFECT_MAX_MULTIPLIER` | `4` | Cap for item × event spawn-rate multipliers |
| `CATCH_DROP_CHANCE` | `0.35` | Chance that a successful catch also drops a ball, berry or lure; `0` disables drops |
| `HYPE_ENABLED` / `HYPE_MAX_MULTIPLIER` | `true` / `2` | Faster spawns while many trainers are active |
| `HYPE_ANNOUNCEMENT_CHANNEL_ID` | empty | Channel for hype level-up cards |
| `STREAK_COIN_STEP` / `STREAK_COIN_CAP` | `2` / `25` | Catch-streak coin bonus |
| `DAILY_COIN_GROWTH` / `DAILY_MAX_STREAK` | `10` / `30` | Daily streak reward growth and prestige length |
| `MESSAGE_RETENTION_DAYS` | `30` | Delete bot-owned Harmony messages after this age |
| `SPAWN_RETENTION_DAYS` / `TRANSACTION_RETENTION_DAYS` | `90` / `365` | Local SQLite history pruning |
| `POKEDEX_ASSET_BASE_URL` | GitHub raw path | Root host for the checked-in `assets/pokedex/` tree (`normal/`, `shiny/`) |
| `POKEDEX_SHINY_ASSET_BASE_URL` | `<base>/shiny` | Host for the shiny face sprites |
| `EVENT_ANIMATION_*_URL` | bundled GIFs | Event GIFs for `/daily`, shiny/legendary spawns, `/exchange` and `/trade`; `off` disables one |
| `POKEBALL_EMOJI_NAME`, `GREATBALL_EMOJI_NAME`, `ULTRABALL_EMOJI_NAME` | ball IDs | Uploaded Harmony emoji names; missing emojis fall back to text |
| `ADMIN_USER_IDS` | empty | Harmony user IDs allowed to use `/spawn` and `/announce` |
| `DB_PATH`, `BACKUP_DIR` | `./data/harmony-bot.db`, `./data/backups` | Local persistence locations |

Exact economy and catch settings are in [`docs/GAME_MECHANICS.md`](docs/GAME_MECHANICS.md);
the authoritative defaults are in `src/config.mjs`.

## Adding a slash command

Add an entry to `SLASH_COMMANDS` in `src/slash-commands.mjs` and handle it in
`executeSlashCommand`:

```js
{
  name: 'hello',
  description: 'Greets the author',
  options: [],
  required_permissions: [],
}
```

```js
if (commandName === 'hello') return `Hello, ${user.username}!`
```

Commands are registered with Harmony on startup. Slash-command replies use
`flags: 64` (ephemeral); public channel updates happen on the spawn message.

## Spawn lifecycle

The scheduler uses human activity from the last 30 minutes, waits a randomized
20–40 minutes between attempts, and persists each spawn for three minutes. After
a quiet period the first activity brings the next attempt forward once to 5–10
minutes. The scheduler recovers active spawns after restart without
reannouncing them. Rarity weights are 60/30/9/1, with a recent-species buffer
and a 1/512 shiny roll.

See [`docs/SPAWN_SCHEDULER.md`](docs/SPAWN_SCHEDULER.md) for delivery details and
[`docs/GAME_MECHANICS.md`](docs/GAME_MECHANICS.md) for the rules.

## Catching

`/catch [pokeball|greatball|ultraball|masterball]` throws a ball at the active
spawn in the channel. The private answer includes an animated capture or
break-free GIF – per ball when one is configured, otherwise the generic one
(see [`docs/CATCH_ANIMATION.md`](docs/CATCH_ANIMATION.md)); the channel sees the
result in the updated spawn message (`✅ Caught by …` or `💨 … fled!`). Each
player has at most three throws per spawn with a 3-second cooldown. A throw
consumes the ball; the catch chance is the rarity's base chance times the ball
multiplier, capped at 90 %. A successful catch creates a persisted Pokémon
instance, updates the Pokédex, pays coins (three times for a new species) and
closes the spawn. All of it happens in one SQLite transaction and is idempotent
per interaction ID. The public catch text uses the configured custom ball
emoji as a real `emoji` part when Harmony resolves it, otherwise a text
fallback; a missing emoji never blocks a catch.

Admins listed in `ADMIN_USER_IDS` can use `/spawn [species]` to force a spawn
(name or National Dex number) and `/whoami` to look up their own user ID. See
[`docs/TESTING.md`](docs/TESTING.md) for a live test walkthrough.

## Economy

`/shop` lists the balls and prices; `/buy <ball> [count]` buys 1–100 at once.
Purchases are one SQLite transaction with an idempotent event ID, so a
redelivered interaction never charges twice and balances can never go
negative. `/daily` pays a 100-coin bonus once per 24 h, and chat messages earn
5 coins (60 s cooldown, 150 coins per UTC day, at least 5 non-whitespace
characters). Pokédex milestones at 25 / 50 / 100 / 151 species pay one-time
coin and ball bonuses inside the catch transaction. `/top [coins|dex|shinies]`
shows the server leaderboard. All catch rewards and prices are documented in
[`docs/GAME_MECHANICS.md`](docs/GAME_MECHANICS.md).

## Pokédex

`/dex` is private and shows all 151 species at once as a compact status grid
(`●` caught, `✦` shiny, `·` missing), followed by your caught species with
counts. `/dex detail` (or any filter) switches to a sprite list: caught species
only by default, or the matching entries for `filter:shiny`, a name or a Dex
number. It is capped at 20 sprites per answer with a hint to narrow the filter.
Everything needed to host the sprites is a checked-in repo path; the bot only
sends URLs to Harmony.

See [`docs/POKEDEX.md`](docs/POKEDEX.md).

## Trading

`/trade` swaps one Pokémon between two trainers through the bot as an
escrow: both offers are locked, both trainers confirm the exact same offer
version, and only then does one SQLite transaction move ownership, debit both
fees, register the received species in the Pokédex and write the immutable
trade history.

```
/trade action:open user:<name> [pokemon]
/trade action:accept code:<code>
/trade action:offer pokemon:<name|number|#tag> [code]
/trade action:confirm code:<code> version:<n>
/trade action:cancel [code]
/trade action:status | inspect | history
```

Rules:

- 1:1 only; exact same rarity on both sides and shiny only for shiny.
- Both trainers pay the fee for the traded rarity (shiny ×2): 100 / 250 /
  750 / 2500 coins for common / uncommon / rare / legendary.
- At most 10 completed trades per UTC day, and 1 legendary trade per day.
- One open trade per trainer, 10-minute expiry; accounts must be 24 h old
  with 10 self-caught Pokémon. Cancelling is free.
- A Pokémon can be traded **once in its lifetime** – after the trade it is
  permanently bound to its new trainer.
- The Pokédex records a traded species as *obtained* (`📖`), never as
  *caught* (`🎯`); `caught` still only counts wild catches. Dex milestones
  count obtained species. A trainer who registered all 151 species by
  catching them personally unlocks the one-time **Unique Collector** notice.

The trade invite is posted publicly in the channel and mentions the partner;
the command replies stay private. All transfer rules live in
[`docs/GAME_MECHANICS.md`](docs/GAME_MECHANICS.md).

## Operations

- `npm test` runs the whole `node:test` suite (catalog, database, catching,
  scheduler, emoji catalog, Pokédex assets, slash commands and gateway).
- `npm run db:backup` writes a consistent SQLite snapshot to `BACKUP_DIR`;
  Docker users can call `docker compose exec bot npm run db:backup`.
- Shut the bot down cleanly so pending REST calls are cancelled, the gateway is
  closed and SQLite is closed exactly once.
- Retention runs at startup and every `RETENTION_INTERVAL_HOURS`: it deletes
  bot-owned Harmony messages older than `MESSAGE_RETENTION_DAYS`, prunes local
  spawn/throw/transaction history, then checkpoints the WAL. Failed API
  deletions keep their row so the message ID is retried instead of leaked.
- The bot makes only outgoing connections. In Docker no ports need publishing;
  on any host it needs network access to the Harmony gateway and REST API plus
  write access to `./data`.
- For a live test walkthrough see [`docs/TESTING.md`](docs/TESTING.md); for the
  full design rationale see [`docs/CONCEPT.md`](docs/CONCEPT.md).

## Not implemented yet

These are deliberately out of scope for the current playable version; the docs
and teasers do not promise them:

- Team assembly, dojo/leveling, per-Pokémon levels and gender.
- Other 100 % catch guarantees beyond the Master Ball.
- Dynamically rendered per-spawn cards with level/gender baked into the image.
- Catch animation polish & type-matched biome backgrounds: the `v2` generic
  capture/fail GIFs are in use and per-ball GIFs are prepared (see
  [`docs/CATCH_ANIMATION.md`](docs/CATCH_ANIMATION.md)).
- Ephemeral reply UX (collapsing/auto-dismissing the catch GIF).
- Public Pokédex showcase; `/dex` stays private by decision.
- Achievements, missions and seasonal events.

Reference material for later Harmony integrations: `docs/build/rest.md` and
`docs/build/gateway.md` in the Harmony repository.
