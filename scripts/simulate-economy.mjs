#!/usr/bin/env node
// Headless economy simulation for balancing. Pure Node, no database.
//
// It models one active player at a time against the real spawn, rarity, ball
// and reward numbers from src/config.mjs (plus the Gen I species pool). The
// point is to compare scenarios before changing prices or rewards:
//
//   npm run economy:simulate
//   npm run economy:simulate -- --mode ambient --players 4 --days 90
//   npm run economy:simulate -- --preset hypothesis --mode both
//
// Simplifications are listed by the CLI at the end. The biggest one: every
// active trainer is assumed to compete for the same spawns for the whole
// active window, so per-player opportunities are spawns-in-window / players.

import { pathToFileURL } from 'node:url'

import { BALLS, RARITIES, createGameConfig } from '../src/config.mjs'
import { rollCatchDrop } from '../src/catch-service.mjs'
import { POKEMON_SPECIES } from '../src/pokemon.mjs'

export const SPAWN_MODES = Object.freeze({
  // Average of the configured 1–2 minute game zone interval.
  gamezone: Object.freeze({ label: 'Game zone', avgMinutes: 1.5 }),
  // Average of the configured 20–40 minute ambient interval.
  ambient: Object.freeze({ label: 'Ambient', avgMinutes: 30 }),
})

export const PROFILES = Object.freeze({
  casual: Object.freeze({ label: 'Casual', activeMinutes: 25, messagesPerMinute: 0.25 }),
  regular: Object.freeze({ label: 'Regular', activeMinutes: 90, messagesPerMinute: 0.5 }),
  hardcore: Object.freeze({ label: 'Hardcore', activeMinutes: 210, messagesPerMinute: 0.75 }),
})

// "current" uses the shipped numbers. "hypothesis" is the loose balance idea
// from the design discussion (lower catch coins, first catch x2, no permanent
// prestige multiplier) and is only meant for comparison, not as a decision.
export const PRESETS = Object.freeze({
  current: Object.freeze({
    label: 'current',
    catchCoins: null,
    firstCatchMultiplier: null,
    prestigeMultiplier: null,
    milestoneItemMultiplier: null,
  }),
  hypothesis: Object.freeze({
    label: 'hypothesis',
    catchCoins: Object.freeze({ common: 30, uncommon: 50, rare: 125, legendary: 300 }),
    firstCatchMultiplier: 2,
    prestigeMultiplier: 1,
    milestoneItemMultiplier: 1,
  }),
})

const SPECIES_BY_RARITY = Object.freeze(
  Object.fromEntries(
    Object.keys(RARITIES).map((rarity) => [
      rarity,
      POKEMON_SPECIES.filter((species) => species.rarity === rarity),
    ]),
  ),
)

