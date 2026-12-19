// Reads and validates environment + central game balancing configuration.
import { DEFAULT_POKEDEX_ASSET_BASE_URL } from './pokedex-assets.mjs'

function parseList(raw) {
  if (!raw) return []
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function parsePositiveNumber(raw, fallback, label = 'number') {
  if (raw === undefined || raw === null || raw === '') return fallback
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`${label} must be a positive number, got "${raw}"`)
  }
  return num
}

function parseNonNegativeNumber(raw, fallback, label = 'number') {
  if (raw === undefined || raw === null || raw === '') return fallback
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`${label} must be a non-negative number, got "${raw}"`)
  }
  return num
}

function parseBoolean(raw, fallback, label = 'boolean') {
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = String(raw).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(value)) return true
  if (['0', 'false', 'no', 'off'].includes(value)) return false
  throw new Error(`${label} must be true or false, got "${raw}"`)
}

function parseChoice(raw, allowed, fallback, label) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = String(raw).trim().toLowerCase()
  if (!allowed.includes(value)) {
    throw new Error(`${label} must be one of ${allowed.join(', ')}, got "${raw}"`)
  }
  return value
}

function parseAnimationUrl(raw, fallback, label = 'URL') {
  if (raw === undefined || raw === null || raw.trim() === '') return fallback
  const trimmed = raw.trim()
  if (['off', 'none', 'false'].includes(trimmed.toLowerCase())) return null
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    throw new Error(`${label} must be an http(s) URL or "off", got "${raw}"`)
  }
  return trimmed
}

export const DEFAULT_CATCH_ANIMATION_URLS = Object.freeze({
  success:
    'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/animations/catch-generic-success-v1.gif',
  fail:
    'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/animations/catch-generic-fail-v1.gif',
})

export const BALLS = Object.freeze({
  pokeball: Object.freeze({
    id: 'pokeball',
    name: 'Poké Ball',
    aliases: Object.freeze(['pokeball', 'poke', 'pb']),
    price: 25,
    multiplier: 1.0,
  }),
  greatball: Object.freeze({
    id: 'greatball',
    name: 'Great Ball',
    aliases: Object.freeze(['greatball', 'great', 'gb']),
    price: 75,
    multiplier: 1.5,
  }),
  ultraball: Object.freeze({
    id: 'ultraball',
    name: 'Ultra Ball',
    aliases: Object.freeze(['ultraball', 'ultra', 'ub']),
    price: 200,
    multiplier: 2.0,
  }),
})

export const RARITIES = Object.freeze({
  common: Object.freeze({
    id: 'common',
    label: 'Common',
    spawnWeight: 60,
    baseCatchChance: 0.6,
    catchCoins: 25,
  }),
  uncommon: Object.freeze({
    id: 'uncommon',
    label: 'Uncommon',
    spawnWeight: 30,
    baseCatchChance: 0.4,
    catchCoins: 50,
  }),
  rare: Object.freeze({
    id: 'rare',
    label: 'Rare',
    spawnWeight: 9,
    baseCatchChance: 0.2,
    catchCoins: 150,
  }),
  legendary: Object.freeze({
    id: 'legendary',
    label: 'Legendary',
    spawnWeight: 1,
    baseCatchChance: 0.05,
    catchCoins: 500,
  }),
})

export const DEFAULT_MILESTONES = Object.freeze([
  Object.freeze({ count: 25, coins: 250, items: Object.freeze({ greatball: 3 }) }),
  Object.freeze({ count: 50, coins: 500, items: Object.freeze({ ultraball: 3 }) }),
  Object.freeze({ count: 100, coins: 1500, items: Object.freeze({ ultraball: 10 }) }),
  Object.freeze({ count: 151, coins: 5000, items: Object.freeze({ ultraball: 25 }) }),
])

export function resolveBall(input) {
  if (!input) return BALLS.pokeball
  const normalized = String(input).trim().toLowerCase().replace(/[\s_-]+/g, '')
  for (const ball of Object.values(BALLS)) {
    if (ball.id === normalized || ball.aliases.includes(normalized)) {
      return ball
    }
  }
  return null
}

