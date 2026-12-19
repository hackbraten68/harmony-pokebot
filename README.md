# harmony-bot

A casual Generation I Pokémon collection bot for
[Harmony](https://github.com/y4my4my4m/harmony). The current MVP includes the
local Generation I catalog, persistent player registration, the automatic
spawn lifecycle and ball-based catching.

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

4. Run it:

   ```bash
   npm start     # or: npm run dev  (restarts on file changes)
   ```

In a server channel where the bot can post, use `/start` to register. The bot
also provides `/bal`, `/stats`, `/dex`, `/catch`, `/whoami` and `/help`; every
slash-command reply is ephemeral (`flags: 64`), while public spawn, catch and
flee events update the channel's spawn message directly. Harmony only supports
ephemeral replies on slash-command interactions, so the bot has no `!` prefix
commands.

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
├── .env.example        # HARMONY_URL, HARMONY_BOT_TOKEN
├── .dockerignore
├── Dockerfile          # node:22-alpine, amd64/arm64
├── docker-compose.yml  # service plus persistent /app/data volume
├── package.json        # type: module, Node >=22, start/dev/test/db:backup
├── scripts/
│   ├── backup-database.mjs # manual online SQLite backup
│   └── sync-pokemon.mjs    # refresh local Pokémon catalog
└── src/
    ├── index.mjs        # config, persistence, command and gateway wiring
    ├── config.mjs       # environment and game settings
    ├── api.mjs          # Harmony REST helper
    ├── db.mjs           # SQLite migrations, transactions and online backup
    ├── player-store.mjs # registration, inventory, balance and stats
    ├── catch-service.mjs # throw limits, catch chance, rewards, Pokédex
    ├── spawn-store.mjs # activity tracking and durable spawn state
    ├── spawn-selection.mjs # weighted rarity, anti-repeat and shiny rolls
    ├── spawn-scheduler.mjs # timers, announcement, recovery and expiry
    ├── channel-activity.mjs # filters human text-channel messages
    ├── slash-commands.mjs # /start, /bal, /stats, /catch, /spawn, /whoami, /help
    ├── gateway.mjs      # WebSocket identify, heartbeat and reconnect
    └── data/            # checked-in Gen 1 catalog JSON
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
20–40 minutes between attempts, and persists each spawn for two minutes. After
a quiet period the first activity brings the next attempt forward once to 5–10
minutes. The scheduler recovers active spawns after restart without
reannouncing them.

See [`docs/SPAWN_SCHEDULER.md`](docs/SPAWN_SCHEDULER.md).

## Catching

`/catch [pokeball|greatball|ultraball]` throws a ball at the active spawn in
the channel. The answer is ephemeral and includes an animated capture or
break-free GIF (see [`docs/CATCH_ANIMATION.md`](docs/CATCH_ANIMATION.md)); the
channel sees the result in the updated spawn message (`✅ Caught by …` or
`💨 … fled!`). Each player has at
most three throws per spawn with a 3-second cooldown. A throw consumes the
ball; the catch chance is the rarity's base chance times the ball multiplier,
capped at 90%. A successful catch creates a persisted Pokémon instance,
updates the Pokédex, pays coins (three times for a new species) and closes the
spawn. All of it happens in one SQLite transaction and is idempotent per
interaction ID.

`/dex [filter]` shows Pokédex progress, duplicates and shinies.

Admins listed in `ADMIN_USER_IDS` can use `/spawn` to force a spawn and
`/whoami` to look up their own user ID. See [`docs/TESTING.md`](docs/TESTING.md)
for a live test walkthrough.

## Not implemented yet

- Catch animation polish & biome backgrounds: the `v1` generic capture/fail
  GIFs work for now, but need a visual polish pass plus type-matched biome
  scenes (e.g. Bug/Grass Pokémon in grassland, Geodude/Graveler in mountains).
  See [`docs/CATCH_ANIMATION.md`](docs/CATCH_ANIMATION.md).
- Ephemeral reply UX: revisit how ephemeral replies are dismissed or collapsed
  (e.g. collapsing the catch GIF after playback or adding an auto-dismiss /
  delete capability in Harmony).
- Spawn artwork size: Harmony has no width/height option, so the official
  artwork fills the message. Revisit this: resize images ahead of time (needs
  an image library and a public URL host) and use the small sprite for the
  Pokédex.
- Shop/economy sinks (`/shop`, `/buy`), daily rewards, milestones and
  leaderboards.
- More API calls (reactions, threads): `docs/build/rest.md` in the
  Harmony repository.
- Gateway event reference: `docs/build/gateway.md` in the Harmony repository.
