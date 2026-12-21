import test from 'node:test'
import assert from 'node:assert/strict'

import { createApi } from '../src/api.mjs'

test('registers slash commands with PUT /commands using bot authentication', async () => {
  const calls = []
  const api = createApi({
    apiUrl: 'https://harmony.example/bot-gateway/api/v1',
    token: 'test-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async () => [] }
    },
  })
  const definitions = [{ name: 'start', description: 'Register your player profile', options: [] }]

  await api.registerCommands(definitions)

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://harmony.example/bot-gateway/api/v1/commands')
  assert.equal(calls[0].options.method, 'PUT')
  assert.equal(calls[0].options.headers.Authorization, 'Bot test-token')
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(calls[0].options.body), definitions)
})

test('deletes a message through DELETE /messages/{id}', async () => {
  const calls = []
  const api = createApi({
    apiUrl: 'https://harmony.example/bot-gateway/api/v1',
    token: 'test-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 204, json: async () => null }
    },
  })

  await api.deleteMessage('message-1')

  assert.equal(calls[0].url, 'https://harmony.example/bot-gateway/api/v1/messages/message-1')
  assert.equal(calls[0].options.method, 'DELETE')
})

test('defers an interaction privately and edits its response', async () => {
  const calls = []
  const api = createApi({
    apiUrl: 'https://harmony.example/bot-gateway/api/v1',
    token: 'test-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 204, json: async () => null }
    },
  })

  await api.deferInteraction('interaction-2')
  await api.editInteractionResponse('interaction-2', 'Coins: 200')

  assert.equal(calls[0].url, 'https://harmony.example/bot-gateway/api/v1/interactions/interaction-2/callback')
  assert.deepEqual(JSON.parse(calls[0].options.body), { type: 5, data: { flags: 64 } })
  assert.equal(calls[1].options.method, 'PATCH')
  assert.equal(calls[1].url, 'https://harmony.example/bot-gateway/api/v1/interactions/interaction-2/response')
  assert.deepEqual(JSON.parse(calls[1].options.body), { content: 'Coins: 200' })
})

test('answers an interaction privately using callback type 4 and flag 64', async () => {
  const calls = []
  const api = createApi({
    apiUrl: 'https://harmony.example/bot-gateway/api/v1',
    token: 'test-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 204, json: async () => null }
    },
  })

  await api.respondToInteraction('interaction-1', 'Your balance: 200 coins')

  assert.equal(calls[0].url, 'https://harmony.example/bot-gateway/api/v1/interactions/interaction-1/callback')
  assert.equal(calls[0].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    type: 4,
    data: { content: 'Your balance: 200 coins', flags: 64 },
  })
})

test('aborts timed-out and in-flight REST requests', async () => {
  const api = createApi({
    apiUrl: 'https://harmony.example/bot-gateway/api/v1',
    token: 'test-token',
    timeoutMs: 10,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('fetch aborted')), { once: true })
    }),
  })

  await assert.rejects(api.request('GET', '/slow'), /request aborted/)

  const pending = api.request('GET', '/pending')
  api.abortPendingRequests()
  await assert.rejects(pending, /request aborted/)
})
