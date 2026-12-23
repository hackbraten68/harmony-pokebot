import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createGameConfig,
  DEFAULT_CATCH_ANIMATION_URLS,
  DEFAULT_EVENT_ANIMATION_URLS,
  loadConfig,
  resolveCatchAnimation,
  resolveEventAnimation,
} from '../src/config.mjs'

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

test('configures the game zone spawn interval separately from ambient spawns', () => {
  const defaults = createGameConfig({})
  assert.equal(defaults.gameZoneSpawnMinMs, 60_000)
  assert.equal(defaults.gameZoneSpawnMaxMs, 2 * 60_000)

  const weekend = createGameConfig({ GAME_SPAWN_MIN_MINUTES: '3', GAME_SPAWN_MAX_MINUTES: '5' })
  assert.equal(weekend.gameZoneSpawnMinMs, 3 * 60_000)
  assert.equal(weekend.gameZoneSpawnMaxMs, 5 * 60_000)
  assert.equal(weekend.spawnMinMs, 20 * 60_000, 'ambient timing is unaffected')

  assert.throws(
    () => createGameConfig({ GAME_SPAWN_MIN_MINUTES: '9', GAME_SPAWN_MAX_MINUTES: '8' }),
    /GAME_SPAWN_MAX_MINUTES/,
  )
})

test('rejects invalid spawn interval order and impossible anti-repeat history', () => {
  assert.throws(() => createGameConfig({ SPAWN_MIN_MINUTES: '45', SPAWN_MAX_MINUTES: '40' }), /SPAWN_MAX_MINUTES/)
  assert.throws(() => createGameConfig({ ANTI_REPEAT_HISTORY: '0' }), /ANTI_REPEAT_HISTORY/)
  assert.throws(() => createGameConfig({ ANTI_REPEAT_HISTORY: '151' }), /ANTI_REPEAT_HISTORY/)
})

test('configures the approved economy defaults and allows overrides', () => {
  const defaults = createGameConfig({})
  assert.equal(defaults.balls.pokeball.price, 25)
  assert.equal(defaults.balls.greatball.price, 75)
  assert.equal(defaults.balls.ultraball.price, 200)
  assert.equal(defaults.chatCoinReward, 5)
  assert.equal(defaults.chatCoinCooldownMs, 60_000)
  assert.equal(defaults.chatCoinDailyCap, 150)
  assert.equal(defaults.chatCoinMinLength, 5)
  assert.equal(defaults.dailyRewardCoins, 100)
  assert.equal(defaults.maxBuyQuantity, 100)

  const custom = createGameConfig({
    GREATBALL_PRICE: '80',
    CHAT_COIN_REWARD: '7',
    CHAT_COIN_COOLDOWN_SECONDS: '90',
    CHAT_COIN_DAILY_CAP: '120',
  })
  assert.equal(custom.balls.greatball.price, 80)
  assert.equal(custom.balls.pokeball.price, 25)
  assert.equal(custom.chatCoinReward, 7)
  assert.equal(custom.chatCoinCooldownMs, 90_000)
  assert.equal(custom.chatCoinDailyCap, 120)
})

test('configures default catch animation URLs and supports overriding or disabling them', () => {
  const defaults = createGameConfig({})
  assert.equal(defaults.catchAnimations.success, DEFAULT_CATCH_ANIMATION_URLS.success)
  assert.equal(defaults.catchAnimations.fail, DEFAULT_CATCH_ANIMATION_URLS.fail)
  for (const ball of ['greatball', 'ultraball', 'masterball']) {
    assert.equal(
      defaults.catchAnimations.byBall[ball].success,
      DEFAULT_CATCH_ANIMATION_URLS.byBall[ball].success,
    )
    assert.equal(
      defaults.catchAnimations.byBall[ball].fail,
      DEFAULT_CATCH_ANIMATION_URLS.byBall[ball].fail,
    )
  }
  assert.equal(defaults.catchAnimations.byBall.pokeball.success, DEFAULT_CATCH_ANIMATION_URLS.success)

  const disabled = createGameConfig({
    CATCH_ANIMATION_SUCCESS_URL: 'off',
    CATCH_ANIMATION_FAIL_URL: 'none',
  })
  assert.equal(disabled.catchAnimations.success, null)
  assert.equal(disabled.catchAnimations.fail, null)
  assert.equal(disabled.catchAnimations.byBall.pokeball.success, null)
  assert.equal(
    disabled.catchAnimations.byBall.greatball.success,
    DEFAULT_CATCH_ANIMATION_URLS.byBall.greatball.success,
    'generic off does not disable ball-specific defaults',
  )

  const custom = createGameConfig({
    CATCH_ANIMATION_SUCCESS_URL: 'https://cdn.example.com/success.gif',
  })
  assert.equal(custom.catchAnimations.success, 'https://cdn.example.com/success.gif')
  assert.equal(custom.catchAnimations.fail, DEFAULT_CATCH_ANIMATION_URLS.fail)
  assert.equal(custom.catchAnimations.byBall.pokeball.success, 'https://cdn.example.com/success.gif')

  assert.throws(
    () => createGameConfig({ CATCH_ANIMATION_FAIL_URL: 'not-a-url' }),
    /CATCH_ANIMATION_FAIL_URL/,
  )
})

