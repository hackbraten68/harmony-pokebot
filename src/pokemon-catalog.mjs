import { card } from './cards.mjs'
import { BALLS, RARITIES } from './config.mjs'

export const GEN1_STAT_KEYS = Object.freeze(['hp', 'attack', 'defense', 'special', 'speed'])
export const CURRENT_STAT_KEYS = Object.freeze([
  'hp',
  'attack',
  'defense',
  'specialAttack',
  'specialDefense',
  'speed',
])
export const POKEMON_TYPES = Object.freeze([
  'normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground',
  'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy',
])
export const POKEMON_API_BASE = 'https://pokeapi.co/api/v2/pokemon/'
export const SPECIES_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const SPRITE_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/'

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0
}

function assertStats(stats, keys, label, name) {
  if (!stats || typeof stats !== 'object') {
    throw new Error(`${name} ${label} must be an object`)
  }
  const actualKeys = Object.keys(stats).sort()
  const expectedKeys = [...keys].sort()
  if (actualKeys.length !== expectedKeys.length || actualKeys.some((key, index) => key !== expectedKeys[index])) {
    throw new Error(`${name} ${label} must contain exactly ${keys.join(', ')}`)
  }
  for (const key of keys) {
    if (!isPositiveInteger(stats[key])) {
      throw new Error(`${name} ${label}.${key} must be a positive integer`)
    }
  }
}

function isSpriteUrl(value) {
  return (
    typeof value === 'string' &&
    value.startsWith(SPRITE_BASE) &&
    value.endsWith('.png')
  )
}

export function createRarityAssignments(rarityMap, { expectedCount = 151 } = {}) {
  if (!rarityMap || !['proposed', 'approved'].includes(rarityMap.status) || !rarityMap.tiers) {
    throw new Error('Rarity map must declare proposed or approved status and explicit tier ID lists')
  }

  const assignments = new Map()
  for (const [tier, ids] of Object.entries(rarityMap.tiers)) {
    if (!Object.hasOwn(RARITIES, tier) || !Array.isArray(ids)) {
      throw new Error(`Rarity map contains an invalid tier or ID list: ${tier}`)
    }
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 1 || id > expectedCount || assignments.has(id)) {
        throw new Error(`Rarity map must assign every species ID from 1 through ${expectedCount} exactly once`)
      }
      assignments.set(id, tier)
    }
  }

  if (assignments.size !== expectedCount) {
    throw new Error(`Rarity map must assign every species ID from 1 through ${expectedCount} exactly once`)
  }
  for (let id = 1; id <= expectedCount; id += 1) {
    if (!assignments.has(id)) {
      throw new Error(`Rarity map must assign every species ID from 1 through ${expectedCount} exactly once`)
    }
  }
  return assignments
}

export function validatePokemonCatalog(species, { expectedCount = 151 } = {}) {
  if (!Array.isArray(species) || species.length !== expectedCount) {
    throw new Error(`Catalog must contain exactly ${expectedCount} species`)
  }

  const ids = new Set()
  for (let index = 0; index < species.length; index += 1) {
    const entry = species[index]
    if (!entry || !Number.isInteger(entry.id) || entry.id < 1 || entry.id > expectedCount || ids.has(entry.id)) {
      throw new Error(`Catalog must contain IDs 1 through ${expectedCount} exactly once`)
    }
    ids.add(entry.id)
    if (entry.id !== index + 1) {
      throw new Error(`Catalog must be sorted by National Dex ID; expected ${index + 1}, got ${entry.id}`)
    }

    if (typeof entry.name !== 'string' || !SPECIES_NAME_PATTERN.test(entry.name)) {
      throw new Error(`Species ID ${entry.id} has an invalid name`)
    }
    if (
      !entry.api ||
      entry.api.id !== entry.id ||
      entry.api.name !== entry.name ||
      entry.api.url !== `${POKEMON_API_BASE}${entry.id}/`
    ) {
      throw new Error(`${entry.name} must preserve its PokéAPI ID, name, and canonical API URL`)
    }
    if (!Object.hasOwn(RARITIES, entry.rarity)) {
      throw new Error(`${entry.name} has invalid rarity "${entry.rarity}"`)
    }
    for (const typeKey of ['types', 'currentTypes']) {
      const types = entry[typeKey]
      if (!Array.isArray(types) || !types.length || types.some((type) => !POKEMON_TYPES.includes(type))) {
        throw new Error(`${entry.name} must have at least one valid ${typeKey}`)
      }
    }

    assertStats(entry.baseStats, GEN1_STAT_KEYS, 'Gen I baseStats', entry.name)
    assertStats(entry.currentBaseStats, CURRENT_STAT_KEYS, 'currentBaseStats', entry.name)
    for (const group of ['artwork', 'artworkFallbacks']) {
      const assets = entry[group]
      if (!assets || typeof assets !== 'object') {
        throw new Error(`${entry.name} must include ${group}`)
      }
      for (const key of ['normal', 'shiny', 'icon']) {
        if (assets[key] !== null && !isSpriteUrl(assets[key])) {
          throw new Error(`${entry.name} ${group}.${key} must be a PokeAPI sprites PNG URL or null`)
        }
      }
    }
  }

  return species
}

