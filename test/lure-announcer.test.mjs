import test from 'node:test'
import assert from 'node:assert/strict'

import { createLureAnnouncer } from '../src/lure-announcer.mjs'

const item = { id: 'rare-lure', name: 'Rare Lure', emoji: '🧲' }
const encounter = { kind: 'rare_boost', multiplier: 2 }

test('posts to every configured channel and isolates failures', async () => {
  const sent = []
  const api = {
    async sendMessage(channelId, content) {
      if (channelId === 'broken') throw new Error('gateway down')
      sent.push({ channelId, content })
    },
  }
  const announcer = createLureAnnouncer({
    api,
    channelIds: ['a', 'broken', 'a', 'b'],
    supportsCards: () => true,
    log: { error: () => {} },
  })
  assert.deepEqual(announcer.channelIds, ['a', 'broken', 'b'])

  const trainer = { id: 'user-1', name: 'sam' }
  assert.deepEqual(await announcer.announce({ item, encounter, trainer }), { sent: 2, failed: 1 })
  assert.deepEqual(sent.map((entry) => entry.channelId), ['a', 'b'])
  assert.equal(sent[0].content[0].type, 'card')
  assert.equal(sent[0].content[0].aside.value, '×2')
  assert.match(sent[0].content[0].text, /Rare Lure/)
  assert.match(sent[0].content[0].text, /Activated by sam/)
  assert.deepEqual(sent[0].content[1], { type: 'mention', userId: 'user-1' })
})

test('uses a text fallback and does nothing without channels', async () => {
  const sent = []
  const api = { async sendMessage(channelId, content) { sent.push(content) } }

  const empty = createLureAnnouncer({ api, channelIds: [], supportsCards: () => false })
  assert.deepEqual(await empty.announce({ item, encounter }), { sent: 0, failed: 0 })

  const text = createLureAnnouncer({ api, channelIds: ['a'], supportsCards: () => false })
  await text.announce({
    item,
    encounter: { kind: 'legendary' },
    trainer: { id: 'user-1', name: 'sam' },
  })
  assert.ok(Array.isArray(sent[0]))
  assert.match(sent[0][0].text, /guaranteed Legendary/)
  assert.match(sent[0][0].text, /Activated by sam/)
  assert.deepEqual(sent[0][1], { type: 'mention', userId: 'user-1' })
})
