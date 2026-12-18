import rarityMap from './data/gen1-rarity-map.json' with { type: 'json' }
import catalog from './data/pokemon-gen1.json' with { type: 'json' }

import {
  createRarityAssignments,
  createSpawnPresentation,
  getSpawnArtwork,
  validatePokemonCatalog,
} from './pokemon-catalog.mjs'

validatePokemonCatalog(catalog.species)
const rarityAssignments = createRarityAssignments(rarityMap)
for (const species of catalog.species) {
  if (rarityAssignments.get(species.id) !== species.rarity) {
    throw new Error(`Catalog rarity mismatch for species ID ${species.id}`)
  }
}

export const POKEMON_CATALOG_STATUS = catalog.metadata.status
export const POKEMON_SPECIES = Object.freeze(catalog.species.map((species) => Object.freeze(species)))

const byId = new Map(POKEMON_SPECIES.map((species) => [species.id, species]))

export function getPokemonById(id) {
  if (!Number.isInteger(id)) return null
  return byId.get(id) ?? null
}

export function getSpawnArtworkUrl(id, shiny = false) {
  const species = getPokemonById(id)
  return species ? getSpawnArtwork(species, shiny) : null
}

export function createPokemonSpawnPresentation(id, options) {
  const species = getPokemonById(id)
  return species ? createSpawnPresentation(species, options) : null
}
