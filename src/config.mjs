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

function parseHour(raw, fallback, label = 'hour') {
  const hour = Math.trunc(parseNonNegativeNumber(raw, fallback, label))
  if (hour > 23) throw new Error(`${label} must be between 0 and 23, got "${raw}"`)
  return hour
}

function parseChance(raw, fallback, label = 'chance') {
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} must be between 0 and 1, got "${raw}"`)
  }
  return value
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

const ANIMATION_ASSET_BASE =
  'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/animations/catch'
const EVENT_ANIMATION_ASSET_BASE =
  'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/animations/events'

export const DEFAULT_CATCH_ANIMATION_URLS = Object.freeze({
  success: `${ANIMATION_ASSET_BASE}/catch-generic-success-v2.gif`,
  fail: `${ANIMATION_ASSET_BASE}/catch-generic-fail-v2.gif`,
  // Balls with their own bundled GIF. Poké Ball intentionally has none and
  // uses the generic animation.
  byBall: Object.freeze({
    greatball: Object.freeze({
      success: `${ANIMATION_ASSET_BASE}/catch-greatball-success-v1.gif`,
      fail: `${ANIMATION_ASSET_BASE}/catch-greatball-fail-v1.gif`,
    }),
    ultraball: Object.freeze({
      success: `${ANIMATION_ASSET_BASE}/catch-ultraball-success-v1.gif`,
      fail: `${ANIMATION_ASSET_BASE}/catch-ultraball-fail-v1.gif`,
    }),
    masterball: Object.freeze({
      success: `${ANIMATION_ASSET_BASE}/catch-masterball-success-v1.gif`,
      fail: `${ANIMATION_ASSET_BASE}/catch-masterball-fail-v1.gif`,
    }),
  }),
})

// Ball-specific GIF first, then the generic default. An explicit "off" (null)
// for a ball stays off instead of falling back.
export function resolveCatchAnimation(catchAnimations, ballId, outcome) {
  if (outcome !== 'success' && outcome !== 'fail') {
    throw new TypeError('catch animation outcome must be "success" or "fail"')
  }
  const specific = ballId ? catchAnimations?.byBall?.[ballId]?.[outcome] : undefined
  if (specific !== undefined) return specific
  return catchAnimations?.[outcome] ?? null
}

// The polished v2 GIFs are the defaults; v1 files stay in the repository as
// an archive and can be referenced through the environment overrides.
export const EVENT_ANIMATION_KEYS = Object.freeze([
  'daily',
  'shiny',
  'legendary',
  'exchange',
  'trade',
  'egg',
])

export const DEFAULT_EVENT_ANIMATION_URLS = Object.freeze({
  daily: `${EVENT_ANIMATION_ASSET_BASE}/daily/daily-reward-gacha-capsule-v2.gif`,
  shiny: `${EVENT_ANIMATION_ASSET_BASE}/shiny/shiny-spawn-prism-v2.gif`,
  legendary: `${EVENT_ANIMATION_ASSET_BASE}/legendary/legendary-boss-spawn-meteor-v2.gif`,
  exchange: `${EVENT_ANIMATION_ASSET_BASE}/trade/trade-exchange-warp-portal-v2.gif`,
  trade: `${EVENT_ANIMATION_ASSET_BASE}/trade/trade-link-cable-classic-v1.gif`,
  // Reserved for the planned egg system; nothing renders it yet.
  egg: `${EVENT_ANIMATION_ASSET_BASE}/egg/egg-hatch-golden-shiny-v2.gif`,
})

export function resolveEventAnimation(eventAnimations, event) {
  if (!EVENT_ANIMATION_KEYS.includes(event)) {
    throw new TypeError(`unknown event animation "${event}"`)
  }
  return eventAnimations?.[event] ?? null
}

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
  // A guaranteed catch, earned through the daily prestige track. Never sold.
  masterball: Object.freeze({
    id: 'masterball',
    name: 'Master Ball',
    aliases: Object.freeze(['masterball', 'master', 'mb']),
    price: 10_000,
    multiplier: 255,
    guaranteed: true,
    purchasable: false,
  }),
})

export const RARITIES = Object.freeze({
  common: Object.freeze({
    id: 'common',
    label: 'Common',
    spawnWeight: 60,
    baseCatchChance: 0.6,
    catchCoins: 50,
  }),
  uncommon: Object.freeze({
    id: 'uncommon',
    label: 'Uncommon',
    spawnWeight: 30,
    baseCatchChance: 0.4,
    catchCoins: 75,
  }),
  rare: Object.freeze({
    id: 'rare',
    label: 'Rare',
    spawnWeight: 9,
    baseCatchChance: 0.2,
    catchCoins: 200,
  }),
  legendary: Object.freeze({
    id: 'legendary',
    label: 'Legendary',
    spawnWeight: 1,
    baseCatchChance: 0.05,
    catchCoins: 600,
  }),
})

// One roll per successful catch. Balls dominate on purpose; the lure entries
// are the rare payoff. Weights are relative, not percentages.
export const DEFAULT_CATCH_DROPS = Object.freeze({
  chance: 0.35,
  entries: Object.freeze([
    Object.freeze({ item: 'pokeball', weight: 60 }),
    Object.freeze({ item: 'greatball', weight: 25 }),
    Object.freeze({ item: 'ultraball', weight: 10 }),
    Object.freeze({ item: 'razz-berry', weight: 2 }),
    Object.freeze({ item: 'nanab-berry', weight: 1 }),
    Object.freeze({ item: 'lure', weight: 1.5 }),
    Object.freeze({ item: 'rare-lure', weight: 0.4 }),
    Object.freeze({ item: 'legendary-lure', weight: 0.1 }),
  ]),
})

export const DEFAULT_MILESTONES = Object.freeze([
  Object.freeze({ count: 25, coins: 250, items: Object.freeze({ greatball: 3 }) }),
  Object.freeze({ count: 50, coins: 500, items: Object.freeze({ ultraball: 3 }) }),
  Object.freeze({ count: 100, coins: 1500, items: Object.freeze({ ultraball: 10 }) }),
  Object.freeze({ count: 151, coins: 5000, items: Object.freeze({ ultraball: 25 }) }),
])

export const DEFAULT_TRADE_FEES = Object.freeze({
  common: 100,
  uncommon: 250,
  rare: 750,
  legendary: 2500,
})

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
  const gameZoneSpawnMinMinutes = parsePositiveNumber(env.GAME_SPAWN_MIN_MINUTES, 1, 'GAME_SPAWN_MIN_MINUTES')
  const gameZoneSpawnMaxMinutes = parsePositiveNumber(
    env.GAME_SPAWN_MAX_MINUTES,
    Math.max(2, gameZoneSpawnMinMinutes),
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

  const defaultAnimationSuccess = parseAnimationUrl(
    env.CATCH_ANIMATION_SUCCESS_URL,
    DEFAULT_CATCH_ANIMATION_URLS.success,
    'CATCH_ANIMATION_SUCCESS_URL',
  )
  const defaultAnimationFail = parseAnimationUrl(
    env.CATCH_ANIMATION_FAIL_URL,
    DEFAULT_CATCH_ANIMATION_URLS.fail,
    'CATCH_ANIMATION_FAIL_URL',
  )
  const starterBerries = Object.freeze({ 'razz-berry': 2, 'nanab-berry': 1 })

  return {
    startingCoins: 200,
    startingItems: { pokeball: 10, ...starterBerries },
    starterBerries,
    spawnEffectMaxMultiplier: parsePositiveNumber(env.SPAWN_EFFECT_MAX_MULTIPLIER, 4),
    spawnEffectMinAmbientMs:
      parseNonNegativeNumber(env.SPAWN_EFFECT_MIN_AMBIENT_MINUTES, 5) * 60_000,
    spawnEffectMinGameZoneMs:
      parseNonNegativeNumber(env.SPAWN_EFFECT_MIN_GAMEZONE_SECONDS, 120) * 1000,
    balls,
    rarities: RARITIES,
    milestones: DEFAULT_MILESTONES,
    catchDrops: {
      chance: parseChance(env.CATCH_DROP_CHANCE, DEFAULT_CATCH_DROPS.chance, 'CATCH_DROP_CHANCE'),
      entries: DEFAULT_CATCH_DROPS.entries,
    },
    firstCatchMultiplier: 3,
    maxCatchChance: 0.9,
    streakCoinStep: Math.trunc(parseNonNegativeNumber(env.STREAK_COIN_STEP, 2)),
    streakCoinCap: Math.trunc(parseNonNegativeNumber(env.STREAK_COIN_CAP, 25)),
    streakRewards: Object.freeze([
      Object.freeze({ streak: 2, item: 'pokeball', quantity: 1 }),
      Object.freeze({ streak: 5, item: 'greatball', quantity: 1 }),
      Object.freeze({ streak: 10, item: 'ultraball', quantity: 1 }),
      Object.freeze({ streak: 100, item: 'masterball', quantity: 1 }),
    ]),
    streakRepeat: Object.freeze({ every: 10, item: 'ultraball', quantity: 1 }),
    shinyOdds: Math.trunc(parsePositiveNumber(env.SHINY_ODDS, 512)),
    maxThrowsPerSpawn: Math.trunc(parsePositiveNumber(env.MAX_THROWS_PER_SPAWN, 3)),
    throwCooldownMs: parsePositiveNumber(env.THROW_COOLDOWN_SECONDS, 3) * 1000,
    spawnMinMs: spawnMinMinutes * 60_000,
    spawnMaxMs: spawnMaxMinutes * 60_000,
    gameZoneSpawnMinMs: gameZoneSpawnMinMinutes * 60_000,
    gameZoneSpawnMaxMs: gameZoneSpawnMaxMinutes * 60_000,
    quickSpawnMinMs: quickSpawnMinMinutes * 60_000,
    quickSpawnMaxMs: quickSpawnMaxMinutes * 60_000,
    spawnWindowMs: parsePositiveNumber(env.SPAWN_WINDOW_SECONDS, 180) * 1000,
    activeChannelWindowMs: parsePositiveNumber(env.ACTIVE_CHANNEL_WINDOW_MINUTES, 30) * 60_000,
    antiRepeatHistory,
    chatCoinReward: Math.trunc(parsePositiveNumber(env.CHAT_COIN_REWARD, 5, 'CHAT_COIN_REWARD')),
    chatCoinCooldownMs: parsePositiveNumber(env.CHAT_COIN_COOLDOWN_SECONDS, 60) * 1000,
    chatCoinDailyCap: Math.trunc(parsePositiveNumber(env.CHAT_COIN_DAILY_CAP, 150)),
    chatCoinMinLength: Math.trunc(parsePositiveNumber(env.CHAT_COIN_MIN_LENGTH, 5)),
    dailyRewardCoins: Math.trunc(parsePositiveNumber(env.DAILY_REWARD_COINS, 100)),
    dailyCooldownMs: parsePositiveNumber(env.DAILY_COOLDOWN_HOURS, 24) * 3_600_000,
    dailyCoinGrowth: Math.trunc(parseNonNegativeNumber(env.DAILY_COIN_GROWTH, 10)),
    dailyMaxStreak: Math.trunc(parsePositiveNumber(env.DAILY_MAX_STREAK, 30)),
    dailyPrestigeMultiplier: Math.trunc(parsePositiveNumber(env.DAILY_PRESTIGE_MULTIPLIER, 2)),
    dailyStreakRewards: Object.freeze([
      Object.freeze({ day: 7, coins: 200, items: Object.freeze({ greatball: 3, 'razz-berry': 2 }) }),
      Object.freeze({ day: 14, coins: 500, items: Object.freeze({ greatball: 5, 'razz-berry': 3 }) }),
      Object.freeze({ day: 21, coins: 800, items: Object.freeze({ ultraball: 3, 'nanab-berry': 3 }) }),
      Object.freeze({ day: 30, coins: 2000, items: Object.freeze({ masterball: 1 }) }),
    ]),
    dailyPrestigeTitles: Object.freeze(['Streak Geek', 'Streak Expert', 'Streak Master']),
    maxBuyQuantity: Math.trunc(parsePositiveNumber(env.MAX_BUY_QUANTITY, 100)),
    trading: Object.freeze({
      ttlMs: parsePositiveNumber(env.TRADE_TTL_MINUTES, 10, 'TRADE_TTL_MINUTES') * 60_000,
      dailyLimit: Math.trunc(parsePositiveNumber(env.TRADE_DAILY_LIMIT, 10, 'TRADE_DAILY_LIMIT')),
      legendaryDailyLimit: Math.trunc(
        parseNonNegativeNumber(
          env.TRADE_LEGENDARY_DAILY_LIMIT,
          1,
          'TRADE_LEGENDARY_DAILY_LIMIT',
        ),
      ),
      minAccountAgeMs:
        parseNonNegativeNumber(
          env.TRADE_MIN_ACCOUNT_AGE_HOURS,
          24,
          'TRADE_MIN_ACCOUNT_AGE_HOURS',
        ) * 3_600_000,
      minOwnCatches: Math.trunc(
        parseNonNegativeNumber(env.TRADE_MIN_OWN_CATCHES, 10, 'TRADE_MIN_OWN_CATCHES'),
      ),
      shinyFeeMultiplier: parsePositiveNumber(
        env.TRADE_SHINY_FEE_MULTIPLIER,
        2,
        'TRADE_SHINY_FEE_MULTIPLIER',
      ),
      fees: Object.freeze({
        common: Math.trunc(
          parseNonNegativeNumber(
            env.TRADE_FEE_COMMON,
            DEFAULT_TRADE_FEES.common,
            'TRADE_FEE_COMMON',
          ),
        ),
        uncommon: Math.trunc(
          parseNonNegativeNumber(
            env.TRADE_FEE_UNCOMMON,
            DEFAULT_TRADE_FEES.uncommon,
            'TRADE_FEE_UNCOMMON',
          ),
        ),
        rare: Math.trunc(
          parseNonNegativeNumber(env.TRADE_FEE_RARE, DEFAULT_TRADE_FEES.rare, 'TRADE_FEE_RARE'),
        ),
        legendary: Math.trunc(
          parseNonNegativeNumber(
            env.TRADE_FEE_LEGENDARY,
            DEFAULT_TRADE_FEES.legendary,
            'TRADE_FEE_LEGENDARY',
          ),
        ),
      }),
    }),
    catchAnimations: {
      success: defaultAnimationSuccess,
      fail: defaultAnimationFail,
      byBall: Object.fromEntries(
        Object.keys(BALLS).map((id) => {
          const prefix = `CATCH_ANIMATION_${id.toUpperCase()}`
          const ballDefaults = DEFAULT_CATCH_ANIMATION_URLS.byBall?.[id]
          return [
            id,
            {
              success: parseAnimationUrl(
                env[`${prefix}_SUCCESS_URL`],
                ballDefaults?.success ?? defaultAnimationSuccess,
                `${prefix}_SUCCESS_URL`,
              ),
              fail: parseAnimationUrl(
                env[`${prefix}_FAIL_URL`],
                ballDefaults?.fail ?? defaultAnimationFail,
                `${prefix}_FAIL_URL`,
              ),
            },
          ]
        }),
      ),
    },
    eventAnimations: Object.fromEntries(
      EVENT_ANIMATION_KEYS.map((id) => {
        const label = `EVENT_ANIMATION_${id.toUpperCase()}_URL`
        return [id, parseAnimationUrl(env[label], DEFAULT_EVENT_ANIMATION_URLS[id], label)]
      }),
    ),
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
    parsePositiveNumber(env.GAME_MAX_ACTIVE_SPAWNS, 2, 'GAME_MAX_ACTIVE_SPAWNS'),
  )
  if (gameZoneMaxActiveSpawns < 1 || gameZoneMaxActiveSpawns > 4) {
    throw new Error('GAME_MAX_ACTIVE_SPAWNS must be between 1 and 4')
  }
  const game = createGameConfig(env)

  return {
    retention: {
      messageDays: parseNonNegativeNumber(env.MESSAGE_RETENTION_DAYS, 30, 'MESSAGE_RETENTION_DAYS'),
      spawnDays: parseNonNegativeNumber(env.SPAWN_RETENTION_DAYS, 90, 'SPAWN_RETENTION_DAYS'),
      transactionDays: parseNonNegativeNumber(
        env.TRANSACTION_RETENTION_DAYS,
        365,
        'TRANSACTION_RETENTION_DAYS',
      ),
      intervalMs: parsePositiveNumber(env.RETENTION_INTERVAL_HOURS, 24, 'RETENTION_INTERVAL_HOURS') * 3_600_000,
      batchSize: 200,
    },
    digest: {
      enabled: parseBoolean(env.DIGEST_ENABLED, false, 'DIGEST_ENABLED'),
      channelId: env.DIGEST_CHANNEL_ID?.trim() || null,
      hourUtc: parseHour(env.DIGEST_HOUR_UTC, 8, 'DIGEST_HOUR_UTC'),
    },
    hype: {
      enabled: parseBoolean(env.HYPE_ENABLED, true, 'HYPE_ENABLED'),
      windowMs: parsePositiveNumber(env.HYPE_WINDOW_MINUTES, 10, 'HYPE_WINDOW_MINUTES') * 60_000,
      maxMultiplier: parsePositiveNumber(env.HYPE_MAX_MULTIPLIER, 2, 'HYPE_MAX_MULTIPLIER'),
      announcementChannelId: env.HYPE_ANNOUNCEMENT_CHANNEL_ID?.trim() || null,
    },
    token,
    baseUrl,
    apiUrl: `${baseUrl}/bot-gateway/api/v1`,
    gatewayUrl: `${baseUrl.replace(/^http/, 'ws')}/bot-gateway/gateway`,
    dbPath: env.DB_PATH?.trim() || './data/harmony-bot.db',
    backupDir: env.BACKUP_DIR?.trim() || './data/backups',
    spawnChannels,
    spawnMode,
    safariChannelIds: parseList(env.SAFARI_CHANNEL_IDS),
    lureAnnouncementChannelIds: parseList(env.LURE_ANNOUNCEMENT_CHANNEL_IDS),
    announcementChannelId: env.ANNOUNCEMENT_CHANNEL_ID?.trim() || null,
    trainerGuideChannelId: env.TRAINER_GUIDE_CHANNEL_ID?.trim() || null,
    trainerChatChannelId: env.TRAINER_CHAT_CHANNEL_ID?.trim() || null,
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
    pokedexShinyAssetBaseUrl: env.POKEDEX_SHINY_ASSET_BASE_URL?.trim() || null,
    emojiNames: Object.fromEntries(
      Object.keys(BALLS).map((id) => [
        id,
        env[`${id.toUpperCase()}_EMOJI_NAME`]?.trim() || id,
      ]),
    ),
    game,
  }
}