export function getSpawnArtwork(species, shiny = false) {
  const artwork = species?.artwork ?? {}
  const fallbacks = species?.artworkFallbacks ?? {}
  if (shiny) {
    return artwork.shiny ?? fallbacks.shiny ?? artwork.normal ?? fallbacks.normal ?? null
  }
  return artwork.normal ?? fallbacks.normal ?? null
}

export function pokemonDisplayName(species) {
  const name = typeof species === 'string' ? species : species?.name
  if (!name) return 'Pokémon'
  return name.charAt(0).toUpperCase() + name.slice(1)
}

function spawnHeaderLines(species, shiny) {
  const name = pokemonDisplayName(species)
  return [
    ...(shiny ? ['✨ SHINY POKÉMON! ✨'] : []),
    `🌿 A wild ${name} appeared!`,
    `⭐ Rarity: ${RARITIES[species.rarity].label}`,
  ]
}

const TYPE_EMOJIS = Object.freeze({
  normal: '🐾',
  fire: '🔥',
  water: '💧',
  electric: '⚡',
  grass: '🌿',
  ice: '❄️',
  fighting: '🥊',
  poison: '☠️',
  ground: '⛰️',
  flying: '🕊️',
  psychic: '🔮',
  bug: '🐛',
  rock: '🪨',
  ghost: '👻',
  dragon: '🐉',
})

// Native Harmony card for the spawn announcement. The artwork stays a
// separate file part because card media only supports users, servers and emojis.
export function createSpawnCard(
  species,
  { shiny = false, prefix = '/', timeRemainingMinutes = 2 } = {},
) {
  if (!species || !Object.hasOwn(RARITIES, species.rarity)) return null
  const name = pokemonDisplayName(species)
  const minutes = Math.max(1, Math.round(timeRemainingMinutes))
  const primaryType = Array.isArray(species.types) ? species.types[0] : null
  const typeLabel = primaryType
    ? primaryType.charAt(0).toUpperCase() + primaryType.slice(1)
    : null
  return card({
    eyebrow: shiny ? '✨ SHINY ENCOUNTER ✨' : 'Wild encounter',
    title: shiny ? `✨ A wild Shiny ${name} appeared! ✨` : `A wild ${name} appeared!`,
    media: {
      kind: 'emoji',
      emoji: shiny ? '✨' : TYPE_EMOJIS[primaryType] ?? TYPE_EMOJIS.normal,
    },
    aside: { value: `${minutes} min`, label: 'Time left' },
    blocks: [
      ...(shiny
        ? [{
            kind: 'chips',
            title: 'Rare!',
            items: [{ text: '✨ SHINY POKÉMON', color: '#FFCB05' }],
          }]
        : []),
      {
        kind: 'stats',
        items: [
          { label: 'Rarity', value: RARITIES[species.rarity].label },
          ...(typeLabel ? [{ label: 'Type', value: typeLabel }] : []),
          ...(shiny ? [{ label: 'Shiny', value: 'Yes ✨' }] : []),
        ],
      },
    ],
    footer: `Use ${prefix}catch to throw a Poké Ball!`,
  })
}

export function createSpawnPresentation(
  species,
  { shiny = false, prefix = '/', timeRemainingMinutes = 2 } = {},
) {
  if (!species || !Object.hasOwn(RARITIES, species.rarity)) return null

  const minutes = Math.max(1, Math.round(timeRemainingMinutes))
  const lines = [
    ...spawnHeaderLines(species, shiny),
    '',
    `⏳ Time remaining: ${minutes} minute${minutes === 1 ? '' : 's'}`,
    `🎯 Use ${prefix}catch to throw a Poké Ball!`,
  ]
  return {
    isShiny: Boolean(shiny),
    artworkUrl: getSpawnArtwork(species, Boolean(shiny)),
    content: lines.join('\n'),
    cardPart: createSpawnCard(species, { shiny, prefix, timeRemainingMinutes }),
  }
}