test('resolves per-ball catch animations with a generic fallback', () => {
  const config = createGameConfig({
    CATCH_ANIMATION_GREATBALL_SUCCESS_URL: 'https://cdn.example.com/great-success.gif',
  })
  assert.equal(
    config.catchAnimations.byBall.greatball.success,
    'https://cdn.example.com/great-success.gif',
  )
  assert.equal(
    config.catchAnimations.byBall.greatball.fail,
    DEFAULT_CATCH_ANIMATION_URLS.byBall.greatball.fail,
  )
  assert.equal(
    config.catchAnimations.byBall.pokeball.success,
    DEFAULT_CATCH_ANIMATION_URLS.success,
  )
  assert.equal(
    resolveCatchAnimation(config.catchAnimations, 'greatball', 'success'),
    'https://cdn.example.com/great-success.gif',
  )
  assert.equal(
    resolveCatchAnimation(config.catchAnimations, 'ultraball', 'success'),
    DEFAULT_CATCH_ANIMATION_URLS.byBall.ultraball.success,
  )
  assert.equal(
    resolveCatchAnimation(config.catchAnimations, 'pokeball', 'success'),
    DEFAULT_CATCH_ANIMATION_URLS.success,
  )

  const off = createGameConfig({ CATCH_ANIMATION_MASTERBALL_FAIL_URL: 'off' })
  assert.equal(resolveCatchAnimation(off.catchAnimations, 'masterball', 'fail'), null)
  assert.throws(() => resolveCatchAnimation(off.catchAnimations, 'masterball', 'nope'), /outcome/)
})

test('configures catch drops and allows disabling them', () => {
  const defaults = createGameConfig({})
  assert.equal(defaults.catchDrops.chance, 0.35)
  assert.equal(defaults.catchDrops.entries.find((entry) => entry.item === 'rare-lure').weight, 0.4)
  assert.equal(defaults.catchDrops.entries.find((entry) => entry.item === 'pokeball').weight, 60)

  assert.equal(createGameConfig({ CATCH_DROP_CHANCE: '0' }).catchDrops.chance, 0)
  assert.equal(createGameConfig({ CATCH_DROP_CHANCE: '1' }).catchDrops.chance, 1)
  assert.throws(() => createGameConfig({ CATCH_DROP_CHANCE: '1.5' }), /CATCH_DROP_CHANCE/)
  assert.throws(() => createGameConfig({ CATCH_DROP_CHANCE: 'nope' }), /CATCH_DROP_CHANCE/)
})

test('configures event animation URLs and supports overriding or disabling them', () => {
  const defaults = createGameConfig({})
  for (const event of ['daily', 'shiny', 'legendary', 'exchange', 'egg']) {
    assert.equal(defaults.eventAnimations[event], DEFAULT_EVENT_ANIMATION_URLS[event])
    assert.match(DEFAULT_EVENT_ANIMATION_URLS[event], /-v2\.gif$/)
  }
  assert.equal(defaults.eventAnimations.trade, DEFAULT_EVENT_ANIMATION_URLS.trade)
  assert.match(DEFAULT_EVENT_ANIMATION_URLS.trade, /trade-link-cable-classic-v1\.gif$/)

  const custom = createGameConfig({
    EVENT_ANIMATION_DAILY_URL: 'https://cdn.example.com/daily.gif',
    EVENT_ANIMATION_SHINY_URL: 'off',
  })
  assert.equal(custom.eventAnimations.daily, 'https://cdn.example.com/daily.gif')
  assert.equal(custom.eventAnimations.shiny, null)
  assert.equal(custom.eventAnimations.legendary, DEFAULT_EVENT_ANIMATION_URLS.legendary)

  assert.throws(
    () => createGameConfig({ EVENT_ANIMATION_EXCHANGE_URL: 'not-a-url' }),
    /EVENT_ANIMATION_EXCHANGE_URL/,
  )

  assert.equal(resolveEventAnimation(custom.eventAnimations, 'daily'), 'https://cdn.example.com/daily.gif')
  assert.equal(resolveEventAnimation(custom.eventAnimations, 'shiny'), null)
  assert.throws(() => resolveEventAnimation(custom.eventAnimations, 'nope'), /unknown event animation/)
})

