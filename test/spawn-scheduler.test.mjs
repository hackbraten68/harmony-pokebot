import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { openDatabase } from '../src/db.mjs'
import { createSpawnStore } from '../src/spawn-store.mjs'
import { createSpawnScheduler } from '../src/spawn-scheduler.mjs'

function createFakeClock(start = Date.parse('2026-01-01T00:00:00.000Z')) {
  let current = start
  let nextId = 0
  const timers = new Map()

  function setTimeoutFn(callback, delay) {
    const id = ++nextId
    timers.set(id, { callback, at: current + delay })
    return id
  }

  function clearTimeoutFn(id) {
    timers.delete(id)
  }

  async function advance(ms) {
    const end = current + ms
    while (true) {
      const next = [...timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
      if (!next) break
      const [id, timer] = next
      timers.delete(id)
      current = timer.at
      await timer.callback()
      await Promise.resolve()
    }
    current = end
  }

  return {
    now: () => new Date(current),
    setTimeoutFn,
    clearTimeoutFn,
    advance,
    timerCount: () => timers.size,
  }
}

async function withScheduler(run, options = {}) {
  const database = openDatabase()
  const store = createSpawnStore(database)
  const clock = createFakeClock()
  const sendCalls = []
  const editCalls = []
  let messageId = 0
  const api = {
    async sendMessage(...args) {
      sendCalls.push(args)
      if (options.sendMessage) return options.sendMessage(...args)
      return { id: `message-${++messageId}` }
    },
    async editMessage(...args) {
      editCalls.push(args)
      return { id: args[0] }
    },
    ...options.api,
  }
  const config = {
    prefix: '!',
    spawnChannels: [],
    game: {
      spawnMinMs: 1_000,
      spawnMaxMs: 1_000,
      spawnWindowMs: 120_000,
      activeChannelWindowMs: 30 * 60_000,
      antiRepeatHistory: 10,
      shinyOdds: 512,
      // Event GIFs are opt-in per test so content assertions stay simple.
      eventAnimations: { daily: null, shiny: null, legendary: null, exchange: null, egg: null },
    },
  }
  const mergedConfig = {
    ...config,
    ...options.config,
    game: { ...config.game, ...options.config?.game },
  }
  const catalog = [{
    id: 1,
    name: 'bulbasaur',
    rarity: 'common',
    artwork: { normal: null, shiny: null },
    artworkFallbacks: { normal: null, shiny: null },
  }]
  const schedulerOptions = {
    store,
    api,
    config: mergedConfig,
    catalog: options.catalog ?? catalog,
    random: options.random ?? (() => 0),
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    supportsCards: options.supportsCards ?? (() => false),
    effects: options.effects ?? null,
    encounters: options.encounters ?? null,
    hype: options.hype ?? null,
    onFled: options.onFled ?? null,
    log: { log: () => {}, warn: () => {}, error: () => {} },
  }
  const scheduler = createSpawnScheduler(schedulerOptions)
  try {
    await run({
      database,
      store,
      clock,
      api,
      scheduler,
      sendCalls,
      editCalls,
      config: schedulerOptions.config,
      createAnotherScheduler: () => createSpawnScheduler(schedulerOptions),
    })
  } finally {
    scheduler.stop()
    database.close()
  }
}

test('uses one setTimeout scheduler and does not catch up while every channel is idle', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    assert.equal(await scheduler.start(), true)
    assert.equal(await scheduler.start(), false)
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 0)

    store.recordActivity('channel-1', clock.now())
    await clock.advance(999)
    assert.equal(sendCalls.length, 0)
    await clock.advance(1)

    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0].length, 2, 'missing artwork should send a text-only announcement')
    const active = store.getActiveSpawns()[0]
    assert.equal(active.species_id, 1)
    assert.equal(active.shiny, 1)
    assert.equal(Date.parse(active.expires_at) - Date.parse(active.spawned_at), 120_000)
    assert.equal(active.status, 'active')
    assert.equal(active.message_id, 'message-1')
  })
})

test('announces shiny artwork through Harmony URL file parts', async () => {
  const catalog = [{
    id: 1,
    name: 'bulbasaur',
    rarity: 'common',
    artwork: {
      normal: 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/1.png',
      shiny: 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/shiny/1.png',
    },
    artworkFallbacks: { normal: null, shiny: null },
  }]
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    scheduler.start()
    await clock.advance(1_000)
    assert.match(sendCalls[0][1][0].text, /SHINY POKÉMON/)
    assert.deepEqual(sendCalls[0][1][1], {
      type: 'file',
      url: catalog[0].artwork.shiny,
      fileType: 'image',
      altText: 'Shiny artwork of bulbasaur',
    })
  }, { catalog })
})

