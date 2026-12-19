import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'

import { getPokemonById, POKEMON_SPECIES } from '../src/pokemon.mjs'
import {
  createPokedexAssets,
  DEFAULT_POKEDEX_ASSET_BASE_URL,
  POKEDEX_PAGE_SIZE,
} from '../src/pokedex-assets.mjs'

test('maps every catalog species to its checked-in sprite filename', () => {
  const assets = createPokedexAssets()
  const files = new Set(readdirSync(new URL('../assets/pokedex/', import.meta.url)))

  assert.equal(POKEMON_SPECIES.length, 151)
  assert.equal(POKEDEX_PAGE_SIZE, 12)
  for (const species of POKEMON_SPECIES) {
    const url = assets.spriteUrl(species)
    assert.equal(url, `${DEFAULT_POKEDEX_ASSET_BASE_URL}/${String(species.id).padStart(3, '0')}_${species.name}.png`)
    assert.ok(files.has(url.split('/').at(-1)), `missing sprite for ${species.id} ${species.name}`)
  }
  assert.ok(files.has('unknown.png'))
})

test('uses a configurable base URL and rejects malformed species', () => {
  const assets = createPokedexAssets({ baseUrl: 'https://assets.example/dex/' })
  assert.equal(
    assets.spriteUrl(getPokemonById(25)),
    'https://assets.example/dex/025_pikachu.png',
  )
  assert.equal(assets.placeholderUrl(), 'https://assets.example/dex/unknown.png')
  assert.equal(assets.spriteUrl({ id: 25, name: 'not valid' }), null)
  assert.equal(assets.spriteUrl({ id: 999 }), null)
})
