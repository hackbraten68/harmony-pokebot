import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { openDatabase } from '../src/db.mjs'
import { createPlayerStore } from '../src/player-store.mjs'

async function withStore(run, dbPath = ':memory:') {
  const database = openDatabase(dbPath)
  const store = createPlayerStore(database)
  try {
    await run({ database, store })
  } finally {
    database.close()
  }
}

async function withTemporaryDatabase(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-bot-player-'))
  const dbPath = path.join(directory, 'game.db')
  try {
    await run(dbPath)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('registers a player once with the starting wallet and Poké Balls', async () => {
  await withStore(({ store, database }) => {
    const first = store.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.equal(first.created, true)
    assert.deepEqual(first.player, {
      id: 'user-1',
      username: 'alice',
      coins: 200,
      inventory: { pokeball: 10 },
    })

    const second = store.registerPlayer({
      id: 'user-1',
      username: 'alice-updated',
      displayName: 'Alice the Great',
    })
    assert.equal(second.created, false)
    assert.equal(second.player.username, 'alice-updated')
    assert.equal(second.player.coins, 200)
    assert.equal(second.player.inventory.pokeball, 10)
    assert.equal(
      database.raw.prepare('SELECT display_name FROM users WHERE id = ?').get('user-1').display_name,
      'Alice the Great',
    )
  })
})

test('rejects invalid registration data', async () => {
  await withStore(({ store }) => {
    assert.throws(() => store.registerPlayer({ id: '', username: 'alice' }), /user ID/)
    assert.throws(() => store.registerPlayer({ id: 'user-1', username: ' ' }), /username/)
  })
})

test('adds and removes inventory items without allowing negative balances', async () => {
  await withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.equal(store.getItemCount('user-1', 'pokeball'), 10)
    assert.equal(store.hasItem('user-1', 'pokeball', 10), true)
    assert.equal(store.hasItem('user-1', 'pokeball', 11), false)

    assert.equal(store.addItem('user-1', 'greatball', 4), 4)
    assert.deepEqual(store.removeItem('user-1', 'pokeball', 3), { removed: true, available: 7 })
    assert.deepEqual(store.removeItem('user-1', 'pokeball', 8), { removed: false, available: 7 })
    assert.equal(store.getItemCount('user-1', 'pokeball'), 7)
    assert.equal(store.getItemCount('user-1', 'greatball'), 4)
    assert.throws(() => store.addItem('user-1', 'pokeball', 0), /positive integer/)
    assert.throws(() => store.removeItem('user-1', 'pokeball', -1), /positive integer/)
  })
})