test('announces a spawn as a native card when Harmony supports cards', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    scheduler.start()
    await clock.advance(1_000)

    assert.equal(sendCalls.length, 1)
    const [channelId, content] = sendCalls[0]
    assert.equal(channelId, 'channel-1')
    assert.ok(Array.isArray(content))
    assert.equal(content[0].type, 'card')
    assert.equal(content[0].title, '✨ A wild Shiny Bulbasaur appeared! ✨')
    assert.equal(content[0].media.emoji, '✨')
    assert.deepEqual(content[0].blocks[0], {
      kind: 'chips',
      title: 'Rare!',
      items: [{ text: '✨ SHINY POKÉMON', color: '#FFCB05' }],
    })
    assert.equal(content[0].blocks[1].kind, 'stats')
  }, { supportsCards: () => true })
})

test('shortens the next spawn once after a quiet period without a second timer', async () => {
  await withScheduler(async ({ clock, scheduler, sendCalls }) => {
    assert.equal(await scheduler.start(), true)
    await clock.advance(500)
    scheduler.noteActivity('channel-1', clock.now())
    assert.equal(clock.timerCount(), 1)

    await clock.advance(100)
    scheduler.noteActivity('channel-1', clock.now())
    assert.equal(clock.timerCount(), 1, 'further messages must not re-arm the quick timer')

    await clock.advance(899)
    assert.equal(sendCalls.length, 0)
    await clock.advance(1)
    assert.equal(sendCalls.length, 1)
  }, { config: { game: { spawnMinMs: 1_000_000, spawnMaxMs: 1_000_000, quickSpawnMinMs: 1_000, quickSpawnMaxMs: 1_000 } } })
})

test('keeps the regular interval when the quick first spawn is disabled', async () => {
  await withScheduler(async ({ clock, scheduler, sendCalls }) => {
    assert.equal(await scheduler.start(), true)
    scheduler.noteActivity('channel-1', clock.now())
    await clock.advance(5_000)
    assert.equal(sendCalls.length, 0)
  }, { config: { game: { spawnMinMs: 1_000_000, spawnMaxMs: 1_000_000, quickSpawnMinMs: 0, quickSpawnMaxMs: 0 } } })
})

test('forces a spawn in a specific channel and keeps one active spawn per channel', async () => {
  await withScheduler(async ({ scheduler, sendCalls }) => {
    await scheduler.start()
    const spawn = await scheduler.spawnNow('channel-9')
    assert.equal(spawn.channel_id, 'channel-9')
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'channel-9')

    assert.equal(await scheduler.spawnNow('channel-9'), null)
    assert.equal(sendCalls.length, 1)
  })
})

test('spawns a forced species with its catalog rarity', async () => {
  await withScheduler(async ({ scheduler, store, sendCalls }) => {
    await scheduler.start()
    const spawn = await scheduler.spawnNow('channel-3', 1)
    assert.equal(spawn.species_id, 1)
    assert.equal(spawn.rarity, 'common')
    assert.match(String(sendCalls[0][1]), /Bulbasaur/i)

    await assert.rejects(() => scheduler.spawnNow('channel-4', 999), /Unknown species ID 999/)
    assert.equal(store.getActiveSpawns().length, 1)
  })
})

test('attaches shiny and legendary spawn animations as file parts', async () => {
  await withScheduler(async ({ scheduler, sendCalls }) => {
    await scheduler.start()
    await scheduler.spawnNow('channel-1')
    const parts = sendCalls[0][1]
    assert.ok(Array.isArray(parts))
    const animation = parts.find((part) => part.type === 'file' && part.url.includes('shiny'))
    assert.equal(animation?.url, 'https://cdn.example.com/shiny.gif')
  }, { config: { game: { eventAnimations: { shiny: 'https://cdn.example.com/shiny.gif' } } } })

  const legendaryCatalog = [{
    id: 150,
    name: 'mewtwo',
    rarity: 'legendary',
    artwork: { normal: null, shiny: null },
    artworkFallbacks: { normal: null, shiny: null },
  }]
  await withScheduler(async ({ scheduler, sendCalls }) => {
    await scheduler.start()
    await scheduler.spawnNow('channel-1', 150)
    const urls = sendCalls[0][1].filter((part) => part.type === 'file').map((part) => part.url)
    assert.ok(urls.includes('https://cdn.example.com/legendary.gif'))
    assert.ok(!urls.includes('https://cdn.example.com/shiny.gif'), 'legendary outranks shiny')
  }, {
    catalog: legendaryCatalog,
    config: {
      game: {
        eventAnimations: {
          shiny: 'https://cdn.example.com/shiny.gif',
          legendary: 'https://cdn.example.com/legendary.gif',
        },
      },
    },
  })
})

