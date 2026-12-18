import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { createRarityAssignments, validatePokemonCatalog } from './pokemon-catalog.mjs'
import { mapPokemonPayload } from './pokemon-data.mjs'

export const CATALOG_IMPORTER_VERSION = '1.0.0'
const POKEMON_API = 'https://pokeapi.co/api/v2/pokemon/'
const REQUEST_TIMEOUT_MS = 15_000

async function mapConcurrent(items, concurrency, callback) {
  const output = new Array(items.length)
  let nextIndex = 0

  async function worker() {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      output[index] = await callback(items[index], index)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return output
}

async function fetchJSON(fetchImpl, url) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`PokéAPI request failed: ${url} returned HTTP ${response.status}`)
  }
  return response.json()
}

async function checkImageUrl(fetchImpl, url) {
  let response = await fetchImpl(url, {
    method: 'HEAD',
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status === 405) {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      redirect: 'follow',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }
  return response.ok
}

async function validateArtworkAvailability(species, fetchImpl, concurrency) {
  const urls = new Set()
  for (const pokemon of species) {
    for (const group of ['artwork', 'artworkFallbacks']) {
      for (const url of Object.values(pokemon[group])) {
        if (url) urls.add(url)
      }
    }
  }

  const checks = await mapConcurrent([...urls], concurrency, async (url) => [url, await checkImageUrl(fetchImpl, url)])
  const available = new Map(checks)
  for (const pokemon of species) {
    for (const key of ['normal', 'shiny', 'icon']) {
      if (!available.get(pokemon.artwork[key])) pokemon.artwork[key] = null
      if (!available.get(pokemon.artworkFallbacks[key])) pokemon.artworkFallbacks[key] = null
    }
  }
  const availableCount = [...available.values()].filter(Boolean).length
  const missingCount = urls.size - availableCount
  return {
    status: missingCount === 0 ? 'passed' : 'degraded',
    method: 'HEAD (GET Range fallback on 405)',
    checked: urls.size,
    available: availableCount,
    missing: missingCount,
  }
}

export async function writeCatalogAtomically(outputPath, value) {
  const target = path.resolve(outputPath)
  const directory = path.dirname(target)
  const tempPath = path.join(directory, `.${path.basename(target)}.${process.pid}.${randomUUID()}.tmp`)
  const contents = `${JSON.stringify(value, null, 2)}\n`

  await mkdir(directory, { recursive: true })
  try {
    await writeFile(tempPath, contents, { encoding: 'utf8', flag: 'wx', mode: 0o644 })
    await rename(tempPath, target)
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {})
    throw error
  }
}

export async function syncPokemonCatalog({
  outputPath,
  rarityMap,
  fetchImpl = globalThis.fetch,
  validateArtwork = true,
  apiConcurrency = 6,
  artworkConcurrency = 8,
  importerVersion = CATALOG_IMPORTER_VERSION,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required')
  if (!outputPath) throw new Error('An output path is required')
  const rarityAssignments = createRarityAssignments(rarityMap)
  const ids = Array.from({ length: 151 }, (_, index) => index + 1)

  const species = await mapConcurrent(ids, apiConcurrency, async (id) => {
    const payload = await fetchJSON(fetchImpl, `${POKEMON_API}${id}/`)
    if (payload.id !== id) {
      throw new Error(`PokéAPI returned ID ${payload.id} for requested ID ${id}`)
    }
    return mapPokemonPayload(payload, rarityAssignments.get(id))
  })

  validatePokemonCatalog(species)
  const artworkReport = validateArtwork
    ? await validateArtworkAvailability(species, fetchImpl, artworkConcurrency)
    : { status: 'skipped', method: null, checked: 0, available: null, missing: null }
  validatePokemonCatalog(species)

  const rarityCounts = {}
  for (const tier of rarityAssignments.values()) rarityCounts[tier] = (rarityCounts[tier] ?? 0) + 1

  const importedAt = new Date().toISOString()
  const catalog = {
    schemaVersion: 1,
    metadata: {
      status: rarityMap.status,
      importedAt,
      importerVersion,
      pokemonApiVersion: 'v2',
      nationalDexRange: [1, 151],
      speciesCount: 151,
      speciesSource: 'PokéAPI',
      speciesSourceUrl: 'https://pokeapi.co/api/v2/pokemon/{id}/',
      historicalDataNote: 'types and the five-value baseStats use PokéAPI past_types/past_stats snapshots where available; currentTypes and currentBaseStats preserve current API values separately. Generation I Special is not mapped to modern Special Attack or Special Defense.',
      artworkSource: 'https://github.com/PokeAPI/sprites',
      artworkValidation: artworkReport,
    },
    species,
  }

  await writeCatalogAtomically(outputPath, catalog)
  return {
    path: path.resolve(outputPath),
    speciesCount: species.length,
    rarityCounts,
    artwork: artworkReport,
    rarityStatus: rarityMap.status,
    importedAt,
    importerVersion,
  }
}
