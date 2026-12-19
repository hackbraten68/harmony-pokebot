import test from 'node:test'
import assert from 'node:assert/strict'

import { createEmojiCatalog } from '../src/emoji-catalog.mjs'

const EMOJIS = [
  { id: 'id-poke', name: 'pokeball', url: 'https://chat.example/e/pokeball.png' },
  { id: 'id-great', name: 'greatball', url: 'https://chat.example/e/greatball.png' },
  { id: 'id-ultra', name: 'ultraball', url: 'https://chat.example/e/ultraball.png' },
]

test('resolves ball emoji parts by name and caches the lookup', async () => {
  let calls = 0
  const catalog = createEmojiCatalog({
    api: {
      async listEmojis() {
        calls += 1
        return EMOJIS
      },
    },
  })

  assert.equal(catalog.part('pokeball'), null)
  await catalog.load()
  await catalog.load()

  assert.equal(calls, 1)
  assert.deepEqual(catalog.part('greatball'), {
    type: 'emoji',
    emoji: EMOJIS[1],
  })
  assert.deepEqual(catalog.part('ultraball'), {
    type: 'emoji',
    emoji: EMOJIS[2],
  })
})

test('uses configured emoji names and never throws on API failure', async () => {
  const warnings = []
  const catalog = createEmojiCatalog({
    api: {
      async listEmojis() {
        throw new Error('offline')
      },
    },
    names: { pokeball: 'custom-poke' },
    log: { warn: (message) => warnings.push(message) },
  })

  await catalog.load()
  assert.equal(catalog.part('pokeball'), null)
  assert.match(warnings[0], /offline/)
})