test('uses only configured spawn channels when an allow-list is present', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('blocked-channel', clock.now())
    store.recordActivity('allowed-channel', clock.now())
    assert.equal(await scheduler.start(), true)
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'allowed-channel')
  }, { config: { spawnChannels: ['allowed-channel'] } })
})

test('expires overdue and unannounced rows during startup without announcing them', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    const now = clock.now()
    store.createSpawn({
      id: 'expired',
      channelId: 'channel-a',
      speciesId: 1,
      rarity: 'common',
      shiny: false,
      spawnedAt: new Date(now.getTime() - 3_000),
      expiresAt: new Date(now.getTime() - 1),
    }, 10)
    store.createSpawn({
      id: 'unannounced',
      channelId: 'channel-b',
      speciesId: 2,
      rarity: 'common',
      shiny: false,
      spawnedAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    }, 10)

    assert.equal(await scheduler.start(), true)
    assert.deepEqual(store.getActiveSpawns(), [])
    assert.equal(sendCalls.length, 0)
  })
})

test('marks the spawn message as fled when the catch window runs out', async () => {
  const fled = []
  await withScheduler(async ({ clock, scheduler, editCalls }) => {
    await scheduler.start()
    await scheduler.spawnNow('channel-1')
    assert.equal(editCalls.length, 0)

    await clock.advance(60_000)
    assert.equal(editCalls.length, 1, 'one last-minute edit with the updated timer')
    assert.equal(editCalls[0][0], 'message-1')
    assert.match(editCalls[0][1], /1 minute/)

    await clock.advance(60_000)
    assert.equal(editCalls.length, 2)
    assert.equal(editCalls[1][0], 'message-1')
    assert.match(editCalls[1][1], /Bulbasaur/)
    assert.equal(editCalls[1][1].split('\n').length, 1, 'the flee message is a one-liner')
    assert.equal(fled.length, 1)
    assert.equal(fled[0].channel_id, 'channel-1')
  }, { onFled: (spawn) => fled.push(spawn) })
})

test('skips the last-minute edit when the spawn was already caught', async () => {
  await withScheduler(async ({ database, clock, scheduler, editCalls }) => {
    await scheduler.start()
    const spawn = await scheduler.spawnNow('channel-1')
    database.raw.prepare("UPDATE spawns SET status = 'caught' WHERE id = ?").run(spawn.id)

    await clock.advance(60_000)
    assert.equal(editCalls.length, 0)
  })
})

test('prefers explicit game zone channel IDs over category discovery', async () => {
  let categoryCalls = 0
  await withScheduler(async ({ scheduler, clock, sendCalls }) => {
    assert.equal(await scheduler.start(), true)
    assert.equal(scheduler.isGameZoneEnabled(), true)
    await clock.advance(1_000)
    assert.equal(categoryCalls, 0, 'category API must not be called when channel IDs are set')
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'game-channel')
  }, {
    api: {
      listCategories: async () => { categoryCalls += 1; return [] },
      listChannels: async () => { categoryCalls += 1; return [] },
    },
    config: {
      spawnMode: 'both',
      gameZone: {
        serverId: 'server-1',
        categoryId: 'category-1',
        channelIds: ['game-channel'],
        spawnMinMs: 1_000,
        spawnMaxMs: 1_000,
      },
    },
  })
})

test('discovers only text channels of the configured category', async () => {
  await withScheduler(async ({ scheduler, clock, sendCalls }) => {
    await scheduler.start()
    assert.deepEqual(scheduler.gameZoneChannels(), ['text-1', 'text-2'])
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'text-1')
  }, {
    api: {
      listCategories: async () => [{ id: 'category-1', name: 'KANTO ADVENTURE' }],
      listChannels: async () => [
        { id: 'text-1', type: 0, category_id: 'category-1' },
        { id: 'text-2', type: 0, parent_id: 'category-1' },
        { id: 'voice-1', type: 2, category_id: 'category-1' },
        { id: 'text-3', type: 0, category_id: 'category-2' },
      ],
    },
    config: {
      spawnMode: 'gamezone',
      gameZone: { serverId: 'server-1', categoryId: 'category-1', spawnMinMs: 1_000, spawnMaxMs: 1_000 },
    },
  })
})

