import { RARITIES } from './config.mjs'
import {
  CURRENT_STAT_KEYS,
  GEN1_STAT_KEYS,
  POKEMON_API_BASE,
  POKEMON_TYPES,
  SPECIES_NAME_PATTERN,
} from './pokemon-catalog.mjs'

function generationNumber(name) {
  const match = /^generation-(i|ii|iii|iv|v|vi|vii|viii|ix)$/.exec(name ?? '')
  if (!match) return Number.MAX_SAFE_INTEGER
  const values = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 }
  return values[match[1]]
}

function currentStatMap(payload) {
  const result = new Map()
  for (const entry of payload.stats ?? []) {
    const key = entry.stat?.name
    if (key) result.set(key, entry.base_stat)
  }
  return result
}

function orderedTypeNames(entries = []) {
  return entries
    .toSorted((left, right) => left.slot - right.slot)
    .map((entry) => entry.type?.name)
}

function oldestHistoricalStats(payload) {
  const result = new Map()
  for (const group of payload.past_stats ?? []) {
    const generation = generationNumber(group.generation?.name)
    for (const entry of group.stats ?? []) {
      const name = entry.stat?.name
      if (!name) continue
      const prior = result.get(name)
      if (!prior || generation < prior.generation) {
        result.set(name, { generation, value: entry.base_stat })
      }
    }
  }
  return result
}

function requiredStat(map, key, label) {
  const value = map.get(key)
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`PokéAPI response is missing a valid ${label} stat (${key})`)
  }
  return value
}

function assertGen1Stats(stats, name) {
  for (const key of GEN1_STAT_KEYS) {
    if (!Number.isInteger(stats[key]) || stats[key] <= 0) {
      throw new Error(`PokéAPI response is missing a valid Gen I ${key} stat for ${name}`)
    }
  }
}

export function mapPokemonPayload(payload, rarity) {
  if (!payload || !Number.isInteger(payload.id) || payload.id < 1 || payload.id > 151) {
    throw new Error('PokéAPI response must have a National Dex ID from 1 through 151')
  }
  if (typeof payload.name !== 'string' || !SPECIES_NAME_PATTERN.test(payload.name)) {
    throw new Error(`PokéAPI response has an invalid species name for ID ${payload.id}`)
  }
  if (!Object.hasOwn(RARITIES, rarity)) {
    throw new Error(`Species ${payload.name} has invalid rarity "${rarity}"`)
  }

  const current = currentStatMap(payload)
  const historical = oldestHistoricalStats(payload)
  const currentBaseStats = {
    hp: requiredStat(current, 'hp', payload.name),
    attack: requiredStat(current, 'attack', payload.name),
    defense: requiredStat(current, 'defense', payload.name),
    specialAttack: requiredStat(current, 'special-attack', payload.name),
    specialDefense: requiredStat(current, 'special-defense', payload.name),
    speed: requiredStat(current, 'speed', payload.name),
  }

  const historicalStat = (key) => historical.has(key) ? historical.get(key).value : current.get(key)
  const gen1Special = payload.past_stats
    ?.find((group) => group.generation?.name === 'generation-i')
    ?.stats?.find((entry) => entry.stat?.name === 'special')?.base_stat
  if (!Number.isInteger(gen1Special) || gen1Special <= 0) {
    throw new Error(`PokéAPI response is missing the Generation I Special stat for ${payload.name}`)
  }

  const baseStats = {
    hp: historicalStat('hp'),
    attack: historicalStat('attack'),
    defense: historicalStat('defense'),
    special: gen1Special,
    speed: historicalStat('speed'),
  }
  assertGen1Stats(baseStats, payload.name)

  const currentTypes = orderedTypeNames(payload.types)
  const historicalTypes = (payload.past_types ?? [])
    .toSorted((left, right) => generationNumber(left.generation?.name) - generationNumber(right.generation?.name))
    .find((entry) => Array.isArray(entry.types) && entry.types.length > 0)
  const types = historicalTypes ? orderedTypeNames(historicalTypes.types) : currentTypes
  if (
    !types.length ||
    types.some((type) => !POKEMON_TYPES.includes(type)) ||
    !currentTypes.length ||
    currentTypes.some((type) => !POKEMON_TYPES.includes(type))
  ) {
    throw new Error(`PokéAPI response has missing or invalid types for ${payload.name}`)
  }

  const sprites = payload.sprites ?? {}
  const artwork = sprites.other?.['official-artwork'] ?? {}
  const icons = sprites.versions?.['generation-vii']?.icons ?? {}

  return {
    id: payload.id,
    name: payload.name,
    api: {
      id: payload.id,
      name: payload.name,
      url: `${POKEMON_API_BASE}${payload.id}/`,
    },
    types,
    currentTypes,
    rarity,
    baseStats,
    currentBaseStats,
    artwork: {
      normal: artwork.front_default ?? null,
      shiny: artwork.front_shiny ?? null,
      icon: icons.front_default ?? null,
    },
    artworkFallbacks: {
      normal: sprites.front_default ?? null,
      shiny: sprites.front_shiny ?? null,
      icon: sprites.front_default ?? null,
    },
  }
}