// Native card for the public caught message. The face sprite cannot be card
// media (only users, servers and emojis are), so the caller appends it as a
// separate file part.
export function createCaughtCard(
  species,
  {
    shiny = false,
    username,
    ballName,
    reward = 0,
    firstCatch = false,
    dexCount = null,
    milestones = [],
    catchStreak = 0,
    streakBonus = 0,
    streakItems = {},
    drop = null,
  } = {},
) {
  if (!species || !Object.hasOwn(RARITIES, species.rarity)) return null
  const name = pokemonDisplayName(species)
  const primaryType = Array.isArray(species.types) ? species.types[0] : null
  const typeLabel = primaryType
    ? primaryType.charAt(0).toUpperCase() + primaryType.slice(1)
    : null
  return card({
    eyebrow: shiny ? '✨ Shiny catch!' : 'Catch successful',
    title: shiny ? `✨ 🎉 SHINY ${name}! ✨` : `🎉 ${name}`,
    media: { kind: 'emoji', emoji: TYPE_EMOJIS[primaryType] ?? '🎉' },
    aside: { value: `+${reward}`, label: 'Coins' },
    text: `Caught by **${username}** with a ${ballName}`,
    blocks: [
      ...(shiny
        ? [{
            kind: 'chips',
            title: 'Rare!',
            items: [{ text: '✨ SHINY POKÉMON', color: '#FFCB05' }],
          }]
        : []),
      {
        kind: 'stats',
        items: [
          { label: 'Rarity', value: RARITIES[species.rarity].label },
          ...(typeLabel ? [{ label: 'Type', value: typeLabel }] : []),
          ...(shiny ? [{ label: 'Shiny', value: 'Yes ✨' }] : []),
          { label: 'New species', value: firstCatch ? 'Yes' : 'No' },
          ...(Number.isInteger(dexCount)
            ? [{ label: 'Pokédex', value: `${dexCount}/151` }]
            : []),
          ...(catchStreak > 0
            ? [{ label: 'Streak', value: `${catchStreak} · +${streakBonus} coins` }]
            : []),
        ],
      },
      ...(Object.keys(streakItems).length > 0
        ? [{
            kind: 'chips',
            title: 'Streak rewards',
            items: Object.entries(streakItems).map(([item, quantity]) => ({
              text: `${quantity}× ${BALLS[item]?.name ?? item}`,
            })),
          }]
        : []),
      ...(drop
        ? [{
            kind: 'chips',
            title: 'Catch drop',
            items: [{ text: `🎁 ${drop.name}` }],
          }]
        : []),
      ...(milestones.length > 0
        ? [{
            kind: 'chips',
            title: 'Milestones',
            items: milestones.map((milestone) => ({
              text: `🏅 ${milestone.count} species · +${milestone.coins} coins`,
            })),
          }]
        : []),
    ],
  })
}

// Keeps the spawn story in place and replaces the timer/hint with the outcome.
// With a resolved custom emoji we emit message parts so Harmony renders the ball
// image; without one the text form keeps the old unicode fallback. A mini face
// sprite is appended as its own file part when the caller supplies one.
export function createCaughtPresentation(
  species,
  { shiny = false, username, ballName, emojiPart = null, spritePart = null, drop = null } = {},
) {
  if (!species || !Object.hasOwn(RARITIES, species.rarity)) return null
  const header = spawnHeaderLines(species, shiny)
  const dropLine = drop ? [`🎁 Found: ${drop.name}`] : []
  const presentation = {
    isShiny: Boolean(shiny),
    artworkUrl: getSpawnArtwork(species, Boolean(shiny)),
    content: [...header, '', `✅ Caught by ${username}!`, `🔴 ${ballName}`, ...dropLine].join('\n'),
  }
  const parts = []
  if (emojiPart?.emoji?.id && emojiPart?.emoji?.url) {
    parts.push(
      { type: 'text', text: [...header, '', `✅ Caught by ${username}!`, '', ...dropLine].join('\n') },
      { type: 'emoji', emoji: emojiPart.emoji },
      { type: 'text', text: ` **${ballName}**` },
    )
  } else if (spritePart) {
    parts.push({ type: 'text', text: presentation.content })
  }
  if (spritePart) parts.push(spritePart)
  return parts.length > 0 ? { ...presentation, contentParts: parts } : presentation
}

// A flee ends the encounter, so the message collapses to a single line
// instead of repeating the spawn story. The caller may supply a curated line.
export function createFledPresentation(species, { shiny = false, line = null } = {}) {
  if (!species || !Object.hasOwn(RARITIES, species.rarity)) return null
  const name = pokemonDisplayName(species)
  return {
    isShiny: Boolean(shiny),
    artworkUrl: getSpawnArtwork(species, Boolean(shiny)),
    content: typeof line === 'string' && line.trim() !== '' ? line.trim() : `💨 ${name} fled!`,
  }
}

export function chooseRarityTier(random = Math.random, rarityConfig = RARITIES) {
  const sample = random()
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
    throw new RangeError('random value must be in [0, 1)')
  }

  const tiers = Object.values(rarityConfig)
  const totalWeight = tiers.reduce((sum, tier) => sum + tier.spawnWeight, 0)
  if (!Number.isFinite(totalWeight) || totalWeight <= 0 || tiers.some((tier) => !isPositiveInteger(tier.spawnWeight))) {
    throw new Error('Rarity tiers must have positive integer spawn weights')
  }

  let ticket = sample * totalWeight
  for (const tier of tiers) {
    ticket -= tier.spawnWeight
    if (ticket < 0) return tier.id
  }
  return tiers.at(-1)?.id ?? null
}
