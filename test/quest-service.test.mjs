import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { createQuestService } from '../src/quest-service.mjs'

const START = new Date('2026-01-01T12:00:00.000Z')

function withQuests(run, { pool } = {}) {
  const database = openDatabase()
  const playerStore = createPlayerStore(database)
  playerStore.registerPlayer({ id: 'user-1', username: 'alice' })
  let current = START
  const service = createQuestService({
    database,
    playerStore,
    now: () => current,
    ...(pool ? { pool } : {}),
  })
  try {
    run({
      database,
      playerStore,
      service,
      advance: (ms) => { current = new Date(current.getTime() + ms) },
    })
  } finally {
    database.close()
  }
}

const caught = (overrides = {}) => ({
  status: 'caught',
  species: { name: 'pikachu', types: ['electric'], rarity: 'rare' },
  shiny: false,
  catchStreak: 1,
  ...overrides,
})

const testPool = [
  { id: 'total', text: 'Catch 2 Pokémon', kind: 'catch_total', target: 2, weight: 1, reward: { points: 10 } },
  { id: 'shiny', text: 'Catch a Shiny', kind: 'catch_shiny', target: 1, weight: 1, reward: { points: 5, items: { greatball: 1 } } },
  { id: 'streak', text: 'Reach a streak of 3', kind: 'catch_streak', target: 3, weight: 1, reward: { points: 8 } },
]

test('draws the same three quests for the same user and UTC day', () => {
  withQuests(({ service, advance }) => {
    const first = service.getQuests('user-1')
    assert.equal(first.quests.length, 3)
    assert.equal(first.points, 0)
    assert.deepEqual(
      service.getQuests('user-1').quests.map((entry) => entry.quest.id),
      first.quests.map((entry) => entry.quest.id),
      'the draw is deterministic for the day',
    )

    advance(24 * 3_600_000)
    assert.notEqual(service.getQuests('user-1').day, first.day)
    assert.equal(service.getQuests('user-1').quests.length, 3)
  })
})

test('records catch progress, claims rewards once and checks completion', () => {
  withQuests(({ service, database, playerStore }) => {
    const slots = Object.fromEntries(
      service.getQuests('user-1').quests.map((entry) => [entry.quest.id, entry.slot]),
    )

    service.recordCatch({
      userId: 'user-1',
      result: caught({ shiny: true, catchStreak: 3 }),
    })
    const state = service.getQuests('user-1')
    const byId = Object.fromEntries(state.quests.map((entry) => [entry.quest.id, entry]))
    assert.equal(byId.total.progress, 1)
    assert.equal(byId.shiny.complete, true)
    assert.equal(byId.streak.progress, 3)
    assert.equal(byId.streak.complete, true)

    const claimed = service.claim({ userId: 'user-1', slot: slots.shiny })
    assert.equal(claimed.status, 'claimed')
    assert.equal(claimed.points, 5)
    assert.deepEqual(claimed.items, { greatball: 1 })
    assert.equal(playerStore.getItemCount('user-1', 'greatball'), 1)
    assert.equal(
      database.raw.prepare('SELECT research_points FROM users WHERE id = ?').get('user-1').research_points,
      5,
    )

    assert.equal(service.claim({ userId: 'user-1', slot: slots.shiny }).status, 'already_claimed')
    assert.equal(service.claim({ userId: 'user-1', slot: slots.total }).status, 'not_complete')
    assert.equal(service.claim({ userId: 'user-1', slot: 99 }).status, 'no_quest')

    service.recordCatch({ userId: 'user-1', result: caught() })
    const done = service.claim({ userId: 'user-1', slot: slots.total })
    assert.equal(done.status, 'claimed')
    assert.equal(done.points, 10)
    assert.equal(service.getQuests('user-1').points, 15)
  }, { pool: testPool })
})

test('a claimed quest no longer gains progress', () => {
  withQuests(({ service }) => {
    const slots = Object.fromEntries(
      service.getQuests('user-1').quests.map((entry) => [entry.quest.id, entry.slot]),
    )
    service.recordCatch({ userId: 'user-1', result: caught({ shiny: true }) })
    assert.equal(service.claim({ userId: 'user-1', slot: slots.shiny }).status, 'claimed')
    service.recordCatch({ userId: 'user-1', result: caught({ shiny: true }) })
    const shiny = service.getQuests('user-1').quests.find((entry) => entry.quest.id === 'shiny')
    assert.equal(shiny.progress, 1)
    assert.equal(shiny.claimed, true)
  }, { pool: testPool })
})
