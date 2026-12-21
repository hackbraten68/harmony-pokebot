import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createHypeCard,
  createHypeTracker,
  HYPE_TIERS,
  hypeMultiplierForUsers,
} from '../src/hype.mjs'

test('maps active users to the approved hype tiers', () => {
  assert.deepEqual(
    HYPE_TIERS.map((tier) => [tier.minUsers, tier.multiplier]),
    [[10, 2], [5, 1.5], [2, 1.25]],
  )
  assert.equal(hypeMultiplierForUsers(0), 1)
  assert.equal(hypeMultiplierForUsers(1), 1)
  assert.equal(hypeMultiplierForUsers(2), 1.25)
  assert.equal(hypeMultiplierForUsers(4), 1.25)
  assert.equal(hypeMultiplierForUsers(5), 1.5)
  assert.equal(hypeMultiplierForUsers(9), 1.5)
  assert.equal(hypeMultiplierForUsers(10), 2)
  assert.equal(hypeMultiplierForUsers(50), 2)
  assert.equal(hypeMultiplierForUsers(10, 1.5), 1.5, 'the configured cap wins')
})

test('counts one entry per user inside the rolling window', () => {
  let current = Date.parse('2026-01-01T00:00:00.000Z')
  const tracker = createHypeTracker({
    windowMs: 10 * 60_000,
    now: () => new Date(current),
  })
  tracker.note('user-1')
  tracker.note('user-1')
  tracker.note('user-2')
  assert.equal(tracker.snapshot().activeUsers, 2)
  assert.equal(tracker.snapshot().multiplier, 1.25)
  assert.equal(tracker.snapshot().nextTier.minUsers, 5)

  current += 10 * 60_000 + 1
  assert.equal(tracker.snapshot().activeUsers, 0)
  assert.equal(tracker.snapshot().multiplier, 1)
})

test('a later message keeps a user alive while others expire', () => {
  let current = Date.parse('2026-01-01T00:00:00.000Z')
  const tracker = createHypeTracker({
    windowMs: 10 * 60_000,
    now: () => new Date(current),
  })
  tracker.note('user-1')
  tracker.note('user-2')

  current += 8 * 60_000
  tracker.note('user-1')
  current += 3 * 60_000

  assert.equal(tracker.snapshot().activeUsers, 1)
  assert.equal(tracker.snapshot().multiplier, 1)
})

test('builds a hype card only above 1x', () => {
  assert.equal(createHypeCard({ multiplier: 1 }), null)
  const hypeCard = createHypeCard({ activeUsers: 7, multiplier: 1.5, nextTier: { minUsers: 10 } })
  assert.equal(hypeCard.type, 'card')
  assert.equal(hypeCard.title, '🔥 Hype level up!')
  assert.equal(hypeCard.aside.value, '×1.5')
  assert.deepEqual(hypeCard.blocks[0].items, [
    { label: 'Active trainers', value: '7' },
    { label: 'Next level', value: '10 trainers' },
  ])
})