test('loads announcement channel IDs from the environment', () => {
  const base = { HARMONY_URL: 'https://harmony.example.com', HARMONY_BOT_TOKEN: 'token' }
  const config = loadConfig({
    ...base,
    ANNOUNCEMENT_CHANNEL_ID: ' ann ',
    TRAINER_GUIDE_CHANNEL_ID: 'guide',
    TRAINER_CHAT_CHANNEL_ID: 'chat',
  })
  assert.equal(config.announcementChannelId, 'ann')
  assert.equal(config.trainerGuideChannelId, 'guide')
  assert.equal(config.trainerChatChannelId, 'chat')
  const empty = loadConfig(base)
  assert.equal(empty.announcementChannelId, null)
  assert.equal(empty.trainerGuideChannelId, null)
  assert.equal(empty.trainerChatChannelId, null)
})

test('SPAWN_CHANNELS=* opts into server-wide spawns and an empty list means all channels', () => {
  const base = { HARMONY_URL: 'https://harmony.example.com', HARMONY_BOT_TOKEN: 'token' }
  assert.deepEqual(loadConfig({ ...base, SPAWN_CHANNELS: '*' }).spawnChannels, [])
  assert.deepEqual(loadConfig({ ...base, SPAWN_CHANNELS: '*,channel-1' }).spawnChannels, [])
  assert.deepEqual(loadConfig({ ...base, SPAWN_CHANNELS: 'channel-1,channel-2' }).spawnChannels, ['channel-1', 'channel-2'])
  assert.deepEqual(loadConfig(base).spawnChannels, [])
})

test('configures retention windows', () => {
  const base = { HARMONY_URL: 'https://harmony.example.com', HARMONY_BOT_TOKEN: 'token' }
  const defaults = loadConfig(base).retention
  assert.equal(defaults.messageDays, 30)
  assert.equal(defaults.spawnDays, 90)
  assert.equal(defaults.transactionDays, 365)
  assert.equal(defaults.intervalMs, 86_400_000)

  const custom = loadConfig({
    ...base,
    MESSAGE_RETENTION_DAYS: '7',
    SPAWN_RETENTION_DAYS: '0',
    RETENTION_INTERVAL_HOURS: '6',
  }).retention
  assert.equal(custom.messageDays, 7)
  assert.equal(custom.spawnDays, 0)
  assert.equal(custom.intervalMs, 6 * 3_600_000)
})

test('parses Safari Zone channel IDs for flee lines', () => {
  const base = { HARMONY_URL: 'https://harmony.example.com', HARMONY_BOT_TOKEN: 'token' }
  assert.deepEqual(loadConfig(base).safariChannelIds, [])
  assert.deepEqual(
    loadConfig({ ...base, SAFARI_CHANNEL_IDS: 'safari-1, safari-2' }).safariChannelIds,
    ['safari-1', 'safari-2'],
  )
  assert.deepEqual(
    loadConfig({ ...base, LURE_ANNOUNCEMENT_CHANNEL_IDS: 'lure-1, lure-2' })
      .lureAnnouncementChannelIds,
    ['lure-1', 'lure-2'],
  )
})

test('ball emoji names default to ball ids and can be overridden', () => {
  const base = { HARMONY_URL: 'https://harmony.example.com', HARMONY_BOT_TOKEN: 'token' }
  assert.deepEqual(loadConfig(base).emojiNames, {
    pokeball: 'pokeball',
    greatball: 'greatball',
    ultraball: 'ultraball',
    masterball: 'masterball',
  })
  assert.equal(
    loadConfig({ ...base, GREATBALL_EMOJI_NAME: 'superball' }).emojiNames.greatball,
    'superball',
  )
})
