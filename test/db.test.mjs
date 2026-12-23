import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { MIGRATIONS, openDatabase } from '../src/db.mjs'

async function withTemporaryDatabase(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-bot-db-'))
  const dbPath = path.join(directory, 'game.db')
  try {
    await run(dbPath)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('initializes every documented table and applies the versioned schema', () => {
  const database = openDatabase()
  try {
    const tables = database.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name)
    for (const table of [
      'users',
      'inventory',
      'pokemon_instances',
      'dex',
      'spawns',
      'throws',
      'transactions',
      'milestones',
      'meta',
      'channel_activity',
    ]) {
      assert.ok(tables.includes(table), `missing table ${table}`)
    }

    const applied = database.raw
      .prepare('SELECT version, name FROM schema_migrations')
      .all()
      .map((row) => ({ ...row }))
    assert.deepEqual(
      applied,
      MIGRATIONS.map(({ version, name }) => ({ version, name })),
    )
    assert.equal(database.raw.prepare('PRAGMA foreign_keys').get().foreign_keys, 1)
  } finally {
    database.close()
  }
})

test('uses WAL mode and repeated initialization preserves existing data', async () => {
  await withTemporaryDatabase((dbPath) => {
    const first = openDatabase(dbPath)
    first.raw.exec('CREATE TABLE preserved (value TEXT NOT NULL)')
    first.raw.prepare('INSERT INTO preserved (value) VALUES (?)').run('keep-me')
    first.close()

    const reopened = openDatabase(dbPath)
    try {
      assert.equal(reopened.raw.prepare('PRAGMA journal_mode').get().journal_mode, 'wal')
      assert.deepEqual(
        { ...reopened.raw.prepare('SELECT value FROM preserved').get() },
        { value: 'keep-me' },
      )
      assert.equal(
        reopened.raw.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get().count,
        16,
      )
      assert.equal(reopened.raw.prepare('PRAGMA foreign_keys').get().foreign_keys, 1)
    } finally {
      reopened.close()
    }
  })
})

test('refuses a database from a newer schema version without replacing it', async () => {
  await withTemporaryDatabase((dbPath) => {
    const database = openDatabase(dbPath)
    database.raw
      .prepare('INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)')
      .run('user-1', 'Alice', new Date().toISOString())
    database.raw
      .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
      .run(99, 'future_schema', new Date().toISOString())
    database.close()

    assert.throws(() => openDatabase(dbPath), /newer than supported version/)

    const raw = new DatabaseSync(dbPath)
    try {
      assert.equal(raw.prepare('SELECT username FROM users WHERE id = ?').get('user-1').username, 'Alice')
      assert.equal(raw.prepare('SELECT name FROM schema_migrations WHERE version = 99').get().name, 'future_schema')
    } finally {
      raw.close()
    }
  })
})

test('backfills trainer numbers for existing users in join order', () => {
  const raw = new DatabaseSync(':memory:')
  try {
    raw.exec('CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL, created_at TEXT NOT NULL)')
    const insert = raw.prepare('INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)')
    insert.run('user-b', 'Bob', '2026-02-01T00:00:00.000Z')
    insert.run('user-a', 'Alice', '2026-01-01T00:00:00.000Z')
    insert.run('user-c', 'Carol', '2026-03-01T00:00:00.000Z')

    const migration = MIGRATIONS.find((entry) => entry.version === 14)
    raw.exec(migration.sql)

    assert.deepEqual(
      raw
        .prepare('SELECT id, trainer_no FROM users ORDER BY trainer_no')
        .all()
        .map((row) => ({ ...row })),
      [
        { id: 'user-a', trainer_no: 1 },
        { id: 'user-b', trainer_no: 2 },
        { id: 'user-c', trainer_no: 3 },
      ],
    )
  } finally {
    raw.close()
  }
})

test('creates an online backup that can be reopened without data loss', async () => {
  await withTemporaryDatabase(async (dbPath) => {
    const database = openDatabase(dbPath)
    database.raw
      .prepare('INSERT INTO users (id, username, coins, created_at) VALUES (?, ?, ?, ?)')
      .run('user-1', 'Alice', 250, new Date().toISOString())
    const backupPath = path.join(path.dirname(dbPath), 'backup.db')
    const result = await database.backupTo(backupPath)
    assert.equal(result.path, backupPath)
    database.close()

    const backup = openDatabase(backupPath)
    try {
      assert.deepEqual(
        { ...backup.raw.prepare('SELECT username, coins FROM users WHERE id = ?').get('user-1') },
        { username: 'Alice', coins: 250 },
      )
    } finally {
      backup.close()
    }
  })
})

test('rolls back a failed transaction without changing persisted rows', () => {
  const database = openDatabase()
  try {
    assert.throws(
      () => database.transaction(() => {
        database.raw
          .prepare('INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)')
          .run('user-1', 'Alice', new Date().toISOString())
        throw new Error('force rollback')
      }),
      /force rollback/,
    )
    assert.equal(database.raw.prepare('SELECT COUNT(*) AS count FROM users').get().count, 0)
  } finally {
    database.close()
  }
})
