import { chooseRarityTier } from './pokemon-catalog.mjs'
import { RARITIES } from './config.mjs'

function sampleIndex(random, length) {
  const sample = random()
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
    throw new RangeError('random value must be in [0, 1)')
  }
  return Math.floor(sample * length)
}

export function chooseSpawnSpecies({
  species,
  recentSpeciesIds = [],
  random = Math.random,
  rarityConfig = RARITIES,
} = {}) {
  if (!Array.isArray(species) || species.length === 0) {
    throw new Error('Species catalog must contain species to spawn')
  }
  if (!Array.isArray(recentSpeciesIds)) throw new TypeError('recentSpeciesIds must be an array')

  const rarity = chooseRarityTier(random, rarityConfig)
  const recent = new Set(recentSpeciesIds)
  const tierSpecies = species.filter((entry) => entry?.rarity === rarity)
  if (tierSpecies.length === 0) throw new Error(`No species available for rarity tier ${rarity}`)

  const eligible = tierSpecies.filter((entry) => !recent.has(entry.id))
  if (eligible.length > 0) {
    const selected = eligible[sampleIndex(random, eligible.length)]
    return { species: selected, rarity }
  }

  // The whole tier is anti-repeated: release its oldest entry instead of
  // dropping the tier, so the rarity weights stay exactly as configured.
  const age = new Map(recentSpeciesIds.map((id, index) => [id, index]))
  const oldestAge = Math.max(...tierSpecies.map((entry) => age.get(entry.id) ?? -1))
  const oldest = tierSpecies.filter((entry) => (age.get(entry.id) ?? -1) === oldestAge)
  return { species: oldest[0], rarity }
}

export function rollShiny(random = Math.random, denominator = 512) {
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new TypeError('shiny denominator must be a positive integer')
  }
  const sample = random()
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
    throw new RangeError('random value must be in [0, 1)')
  }
  return sample < 1 / denominator
}
