import test from 'node:test'
import assert from 'node:assert/strict'

import { qualifiesForChatCoins, shouldTrackChannelActivity } from '../src/channel-activity.mjs'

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

test('qualifies chat-coin messages by length and ignores bots, systems and threads', () => {
  const coinOptions = { botId: 'bot-1', minLength: 5 }
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'hello world' }), coinOptions), true)
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'hey' }), coinOptions), false)
  assert.equal(qualifiesForChatCoins(humanMessage({ content: '   a   b   ' }), coinOptions), false)
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'a b c d e' }), coinOptions), true)
  assert.equal(
    qualifiesForChatCoins(humanMessage({ content_raw: [{ type: 'text', text: 'long enough text' }] }), coinOptions),
    true,
  )
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'hello world', author: { id: 'user-2', bot: true } }), coinOptions), false)
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'hello world', is_system: true }), coinOptions), false)
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'hello world', thread_id: 'thread-1' }), coinOptions), false)
  // Chat coins are not restricted to SPAWN_CHANNELS.
  assert.equal(qualifiesForChatCoins(humanMessage({ content: 'hello world' }), { ...coinOptions, spawnChannels: ['other'] }), true)
})