export function createGameConfig(env = {}) {
  const spawnMinMinutes = parsePositiveNumber(env.SPAWN_MIN_MINUTES, 20)
  const spawnMaxMinutes = parsePositiveNumber(env.SPAWN_MAX_MINUTES, Math.max(40, spawnMinMinutes))
  if (spawnMaxMinutes < spawnMinMinutes) {
    throw new Error('SPAWN_MAX_MINUTES must be >= SPAWN_MIN_MINUTES')
  }
  const gameZoneSpawnMinMinutes = parsePositiveNumber(env.GAME_SPAWN_MIN_MINUTES, 10, 'GAME_SPAWN_MIN_MINUTES')
  const gameZoneSpawnMaxMinutes = parsePositiveNumber(
    env.GAME_SPAWN_MAX_MINUTES,
    Math.max(15, gameZoneSpawnMinMinutes),
    'GAME_SPAWN_MAX_MINUTES',
  )
  if (gameZoneSpawnMaxMinutes < gameZoneSpawnMinMinutes) {
    throw new Error('GAME_SPAWN_MAX_MINUTES must be >= GAME_SPAWN_MIN_MINUTES')
  }
  const antiRepeatHistory = Math.trunc(
    parsePositiveNumber(env.ANTI_REPEAT_HISTORY, 10, 'ANTI_REPEAT_HISTORY'),
  )
  if (antiRepeatHistory < 1 || antiRepeatHistory > 150) {
    throw new Error('ANTI_REPEAT_HISTORY must be between 1 and 150')
  }
  const quickSpawnMinMinutes = parseNonNegativeNumber(
    env.QUICK_SPAWN_MIN_MINUTES,
    5,
    'QUICK_SPAWN_MIN_MINUTES',
  )
  const quickSpawnMaxMinutes = parseNonNegativeNumber(
    env.QUICK_SPAWN_MAX_MINUTES,
    Math.max(10, quickSpawnMinMinutes),
    'QUICK_SPAWN_MAX_MINUTES',
  )
  if (quickSpawnMaxMinutes < quickSpawnMinMinutes) {
    throw new Error('QUICK_SPAWN_MAX_MINUTES must be >= QUICK_SPAWN_MIN_MINUTES')
  }

  const balls = Object.fromEntries(
    Object.entries(BALLS).map(([id, ball]) => [
      id,
      Object.freeze({
        ...ball,
        price: Math.trunc(parsePositiveNumber(env[`${id.toUpperCase()}_PRICE`], ball.price, `${id.toUpperCase()}_PRICE`)),
      }),
    ]),
  )

  return {
    startingCoins: 200,
    startingItems: { pokeball: 10 },
    balls,
    rarities: RARITIES,
    milestones: DEFAULT_MILESTONES,
    firstCatchMultiplier: 3,
    maxCatchChance: 0.9,
    shinyOdds: Math.trunc(parsePositiveNumber(env.SHINY_ODDS, 512)),
    maxThrowsPerSpawn: Math.trunc(parsePositiveNumber(env.MAX_THROWS_PER_SPAWN, 3)),
    throwCooldownMs: parsePositiveNumber(env.THROW_COOLDOWN_SECONDS, 3) * 1000,
    spawnMinMs: spawnMinMinutes * 60_000,
    spawnMaxMs: spawnMaxMinutes * 60_000,
    gameZoneSpawnMinMs: gameZoneSpawnMinMinutes * 60_000,
    gameZoneSpawnMaxMs: gameZoneSpawnMaxMinutes * 60_000,
    quickSpawnMinMs: quickSpawnMinMinutes * 60_000,
    quickSpawnMaxMs: quickSpawnMaxMinutes * 60_000,
    spawnWindowMs: parsePositiveNumber(env.SPAWN_WINDOW_SECONDS, 120) * 1000,
    activeChannelWindowMs: parsePositiveNumber(env.ACTIVE_CHANNEL_WINDOW_MINUTES, 30) * 60_000,
    antiRepeatHistory,
    chatCoinReward: Math.trunc(parsePositiveNumber(env.CHAT_COIN_REWARD, 5, 'CHAT_COIN_REWARD')),
    chatCoinCooldownMs: parsePositiveNumber(env.CHAT_COIN_COOLDOWN_SECONDS, 60) * 1000,
    chatCoinDailyCap: Math.trunc(parsePositiveNumber(env.CHAT_COIN_DAILY_CAP, 150)),
    chatCoinMinLength: Math.trunc(parsePositiveNumber(env.CHAT_COIN_MIN_LENGTH, 5)),
    dailyRewardCoins: Math.trunc(parsePositiveNumber(env.DAILY_REWARD_COINS, 100)),
    dailyCooldownMs: parsePositiveNumber(env.DAILY_COOLDOWN_HOURS, 24) * 3_600_000,
    maxBuyQuantity: Math.trunc(parsePositiveNumber(env.MAX_BUY_QUANTITY, 100)),
    catchAnimations: {
      success: parseAnimationUrl(
        env.CATCH_ANIMATION_SUCCESS_URL,
        DEFAULT_CATCH_ANIMATION_URLS.success,
        'CATCH_ANIMATION_SUCCESS_URL',
      ),
      fail: parseAnimationUrl(
        env.CATCH_ANIMATION_FAIL_URL,
        DEFAULT_CATCH_ANIMATION_URLS.fail,
        'CATCH_ANIMATION_FAIL_URL',
      ),
    },
  }
}