test('disables only the game zone when the category is invalid', async () => {
  await withScheduler(async ({ scheduler, clock, sendCalls, store }) => {
    await scheduler.start()
    assert.equal(scheduler.isGameZoneEnabled(), false)
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 0)

    store.recordActivity('channel-1', clock.now())
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'channel-1', 'ambient spawns keep working')
  }, {
    api: {
      listCategories: async () => [{ id: 'other-category' }],
      listChannels: async () => [],
    },
    config: {
      spawnMode: 'both',
      gameZone: { serverId: 'server-1', categoryId: 'missing-category', spawnMinMs: 1_000, spawnMaxMs: 1_000 },
    },
  })
})

test('rotates round-robin across game zone channels and persists the cursor', async () => {
  await withScheduler(async ({ scheduler, clock, sendCalls, store }) => {
    await scheduler.start()
    const channels = []
    for (let round = 0; round < 3; round += 1) {
      await clock.advance(1_000)
      channels.push(sendCalls.at(-1)[0])
      const active = store.getActiveSpawns()
      assert.equal(active.length, 1)
      store.expireSpawn(active[0].id)
    }
    assert.deepEqual(channels, ['game-a', 'game-b', 'game-a'])
    assert.equal(store.getGameZoneCursor(), 'game-b')
  }, {
    config: {
      spawnMode: 'gamezone',
      gameZone: {
        channelIds: ['game-a', 'game-b'],
        rotation: 'round-robin',
        spawnMinMs: 1_000,
        spawnMaxMs: 1_000,
      },
    },
  })
})

test('consumes a queued encounter on the next spawn', async () => {
  const pending = new Map([['game-a', { kind: 'legendary' }]])
  const encounters = {
    getPending: (channelId) => pending.get(channelId) ?? null,
    consume: (channelId) => pending.delete(channelId),
  }
  const catalog = [
    {
      id: 1,
      name: 'bulbasaur',
      rarity: 'common',
      artwork: { normal: null, shiny: null },
      artworkFallbacks: { normal: null, shiny: null },
    },
    {
      id: 150,
      name: 'mewtwo',
      rarity: 'legendary',
      artwork: { normal: null, shiny: null },
      artworkFallbacks: { normal: null, shiny: null },
    },
  ]
  await withScheduler(async ({ clock, scheduler, sendCalls }) => {
    await scheduler.start()
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'game-a')
    assert.match(String(sendCalls[0][1]), /Mewtwo/)
    assert.equal(pending.size, 0, 'the lure is consumed by its spawn')
  }, {
    encounters,
    catalog,
    config: {
      spawnMode: 'gamezone',
      gameZone: { channelIds: ['game-a'], spawnMinMs: 1_000, spawnMaxMs: 1_000 },
    },
  })
})

test('shortens the timer and targets a boosted channel', async () => {
  const active = []
  const effects = { listActiveEffects: () => active }
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    store.recordActivity('boosted', clock.now())
    active.push({ id: 'effect-1', scope: 'channel', channel_id: 'boosted', multiplier: 2 })

    await scheduler.start()
    await clock.advance(499)
    assert.equal(sendCalls.length, 0)
    await clock.advance(1)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'boosted')
  }, { effects })
})

test('a berry attracts spawns into a channel without chat activity', async () => {
  const effects = {
    listActiveEffects: () => [{ id: 'effect-1', scope: 'channel', channel_id: 'quiet-channel', multiplier: 2 }],
  }
  await withScheduler(async ({ clock, scheduler, sendCalls }) => {
    await scheduler.start()
    await clock.advance(500)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'quiet-channel')
  }, { effects })
})

test('hype shortens the timer without restricting channels', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    await scheduler.start()
    await clock.advance(499)
    assert.equal(sendCalls.length, 0)
    await clock.advance(1)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'channel-1')
  }, { hype: () => 2 })
})

test('an effect floor never slows a spawn below the base interval', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    await scheduler.start()
    await clock.advance(999)
    assert.equal(sendCalls.length, 0)
    await clock.advance(1)
    assert.equal(sendCalls.length, 1, 'multiplier 2 with a 2x floor keeps the 1s base')
  }, { hype: () => 2, config: { game: { spawnEffectMinAmbientMs: 2_000 } } })
})

