# harmony-bot

A casual Generation I Pokémon collection bot for
[Harmony](https://github.com/y4my4my4m/harmony). The current step provides the
local species catalog and persistent player registration; spawning and
catching are planned follow-up work.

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
also provides `/bal` and `/stats`; all three replies are visible only to the
member who ran the command. Prefix commands such as `!ping` remain available.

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
├── .env.example        # HARMONY_URL, HARMONY_BOT_TOKEN, BOT_PREFIX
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
    ├── slash-commands.mjs # /start, /bal, /stats
    ├── gateway.mjs      # WebSocket identify, heartbeat and reconnect
    ├── commands.mjs     # loads prefix command modules
    └── commands/
        ├── ping.mjs
        └── help.mjs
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

## Adding a prefix command

Create `src/commands/<name>.mjs`:

```js
export default {
  name: 'hello',
  description: 'Greets the author',
  async execute({ message, api }) {
    await api.reply(message, `Hello, ${message.author.username}!`)
  },
}
```

It is picked up on the next start. `execute` receives
`{ message, args, api, config, commands }`.

## Not implemented yet

- Spawn scheduling, Pokémon catching, shop/economy, Pokédex milestones and
  leaderboards.
- More API calls (reactions, threads, edits): `docs/build/rest.md` in the
  Harmony repository.
- Gateway event reference: `docs/build/gateway.md` in the Harmony repository.
