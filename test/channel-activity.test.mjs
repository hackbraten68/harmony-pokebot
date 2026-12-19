import test from 'node:test'
import assert from 'node:assert/strict'

import { shouldTrackChannelActivity } from '../src/channel-activity.mjs'

const options = { botId: 'bot-1', spawnChannels: [] }

function humanMessage(overrides = {}) {
  return {
    id: 'message-1',
    type: 0,
    channel_id: 'channel-1',
    author: { id: 'user-1', bot: false },
    ...overrides,
  }
}

test('tracks human messages only in regular text channels', () => {
  assert.equal(shouldTrackChannelActivity(humanMessage({ channel_type: 'text' }), options), true)
  assert.equal(shouldTrackChannelActivity(humanMessage({ type: 1 }), options), false)
  assert.equal(shouldTrackChannelActivity(humanMessage({ is_system: true }), options), false)
  assert.equal(shouldTrackChannelActivity(humanMessage({ thread_id: 'thread-1' }), options), false)
  assert.equal(shouldTrackChannelActivity(humanMessage({ channel_type: 'voice' }), options), false)
})

test('ignores all bot messages and messages from the bot itself', () => {
  assert.equal(shouldTrackChannelActivity(humanMessage({ author: { id: 'user-2', bot: true } }), options), false)
  assert.equal(shouldTrackChannelActivity(humanMessage({ author: { id: 'bot-1', bot: true } }), options), false)
})

test('enforces SPAWN_CHANNELS when configured and accepts any visible text channel otherwise', () => {
  const message = humanMessage()
  assert.equal(shouldTrackChannelActivity(message, options), true)
  assert.equal(shouldTrackChannelActivity(message, { ...options, spawnChannels: ['channel-2'] }), false)
  assert.equal(shouldTrackChannelActivity(message, { ...options, spawnChannels: ['channel-1'] }), true)
})

test('rejects malformed or non-text message payloads', () => {
  assert.equal(shouldTrackChannelActivity(null, options), false)
  assert.equal(shouldTrackChannelActivity(humanMessage({ author: null }), options), false)
  assert.equal(shouldTrackChannelActivity(humanMessage({ channel_id: null }), options), false)
})
