import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite'

export const MIGRATIONS = [
  {
    version: 1,
    name: 'init_mvp_schema',
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
        coins_earned INTEGER NOT NULL DEFAULT 0 CHECK (coins_earned >= 0),
        coins_spent INTEGER NOT NULL DEFAULT 0 CHECK (coins_spent >= 0),
        daily_at TEXT,
        last_coin_at TEXT,
        coins_today INTEGER NOT NULL DEFAULT 0 CHECK (coins_today >= 0),
        coins_day TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE inventory (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
        PRIMARY KEY (user_id, item)
      );

      CREATE TABLE pokemon_instances (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        original_owner_id TEXT NOT NULL REFERENCES users(id),
        species_id INTEGER NOT NULL,
        shiny INTEGER NOT NULL DEFAULT 0 CHECK (shiny IN (0, 1)),
        spawn_id TEXT,
        ball TEXT NOT NULL,
        caught_at TEXT NOT NULL
      );

      CREATE INDEX idx_pokemon_instances_owner ON pokemon_instances(owner_id, species_id);

      CREATE TABLE dex (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        species_id INTEGER NOT NULL,
        caught INTEGER NOT NULL DEFAULT 0 CHECK (caught >= 0),
        shiny INTEGER NOT NULL DEFAULT 0 CHECK (shiny >= 0),
        first_instance_id TEXT,
        first_at TEXT NOT NULL,
        PRIMARY KEY (user_id, species_id)
      );

      CREATE TABLE spawns (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        message_id TEXT,
        species_id INTEGER NOT NULL,
        rarity TEXT NOT NULL,
        shiny INTEGER NOT NULL DEFAULT 0 CHECK (shiny IN (0, 1)),
        spawned_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        caught_by TEXT REFERENCES users(id),
        caught_instance_id TEXT REFERENCES pokemon_instances(id),
        status TEXT NOT NULL CHECK (status IN ('active', 'caught', 'expired'))
      );

      CREATE UNIQUE INDEX idx_spawns_one_active_per_channel
        ON spawns(channel_id)
        WHERE status = 'active';

      CREATE INDEX idx_spawns_status_expires ON spawns(status, expires_at);

      CREATE TABLE throws (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        spawn_id TEXT NOT NULL REFERENCES spawns(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        ball TEXT NOT NULL,
        chance REAL NOT NULL,
        rolled REAL NOT NULL,
        caught INTEGER NOT NULL CHECK (caught IN (0, 1)),
        at TEXT NOT NULL
      );

      CREATE INDEX idx_throws_spawn_user ON throws(spawn_id, user_id, at);

      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        delta INTEGER NOT NULL,
        reason TEXT NOT NULL,
        at TEXT NOT NULL
      );

      CREATE INDEX idx_transactions_user_at ON transactions(user_id, at);

      CREATE TABLE milestones (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        milestone INTEGER NOT NULL,
        claimed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, milestone)
      );

      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'add_spawn_channel_activity',
    sql: `
      CREATE TABLE channel_activity (
        channel_id TEXT PRIMARY KEY,
        last_human_at TEXT NOT NULL
      );
      CREATE INDEX idx_channel_activity_last_human
        ON channel_activity(last_human_at);
    `,
  },
  {
    version: 3,
    name: 'add_spawn_mode_and_gamezone_guard',
    sql: `
      ALTER TABLE spawns
        ADD COLUMN mode TEXT NOT NULL DEFAULT 'ambient'
        CHECK (mode IN ('ambient', 'gamezone'));
      CREATE UNIQUE INDEX idx_spawns_one_active_gamezone
        ON spawns(mode)
        WHERE status = 'active' AND mode = 'gamezone';
    `,
  },
  {
    version: 4,
    name: 'add_spawn_effects',
    sql: `
      CREATE TABLE spawn_effects (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL CHECK (scope IN ('channel', 'server')),
        source TEXT NOT NULL CHECK (source IN ('item', 'event')),
        channel_id TEXT,
        item_id TEXT,
        label TEXT NOT NULL,
        multiplier REAL NOT NULL CHECK (multiplier > 1),
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        CHECK (
          (scope = 'channel' AND channel_id IS NOT NULL) OR
          (scope = 'server' AND channel_id IS NULL)
        )
      );
      CREATE UNIQUE INDEX idx_spawn_effects_one_item_per_channel
        ON spawn_effects(channel_id)
        WHERE scope = 'channel' AND source = 'item';
      CREATE INDEX idx_spawn_effects_expires
        ON spawn_effects(expires_at);
    `,
  },
  {
    version: 5,
    name: 'allow_multiple_active_gamezone_spawns',
    sql: `
      DROP INDEX idx_spawns_one_active_gamezone;
    `,
  },
  {
    version: 6,
    name: 'add_catch_streaks',
    sql: `
      ALTER TABLE users
        ADD COLUMN catch_streak INTEGER NOT NULL DEFAULT 0 CHECK (catch_streak >= 0);
      ALTER TABLE users
        ADD COLUMN best_catch_streak INTEGER NOT NULL DEFAULT 0 CHECK (best_catch_streak >= 0);
    `,
  },
  {
    version: 7,
    name: 'add_daily_streaks_and_prestige',
    sql: `
      ALTER TABLE users
        ADD COLUMN daily_streak INTEGER NOT NULL DEFAULT 0 CHECK (daily_streak >= 0);
      ALTER TABLE users
        ADD COLUMN daily_day TEXT;
      ALTER TABLE users
        ADD COLUMN prestige INTEGER NOT NULL DEFAULT 0 CHECK (prestige >= 0);
      ALTER TABLE users
        ADD COLUMN title TEXT;
    `,
  },
  {
    version: 8,
    name: 'add_bot_message_tracking',
    sql: `
      CREATE TABLE bot_messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        purpose TEXT NOT NULL,
        sent_at TEXT NOT NULL
      );
      CREATE INDEX idx_bot_messages_sent_at ON bot_messages(sent_at);
    `,
  },
  {
    version: 9,
    name: 'add_display_names',
    sql: `
      ALTER TABLE users ADD COLUMN display_name TEXT;
      UPDATE users SET display_name = username WHERE display_name IS NULL;
    `,
  },
  {
    version: 10,
    name: 'add_encounter_effects',
    sql: `
      CREATE TABLE encounter_effects (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('rare_boost', 'legendary')),
        multiplier REAL,
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        CHECK (
          (kind = 'rare_boost' AND multiplier > 1) OR
          (kind = 'legendary' AND multiplier IS NULL)
        )
      );
      CREATE UNIQUE INDEX idx_encounter_effects_one_per_channel
        ON encounter_effects(channel_id);
    `,
  },
  {
    version: 11,
    name: 'add_field_research',
    sql: `
      ALTER TABLE users
        ADD COLUMN research_points INTEGER NOT NULL DEFAULT 0 CHECK (research_points >= 0);
      CREATE TABLE player_quests (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        slot INTEGER NOT NULL CHECK (slot >= 1),
        quest_id TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
        claimed INTEGER NOT NULL DEFAULT 0 CHECK (claimed IN (0, 1)),
        PRIMARY KEY (user_id, day, slot)
      );
    `,
  },
  {
    version: 12,
    name: 'add_exchange_events',
    sql: `
      CREATE TABLE exchange_events (
        event_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        cost INTEGER NOT NULL CHECK (cost > 0),
        at TEXT NOT NULL
      );
    `,
  },
  {
    version: 13,
    name: 'add_craft_events',
    sql: `
      CREATE TABLE craft_events (
        event_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipe_id TEXT NOT NULL,
        result_item TEXT NOT NULL,
        at TEXT NOT NULL
      );
    `,
  },
  {
    version: 14,
    name: 'add_trainer_numbers',
    sql: `
      ALTER TABLE users ADD COLUMN trainer_no INTEGER;
      WITH numbered AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, id) AS n FROM users
      )
      UPDATE users SET trainer_no = (SELECT n FROM numbered WHERE numbered.id = users.id);
      CREATE UNIQUE INDEX users_trainer_no ON users(trainer_no);
    `,
  },
  {
    version: 15,
    name: 'keep_announcement_messages',
    sql: `
      ALTER TABLE bot_messages
        ADD COLUMN keep INTEGER NOT NULL DEFAULT 0 CHECK (keep IN (0, 1));
    `,
  },
  {
    version: 16,
    name: 'add_event_broadcasts',
    sql: `
      CREATE TABLE event_broadcasts (
        event_id TEXT NOT NULL,
        phase TEXT NOT NULL CHECK (phase IN ('start', 'end')),
        message_id TEXT,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (event_id, phase)
      );
    `,
  },
  {
    version: 17,
    name: 'add_trading_and_dex_progress',
    sql: `
      ALTER TABLE dex
        ADD COLUMN traded INTEGER NOT NULL DEFAULT 0 CHECK (traded >= 0);

      ALTER TABLE users
        ADD COLUMN unique_collector_at TEXT;

      CREATE TABLE trades (
        id TEXT PRIMARY KEY,
        open_event_id TEXT UNIQUE,
        initiator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        partner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        channel_id TEXT,
        message_id TEXT,
        initiator_instance_id TEXT REFERENCES pokemon_instances(id),
        partner_instance_id TEXT REFERENCES pokemon_instances(id),
        rarity TEXT,
        shiny INTEGER CHECK (shiny IN (0, 1)),
        fee_per_player INTEGER NOT NULL DEFAULT 0 CHECK (fee_per_player >= 0),
        version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
        initiator_confirmed_version INTEGER,
        partner_confirmed_version INTEGER,
        initiator_confirmed_at TEXT,
        partner_confirmed_at TEXT,
        status TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'completed', 'cancelled', 'expired')),
        cancel_reason TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        completed_at TEXT,
        CHECK (initiator_id <> partner_id)
      );

      CREATE INDEX idx_trades_initiator_status ON trades(initiator_id, status);
      CREATE INDEX idx_trades_partner_status ON trades(partner_id, status);
      CREATE INDEX idx_trades_completed_at ON trades(status, completed_at);

      CREATE TABLE trade_locks (
        instance_id TEXT PRIMARY KEY REFERENCES pokemon_instances(id) ON DELETE CASCADE,
        trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        locked_at TEXT NOT NULL
      );

      CREATE INDEX idx_trade_locks_trade ON trade_locks(trade_id);

      CREATE TABLE pokemon_trades (
        instance_id TEXT PRIMARY KEY REFERENCES pokemon_instances(id) ON DELETE CASCADE,
        trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
        from_user_id TEXT NOT NULL REFERENCES users(id),
        to_user_id TEXT NOT NULL REFERENCES users(id),
        at TEXT NOT NULL,
        CHECK (from_user_id <> to_user_id)
      );

      CREATE INDEX idx_pokemon_trades_trade ON pokemon_trades(trade_id);
    `,
  },
]

