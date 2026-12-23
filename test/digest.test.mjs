import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { createCatchDigest, latestDigestDay } from '../src/digest.mjs'

function setup({ now = () => new Date('2026-01-02T09:00:00.000Z'), cards = false, digest = {} } = {}) {
  const database = openDatabase()
  const store = createPlayerStore(database)
  store.registerPlayer({ id: 'user-1', username: 'alice' })
  store.registerPlayer({ id: 'user-2', username: 'bob' })
  const sent = []
  const api = {
    sendMessage: async (channelId, content) => {
      sent.push({ channelId, content })
      return { id: `msg-${sent.length}` }
    },
  }
  const service = createCatchDigest({
    api,
    database,
    config: { digest: { enabled: true, channelId: 'channel-1', hourUtc: 8, ...digest } },
    supportsCards: () => cards,
    now,
    log: { error: () => {} },
  })
  return { database, sent, service }
}

function addCatch(database, { id, owner, species, shiny = 0, at }) {
  database.raw
    .prepare(`INSERT INTO pokemon_instances
      (id, owner_id, original_owner_id, species_id, shiny, spawn_id, ball, caught_at)
      VALUES (?, ?, ?, ?, ?, NULL, 'pokeball', ?)`)
    .run(id, owner, owner, species, shiny, at)
}

function addDex(database, { owner, species, at }) {
  database.raw
    .prepare(`INSERT INTO dex (user_id, species_id, caught, shiny, first_instance_id, first_at)
      VALUES (?, ?, 1, 0, NULL, ?)`)
    .run(owner, species, at)
}

test('latestDigestDay reports the last completed day after the configured hour', () => {
  assert.equal(latestDigestDay(new Date('2026-01-02T09:00:00.000Z'), 8), '2026-01-01')
  assert.equal(latestDigestDay(new Date('2026-01-02T08:00:00.000Z'), 8), '2026-01-01')
  assert.equal(latestDigestDay(new Date('2026-01-02T07:59:00.000Z'), 8), '2025-12-31')
  assert.equal(latestDigestDay(new Date('2026-01-02T00:05:00.000Z'), 0), '2026-01-01')
})

test('posts the previous UTC day once and never twice', async () => {
  const { database, sent, service } = setup()
  try {
    addCatch(database, { id: 'p1', owner: 'user-1', species: 25, shiny: 1, at: '2026-01-01T10:00:00.000Z' })
    addCatch(database, { id: 'p2', owner: 'user-1', species: 150, at: '2026-01-01T11:00:00.000Z' })
    addCatch(database, { id: 'p3', owner: 'user-2', species: 19, at: '2026-01-01T12:00:00.000Z' })
    addDex(database, { owner: 'user-1', species: 25, at: '2026-01-01T10:00:00.000Z' })
    addDex(database, { owner: 'user-1', species: 150, at: '2026-01-01T11:00:00.000Z' })

    const first = await service.runOnce()
    assert.equal(first.status, 'posted')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].channelId, 'channel-1')
    const text = sent[0].content
    assert.match(text, /📰 Catch Digest · 01\.01\./)
    assert.match(text, /Catches: 3 · Trainers: 2 · Shinies: 1 · New dex: 2/)
    assert.match(text, /1\. alice – 2/)
    assert.match(text, /2\. bob – 1/)
    assert.match(text, /Rarest catch: Mewtwo \(Legendary\) – alice/)
    assert.match(text, /#025 Pikachu – alice/)

    const second = await service.runOnce()
    assert.equal(second.status, 'already-posted')
    assert.equal(sent.length, 1)
  } finally {
    database.close()
  }
})

test('builds a native card when the client supports cards', async () => {
  const { database, sent, service } = setup({ cards: true })
  try {
    addCatch(database, { id: 'p1', owner: 'user-1', species: 25, shiny: 1, at: '2026-01-01T10:00:00.000Z' })
    addCatch(database, { id: 'p2', owner: 'user-1', species: 150, at: '2026-01-01T11:00:00.000Z' })
    addCatch(database, { id: 'p3', owner: 'user-2', species: 19, at: '2026-01-01T12:00:00.000Z' })

    await service.runOnce()
    assert.equal(sent.length, 1)
    const [entry] = sent[0].content
    assert.equal(entry.type, 'card')
    assert.equal(entry.title, '📰 Catch Digest · 01.01.')
    assert.equal(entry.aside.value, '3')
    const kinds = entry.blocks.map((block) => block.kind)
    assert.deepEqual(kinds, ['stats', 'ranking', 'fields', 'fields'])
    assert.deepEqual(entry.blocks[0].items[0], { label: 'Catches', value: '3' })
    assert.deepEqual(entry.blocks[1].items[0], { rank: 1, name: 'alice', value: '2', progress: 1 })
    assert.match(entry.blocks[2].items[0].value, /Mewtwo \(Legendary\) – alice/)
  } finally {
    database.close()
  }
})

test('marks an empty day without posting and still respects the hour', async () => {
  const { database, sent, service } = setup({
    now: () => new Date('2026-01-02T07:00:00.000Z'),
  })
  try {
    // A catch on Jan 1 must not appear before the Jan 2 digest slot.
    addCatch(database, { id: 'p1', owner: 'user-1', species: 25, at: '2026-01-01T10:00:00.000Z' })
    const first = await service.runOnce()
    assert.equal(first.status, 'empty')
    assert.equal(first.day, '2025-12-31')
    assert.equal(sent.length, 0)
    assert.equal((await service.runOnce()).status, 'already-posted')
  } finally {
    database.close()
  }
})

test('does nothing when disabled or without a channel', async () => {
  const disabled = setup({ digest: { enabled: false } })
  try {
    assert.deepEqual(await disabled.service.runOnce(), { status: 'disabled' })
    assert.equal(disabled.sent.length, 0)
  } finally {
    disabled.database.close()
  }
  const noChannel = setup({ digest: { channelId: null } })
  try {
    assert.deepEqual(await noChannel.service.runOnce(), { status: 'no_channel' })
    assert.equal(noChannel.sent.length, 0)
  } finally {
    noChannel.database.close()
  }
})
