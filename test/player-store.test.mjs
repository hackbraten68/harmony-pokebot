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
  await withStore(({ store }) => {
    const first = store.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.equal(first.created, true)
    assert.deepEqual(first.player, {
      id: 'user-1',
      username: 'alice',
      coins: 200,
      inventory: { pokeball: 10 },
    })

    const second = store.registerPlayer({ id: 'user-1', username: 'alice-updated' })
    assert.equal(second.created, false)
    assert.equal(second.player.username, 'alice-updated')
    assert.equal(second.player.coins, 200)
    assert.equal(second.player.inventory.pokeball, 10)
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

    assert.deepEqual(store.getStats('user-1'), {
      id: 'user-1',
      username: 'alice',
      coins: 200,
      pokeballs: 10,
      totalCaught: 1,
      uniqueSpecies: 1,
      shinyCount: 1,
    })
    assert.equal(store.getStats('missing-user'), null)
  })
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
