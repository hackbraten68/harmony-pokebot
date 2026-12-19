import test from 'node:test'
import assert from 'node:assert/strict'

import { createShutdownHandler } from '../src/shutdown.mjs'

test('stops the gateway and closes SQLite exactly once', () => {
  const calls = []
  const shutdown = createShutdownHandler({
    api: { abortPendingRequests: () => calls.push('api') },
    scheduler: { stop: () => calls.push('scheduler') },
    gateway: { stop: () => calls.push('gateway') },
    database: { close: () => calls.push('database') },
    log: { log: () => {}, error: () => {} },
  })

  shutdown('SIGTERM')
  shutdown('SIGINT')

  assert.deepEqual(calls, ['api', 'scheduler', 'gateway', 'database'])
})

test('closes SQLite even if gateway shutdown throws', () => {
  const calls = []
  const shutdown = createShutdownHandler({
    gateway: { stop: () => { throw new Error('socket close failed') } },
    database: { close: () => calls.push('database') },
    log: { log: () => {}, error: () => {} },
  })

  assert.doesNotThrow(() => shutdown('SIGTERM'))
  assert.deepEqual(calls, ['database'])
})
