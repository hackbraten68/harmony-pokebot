// Regression test for the complete loop: scheduled spawn -> catch -> reward ->
// updated spawn message -> no late flee notice.
import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createGameConfig } from '../src/config.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { createSpawnStore } from '../src/spawn-store.mjs'
import { createSpawnScheduler } from '../src/spawn-scheduler.mjs'
import { createCatchService } from '../src/catch-service.mjs'
import { createCaughtPresentation } from '../src/pokemon-catalog.mjs'
import { getPokemonById } from '../src/pokemon.mjs'

function createFakeClock(start = Date.parse('2026-01-01T00:00:00.000Z')) {
  let current = start
  let nextId = 0
  const timers = new Map()

  function setTimeoutFn(callback, delay) {
    const id = ++nextId
    timers.set(id, { callback, at: current + delay })
    return id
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
    clearTimeoutFn: (id) => timers.delete(id),
    advance,
  }
}

test('full catch flow updates state and the spawn message exactly once', async () => {
  const database = openDatabase()
  const clock = createFakeClock()
  const sendCalls = []
  const editCalls = []
  let messageId = 0
  const api = {
    async sendMessage(...args) {
      sendCalls.push(args)
      return { id: `message-${++messageId}` }
    },
    async editMessage(...args) {
      editCalls.push(args)
      return { id: args[0] }
    },
  }
  const config = {
    spawnChannels: [],
    game: {
      ...createGameConfig({}),
      spawnMinMs: 1_000,
      spawnMaxMs: 1_000,
      spawnWindowMs: 120_000,
    },
  }
  const spawnStore = createSpawnStore(database)
  const playerStore = createPlayerStore(database, { now: clock.now })
  const scheduler = createSpawnScheduler({
    store: spawnStore,
    api,
    config,
    random: () => 0.1,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    log: { log() {}, warn() {}, error() {} },
  })
  const catchService = createCatchService({
    database,
    config,
    playerStore,
    now: clock.now,
    random: () => 0.1,
    onCaught: ({ messageId: id, username, ball, species, shiny }) => {
      const presentation = createCaughtPresentation(species, { shiny, username, ballName: ball.name })
      api.editMessage(id, [
        { type: 'text', text: presentation.content },
        { type: 'file', url: presentation.artworkUrl, fileType: 'image', altText: `Artwork of ${species.name}` },
      ])
    },
  })

  try {
    playerStore.registerPlayer({ id: 'user-1', username: 'sam' })
    spawnStore.recordActivity('channel-1', clock.now())
    await scheduler.start()
    await clock.advance(1_000)

    assert.equal(sendCalls.length, 1)
    const [spawn] = spawnStore.getActiveSpawns()
    assert.ok(spawn)
    assert.equal(spawn.message_id, 'message-1')

    const result = catchService.attemptCatch({
      userId: 'user-1',
      channelId: 'channel-1',
      ballInput: 'pokeball',
      eventId: 'interaction-1',
    })
    assert.equal(result.status, 'caught')
    assert.equal(result.firstCatch, true)

    const species = getPokemonById(spawn.species_id)
    const expected = createCaughtPresentation(species, {
      shiny: false,
      username: 'sam',
      ballName: 'Poké Ball',
    })
    assert.equal(editCalls.length, 1)
    assert.equal(editCalls[0][0], 'message-1')
    assert.equal(editCalls[0][1][0].text, expected.content)
    assert.match(editCalls[0][1][0].text, /Caught by sam!/)
    assert.match(editCalls[0][1][0].text, /A wild .* appeared!/)
    assert.match(editCalls[0][1][0].text, /Rarity: /)
    assert.equal(editCalls[0][1][1].url, expected.artworkUrl)

    assert.equal(playerStore.getBalance('user-1').coins, 275)
    assert.equal(playerStore.getStats('user-1').uniqueSpecies, 1)
    assert.equal(database.raw.prepare('SELECT status FROM spawns WHERE id = ?').get(spawn.id).status, 'caught')

    // The spawn's own expiry timer must not announce a flee afterwards.
    await clock.advance(120_000)
    assert.equal(editCalls.length, 1)
  } finally {
    scheduler.stop()
    database.close()
  }
})
