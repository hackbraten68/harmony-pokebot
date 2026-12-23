import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { openDatabase } from '../src/db.mjs'
import { createSpawnStore } from '../src/spawn-store.mjs'

function withStore(run) {
  const database = openDatabase()
  const store = createSpawnStore(database)
  try {
    run({ database, store })
  } finally {
    database.close()
  }
}

test('adds a versioned channel activity table without changing catalog data', () => {
  withStore(({ database }) => {
    const migration = database.raw
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => ({ ...row }))
    assert.deepEqual(migration.map((row) => row.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17])
    assert.ok(migration[1].name.includes('channel_activity'))
    assert.ok(
      database.raw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'channel_activity'")
        .get(),
    )
  })
})

test('tracks only recent activity and restricts configured channels', () => {
  withStore(({ store }) => {
    const now = new Date('2026-01-01T00:40:00.000Z')
    store.recordActivity('channel-a', new Date('2026-01-01T00:20:00.000Z'))
    store.recordActivity('channel-b', new Date('2026-01-01T00:05:00.000Z'))
    store.recordActivity('channel-a', new Date('2026-01-01T00:30:00.000Z'))

    assert.deepEqual(store.listEligibleChannels({
      since: new Date('2026-01-01T00:10:00.000Z'),
      allowedChannels: [],
    }), ['channel-a'])
    assert.deepEqual(store.listEligibleChannels({
      since: new Date('2026-01-01T00:00:00.000Z'),
      allowedChannels: ['channel-b'],
    }), ['channel-b'])
    assert.deepEqual(store.listEligibleChannels({
      since: now,
      allowedChannels: [],
    }), [])
  })
})

test('creates only one active spawn per channel and persists its selection', () => {
  withStore(({ store }) => {
    const first = store.createSpawn({
      id: 'spawn-1',
      channelId: 'channel-a',
      speciesId: 25,
      rarity: 'common',
      shiny: true,
      spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T00:02:00.000Z'),
    }, 10)
    const second = store.createSpawn({
      id: 'spawn-2',
      channelId: 'channel-a',
      speciesId: 1,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:01.000Z'),
      expiresAt: new Date('2026-01-01T00:02:01.000Z'),
    }, 10)

    assert.equal(first.created, true)
    assert.equal(first.spawn.shiny, 1)
    assert.equal(first.spawn.status, 'active')
    assert.equal(second.created, false)
    assert.equal(store.getActiveSpawns().length, 1)
    assert.deepEqual(store.getRecentSpeciesIds(10), [25])

    store.createSpawn({
      id: 'spawn-3',
      channelId: 'channel-b',
      speciesId: 1,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:02.000Z'),
      expiresAt: new Date('2026-01-01T00:02:02.000Z'),
    }, 10)
    assert.deepEqual(store.getRecentSpeciesIds(10), [1, 25])
  })
})