test('rolls back nested inventory mutations with their outer transaction', async () => {
  await withStore(({ database, store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.throws(
      () => database.transaction(() => {
        store.addItem('user-1', 'pokeball', 5)
        throw new Error('force rollback')
      }),
      /force rollback/,
    )
    assert.equal(store.getItemCount('user-1', 'pokeball'), 10)
  })
})

test('returns balance and collection statistics for an enrolled player', async () => {
  await withStore(({ database, store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    database.raw
      .prepare(`INSERT INTO pokemon_instances
        (id, owner_id, original_owner_id, species_id, shiny, ball, caught_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('pk-1', 'user-1', 'user-1', 25, 1, 'pokeball', new Date().toISOString())
    database.raw
      .prepare('INSERT INTO dex (user_id, species_id, caught, shiny, first_at) VALUES (?, ?, ?, ?, ?)')
      .run('user-1', 25, 1, 1, new Date().toISOString())

    const { createdAt, ...stats } = store.getStats('user-1')
    assert.ok(Number.isFinite(Date.parse(createdAt)))
    assert.deepEqual(stats, {
      id: 'user-1',
      username: 'alice',
      coins: 200,
      coinsEarned: 0,
      coinsSpent: 0,
      trainerNo: 1,
      pokeballs: 10,
      totalCaught: 1,
      totalOwned: 1,
      uniqueSpecies: 1,
      originalSpecies: 1,
      shinyCount: 1,
      tradesCompleted: 0,
      uniqueCollectorAt: null,
      catchStreak: 0,
      bestCatchStreak: 0,
      dailyStreak: 0,
      prestige: 0,
      title: null,
    })
    assert.equal(store.getStats('missing-user'), null)
  })
})

test('resets the active streak of every player who threw at a fled spawn', () => {
  withStore(({ database, store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    store.registerPlayer({ id: 'user-2', username: 'bob' })
    store.registerPlayer({ id: 'user-3', username: 'carol' })
    database.raw.prepare('UPDATE users SET catch_streak = 4, best_catch_streak = 4 WHERE id IN (?, ?)')
      .run('user-1', 'user-2')
    database.raw.prepare('UPDATE users SET catch_streak = 7, best_catch_streak = 7 WHERE id = ?')
      .run('user-3')

    const insertSpawn = database.raw.prepare(`INSERT INTO spawns
      (id, channel_id, species_id, rarity, shiny, spawned_at, expires_at, status)
      VALUES (?, ?, 1, 'common', 0, ?, ?, 'active')`)
    const spawnedAt = new Date().toISOString()
    const expiresAt = new Date(Date.now() + 60_000).toISOString()
    insertSpawn.run('spawn-1', 'channel-1', spawnedAt, expiresAt)
    insertSpawn.run('spawn-2', 'channel-2', spawnedAt, expiresAt)
    const at = new Date().toISOString()
    const insertThrow = database.raw.prepare(`INSERT INTO throws
      (event_id, spawn_id, user_id, ball, chance, rolled, caught, at)
      VALUES (?, ?, ?, 'pokeball', 0.5, 0.9, 0, ?)`)
    for (const user of ['user-1', 'user-2']) {
      for (let n = 0; n < 3; n += 1) insertThrow.run(`e-${user}-${n}`, 'spawn-1', user, at)
    }
    insertThrow.run('e3', 'spawn-2', 'user-2', at)

    assert.deepEqual(store.resetStreaksForSpawn('spawn-1', { maxThrows: 3 }), { players: 2, reset: 2 })
    assert.equal(store.getStats('user-1').catchStreak, 0)
    assert.equal(store.getStats('user-1').bestCatchStreak, 4)
    assert.equal(store.getStats('user-2').catchStreak, 0)
    assert.equal(store.getStats('user-3').catchStreak, 7, 'non-participants keep their streak')
  })
})

test('a catch after the last throw does not protect the streak from a fleeing spawn', () => {
  withStore(({ database, store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    store.registerPlayer({ id: 'user-2', username: 'bob' })
    database.raw.prepare('UPDATE users SET catch_streak = 5, best_catch_streak = 5').run()

    const insertSpawn = database.raw.prepare(`INSERT INTO spawns
      (id, channel_id, species_id, rarity, shiny, spawned_at, expires_at, status)
      VALUES (?, ?, 1, 'common', 0, ?, ?, 'active')`)
    insertSpawn.run('spawn-1', 'channel-1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:05:00.000Z')
    const insertThrow = database.raw.prepare(`INSERT INTO throws
      (event_id, spawn_id, user_id, ball, chance, rolled, caught, at)
      VALUES (?, 'spawn-1', ?, 'pokeball', 0.5, 0.9, 0, ?)`)
    for (let n = 0; n < 3; n += 1) {
      insertThrow.run(`e1-${n}`, 'user-1', '2026-01-01T00:00:30.000Z')
      insertThrow.run(`e2-${n}`, 'user-2', '2026-01-01T00:00:30.000Z')
    }
    database.raw.prepare(`INSERT INTO pokemon_instances
      (id, owner_id, original_owner_id, species_id, shiny, spawn_id, ball, caught_at)
      VALUES ('instance-1', 'user-1', 'user-1', 25, 0, NULL, 'pokeball', ?)`)
      .run('2026-01-01T00:01:00.000Z')

    assert.deepEqual(store.resetStreaksForSpawn('spawn-1', { maxThrows: 3 }), { players: 2, reset: 2 })
    assert.equal(store.getStats('user-1').catchStreak, 0, 'the later catch does not protect the streak')
    assert.equal(store.getStats('user-2').catchStreak, 0)
  })
})

test('stopping before the last throw keeps the streak when the spawn flees', () => {
  withStore(({ database, store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    database.raw.prepare('UPDATE users SET catch_streak = 6, best_catch_streak = 6').run()
    database.raw.prepare(`INSERT INTO spawns
      (id, channel_id, species_id, rarity, shiny, spawned_at, expires_at, status)
      VALUES ('spawn-1', 'channel-1', 1, 'common', 0, ?, ?, 'active')`)
      .run('2026-01-01T00:00:00.000Z', '2026-01-01T00:05:00.000Z')
    const insertThrow = database.raw.prepare(`INSERT INTO throws
      (event_id, spawn_id, user_id, ball, chance, rolled, caught, at)
      VALUES (?, 'spawn-1', 'user-1', 'pokeball', 0.5, 0.9, 0, ?)`)
    insertThrow.run('e1', '2026-01-01T00:00:10.000Z')
    insertThrow.run('e2', '2026-01-01T00:00:20.000Z')

    assert.deepEqual(store.resetStreaksForSpawn('spawn-1', { maxThrows: 3 }), { players: 1, reset: 0 })
    assert.equal(store.getStats('user-1').catchStreak, 6)
    assert.throws(() => store.resetStreaksForSpawn('spawn-1', { maxThrows: 0 }), /maxThrows/)
  })
})

test('purchases items atomically and idempotently without a negative balance', async () => {
  await withStore(({ database, store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })

    const first = store.purchaseItems({
      userId: 'user-1', item: 'greatball', quantity: 2, unitPrice: 75, eventId: 'event-1',
    })
    assert.deepEqual(first, { purchased: true, cost: 150, coins: 50, inventory: 2 })
    assert.equal(store.getBalance('user-1').coins, 50)

    const duplicate = store.purchaseItems({
      userId: 'user-1', item: 'greatball', quantity: 2, unitPrice: 75, eventId: 'event-1',
    })
    assert.equal(duplicate.purchased, false)
    assert.equal(duplicate.duplicate, true)
    assert.equal(store.getBalance('user-1').coins, 50)
    assert.equal(store.getItemCount('user-1', 'greatball'), 2)

    const tooExpensive = store.purchaseItems({
      userId: 'user-1', item: 'ultraball', quantity: 1, unitPrice: 200, eventId: 'event-2',
    })
    assert.equal(tooExpensive.purchased, false)
    assert.equal(tooExpensive.insufficientCoins, true)
    assert.equal(store.getBalance('user-1').coins, 50)
    assert.equal(store.getItemCount('user-1', 'ultraball'), 0)
    assert.equal(
      database.raw.prepare("SELECT COUNT(*) AS count FROM transactions WHERE reason = 'purchase'").get().count,
      1,
    )

    assert.throws(
      () => store.purchaseItems({ userId: 'user-1', item: 'pokeball', quantity: 1, unitPrice: 25 }),
      /event ID/,
    )
  })
})

test('claims the daily reward once per UTC day and idempotently', () => {
  const database = openDatabase()
  let clock = new Date('2026-12-19T12:00:00.000Z')
  try {
    const store = createPlayerStore(database, { now: () => clock })
    store.registerPlayer({ id: 'user-1', username: 'alice' })

    const first = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'daily-1' })
    assert.equal(first.claimed, true)
    assert.equal(first.reward, 100)
    assert.equal(first.streak, 1)
    assert.equal(first.coins, 300)

    const duplicate = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'daily-1' })
    assert.equal(duplicate.claimed, false)
    assert.equal(duplicate.duplicate, true)

    const tooSoon = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'daily-2' })
    assert.equal(tooSoon.claimed, false)
    assert.equal(tooSoon.waitMs, 12 * 3_600_000, 'waits until the next UTC midnight')
    assert.equal(store.getBalance('user-1').coins, 300)

    clock = new Date('2026-12-20T12:00:01.000Z')
    const next = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'daily-3' })
    assert.equal(next.claimed, true)
    assert.equal(next.streak, 2)
    assert.equal(next.reward, 110, 'the daily reward grows with the streak')
    assert.equal(store.getBalance('user-1').coins, 410)
  } finally {
    database.close()
  }
})

test('pays streak milestones, resets after a missed day and prestiges at day 30', () => {
  const database = openDatabase()
  let clock = new Date('2026-12-19T12:00:00.000Z')
  const rewards = [{ day: 2, coins: 50, items: { greatball: 1 } }]
  try {
    const store = createPlayerStore(database, { now: () => clock })
    store.registerPlayer({ id: 'user-1', username: 'alice' })

    store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'd1', streakRewards: rewards })
    clock = new Date('2026-12-20T12:00:00.000Z')
    const second = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'd2', streakRewards: rewards })
    assert.equal(second.streak, 2)
    assert.equal(second.milestoneDay, 2)
    assert.deepEqual(second.items, { greatball: 1 })
    assert.equal(store.getItemCount('user-1', 'greatball'), 1)

    // Skipping a day restarts the streak.
    clock = new Date('2026-12-22T12:00:00.000Z')
    const afterGap = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'd3', streakRewards: rewards })
    assert.equal(afterGap.streak, 1)

    // Reaching the maximum pays the final milestone and raises prestige.
    database.raw.prepare('UPDATE users SET daily_streak = 29, daily_day = ? WHERE id = ?')
      .run('2026-12-22', 'user-1')
    clock = new Date('2026-12-23T12:00:00.000Z')
    const prestige = store.claimDaily({
      userId: 'user-1',
      reward: 100,
      eventId: 'd4',
      maxStreak: 30,
      prestigeTitles: ['Streak Geek', 'Streak Expert'],
      streakRewards: [{ day: 30, coins: 1000, items: { masterball: 1 } }],
    })
    assert.equal(prestige.streak, 30)
    assert.equal(prestige.reset, true)
    assert.equal(prestige.prestige, 1)
    assert.equal(prestige.title, 'Streak Geek')
    assert.deepEqual(prestige.items, { masterball: 1 })
    assert.equal(store.getItemCount('user-1', 'masterball'), 1)
    assert.equal(store.getStats('user-1').dailyStreak, 0, 'the next run starts at 1 tomorrow')

    // Prestige doubles the next claim.
    clock = new Date('2026-12-24T12:00:00.000Z')
    const doubled = store.claimDaily({ userId: 'user-1', reward: 100, eventId: 'd5' })
    assert.equal(doubled.multiplier, 2)
    assert.equal(doubled.reward, 200)
  } finally {
    database.close()
  }
})

test('awards chat coins with cooldown, UTC daily cap and idempotency', () => {
  const database = openDatabase()
  let clock = new Date('2026-12-19T08:00:00.000Z')
  try {
    const store = createPlayerStore(database, { now: () => clock })
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const award = (eventId, at) => {
      clock = new Date(at)
      return store.awardChatCoins({
        userId: 'user-1', eventId, reward: 5, cooldownMs: 60_000, dailyCap: 15,
      })
    }

    assert.equal(award('chat:1', '2026-12-19T08:00:00.000Z').awarded, true)
    assert.equal(award('chat:2', '2026-12-19T08:00:30.000Z').cooldown, true)
    assert.equal(award('chat:1', '2026-12-19T08:01:30.000Z').duplicate, true)
    assert.equal(award('chat:3', '2026-12-19T08:02:00.000Z').awarded, true)
    assert.equal(award('chat:4', '2026-12-19T08:04:00.000Z').awarded, true)
    const capped = award('chat:5', '2026-12-19T08:06:00.000Z')
    assert.equal(capped.capped, true)
    assert.equal(store.getBalance('user-1').coins, 215)

    // The cap resets on the next UTC day.
    assert.equal(award('chat:6', '2026-12-20T00:00:00.000Z').awarded, true)
    assert.equal(store.getBalance('user-1').coins, 220)
  } finally {
    database.close()
  }
})

test('persists registration and inventory after reopening the database', async () => {
  await withTemporaryDatabase(async (dbPath) => {
    await withStore(({ store }) => {
      store.registerPlayer({ id: 'user-1', username: 'alice' })
      store.addItem('user-1', 'ultraball', 2)
    }, dbPath)

    await withStore(({ store }) => {
      assert.deepEqual(store.getBalance('user-1'), {
        id: 'user-1',
        username: 'alice',
        coins: 200,
        inventory: { pokeball: 10, ultraball: 2 },
      })
    }, dbPath)
  })
})