test('server event multipliers speed up spawns without restricting channels', async () => {
  const effects = {
    listActiveEffects: () => [{ id: 'effect-1', scope: 'server', channel_id: null, multiplier: 2 }],
  }
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    await scheduler.start()
    await clock.advance(500)
    assert.equal(sendCalls.length, 1)
    assert.equal(sendCalls[0][0], 'channel-1')
  }, { effects })
})

test('pulls a pending timer forward when an effect starts', async () => {
  const active = []
  const effects = { listActiveEffects: () => active }
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    await scheduler.start()
    await clock.advance(400)

    active.push({ id: 'effect-1', scope: 'channel', channel_id: 'channel-1', multiplier: 2 })
    scheduler.refreshSpawnTimers()
    await clock.advance(499)
    assert.equal(sendCalls.length, 0)
    await clock.advance(1)
    assert.equal(sendCalls.length, 1)
  }, { effects })
})

test('prevents a second scheduler instance in the same process', async () => {
  await withScheduler(async ({ scheduler, createAnotherScheduler, clock }) => {
    assert.equal(await scheduler.start(), true)
    const duplicate = createAnotherScheduler()
    assert.equal(await duplicate.start(), false)
    assert.equal(clock.timerCount(), 1)
    duplicate.stop()
  })
})

test('recovers persisted spawn expiry without reannouncing or rerolling it', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-bot-spawn-recovery-'))
  const dbPath = path.join(directory, 'game.db')
  const clock = createFakeClock()
  let randomCalls = 0
  let database = openDatabase(dbPath)
  const originalStore = createSpawnStore(database)
  const spawnedAt = clock.now()
  originalStore.createSpawn({
    id: 'recovered-spawn',
    channelId: 'channel-1',
    speciesId: 1,
    rarity: 'common',
    shiny: true,
    spawnedAt,
    expiresAt: new Date(spawnedAt.getTime() + 2_000),
  }, 10)
  originalStore.setMessageId('recovered-spawn', 'existing-message')
  database.close()

  database = openDatabase(dbPath)
  const store = createSpawnStore(database)
  const sendCalls = []
  const api = { async sendMessage(...args) { sendCalls.push(args); return { id: 'unexpected' } } }
  const config = {
    prefix: '!',
    spawnChannels: [],
    game: {
      spawnMinMs: 1_000_000,
      spawnMaxMs: 1_000_000,
      spawnWindowMs: 120_000,
      activeChannelWindowMs: 30 * 60_000,
      antiRepeatHistory: 10,
      shinyOdds: 512,
    },
  }
  const catalog = [{
    id: 1,
    name: 'bulbasaur',
    rarity: 'common',
    artwork: { normal: null, shiny: null },
    artworkFallbacks: { normal: null, shiny: null },
  }]
  const scheduler = createSpawnScheduler({
    store,
    api,
    config,
    catalog,
    random: () => { randomCalls += 1; return 0 },
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    log: { log: () => {}, warn: () => {}, error: () => {} },
  })

  try {
    assert.equal(await scheduler.start(), true)
    assert.equal(randomCalls, 1, 'only a fresh scheduler interval is randomized')
    assert.equal(sendCalls.length, 0)
    await clock.advance(1_999)
    assert.equal(store.getActiveSpawns().length, 1)
    await clock.advance(1)
    assert.equal(store.getActiveSpawns().length, 0)
    assert.equal(sendCalls.length, 0)
  } finally {
    scheduler.stop()
    database.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('expires a pending announcement when the scheduler stops', async () => {
  let rejectAnnouncement
  await withScheduler(async ({ store, clock, scheduler }) => {
    store.recordActivity('channel-1', clock.now())
    scheduler.start()
    const tick = clock.advance(1_000)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(store.getActiveSpawns().length, 1)

    scheduler.stop()
    assert.deepEqual(store.getActiveSpawns(), [])
    rejectAnnouncement(new Error('request aborted during shutdown'))
    await tick
  }, {
    sendMessage: () => new Promise((_resolve, reject) => { rejectAnnouncement = reject }),
  })
})

test('marks a spawn expired when Harmony message delivery fails', async () => {
  await withScheduler(async ({ store, clock, scheduler, sendCalls }) => {
    store.recordActivity('channel-1', clock.now())
    assert.equal(await scheduler.start(), true)
    await clock.advance(1_000)
    assert.equal(sendCalls.length, 1)
    assert.deepEqual(store.getActiveSpawns(), [])
  }, { sendMessage: async () => { throw new Error('gateway unavailable') } })
})
