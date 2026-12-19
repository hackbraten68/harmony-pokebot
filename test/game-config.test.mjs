import test from 'node:test'
import assert from 'node:assert/strict'

import { createGameConfig } from '../src/config.mjs'

test('configures spawn intervals and anti-repeat history within Gen I bounds', () => {
  const defaults = createGameConfig({})
  assert.equal(defaults.spawnMinMs, 20 * 60_000)
  assert.equal(defaults.spawnMaxMs, 40 * 60_000)
  assert.equal(defaults.antiRepeatHistory, 10)

  const custom = createGameConfig({
    SPAWN_MIN_MINUTES: '5',
    SPAWN_MAX_MINUTES: '15',
    ANTI_REPEAT_HISTORY: '150',
  })
  assert.equal(custom.spawnMinMs, 5 * 60_000)
  assert.equal(custom.spawnMaxMs, 15 * 60_000)
  assert.equal(custom.antiRepeatHistory, 150)
})

test('configures a shortened first spawn after inactivity and allows disabling it', () => {
  const defaults = createGameConfig({})
  assert.equal(defaults.quickSpawnMinMs, 5 * 60_000)
  assert.equal(defaults.quickSpawnMaxMs, 10 * 60_000)

  const disabled = createGameConfig({ QUICK_SPAWN_MIN_MINUTES: '0', QUICK_SPAWN_MAX_MINUTES: '0' })
  assert.equal(disabled.quickSpawnMaxMs, 0)

  assert.throws(
    () => createGameConfig({ QUICK_SPAWN_MIN_MINUTES: '20', QUICK_SPAWN_MAX_MINUTES: '10' }),
    /QUICK_SPAWN_MAX_MINUTES/,
  )
})

test('rejects invalid spawn interval order and impossible anti-repeat history', () => {
  assert.throws(() => createGameConfig({ SPAWN_MIN_MINUTES: '45', SPAWN_MAX_MINUTES: '40' }), /SPAWN_MAX_MINUTES/)
  assert.throws(() => createGameConfig({ ANTI_REPEAT_HISTORY: '0' }), /ANTI_REPEAT_HISTORY/)
  assert.throws(() => createGameConfig({ ANTI_REPEAT_HISTORY: '151' }), /ANTI_REPEAT_HISTORY/)
})
