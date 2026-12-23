import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createRetention } from '../src/retention.mjs'

const NOW = new Date('2026-02-01T00:00:00.000Z')
const daysAgo = (days) => new Date(NOW.getTime() - days * 86_400_000).toISOString()
const quietLog = { error: () => {}, warn: () => {}, log: () => {} }

test('deletes old bot messages and prunes local history', async () => {
  const database = openDatabase()
  try {
    const raw = database.raw
    raw.prepare('INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)')
      .run('user-1', 'sam', NOW.toISOString())
    const insertSpawn = raw.prepare(`INSERT INTO spawns
      (id, channel_id, message_id, species_id, rarity, shiny, spawned_at, expires_at, status)
      VALUES (?, ?, ?, 1, 'common', 0, ?, ?, 'expired')`)
    insertSpawn.run('very-old-spawn', 'c1', 'very-old-message', daysAgo(100), daysAgo(99))
    insertSpawn.run('old-spawn', 'c1', 'old-message', daysAgo(40), daysAgo(39))
    insertSpawn.run('new-spawn', 'c1', 'new-message', daysAgo(1), daysAgo(0))
    insertSpawn.run('failed-spawn', 'c1', 'fails', daysAgo(100), daysAgo(99))

    const insertThrow = raw.prepare(`INSERT INTO throws
      (event_id, spawn_id, user_id, ball, chance, rolled, caught, at)
      VALUES (?, ?, 'user-1', 'pokeball', 0.5, 0.9, 0, ?)`)
    insertThrow.run('e-old', 'very-old-spawn', NOW.toISOString())
    insertThrow.run('e-new', 'new-spawn', NOW.toISOString())

    const insertTransaction = raw.prepare(`INSERT INTO transactions
      (event_id, user_id, delta, reason, at) VALUES (?, 'user-1', 10, 'daily', ?)`)
    insertTransaction.run('t-old', daysAgo(400))
    insertTransaction.run('t-new', daysAgo(10))

    const insertBotMessage = raw.prepare(`INSERT INTO bot_messages
      (id, channel_id, purpose, sent_at) VALUES (?, 'c1', 'hype', ?)`)
    insertBotMessage.run('hype-old', daysAgo(40))
    insertBotMessage.run('hype-new', daysAgo(1))
    raw.prepare(`INSERT INTO bot_messages
      (id, channel_id, purpose, sent_at, keep) VALUES ('announcement-old', 'c1', 'announcement', ?, 1)`)
      .run(daysAgo(60))

    const deleted = []
    const api = {
      async deleteMessage(id) {
        if (id === 'fails') throw new Error('DELETE /messages/fails: request aborted')
        deleted.push(id)
      },
    }
    const retention = createRetention({
      database,
      api,
      config: { messageDays: 30, spawnDays: 90, transactionDays: 365, batchSize: 10 },
      now: () => NOW,
      log: quietLog,
    })

    const result = await retention.runOnce()
    assert.deepEqual(deleted.sort(), ['hype-old', 'old-message', 'very-old-message'])
    assert.equal(result.messages, 3)
    assert.equal(result.spawns, 1)
    assert.equal(result.transactions, 1)

    assert.equal(raw.prepare('SELECT COUNT(*) AS c FROM throws WHERE event_id = ?').get('e-old').c, 0)
    assert.equal(raw.prepare('SELECT COUNT(*) AS c FROM throws WHERE event_id = ?').get('e-new').c, 1)
    assert.equal(raw.prepare('SELECT message_id FROM spawns WHERE id = ?').get('old-spawn').message_id, null)
    assert.equal(raw.prepare('SELECT message_id FROM spawns WHERE id = ?').get('new-spawn').message_id, 'new-message')
    assert.equal(
      raw.prepare('SELECT message_id FROM spawns WHERE id = ?').get('failed-spawn').message_id,
      'fails',
      'a failed deletion keeps the row for a retry',
    )
    assert.equal(
      raw.prepare('SELECT COUNT(*) AS c FROM bot_messages').get().c,
      2,
      'kept announcements survive retention',
    )
  } finally {
    database.close()
  }
})

test('treats 403 and 404 as permanently deleted', async () => {
  const database = openDatabase()
  try {
    database.raw.prepare(`INSERT INTO spawns
      (id, channel_id, message_id, species_id, rarity, shiny, spawned_at, expires_at, status)
      VALUES ('spawn-1', 'c1', 'gone', 1, 'common', 0, ?, ?, 'expired')`)
      .run(daysAgo(40), daysAgo(39))
    const api = { async deleteMessage() { throw new Error('DELETE /messages/gone: 404 Not Found') } }
    const retention = createRetention({
      database,
      api,
      config: { messageDays: 30, spawnDays: 0, transactionDays: 0 },
      now: () => NOW,
      log: quietLog,
    })
    const result = await retention.runOnce()
    assert.equal(result.messages, 1)
    assert.equal(database.raw.prepare('SELECT message_id FROM spawns WHERE id = ?').get('spawn-1').message_id, null)
  } finally {
    database.close()
  }
})

test('does nothing when every retention category is disabled', async () => {
  const database = openDatabase()
  try {
    let calls = 0
    const retention = createRetention({
      database,
      api: { async deleteMessage() { calls += 1 } },
      config: { messageDays: 0, spawnDays: 0, transactionDays: 0 },
      now: () => NOW,
      log: quietLog,
    })
    assert.deepEqual(await retention.runOnce(), { messages: 0, spawns: 0, transactions: 0 })
    assert.equal(calls, 0)
  } finally {
    database.close()
  }
})
