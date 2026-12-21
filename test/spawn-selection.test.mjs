import test from 'node:test'
import assert from 'node:assert/strict'

import { RARITIES } from '../src/config.mjs'
import { applyRareBoost, chooseSpawnSpecies, rollShiny } from '../src/spawn-selection.mjs'

test('rare boost shifts weight to rare and keeps legendary and the total', () => {
  const boosted = applyRareBoost(RARITIES, 2)
  assert.equal(boosted.rare.spawnWeight, 18)
  assert.equal(boosted.common.spawnWeight, 54)
  assert.equal(boosted.uncommon.spawnWeight, 27)
  assert.equal(boosted.legendary.spawnWeight, 1)
  assert.equal(
    Object.values(boosted).reduce((sum, tier) => sum + tier.spawnWeight, 0),
    100,
  )
  assert.equal(applyRareBoost(RARITIES, 1), RARITIES, 'no lure keeps the approved weights')
})

const species = [
  { id: 1, name: 'bulbasaur', rarity: 'common' },
  { id: 2, name: 'ivysaur', rarity: 'common' },
  { id: 25, name: 'pikachu', rarity: 'uncommon' },
  { id: 144, name: 'articuno', rarity: 'legendary' },
]

test('selects a rarity tier first at the approved 60/30/9/1 boundaries', () => {
  const cases = [
    [0, 'common'],
    [0.6, 'uncommon'],
    [0.9, 'rare'],
    [0.99, 'legendary'],
  ]
  for (const [sample, expected] of cases) {
    const result = chooseSpawnSpecies({ species: [...species, { id: 3, rarity: 'rare' }], random: () => sample })
    assert.equal(result.rarity, expected)
  }
})

test('selects uniformly within the tier after excluding recent species', () => {
  const values = [0, 0.99]
  const result = chooseSpawnSpecies({
    species,
    recentSpeciesIds: [1],
    random: () => values.shift(),
  })
  assert.equal(result.rarity, 'common')
  assert.equal(result.species.id, 2)
})

test('keeps the sampled tier weight and releases its oldest anti-repeat entry', () => {
  const result = chooseSpawnSpecies({
    species,
    recentSpeciesIds: [2, 1],
    random: () => 0,
  })
  assert.equal(result.rarity, 'common')
  assert.equal(result.species.id, 1, 'species 1 was spawned before species 2')
})

test('does not silently drop a tier whose whole roster is anti-repeated', () => {
  const values = [0.995, 0]
  const result = chooseSpawnSpecies({
    species,
    recentSpeciesIds: [144],
    random: () => values.shift(),
  })
  assert.equal(result.rarity, 'legendary')
  assert.equal(result.species.id, 144)
})

test('rolls shiny once at the configured 1/512 threshold', () => {
  const odds = 512
  assert.equal(rollShiny(() => 0, odds), true)
  assert.equal(rollShiny(() => 1 / odds - Number.EPSILON, odds), true)
  assert.equal(rollShiny(() => 1 / odds, odds), false)
  assert.equal(rollShiny(() => 0.5, odds), false)
})

test('rejects invalid random values and malformed catalog tiers', () => {
  assert.throws(() => chooseSpawnSpecies({ species, random: () => 1 }), /random value/)
  assert.throws(() => rollShiny(() => -0.1, 512), /random value/)
  assert.throws(() => chooseSpawnSpecies({ species: [], rarityConfig: RARITIES }), /species/i)
})
