import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { syncPokemonCatalog } from '../src/pokemon-sync.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rarityMapPath = path.join(projectRoot, 'src/data/gen1-rarity-map.json')
const outputPath = path.join(projectRoot, 'src/data/pokemon-gen1.json')
const validateArtwork = !process.argv.includes('--skip-artwork-check')

try {
  const rarityMap = JSON.parse(await readFile(rarityMapPath, 'utf8'))
  const report = await syncPokemonCatalog({ outputPath, rarityMap, validateArtwork })
  console.log(`Imported ${report.speciesCount} Pokémon into ${report.path}`)
  console.log(`Rarity proposal status: ${report.rarityStatus}`)
  console.log(`Rarity assignments: ${JSON.stringify(report.rarityCounts)}`)
  if (validateArtwork) {
    console.log(
      `Artwork URL check: ${report.artwork.available}/${report.artwork.checked} available; ${report.artwork.missing} unavailable (fallbacks retained where available)`,
    )
  } else {
    console.log('Artwork availability check skipped; URL formats were validated.')
  }
} catch (error) {
  console.error(`Pokémon catalog sync failed: ${error.message}`)
  process.exitCode = 1
}
