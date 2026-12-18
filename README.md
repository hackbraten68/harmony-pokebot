# harmony-bot

A chat bot for [Harmony](https://github.com/y4my4my4m/harmony) - work in progress.
The name and the actual concept are still open; this scaffold keeps the moving
parts small so the idea can grow.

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

Type `!ping` in a channel the bot can see; it answers `Pong!`.

## Running in Docker (e.g. on a Raspberry Pi)

The bot only makes outgoing connections to the Harmony bot gateway, so the
container needs no published ports - just network access to your instance.

```bash
cp .env.example .env   # fill in HARMONY_URL and HARMONY_BOT_TOKEN
docker compose up -d --build
docker compose logs -f
```

`restart: unless-stopped` brings the bot back after a reboot or crash.

On a Raspberry Pi with a 64-bit OS (`uname -m` shows `aarch64`) the image builds
natively. To build it on an x86 machine for the Pi:

```bash
docker buildx build --platform linux/arm64 -t harmony-bot:latest .
```

Then either run the container directly:

```bash
docker run -d --name harmony-bot --restart unless-stopped \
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
├── docker-compose.yml  # one service, env_file, restart policy
├── package.json        # type: module, Node >=22, start/dev
└── src/
    ├── index.mjs        # entry point: config, commands, gateway wiring
    ├── config.mjs       # environment parsing
    ├── api.mjs          # REST helper (send, reply, ...)
    ├── gateway.mjs      # WebSocket client: identify, heartbeat, reconnect
    ├── commands.mjs     # loads every command module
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

## Adding a command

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

## Next steps

- Slash commands: Harmony supports registered `/` commands - see
  `docs/build/commands.md` in the Harmony repo.
- More API calls (reactions, threads, edits): `docs/build/rest.md`.
- Events beyond messages: `docs/build/gateway.md`.
- Bridges to Discord or other platforms: `docs/build/bridges.md`.
