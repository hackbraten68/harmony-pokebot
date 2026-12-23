import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createGameConfig } from '../src/config.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { createSpawnStore } from '../src/spawn-store.mjs'
import { createCatchService, formatCatchResult, rollCatchDrop } from '../src/catch-service.mjs'

const START = Date.parse('2026-01-01T00:00:00.000Z')

function setup({
  now = () => new Date(START),
  random = () => 0,
  shiny = false,
  onCaught = null,
  env = { CATCH_DROP_CHANCE: '0' },
} = {}) {
  const database = openDatabase()
  const config = { game: createGameConfig(env) }
  const playerStore = createPlayerStore(database, { now })
  playerStore.registerPlayer({ id: 'user-1', username: 'sam' })
  playerStore.registerPlayer({ id: 'user-2', username: 'alex' })

  const spawnStore = createSpawnStore(database)
  const spawnedAt = now()
  spawnStore.createSpawn({
    id: 'spawn-1',
    channelId: 'channel-1',
    speciesId: 25,
    rarity: 'common',
    shiny,
    spawnedAt,
    expiresAt: new Date(spawnedAt.getTime() + 120_000),
  }, 10)

  const service = createCatchService({ database, config, playerStore, now, random, onCaught })
  return { database, config, playerStore, spawnStore, service }
}

function count(database, sql, ...params) {
  return database.raw.prepare(sql).get(...params).count
}