export function loadConfig(env = process.env) {
  const token = env.HARMONY_BOT_TOKEN?.trim()
  const url = env.HARMONY_URL?.trim()

  if (!token) throw new Error('HARMONY_BOT_TOKEN is not set (see .env.example)')
  if (!url) throw new Error('HARMONY_URL is not set (see .env.example)')

  const baseUrl = url.replace(/\/+$/, '')
  const spawnChannelList = parseList(env.SPAWN_CHANNELS)
  // "*" is the explicit server-wide opt-in; an empty list already means all
  // channels the bot can see.
  const spawnChannels = spawnChannelList.includes('*') ? [] : spawnChannelList
  const adminUserIds = new Set(parseList(env.ADMIN_USER_IDS))
  const spawnMode = parseChoice(env.SPAWN_MODE, ['ambient', 'gamezone', 'both'], 'both', 'SPAWN_MODE')
  const gameZoneMaxActiveSpawns = Math.trunc(
    parsePositiveNumber(env.GAME_MAX_ACTIVE_SPAWNS, 1, 'GAME_MAX_ACTIVE_SPAWNS'),
  )
  if (gameZoneMaxActiveSpawns !== 1) {
    throw new Error('GAME_MAX_ACTIVE_SPAWNS must be 1 in the current schema')
  }
  const game = createGameConfig(env)

  return {
    token,
    baseUrl,
    apiUrl: `${baseUrl}/bot-gateway/api/v1`,
    gatewayUrl: `${baseUrl.replace(/^http/, 'ws')}/bot-gateway/gateway`,
    dbPath: env.DB_PATH?.trim() || './data/harmony-bot.db',
    backupDir: env.BACKUP_DIR?.trim() || './data/backups',
    spawnChannels,
    spawnMode,
    serverId: env.HARMONY_SERVER_ID?.trim() || null,
    gameZone: {
      serverId: env.HARMONY_SERVER_ID?.trim() || null,
      categoryId: env.GAME_CATEGORY_ID?.trim() || null,
      channelIds: parseList(env.GAME_CHANNEL_IDS),
      rotation: parseChoice(env.GAME_ROTATION, ['round-robin', 'random'], 'round-robin', 'GAME_ROTATION'),
      maxActiveSpawns: gameZoneMaxActiveSpawns,
      requireActivity: parseBoolean(env.GAME_REQUIRE_ACTIVITY, false, 'GAME_REQUIRE_ACTIVITY'),
      spawnMinMs: game.gameZoneSpawnMinMs,
      spawnMaxMs: game.gameZoneSpawnMaxMs,
    },
    adminUserIds,
    pokedexAssetBaseUrl: env.POKEDEX_ASSET_BASE_URL?.trim() || DEFAULT_POKEDEX_ASSET_BASE_URL,
    emojiNames: Object.fromEntries(
      Object.keys(BALLS).map((id) => [
        id,
        env[`${id.toUpperCase()}_EMOJI_NAME`]?.trim() || id,
      ]),
    ),
    game,
  }
}
