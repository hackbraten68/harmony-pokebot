# Live testing

This guide tests the bot against a real Harmony instance. Use a **separate test
database** so no real game state is touched.

## Before you start

1. The bot is invited to your Harmony server and can read the test channel.
2. You have the bot token and the instance URL.

## Configure a test environment

Create `.env` (never commit it; it is in `.gitignore`):

```dotenv
HARMONY_URL=https://harmony.example.com
HARMONY_BOT_TOKEN=harmony_bot_…
ADMIN_USER_IDS=
DB_PATH=./data/test.db
# Short timers for testing only:
SPAWN_MIN_MINUTES=1
SPAWN_MAX_MINUTES=2
SPAWN_WINDOW_SECONDS=600
# Optional: limit spawns to one channel
# SPAWN_CHANNELS=
```

Start the bot:

```bash
npm start
# or, in Docker:
docker compose up -d --build && docker compose logs -f
```

You should see `Connected as <bot name>` and the registered slash commands. If
`/whoami` is not in the `/` list, restart the bot so it re-registers them.

## Find your user ID

Write `/whoami` in a channel the bot can read. The bot replies with your user ID.
Put it into `ADMIN_USER_IDS` in `.env` and restart. This enables `/spawn`.

## Checklist

| # | Action | Expected result |
|---|---|---|
| 1 | `/help` | List of commands |
| 2 | Write any message in a channel | Activity is recorded (no visible output) |
| 3 | Wait 1–2 minutes | A spawn message with name, rarity, artwork and catch hint appears |
| 4 | Nobody writes, wait | No spawn after the timer when no channel was active |
| 5 | `/spawn` (in the same channel while a spawn is active) | "already active" reply |
| 6 | Restart the bot within the spawn window | Existing spawn is not announced twice |
| 7 | Wait until the window ends | Spawn status becomes `expired`; a new `/spawn` works again |
| 8 | `/spawn` in two different channels | At most one active spawn per channel |
| 9 | Shiny check (rare) | `✨ SHINY POKÉMON! ✨` stays visible even when only text is shown |
| 10 | `/catch pokeball` on an active spawn | Ephemeral throw result; a ball is consumed |
| 11 | `/catch` three times as one player | After the third throw: "already used all 3 throws" |
| 12 | Two `/catch` within 3 seconds | Cooldown reply |
| 13 | Successful catch | Spawn post changes to `🎉 Caught by … with a … Ball!`; `/bal`, `/stats` and `/dex` reflect it |
| 14 | Let a spawn expire | Spawn post changes to `💨 … fled!` |
| 15 | `/dex`, `/dex shiny`, `/dex jiggly` | Pokédex progress, shiny entries and name filter |

`/spawn` skips the activity check, so you do not have to wait for the timer.

## Inspect the database

```bash
node --input-type=module -e "
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync(process.env.DB_PATH ?? './data/test.db')
console.log(db.prepare('SELECT channel_id, species_id, shiny, status, spawned_at, expires_at FROM spawns ORDER BY spawned_at DESC LIMIT 10').all())
console.log(db.prepare('SELECT * FROM channel_activity').all())
"
```

Stop the bot before deleting the test database:

```bash
rm -f data/test.db data/test.db-wal data/test.db-shm
```

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| No reaction to messages | The bot cannot read that channel (channel list or `read_messages`). |
| `/spawn` says only admins may spawn | `ADMIN_USER_IDS` is empty or wrong; check `/whoami`. |
| No automatic spawn | No activity in the last 30 minutes, or `SPAWN_CHANNELS` excludes the channel. |
| Spawn message missing artwork | The sprite URL was unavailable; the bot sends text only. |
| `ExperimentalWarning: SQLite` | Expected on Node 22. |

## Automated tests

```bash
npm test
```

They run offline with an in-memory or temporary SQLite database and need no
Harmony instance.
