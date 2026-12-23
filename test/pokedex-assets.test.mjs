import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'

import { getPokemonById, POKEMON_SPECIES } from '../src/pokemon.mjs'
import {
  createPokedexAssets,
  DEFAULT_POKEDEX_ASSET_BASE_URL,
  POKEDEX_DETAIL_LIMIT,
} from '../src/pokedex-assets.mjs'

test('maps every catalog species to its checked-in sprite filename', () => {
  const assets = createPokedexAssets()
  const files = new Set(readdirSync(new URL('../assets/pokedex/normal/', import.meta.url)))
  const shinyFiles = new Set(readdirSync(new URL('../assets/pokedex/shiny/', import.meta.url)))
  const rootFiles = new Set(readdirSync(new URL('../assets/pokedex/', import.meta.url)))

  assert.equal(POKEMON_SPECIES.length, 151)
  assert.equal(POKEDEX_DETAIL_LIMIT, 20)
  for (const species of POKEMON_SPECIES) {
    const url = assets.spriteUrl(species)
    const filename = `${String(species.id).padStart(3, '0')}_${species.name}.png`
    assert.equal(url, `${DEFAULT_POKEDEX_ASSET_BASE_URL}/normal/${filename}`)
    assert.ok(files.has(filename), `missing sprite for ${species.id} ${species.name}`)
    const shinyUrl = assets.spriteUrl(species, { shiny: true })
    assert.equal(shinyUrl, `${DEFAULT_POKEDEX_ASSET_BASE_URL}/shiny/${filename}`)
    assert.ok(shinyFiles.has(filename), `missing shiny sprite for ${species.id} ${species.name}`)
  }
  assert.ok(rootFiles.has('unknown.png'))
  assert.ok(shinyFiles.has('unknown.png'))
})

test('uses a configurable base URL and rejects malformed species', () => {
  const assets = createPokedexAssets({ baseUrl: 'https://assets.example/dex/' })
  assert.equal(
    assets.spriteUrl(getPokemonById(25)),
    'https://assets.example/dex/normal/025_pikachu.png',
  )
  assert.equal(
    assets.spriteUrl(getPokemonById(25), { shiny: true }),
    'https://assets.example/dex/shiny/025_pikachu.png',
  )
  const customShiny = createPokedexAssets({
    baseUrl: 'https://assets.example/dex',
    shinyBaseUrl: 'https://cdn.example/shiny/',
  })
  assert.equal(
    customShiny.spriteUrl(getPokemonById(25), { shiny: true }),
    'https://cdn.example/shiny/025_pikachu.png',
  )
  assert.equal(assets.placeholderUrl(), 'https://assets.example/dex/unknown.png')
  assert.equal(assets.spriteUrl({ id: 25, name: 'not valid' }), null)
  assert.equal(assets.spriteUrl({ id: 999 }), null)
})

test('builds an optional face attachment for result messages', () => {
  const assets = createPokedexAssets()
  assert.deepEqual(assets.spritePart(getPokemonById(25)), {
    type: 'file',
    url: `${DEFAULT_POKEDEX_ASSET_BASE_URL}/normal/025_pikachu.png`,
    fileType: 'image',
    altText: 'Pikachu',
  })
  assert.equal(assets.spritePart(getPokemonById(25), { shiny: true }).altText, 'Shiny Pikachu')
  assert.equal(
    assets.spritePart(getPokemonById(25), { shiny: true }).url,
    `${DEFAULT_POKEDEX_ASSET_BASE_URL}/shiny/025_pikachu.png`,
  )
  assert.equal(assets.spritePart({ id: 999 }), null)
  assert.equal(assets.spritePart(null), null)
})