test('refuses players who have not registered', () => {
  const { database, service } = setup()
  try {
    assert.equal(service.attemptCatch({ userId: 'stranger', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' }).status, 'not_registered')
    assert.equal(count(database, 'SELECT COUNT(*) AS count FROM throws'), 0)
  } finally {
    database.close()
  }
})

test('reports no spawn and expires an overdue one', () => {
  const { database, config, playerStore, spawnStore, service } = setup()
  try {
    assert.equal(service.attemptCatch({ userId: 'user-1', channelId: 'channel-2', ballInput: 'pokeball', eventId: 'm1' }).status, 'no_spawn')
    assert.equal(service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'nonsense', eventId: 'm2' }).status, 'unknown_ball')

    const late = createCatchService({
      database,
      config,
      playerStore,
      now: () => new Date(START + 120_000),
    })
    assert.equal(late.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm3' }).status, 'no_spawn')
    assert.deepEqual(spawnStore.getActiveSpawns(), [])
  } finally {
    database.close()
  }
})

test('consumes a ball and records a miss without ending the spawn', () => {
  const { database, playerStore, spawnStore, service } = setup({ random: () => 0.7 })
  try {
    const result = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    assert.equal(result.status, 'miss')
    assert.equal(result.throwNumber, 1)
    assert.equal(result.maxThrows, 3)
    assert.equal(playerStore.getItemCount('user-1', 'pokeball'), 9)
    assert.equal(spawnStore.getActiveSpawns().length, 1)
    assert.equal(count(database, 'SELECT COUNT(*) AS count FROM throws'), 1)
  } finally {
    database.close()
  }
})

test('the Master Ball always catches, even against the worst roll', () => {
  const { database, playerStore, service } = setup({ random: () => 0.999999 })
  try {
    playerStore.addItem('user-1', 'masterball', 1)
    const result = service.attemptCatch({
      userId: 'user-1',
      channelId: 'channel-1',
      ballInput: 'masterball',
      eventId: 'm1',
    })
    assert.equal(result.status, 'caught')
    assert.equal(playerStore.getItemCount('user-1', 'masterball'), 0)
  } finally {
    database.close()
  }
})


test('catches atomically: instance, dex, coins, transaction and closed spawn', () => {
  const { database, playerStore, spawnStore, service } = setup({ random: () => 0.5 })
  try {
    const result = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    assert.equal(result.status, 'caught')
    assert.equal(result.firstCatch, true)
    assert.equal(result.dexCount, 1)
    assert.equal(result.reward, 150, 'first catch pays 3x the 50 common coins')

    const balance = playerStore.getBalance('user-1')
    assert.equal(balance.coins, 350)
    assert.equal(balance.inventory.pokeball, 9)

    const instance = database.raw.prepare('SELECT * FROM pokemon_instances').get()
    assert.equal(instance.species_id, 25)
    assert.equal(instance.owner_id, 'user-1')
    assert.equal(instance.spawn_id, 'spawn-1')

    const dex = database.raw.prepare('SELECT * FROM dex WHERE user_id = ?').get('user-1')
    assert.equal(dex.species_id, 25)
    assert.equal(dex.caught, 1)
    assert.equal(dex.first_instance_id, instance.id)

    assert.equal(count(database, 'SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?', 'user-1'), 1)
    assert.deepEqual(spawnStore.getActiveSpawns(), [])
    assert.equal(database.raw.prepare('SELECT status FROM spawns WHERE id = ?').get('spawn-1').status, 'caught')
  } finally {
    database.close()
  }
})

test('drops an item after a successful catch and adds it to the inventory', () => {
  const rolls = [0, 0, 0]
  const { database, playerStore, service } = setup({
    random: () => rolls.shift() ?? 0.99,
    env: { CATCH_DROP_CHANCE: '1' },
  })
  try {
    const result = service.attemptCatch({
      userId: 'user-1',
      channelId: 'channel-1',
      ballInput: 'pokeball',
      eventId: 'm1',
    })
    assert.equal(result.status, 'caught')
    assert.deepEqual(result.drop, { item: 'pokeball', name: 'Poké Ball', quantity: 1 })
    assert.equal(playerStore.getItemCount('user-1', 'pokeball'), 10)
    assert.match(formatCatchResult(result), /Found: Poké Ball/)
  } finally {
    database.close()
  }
})

test('rollCatchDrop respects the chance and picks entries by weight', () => {
  const drops = createGameConfig({}).catchDrops
  assert.equal(rollCatchDrop({ ...drops, chance: 0 }, () => 0), null)
  const sequence = [0, 0.9999]
  assert.equal(rollCatchDrop({ ...drops, chance: 1 }, () => sequence.shift()).item, 'legendary-lure')
})

test('never rolls a drop on a missed throw', () => {
  let calls = 0
  const { database, service } = setup({
    random: () => {
      calls += 1
      return 0.999
    },
    env: { CATCH_DROP_CHANCE: '1' },
  })
  try {
    const result = service.attemptCatch({
      userId: 'user-1',
      channelId: 'channel-1',
      ballInput: 'pokeball',
      eventId: 'm1',
    })
    assert.equal(result.status, 'miss')
    assert.equal(calls, 1, 'only the catch roll ran, no drop roll')
  } finally {
    database.close()
  }
})

test('pays the normal reward for a duplicate species and keeps shiny flags', () => {
  const { database, playerStore, spawnStore, service } = setup({ random: () => 0.5, shiny: true })
  try {
    const first = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    assert.equal(first.shiny, true)
    assert.equal(first.reward, 150)

    const spawnedAt = new Date(START)
    spawnStore.createSpawn({
      id: 'spawn-2',
      channelId: 'channel-1',
      speciesId: 25,
      rarity: 'common',
      shiny: false,
      spawnedAt,
      expiresAt: new Date(spawnedAt.getTime() + 120_000),
    }, 10)

    const second = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm2' })
    assert.equal(second.status, 'caught')
    assert.equal(second.firstCatch, false)
    assert.equal(second.reward, 50)
    assert.equal(second.catchStreak, 2)
    assert.equal(second.streakBonus, 2)
    assert.deepEqual(second.streakItems, { pokeball: 1 })
    assert.equal(playerStore.getBalance('user-1').coins, 402)

    const shinyInstance = database.raw.prepare('SELECT shiny FROM pokemon_instances WHERE owner_id = ?').get('user-1')
    assert.equal(shinyInstance.shiny, 1)
  } finally {
    database.close()
  }
})

test('enforces the per-player throw limit and the cooldown', () => {
  let current = START
  const { database, service } = setup({ now: () => new Date(current), random: () => 0.99 })
  try {
    for (let index = 0; index < 3; index += 1) {
      const result = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: `m${index}` })
      assert.equal(result.status, 'miss')
      current += 3_000
    }
    const limited = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm4' })
    assert.equal(limited.status, 'limit')
    assert.equal(limited.maxThrows, 3)

    current = START
    const first = service.attemptCatch({ userId: 'user-2', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm5' })
    assert.equal(first.status, 'miss')
    const cooling = service.attemptCatch({ userId: 'user-2', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm6' })
    assert.equal(cooling.status, 'cooldown')
    assert.equal(cooling.waitMs, 3_000)
  } finally {
    database.close()
  }
})

test('the third miss breaks the catch streak no matter what happens to the spawn', () => {
  let current = START
  const { database, playerStore, spawnStore, service } = setup({ now: () => new Date(current), random: () => 0.99 })
  try {
    database.raw.prepare('UPDATE users SET catch_streak = 58, best_catch_streak = 58 WHERE id = ?').run('user-1')

    const first = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    current += 3_000
    const second = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm2' })
    current += 3_000
    const third = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm3' })

    assert.equal(first.streakBroken, false)
    assert.equal(second.streakBroken, false)
    assert.equal(third.streakBroken, true)
    assert.match(formatCatchResult(third), /Catch streak lost/)
    assert.equal(playerStore.getStats('user-1').catchStreak, 0)
    assert.equal(playerStore.getStats('user-1').bestCatchStreak, 58)
    assert.equal(spawnStore.getActiveSpawns().length, 1, 'the spawn itself is unaffected')
  } finally {
    database.close()
  }
})

test('reports a missing ball without recording a throw', () => {
  const { database, playerStore, service } = setup()
  try {
    for (let index = 0; index < 10; index += 1) {
      playerStore.removeItem('user-1', 'pokeball', 1)
    }
    const result = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    assert.equal(result.status, 'no_ball')
    assert.equal(count(database, 'SELECT COUNT(*) AS count FROM throws'), 0)
  } finally {
    database.close()
  }
})

test('is idempotent for a redelivered event ID', () => {
  const { database, playerStore, service } = setup({ random: () => 0.5 })
  try {
    assert.equal(service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' }).status, 'caught')
    assert.equal(service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' }).status, 'duplicate')
    assert.equal(playerStore.getBalance('user-1').coins, 350)
    assert.equal(count(database, 'SELECT COUNT(*) AS count FROM pokemon_instances'), 1)
    assert.equal(count(database, 'SELECT COUNT(*) AS count FROM transactions'), 1)
  } finally {
    database.close()
  }
})

test('notifies onCaught with the spawn message and player after the catch', () => {
  const notifications = []
  const { database, spawnStore, service } = setup({
    random: () => 0.5,
    onCaught: (info) => notifications.push(info),
  })
  try {
    spawnStore.setMessageId('spawn-1', 'message-1')
    const result = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    assert.equal(result.status, 'caught')
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].messageId, 'message-1')
    assert.equal(notifications[0].username, 'sam')
    assert.equal(notifications[0].displayName, 'sam')
    assert.equal(notifications[0].ball.name, 'Poké Ball')
    assert.equal(notifications[0].species.name, 'pikachu')
  } finally {
    database.close()
  }
})

test('formats public catch results', () => {
  assert.match(formatCatchResult({
    status: 'caught',
    species: { name: 'pikachu' },
    shiny: false,
    ball: { name: 'Poké Ball' },
    reward: 150,
    firstCatch: true,
  }), /pikachu.*Poké Ball.*\+150 coins.*new Pokédex/)
  assert.match(formatCatchResult({ status: 'miss', species: { name: 'pikachu' }, throwNumber: 1, maxThrows: 3 }), /Throws left: 2/)
  assert.equal(formatCatchResult({ status: 'duplicate' }), null)
})

test('awards each Pokédex milestone once inside the catch transaction', () => {
  const database = openDatabase()
  try {
    const now = () => new Date(START)
    const config = {
      game: {
        ...createGameConfig({}),
        milestones: [{ count: 2, coins: 500, items: { greatball: 1 } }],
      },
    }
    const playerStore = createPlayerStore(database, { now })
    playerStore.registerPlayer({ id: 'user-1', username: 'sam' })
    database.raw
      .prepare('INSERT INTO dex (user_id, species_id, caught, shiny, first_at) VALUES (?, ?, 1, 0, ?)')
      .run('user-1', 1, new Date(START).toISOString())
    const spawnStore = createSpawnStore(database)
    const spawn = (id = 'spawn-1') => spawnStore.createSpawn({
      id,
      channelId: 'channel-1',
      speciesId: 25,
      rarity: 'common',
      shiny: false,
      spawnedAt: now(),
      expiresAt: new Date(START + 120_000),
    }, 10)
    spawn()
    const service = createCatchService({ database, config, playerStore, now, random: () => 0.5 })

    const result = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm1' })
    assert.equal(result.status, 'caught')
    assert.equal(result.dexCount, 2)
    assert.deepEqual(result.milestones, [{ count: 2, coins: 500, items: { greatball: 1 } }])
    assert.equal(playerStore.getBalance('user-1').coins, 850)
    assert.equal(playerStore.getItemCount('user-1', 'greatball'), 1)
    assert.match(formatCatchResult(result), /Milestone 2 species! \+500 coins, 1× greatball/)

    spawn('spawn-2')
    const second = service.attemptCatch({ userId: 'user-1', channelId: 'channel-1', ballInput: 'pokeball', eventId: 'm2' })
    assert.deepEqual(second.milestones, [])
    assert.equal(second.streakBonus, 2)
    assert.equal(playerStore.getBalance('user-1').coins, 902)
  } finally {
    database.close()
  }
})

test('pays a Master Ball at a 100 catch streak', () => {
  const { database, service } = setup({ random: () => 0 })
  try {
    database.raw.prepare('UPDATE users SET catch_streak = 99 WHERE id = ?').run('user-1')
    const result = service.attemptCatch({
      userId: 'user-1',
      channelId: 'channel-1',
      ballInput: 'pokeball',
      eventId: 'm1',
    })
    assert.equal(result.status, 'caught')
    assert.equal(result.catchStreak, 100)
    assert.equal(result.streakItems.masterball, 1)
    assert.equal(
      count(database, "SELECT count FROM inventory WHERE user_id = 'user-1' AND item = 'masterball'"),
      1,
    )
  } finally {
    database.close()
  }
})