test('persists the anti-repeat history across database reopen', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-bot-spawn-store-'))
  const dbPath = path.join(directory, 'game.db')
  let database = openDatabase(dbPath)
  try {
    const store = createSpawnStore(database)
    store.createSpawn({
      id: 'spawn-1',
      channelId: 'channel-a',
      speciesId: 25,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T00:02:00.000Z'),
    }, 10)
    database.close()
    database = null

    database = openDatabase(dbPath)
    assert.deepEqual(createSpawnStore(database).getRecentSpeciesIds(10), [25])
  } finally {
    database?.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('enforces one active game zone spawn and persists the rotation cursor', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-bot-gamezone-store-'))
  const dbPath = path.join(directory, 'game.db')
  const base = {
    speciesId: 1,
    rarity: 'common',
    shiny: false,
    spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2026-01-01T00:02:00.000Z'),
  }
  let database = openDatabase(dbPath)
  try {
    const store = createSpawnStore(database)
    const first = store.createSpawn(
      { ...base, id: 'gz-1', channelId: 'game-a', mode: 'gamezone' },
      10,
      { roundRobinNext: 'game-b' },
    )
    assert.equal(first.created, true)
    assert.equal(store.getGameZoneCursor(), 'game-b')

    const blocked = store.createSpawn(
      { ...base, id: 'gz-2', channelId: 'game-b', mode: 'gamezone' },
      10,
      { roundRobinNext: 'game-a' },
    )
    assert.equal(blocked.created, false)
    assert.equal(store.getActiveSpawnCount('gamezone'), 1)
    assert.equal(store.getGameZoneCursor(), 'game-b', 'a blocked spawn must not advance the cursor')

    // An ambient spawn in another channel is still allowed.
    const ambient = store.createSpawn({ ...base, id: 'amb-1', channelId: 'chat-a' }, 10)
    assert.equal(ambient.created, true)

    database.close()
    database = null
    database = openDatabase(dbPath)
    const reopened = createSpawnStore(database)

    // The cap is enforced from persisted rows, not from memory.
    const afterRestart = reopened.createSpawn(
      { ...base, id: 'gz-3', channelId: 'game-b', mode: 'gamezone' },
      10,
      { roundRobinNext: 'game-a' },
    )
    assert.equal(afterRestart.created, false)
    assert.equal(reopened.getGameZoneCursor(), 'game-b')

    reopened.expireSpawn('gz-1')
    const next = reopened.createSpawn(
      { ...base, id: 'gz-3', channelId: 'game-b', mode: 'gamezone' },
      10,
      { roundRobinNext: 'game-a' },
    )
    assert.equal(next.created, true)
    assert.equal(reopened.getGameZoneCursor(), 'game-a')
    assert.equal(reopened.getActiveSpawnCount('gamezone'), 1)
  } finally {
    database?.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('allows the configured number of concurrent game zone spawns', () => {
  withStore(({ store }) => {
    const base = {
      speciesId: 1,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T00:02:00.000Z'),
    }
    const first = store.createSpawn({ ...base, id: 'gz-1', channelId: 'game-a', mode: 'gamezone' }, 10, { maxActiveGameZoneSpawns: 2 })
    const second = store.createSpawn({ ...base, id: 'gz-2', channelId: 'game-b', mode: 'gamezone' }, 10, { maxActiveGameZoneSpawns: 2 })
    const third = store.createSpawn({ ...base, id: 'gz-3', channelId: 'game-c', mode: 'gamezone' }, 10, { maxActiveGameZoneSpawns: 2 })

    assert.equal(first.created, true)
    assert.equal(second.created, true)
    assert.equal(third.created, false)
    assert.equal(store.getActiveSpawnCount('gamezone'), 2)
  })
})

test('expires overdue and unannounced active spawns during recovery', () => {
  withStore(({ store }) => {
    const expiredAt = new Date('2026-01-01T00:02:00.000Z')
    store.createSpawn({
      id: 'overdue',
      channelId: 'channel-a',
      speciesId: 1,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T00:01:59.000Z'),
    }, 10)
    store.createSpawn({
      id: 'unannounced',
      channelId: 'channel-b',
      speciesId: 2,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T00:02:01.000Z'),
    }, 10)

    assert.equal(store.expireOverdueSpawns(expiredAt), 1)
    assert.equal(store.expireUndeliveredSpawns(), 1)
    assert.deepEqual(store.getActiveSpawns(), [])
  })
})

test('stores an announcement ID and can expire active spawns idempotently', () => {
  withStore(({ store }) => {
    store.createSpawn({
      id: 'spawn-1',
      channelId: 'channel-a',
      speciesId: 1,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T00:02:00.000Z'),
    }, 10)

    assert.equal(store.setMessageId('spawn-1', 'message-1'), true)
    assert.equal(store.getActiveSpawns()[0].message_id, 'message-1')
    assert.equal(store.expireSpawn('spawn-1'), true)
    assert.equal(store.expireSpawn('spawn-1'), false)
    assert.equal(store.getActiveSpawns().length, 0)
  })
})
