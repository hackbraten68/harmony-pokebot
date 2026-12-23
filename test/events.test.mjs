import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createEventBroadcaster, loadEvents, parseEvents } from '../src/events.mjs'

const WINTER = {
  id: 'winter-weekend',
  title: 'Winter Weekend',
  text: 'Double spawns in every channel.',
  start: '2026-01-01T00:00:00.000Z',
  end: '2026-01-10T00:00:00.000Z',
}

async function withBroadcaster(run) {
  const database = openDatabase()
  const posts = []
  const events = parseEvents({ events: [WINTER] })
  const broadcaster = createEventBroadcaster({
    database,
    events,
    announce: async (payload) => {
      posts.push(payload)
      return { status: 'posted', messageId: `message-${posts.length}` }
    },
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  })
  try {
    return await run({ database, broadcaster, posts })
  } finally {
    database.close()
  }
}

test('parses and validates the event file', () => {
  assert.equal(parseEvents({ events: [WINTER] })[0].title, 'Winter Weekend')
  assert.throws(() => parseEvents({}), /events array/)
  assert.throws(() => parseEvents({ events: [{ ...WINTER, id: 'Bad ID' }] }), /slug/)
  assert.throws(() => parseEvents({ events: [WINTER, WINTER] }), /duplicate/)
  assert.throws(() => parseEvents({ events: [{ ...WINTER, end: WINTER.start }] }), /end after/)
})

test('loads events.json through the file reader', async () => {
  const events = await loadEvents('/virtual/events.json', async () => JSON.stringify({ events: [WINTER] }))
  assert.equal(events.length, 1)
  assert.equal(events[0].id, 'winter-weekend')
})

test('broadcasts the start once and the end once', async () => {
  await withBroadcaster(async ({ broadcaster, posts }) => {
    assert.deepEqual(await broadcaster.runOnce(new Date('2025-12-31T00:00:00.000Z')), [])
    const started = await broadcaster.runOnce(new Date('2026-01-02T00:00:00.000Z'))
    assert.deepEqual(started.map((entry) => entry.phase), ['start'])
    assert.match(posts[0].title, /Winter Weekend/)
    assert.deepEqual(await broadcaster.runOnce(new Date('2026-01-02T00:00:00.000Z')), [])

    const ended = await broadcaster.runOnce(new Date('2026-01-11T00:00:00.000Z'))
    assert.deepEqual(ended.map((entry) => entry.phase), ['end'])
    assert.match(posts[1].title, /ended/)
    assert.equal(posts.length, 2)
  })
})

test('does not announce an event that ended before it started', async () => {
  await withBroadcaster(async ({ broadcaster, posts }) => {
    assert.deepEqual(await broadcaster.runOnce(new Date('2026-02-01T00:00:00.000Z')), [])
    assert.equal(posts.length, 0)
  })
})

test('retries when the announcement channel is not configured', async () => {
  const database = openDatabase()
  try {
    let available = false
    let posts = 0
    const broadcaster = createEventBroadcaster({
      database,
      events: parseEvents({ events: [WINTER] }),
      announce: async () => {
        posts += 1
        return available ? { status: 'posted', messageId: 'm-1' } : { status: 'no_channel' }
      },
      now: () => new Date('2026-01-02T00:00:00.000Z'),
    })
    assert.deepEqual(await broadcaster.runOnce(), [])
    available = true
    assert.equal((await broadcaster.runOnce()).length, 1)
    assert.equal(posts, 2, 'the failed attempt is retried')
  } finally {
    database.close()
  }
})
