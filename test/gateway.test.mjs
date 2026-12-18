import test from 'node:test'
import assert from 'node:assert/strict'

import { createGateway } from '../src/gateway.mjs'

class FakeWebSocket {
  static instances = []

  constructor(url) {
    this.url = url
    this.listeners = new Map()
    FakeWebSocket.instances.push(this)
  }

  addEventListener(name, callback) {
    const listeners = this.listeners.get(name) ?? []
    listeners.push(callback)
    this.listeners.set(name, listeners)
  }

  send() {}

  close(code) {
    this.emit('close', { code, reason: 'client close' })
  }

  emit(name, event) {
    for (const callback of this.listeners.get(name) ?? []) callback(event)
  }
}

test('cancels a pending reconnect during shutdown', async () => {
  FakeWebSocket.instances = []
  const gateway = createGateway({
    gatewayUrl: 'wss://harmony.example/gateway',
    token: 'test-token',
    WebSocketImpl: FakeWebSocket,
    log: { log: () => {}, error: () => {} },
  })

  gateway.start()
  FakeWebSocket.instances[0].emit('close', { code: 1000, reason: 'remote close' })
  gateway.stop()
  await new Promise((resolve) => setTimeout(resolve, 1100))

  assert.equal(FakeWebSocket.instances.length, 1)
})
