# Player persistence

The bot uses Node.js 22's built-in `node:sqlite` through synchronous SQLite
connections. No SQLite package is installed. Node may print an experimental
feature warning because `node:sqlite` is still marked experimental in Node 22.

## Database lifecycle

- Default file: `./data/harmony-bot.db` (`DB_PATH` overrides it).
- Backup directory: `./data/backups` (`BACKUP_DIR` overrides it).
- The parent directory is created when the database opens.
- `src/db.mjs` enables WAL, normal synchronous mode, foreign keys, and a 5-second
  busy timeout.
- Versioned migrations are applied once and recorded in `schema_migrations`.
  Migration 1 creates `users`, `inventory`, `pokemon_instances`, `dex`, `spawns`,
  `throws`, `transactions`, `milestones`, and `meta`. Migration 2 adds
  `channel_activity` for recent human text-channel activity.
- Existing database files are opened and migrated in place; startup does not
  delete or replace them. Migration SQL and its version record are committed in
  one transaction.
- `database.backupTo(pathOrDirectory)` uses SQLite's online backup API. Passing
  a directory creates a timestamped `harmony-bot-*.db` file.
- `npm run db:backup` invokes that helper against the configured database and
  writes a snapshot to `BACKUP_DIR`. It refuses to create a backup when the
  source database does not exist. This is a manual backup trigger, not a
  schedule; copy important backups off the Docker volume for disk-loss recovery.

Docker Compose mounts the named volume `harmony-bot-data` at `/app/data`, which
keeps the database and backups across container recreation. While the bot is
running, create a snapshot with `docker compose exec bot npm run db:backup`.
Direct `docker run` users must mount a persistent volume at the same path. The
`data/` directory is ignored by Git to prevent local databases and backups from
being committed.

## Player registration and inventory

`createPlayerStore()` provides registration, balance/stat reads, and reusable
inventory operations. New players receive 200 coins and 10 Poké Balls. The
registration insert and initial inventory grant run in one transaction. A
repeat `/start` updates the stored username but never grants the starter kit a
second time.

Inventory additions and removals are transactional. Quantities must be positive
integers; an insufficient removal returns the available quantity and leaves the
inventory unchanged. The SQLite `CHECK (count >= 0)` constraint is a final guard
against negative item counts.

## Slash commands

The bot registers its slash commands with `PUT /commands` after the
Harmony gateway is ready. On `INTERACTION_CREATE`, it immediately defers using
callback type 5 and ephemeral flag 64 before reading SQLite, then edits the
response. This keeps database work inside Harmony's 5-second acknowledgement
window while only the invoking member sees the result.

- `/start` enrolls a player and shows the starting resources, or confirms that
  an existing player was not granted them again.
- `/bal` shows the coin balance plus ball and item totals.
- `/bag` and `/inv` show every owned ball and item, grouped into two sections.
- `/stats` shows the trainer ID, join age, coins, collection counts, streaks,
  prestige and lifetime earned/spent coins.
- `/daily`, `/shop` and `/buy` record every balance change in `transactions`
  with an idempotent event ID, so redelivered interactions never double-pay or
  double-charge.
- `/catch` closes the active spawn, inserts one `pokemon_instances` row, updates
  `dex`, pays the reward and award milestones in one transaction. See
  [`GAME_MECHANICS.md`](GAME_MECHANICS.md).

Players must use `/start` before `/bal` or `/stats`. Spawn scheduling is
implemented separately in [`SPAWN_SCHEDULER.md`](SPAWN_SCHEDULER.md).

## Verification

REST requests have a 10-second timeout by default; interaction acknowledgements
use a 3-second timeout. Shutdown aborts outstanding REST requests before closing
the gateway and database.

Run `npm test`. The suite covers schema initialization and migrations, WAL and
foreign-key settings, preservation of existing database data, transaction
rollback, online backup/reopen, idempotent registration, inventory constraints,
statistics, persistence after reopening, REST cancellation, and Harmony
command/callback shapes.