export function openDatabase(dbPath = ':memory:') {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true })
  }

  const raw = new DatabaseSync(dbPath)
  function failInitialization(stage, error) {
    try {
      raw.close()
    } catch {
      // Preserve the initialization error if SQLite cannot close cleanly.
    }
    throw new Error(`Failed to ${stage} SQLite database "${dbPath}": ${error.message}`, {
      cause: error,
    })
  }

  try {
    raw.exec('PRAGMA journal_mode = WAL;')
    raw.exec('PRAGMA synchronous = NORMAL;')
    raw.exec('PRAGMA foreign_keys = ON;')
    raw.exec('PRAGMA busy_timeout = 5000;')
  } catch (error) {
    failInitialization('configure', error)
  }

  let txDepth = 0

  function transaction(fn) {
    if (txDepth === 0) {
      raw.exec('BEGIN IMMEDIATE')
      txDepth = 1
      try {
        const result = fn()
        raw.exec('COMMIT')
        txDepth = 0
        return result
      } catch (err) {
        txDepth = 0
        try {
          raw.exec('ROLLBACK')
        } catch {
          // Ignore secondary rollback failure if SQLite already aborted.
        }
        throw err
      }
    } else {
      const sp = `sp_${txDepth}`
      raw.exec(`SAVEPOINT ${sp}`)
      txDepth += 1
      try {
        const result = fn()
        raw.exec(`RELEASE SAVEPOINT ${sp}`)
        txDepth -= 1
        return result
      } catch (err) {
        txDepth -= 1
        raw.exec(`ROLLBACK TO SAVEPOINT ${sp}`)
        raw.exec(`RELEASE SAVEPOINT ${sp}`)
        throw err
      }
    }
  }

  function migrate() {
    raw.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `)

    const latestSupported = MIGRATIONS.at(-1)?.version ?? 0
    const latestApplied = raw
      .prepare('SELECT MAX(version) AS version FROM schema_migrations')
      .get().version ?? 0
    if (latestApplied > latestSupported) {
      throw new Error(
        `Database schema version ${latestApplied} is newer than supported version ${latestSupported}`,
      )
    }

    for (const migration of MIGRATIONS) {
      transaction(() => {
        const applied = raw
          .prepare('SELECT 1 AS applied FROM schema_migrations WHERE version = ?')
          .get(migration.version)
        if (applied) return

        raw.exec(migration.sql)
        raw
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString())
      })
    }
  }

  try {
    migrate()
  } catch (error) {
    failInitialization('migrate', error)
  }

  async function backupTo(destPathOrDir, { now = new Date() } = {}) {
    const resolved = path.resolve(destPathOrDir)
    const isFile = resolved.endsWith('.db') || resolved.endsWith('.sqlite')
    let targetFile = resolved
    if (!isFile) {
      mkdirSync(resolved, { recursive: true })
      const stamp = now.toISOString().replace(/[:.]/g, '-')
      targetFile = path.join(resolved, `harmony-bot-${stamp}.db`)
    } else {
      mkdirSync(path.dirname(resolved), { recursive: true })
    }
    const pages = await sqliteBackup(raw, targetFile)
    return { path: targetFile, pages }
  }

  return {
    raw,
    dbPath,
    transaction,
    backupTo,
    close: () => raw.close(),
  }
}
