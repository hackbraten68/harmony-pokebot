import test from 'node:test'
import assert from 'node:assert/strict'

import { simulateEconomy } from '../scripts/simulate-economy.mjs'

function run(options = {}) {
  return simulateEconomy({ days: 20, profiles: ['casual'], ...options })
}

test('economy simulation is deterministic for a seed', () => {
  assert.deepEqual(run({ seed: 7, mode: 'gamezone' }), run({ seed: 7, mode: 'gamezone' }))
})

test('the game zone produces far more catches than ambient spawns', () => {
  const [gamezone] = run({ mode: 'gamezone', seed: 1 })
  const [ambient] = run({ mode: 'ambient', seed: 1 })
  assert.ok(
    gamezone.results[0].totals.catches > ambient.results[0].totals.catches,
    'faster spawns must lead to more catches',
  )
})

test('more simultaneous trainers means fewer spawns per player', () => {
  const solo = run({ mode: 'gamezone', activePlayers: 1, seed: 3 })[0].results[0]
  const crowd = run({ mode: 'gamezone', activePlayers: 4, seed: 3 })[0].results[0]
  assert.ok(crowd.totals.catches < solo.totals.catches)
})

test('the hypothesis preset mints fewer coins than the current economy', () => {
  const current = run({ mode: 'gamezone', preset: 'current', seed: 5 })[0].results[0]
  const hypothesis = run({ mode: 'gamezone', preset: 'hypothesis', seed: 5 })[0].results[0]
  assert.ok(hypothesis.totals.coinsEarned < current.totals.coinsEarned)
})

test('balances never go negative and snapshots are ordered', () => {
  const [scenario] = simulateEconomy({ days: 90, profiles: ['regular'], mode: 'gamezone', seed: 9 })
  const result = scenario.results[0]
  for (const snapshot of result.snapshots) assert.ok(snapshot.coins >= 0)
  assert.deepEqual(result.snapshots.map((snapshot) => snapshot.day), [30, 60, 90])
})
