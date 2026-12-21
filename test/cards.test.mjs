import test from 'node:test'
import assert from 'node:assert/strict'

import { card, CARDS_CAPABILITY, supportsCards } from '../src/cards.mjs'

test('detects the cards capability from READY sets or arrays', () => {
  assert.equal(CARDS_CAPABILITY, 'cards')
  assert.equal(supportsCards(new Set(['cards'])), true)
  assert.equal(supportsCards(['message_parts', 'cards']), true)
  assert.equal(supportsCards(new Set(['message_parts'])), false)
  assert.equal(supportsCards([]), false)
  assert.equal(supportsCards(undefined), false)
})

test('builds a card part from structured fields', () => {
  assert.deepEqual(card({ title: 'Leaderboard', blocks: [{ kind: 'text', text: 'x' }] }), {
    type: 'card',
    title: 'Leaderboard',
    blocks: [{ kind: 'text', text: 'x' }],
  })
  assert.throws(() => card(null), /must be an object/)
  assert.throws(() => card(['x']), /must be an object/)
})