// Small deterministic PRNG so a run can be reproduced from its seed.
function mulberry32(seed) {
  let a = seed >>> 0
  return function random() {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function resolvePreset(name, game) {
  const preset = PRESETS[name]
  if (!preset) throw new RangeError(`Unknown preset "${name}"`)
  return {
    label: preset.label,
    catchCoins: (rarity) => preset.catchCoins?.[rarity] ?? game.rarities[rarity].catchCoins,
    firstCatchMultiplier: preset.firstCatchMultiplier ?? game.firstCatchMultiplier,
    prestigeMultiplier: preset.prestigeMultiplier ?? game.dailyPrestigeMultiplier,
    milestoneItemMultiplier: preset.milestoneItemMultiplier,
  }
}

function rollSpecies(random) {
  const total = Object.values(RARITIES).reduce((sum, rarity) => sum + rarity.spawnWeight, 0)
  let roll = random() * total
  for (const rarity of Object.values(RARITIES)) {
    roll -= rarity.spawnWeight
    if (roll < 0) {
      const pool = SPECIES_BY_RARITY[rarity.id]
      return pool[Math.floor(random() * pool.length)]
    }
  }
  const pool = SPECIES_BY_RARITY.legendary
  return pool[Math.floor(random() * pool.length)]
}

function addItem(state, item, quantity) {
  if (quantity <= 0) return
  state.inventory[item] = (state.inventory[item] ?? 0) + quantity
}

function buyBall(state, ball) {
  if (state.coins < ball.price) return false
  state.coins -= ball.price
  state.coinsSpent += ball.price
  addItem(state, ball.id, 1)
  return true
}

// Smart players spend on better balls for rare spawns, which is the main coin
// sink in the live data. The cheapest strategy is available through --ball.
function chooseBall(state, rarity, strategy) {
  if (strategy === 'pokeball') return BALLS.pokeball
  const owns = (ball) => (state.inventory[ball.id] ?? 0) > 0 || state.coins >= ball.price
  if (rarity === 'legendary' && owns(BALLS.ultraball)) return BALLS.ultraball
  if ((rarity === 'legendary' || rarity === 'rare') && owns(BALLS.greatball)) return BALLS.greatball
  return BALLS.pokeball
}

function attemptCatch(state, species, { game, preset, random, ballStrategy }) {
  state.spawnsSeen += 1
  const rarity = game.rarities[species.rarity]
  const ball = chooseBall(state, species.rarity, ballStrategy)
  const chance = ball.guaranteed
    ? 1
    : Math.min(rarity.baseCatchChance * ball.multiplier, game.maxCatchChance)

  let caught = false
  for (let throwNumber = 0; throwNumber < game.maxThrowsPerSpawn; throwNumber++) {
    if ((state.inventory[ball.id] ?? 0) <= 0 && !buyBall(state, ball)) break
    state.inventory[ball.id] -= 1
    state.ballsThrown += 1
    if (random() < chance) {
      caught = true
      break
    }
  }

  // A missed spawn eventually flees, which resets the catch streak.
  if (!caught) {
    state.catchStreak = 0
    return
  }

  state.catches += 1
  const firstCatch = !state.dex.has(species.id)
  if (firstCatch) state.dex.add(species.id)
  state.catchStreak += 1
  state.bestStreak = Math.max(state.bestStreak, state.catchStreak)

  const streakBonus = Math.min(
    game.streakCoinCap,
    (state.catchStreak - 1) * game.streakCoinStep,
  )
  const baseCoins = preset.catchCoins(species.rarity)
  const catchCoins = firstCatch ? baseCoins * preset.firstCatchMultiplier : baseCoins
  state.coins += catchCoins + streakBonus
  state.coinsEarned += catchCoins + streakBonus
  state.coinSources.catch += catchCoins
  state.coinSources.streak += streakBonus

  for (const entry of game.streakRewards) {
    if (entry.streak === state.catchStreak) addItem(state, entry.item, entry.quantity)
  }
  if (
    game.streakRepeat &&
    state.catchStreak % game.streakRepeat.every === 0 &&
    !game.streakRewards.some((entry) => entry.streak === state.catchStreak)
  ) {
    addItem(state, game.streakRepeat.item, game.streakRepeat.quantity)
  }

  for (const milestone of game.milestones) {
    if (state.dex.size < milestone.count) continue
    if (state.milestones.has(milestone.count)) continue
    state.milestones.add(milestone.count)
    state.coins += milestone.coins
    state.coinsEarned += milestone.coins
    state.coinSources.milestone += milestone.coins
    for (const [item, quantity] of Object.entries(milestone.items)) addItem(state, item, quantity)
  }

  const drop = rollCatchDrop(game.catchDrops, random)
  if (drop) {
    addItem(state, drop.item, 1)
    state.drops[drop.item] = (state.drops[drop.item] ?? 0) + 1
  }
}

function claimDaily(state, { game, preset }) {
  state.dailyStreak += 1
  const streak = state.dailyStreak
  const multiplier = state.prestige > 0 ? preset.prestigeMultiplier : 1
  const milestone = game.dailyStreakRewards.find((entry) => entry.day === streak) ?? null
  const baseCoins = game.dailyRewardCoins + game.dailyCoinGrowth * (streak - 1)
  const earned = Math.round((baseCoins + (milestone?.coins ?? 0)) * multiplier)
  state.coins += earned
  state.coinsEarned += earned
  state.coinSources.daily += earned

  const itemMultiplier = preset.milestoneItemMultiplier ?? multiplier
  for (const [item, quantity] of Object.entries(milestone?.items ?? {})) {
    addItem(state, item, Math.round(quantity * itemMultiplier))
  }

  if (streak >= game.dailyMaxStreak) {
    state.prestige += 1
    state.dailyStreak = 0
    state.title =
      game.dailyPrestigeTitles[Math.min(state.prestige - 1, game.dailyPrestigeTitles.length - 1)] ??
      state.title
  }
}

function runProfile({ profileName, days, mode, channels, activePlayers, game, preset, random, ballStrategy }) {
  const profile = PROFILES[profileName]
  const avgMinutes = SPAWN_MODES[mode].avgMinutes
  const state = {
    profile: profileName,
    coins: 200,
    inventory: { ...game.startingItems },
    dex: new Set(),
    milestones: new Set(),
    catchStreak: 0,
    bestStreak: 0,
    dailyStreak: 0,
    prestige: 0,
    title: null,
    catches: 0,
    spawnsSeen: 0,
    ballsThrown: 0,
    coinsEarned: 0,
    coinsSpent: 0,
    coinSources: { catch: 0, streak: 0, daily: 0, chat: 0, milestone: 0 },
    drops: {},
  }
  const snapshots = []
  const milestoneDays = {}

  // Spawns during the player's window, split between simultaneous trainers.
  const expectedOpportunities = ((profile.activeMinutes / avgMinutes) * channels) / activePlayers
  const messagesPerDay = Math.floor(profile.activeMinutes * profile.messagesPerMinute)
  const chatCoins = Math.min(game.chatCoinDailyCap, messagesPerDay * game.chatCoinReward)

  for (let day = 1; day <= days; day++) {
    claimDaily(state, { game, preset })
    state.coins += chatCoins
    state.coinsEarned += chatCoins
    state.coinSources.chat += chatCoins

    // Stochastic rounding keeps low spawn rates (ambient, casual) playable
    // instead of flooring every quiet day to zero.
    const opportunities =
      Math.floor(expectedOpportunities) +
      (random() < expectedOpportunities % 1 ? 1 : 0)
    for (let i = 0; i < opportunities; i++) {
      attemptCatch(state, rollSpecies(random), { game, preset, random, ballStrategy })
    }

    for (const milestone of game.milestones) {
      if (state.dex.size >= milestone.count && milestoneDays[milestone.count] === undefined) {
        milestoneDays[milestone.count] = day
      }
    }

    if (day === 30 || day === 60 || day === 90 || day === days) {
      snapshots.push({
        day,
        coins: state.coins,
        dex: state.dex.size,
        catches: state.catches,
        spent: state.coinsSpent,
        catchStreak: state.catchStreak,
        bestStreak: state.bestStreak,
        prestige: state.prestige,
        masterBalls: state.inventory.masterball ?? 0,
      })
    }
  }

  return {
    profile: profileName,
    opportunitiesPerDay: Math.round(expectedOpportunities * 10) / 10,
    chatCoinsPerDay: chatCoins,
    spawnsPerDay: Math.round((1440 / avgMinutes) * channels),
    snapshots,
    milestoneDays,
    totals: {
      coins: state.coins,
      coinsEarned: state.coinsEarned,
      coinsSpent: state.coinsSpent,
      catches: state.catches,
      spawnsSeen: state.spawnsSeen,
      ballsThrown: state.ballsThrown,
      dex: state.dex.size,
      bestStreak: state.bestStreak,
      prestige: state.prestige,
      masterBalls: state.inventory.masterball ?? 0,
      drops: state.drops,
    },
    coinSources: state.coinSources,
  }
}

export function simulateEconomy({
  days = 90,
  seed = 42,
  activePlayers = 2,
  channels = 1,
  mode = 'both',
  preset = 'current',
  profiles = ['casual', 'regular', 'hardcore'],
  ballStrategy = 'smart',
  env = {},
} = {}) {
  if (!Number.isInteger(days) || days < 1) throw new RangeError('days must be a positive integer')
  if (!Number.isInteger(activePlayers) || activePlayers < 1) {
    throw new RangeError('activePlayers must be a positive integer')
  }
  if (!Number.isInteger(channels) || channels < 1) throw new RangeError('channels must be a positive integer')
  if (!['both', 'gamezone', 'ambient'].includes(mode)) throw new RangeError(`Unknown mode "${mode}"`)
  for (const profile of profiles) {
    if (!PROFILES[profile]) throw new RangeError(`Unknown profile "${profile}"`)
  }

  const game = createGameConfig(env)
  const resolvedPreset = resolvePreset(preset, game)
  const modes = mode === 'both' ? ['gamezone', 'ambient'] : [mode]

  return modes.map((spawnMode) => {
    // Fresh RNG per mode keeps the comparison fair: same luck, different mode.
    const random = mulberry32(seed)
    return {
      mode: spawnMode,
      label: SPAWN_MODES[spawnMode].label,
      avgMinutes: SPAWN_MODES[spawnMode].avgMinutes,
      preset: resolvedPreset.label,
      results: profiles.map((profileName) =>
        runProfile({
          profileName,
          days,
          mode: spawnMode,
          channels,
          activePlayers,
          game,
          preset: resolvedPreset,
          random,
          ballStrategy,
        }),
      ),
    }
  })
}

function formatTable(scenario) {
  const lines = [
    `=== ${scenario.label} · avg ${scenario.avgMinutes} min/spawn · preset ${scenario.preset} ===`,
  ]
  for (const result of scenario.results) {
    lines.push(
      `${result.profile.padEnd(9)} opp/day ${String(result.opportunitiesPerDay).padStart(3)} · chat ${String(result.chatCoinsPerDay).padStart(3)} coins/day`,
    )
    lines.push('  day   coins     dex  catches   spent  streak  prestige  master')
    for (const snapshot of result.snapshots) {
      lines.push(
        `  ${String(snapshot.day).padStart(3)}  ${String(snapshot.coins).padStart(7)}  ${String(snapshot.dex).padStart(4)}  ${String(snapshot.catches).padStart(7)}  ${String(snapshot.spent).padStart(6)}  ${String(snapshot.bestStreak).padStart(6)}  ${String(snapshot.prestige).padStart(8)}  ${String(snapshot.masterBalls).padStart(6)}`,
      )
    }
    const milestones = Object.entries(result.milestoneDays)
      .map(([count, day]) => `${count}->day ${day}`)
      .join(' · ')
    lines.push(`  dex milestones: ${milestones || 'none'}`)
    const sources = Object.entries(result.coinSources)
      .map(([source, coins]) => `${source} ${coins}`)
      .join(' · ')
    lines.push(`  earned by source: ${sources}`)
    const drops = Object.entries(result.totals.drops)
      .map(([item, count]) => `${item} ${count}`)
      .join(' · ')
    lines.push(`  catch drops: ${drops || 'none'}`)
  }
  return lines.join('\n')
}

function parseArgs(argv) {
  const options = {
    days: 90,
    seed: 42,
    activePlayers: 2,
    channels: 1,
    mode: 'both',
    preset: 'current',
    profiles: 'casual,regular,hardcore',
    ballStrategy: 'smart',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = argv[i + 1]
    if (arg === '--days') options.days = Number(value)
    else if (arg === '--seed') options.seed = Number(value)
    else if (arg === '--players') options.activePlayers = Number(value)
    else if (arg === '--channels') options.channels = Number(value)
    else if (arg === '--mode') options.mode = value
    else if (arg === '--preset') options.preset = value
    else if (arg === '--profiles') options.profiles = value
    else if (arg === '--ball') options.ballStrategy = value
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`Unknown argument "${arg}"`)
    if (arg !== '--help' && arg !== '-h') i += 1
  }
  return options
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(
      'Usage: node scripts/simulate-economy.mjs [--days 90] [--seed 42] [--players 2] [--channels 1]\n' +
        '       [--mode both|gamezone|ambient] [--preset current|hypothesis]\n' +
        '       [--profiles casual,regular,hardcore] [--ball smart|pokeball]',
    )
    return
  }
  const scenarios = simulateEconomy({
    ...options,
    profiles: options.profiles.split(',').map((entry) => entry.trim()).filter(Boolean),
  })
  console.log(
    `Economy simulation · ${options.days} days · seed ${options.seed} · ${options.activePlayers} active player(s) · ${options.channels} channel(s) · ball strategy ${options.ballStrategy}`,
  )
  for (const scenario of scenarios) console.log(`\n${formatTable(scenario)}`)
  console.log(
    '\nAssumptions: 3-throw cap, no anti-repeat buffer, uniform species inside a rarity,' +
      '\nall active trainers share the spawns, chat is cooldown-capped, Master Balls are' +
      '\ncollected but never thrown, missed spawns flee and reset the catch streak.',
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
