import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { RARITIES } from '../src/config.mjs'
import {
  chooseRarityTier,
  createCaughtCard,
  createCaughtPresentation,
  createFledPresentation,
  createRarityAssignments,
  createSpawnCard,
  createSpawnPresentation,
  getSpawnArtwork,
  validatePokemonCatalog,
} from '../src/pokemon-catalog.mjs'
import { mapPokemonPayload } from '../src/pokemon-data.mjs'
import { syncPokemonCatalog } from '../src/pokemon-sync.mjs'
import { createPokemonSpawnPresentation, getPokemonById, getSpawnArtworkUrl, POKEMON_CATALOG_STATUS, POKEMON_SPECIES } from '../src/pokemon.mjs'
import rarityMap from '../src/data/gen1-rarity-map.json' with { type: 'json' }
import catalog from '../src/data/pokemon-gen1.json' with { type: 'json' }

const art = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/25.png'

function makeSpecies(id) {
  return {
    id,
    name: `species-${id}`,
    api: {
      id,
      name: `species-${id}`,
      url: `https://pokeapi.co/api/v2/pokemon/${id}/`,
    },
    types: ['normal'],
    currentTypes: ['normal'],
    rarity: 'common',
    baseStats: { hp: 45, attack: 49, defense: 49, special: 65, speed: 45 },
    currentBaseStats: {
      hp: 45,
      attack: 49,
      defense: 49,
      specialAttack: 65,
      specialDefense: 65,
      speed: 45,
    },
    artwork: { normal: art, shiny: null, icon: null },
    artworkFallbacks: { normal: null, shiny: null, icon: null },
  }
}

test('loads the checked-in catalog locally with no runtime API dependency', () => {
  assert.equal(POKEMON_SPECIES.length, 151)
  assert.equal(POKEMON_CATALOG_STATUS, 'approved')
  assert.equal(catalog.metadata.speciesCount, 151)
  assert.equal(catalog.metadata.pokemonApiVersion, 'v2')
  assert.equal(catalog.metadata.importerVersion, '1.0.0')
  assert.ok(Number.isFinite(Date.parse(catalog.metadata.importedAt)))
  assert.equal(catalog.metadata.artworkValidation.status, 'passed')
  assert.equal(getPokemonById(25).name, 'pikachu')
  assert.equal(getPokemonById(0), null)
  assert.equal(getPokemonById(152), null)
  assert.match(getSpawnArtworkUrl(25, true), /official-artwork\/shiny\/25\.png$/)
  assert.equal(getSpawnArtworkUrl(999), null)

  const assignments = createRarityAssignments(rarityMap)
  assert.deepEqual(
    Object.fromEntries([...assignments.values()].reduce((counts, tier) => {
      counts.set(tier, (counts.get(tier) ?? 0) + 1)
      return counts
    }, new Map())),
    { common: 56, uncommon: 51, rare: 39, legendary: 5 },
  )
  for (const species of POKEMON_SPECIES) {
    assert.equal(assignments.get(species.id), species.rarity)
  }
})

test('builds spawn presentation from the local catalog and preserves the shiny marker', () => {
  const presentation = createPokemonSpawnPresentation(25, { shiny: true, prefix: '?' })
  assert.equal(presentation.isShiny, true)
  assert.match(presentation.content, /✨ SHINY POKÉMON! ✨/)
  assert.match(presentation.content, /Use \?catch to throw a Poké Ball/)
  assert.equal(presentation.artworkUrl, getPokemonById(25).artwork.shiny)
})

test('builds a native spawn card with type emoji and stats', () => {
  const normalCard = createSpawnCard(getPokemonById(25), { prefix: '?' })
  assert.equal(normalCard.type, 'card')
  assert.equal(normalCard.title, 'A wild Pikachu appeared!')
  assert.equal(normalCard.media.emoji, '⚡')
  assert.equal(normalCard.eyebrow, 'Wild encounter')
  assert.equal(normalCard.aside.value, '2 min')
  assert.deepEqual(
    normalCard.blocks[0].items.map((item) => item.label),
    ['Rarity', 'Type'],
  )
  assert.match(normalCard.footer, /Use \?catch to throw a Poké Ball!/)

  const shinyCard = createSpawnCard(getPokemonById(25), { shiny: true, prefix: '?' })
  assert.equal(shinyCard.eyebrow, '✨ SHINY ENCOUNTER ✨')
  assert.equal(shinyCard.title, '✨ A wild Shiny Pikachu appeared! ✨')
  assert.equal(shinyCard.media.emoji, '✨')
  assert.deepEqual(shinyCard.blocks[0], {
    kind: 'chips',
    title: 'Rare!',
    items: [{ text: '✨ SHINY POKÉMON', color: '#FFCB05' }],
  })
  assert.ok(shinyCard.blocks[1].items.some((item) => item.label === 'Shiny' && item.value === 'Yes ✨'))
})

test('builds caught and fled presentations that keep the spawn story', () => {
  const species = getPokemonById(25)
  const caught = createCaughtPresentation(species, { username: 'sam', ballName: 'Great Ball' })
  assert.match(caught.content, /🌿 A wild Pikachu appeared!/)
  assert.match(caught.content, /⭐ Rarity: /)
  assert.match(caught.content, /✅ Caught by sam!/)
  assert.match(caught.content, /🔴 Great Ball/)
  assert.equal(caught.artworkUrl, species.artwork.normal)

  const fled = createFledPresentation(species)
  assert.equal(fled.content, '💨 Pikachu fled!')
  assert.equal(
    createFledPresentation(species, { line: '👋 Pikachu said bye.' }).content,
    '👋 Pikachu said bye.',
  )
})

test('builds a caught card with reward, dex progress and milestones', () => {
  const caughtCard = createCaughtCard(getPokemonById(25), {
    shiny: true,
    username: 'sam',
    ballName: 'Ultra Ball',
    reward: 450,
    firstCatch: true,
    dexCount: 12,
    milestones: [{ count: 25, coins: 250 }],
  })
  assert.equal(caughtCard.type, 'card')
  assert.equal(caughtCard.eyebrow, '✨ Shiny catch!')
  assert.equal(caughtCard.title, '✨ 🎉 SHINY Pikachu! ✨')
  assert.equal(caughtCard.media.emoji, '⚡')
  assert.equal(caughtCard.aside.value, '+450')
  assert.equal(caughtCard.text, 'Caught by **sam** with a Ultra Ball')
  assert.deepEqual(caughtCard.blocks[0], {
    kind: 'chips',
    title: 'Rare!',
    items: [{ text: '✨ SHINY POKÉMON', color: '#FFCB05' }],
  })
  assert.deepEqual(caughtCard.blocks[1].items, [
    { label: 'Rarity', value: 'Rare' },
    { label: 'Type', value: 'Electric' },
    { label: 'Shiny', value: 'Yes ✨' },
    { label: 'New species', value: 'Yes' },
    { label: 'Pokédex', value: '12/151' },
  ])
  assert.equal(caughtCard.blocks[2].items[0].text, '🏅 25 species · +250 coins')
})

test('shows catch drops in the public card and presentation', () => {
  const species = getPokemonById(25)
  const drop = { item: 'greatball', name: 'Great Ball', quantity: 1 }
  const presentation = createCaughtPresentation(species, {
    username: 'sam',
    ballName: 'Poké Ball',
    drop,
  })
  assert.match(presentation.content, /🎁 Found: Great Ball/)

  const caughtCard = createCaughtCard(species, { username: 'sam', ballName: 'Poké Ball', drop })
  const chip = caughtCard.blocks.find((block) => block.title === 'Catch drop')
  assert.deepEqual(chip.items, [{ text: '🎁 Great Ball' }])
})

test('appends a mini face part to caught and fled messages when supplied', () => {
  const species = getPokemonById(25)
  const spritePart = {
    type: 'file',
    url: 'https://raw.githubusercontent.com/hackbraten68/harmony-pokebot/main/assets/pokedex/025_pikachu.png',
    fileType: 'image',
    altText: 'Pikachu',
  }

  const caught = createCaughtPresentation(species, {
    username: 'sam',
    ballName: 'Poké Ball',
    spritePart,
  })
  assert.deepEqual(caught.contentParts, [
    { type: 'text', text: caught.content },
    spritePart,
  ])

  const fled = createFledPresentation(species)
  assert.equal(fled.contentParts, undefined)
  assert.equal(fled.content, '💨 Pikachu fled!')
})

test('caught presentation uses a custom ball emoji part when one is supplied', () => {
  const species = getPokemonById(25)
  const emoji = { id: 'emoji-uuid', name: 'greatball', url: 'https://chat.example/emojis/greatball.png' }
  const caught = createCaughtPresentation(species, {
    username: 'sam',
    ballName: 'Great Ball',
    emojiPart: { type: 'emoji', emoji },
  })

  assert.deepEqual(caught.contentParts, [
    {
      type: 'text',
      text: '🌿 A wild Pikachu appeared!\n⭐ Rarity: Rare\n\n✅ Caught by sam!\n',
    },
    { type: 'emoji', emoji },
    { type: 'text', text: ' **Great Ball**' },
  ])
  assert.equal(caught.contentParts[0].text.includes('🔴'), false)
  assert.match(caught.content, /🔴 Great Ball/)
})

test('applies the five user-approved rarity moves', () => {
  const assignments = createRarityAssignments(rarityMap)
  assert.deepEqual(
    [31, 34, 68, 76, 130].map((id) => [id, assignments.get(id)]),
    [
      [31, 'uncommon'],
      [34, 'uncommon'],
      [68, 'uncommon'],
      [76, 'uncommon'],
      [130, 'rare'],
    ],
  )
})

test('validates a complete, ordered catalog for exactly National Dex IDs 1–151', () => {
  const catalog = Array.from({ length: 151 }, (_, index) => makeSpecies(index + 1))
  assert.equal(validatePokemonCatalog(catalog), catalog)

  const duplicate = [...catalog]
  duplicate[150] = { ...duplicate[150], id: 150 }
  assert.throws(() => validatePokemonCatalog(duplicate), /IDs 1 through 151 exactly once/)
})

test('rejects invalid species fields and incomplete rarity assignments', () => {
  const catalog = Array.from({ length: 151 }, (_, index) => makeSpecies(index + 1))
  catalog[0] = { ...catalog[0], rarity: 'mythic' }
  assert.throws(() => validatePokemonCatalog(catalog), /invalid rarity/)

  const missingType = Array.from({ length: 151 }, (_, index) => makeSpecies(index + 1))
  missingType[0] = { ...missingType[0], types: [] }
  assert.throws(() => validatePokemonCatalog(missingType), /must have at least one valid type/)
})

test('requires an explicit, complete rarity assignment for all 151 species', () => {
  const assignments = createRarityAssignments({
    status: 'proposed',
    tiers: { common: Array.from({ length: 151 }, (_, index) => index + 1) },
  })
  assert.equal(assignments.size, 151)
  assert.equal(assignments.get(151), 'common')

  assert.throws(
    () => createRarityAssignments({ status: 'proposed', tiers: { common: [1, 2] } }),
    /must assign every species ID from 1 through 151 exactly once/,
  )
})

test('maps original Gen I Special separately from modern split stats', () => {
  const payload = {
    id: 25,
    name: 'pikachu',
    types: [
      { slot: 1, type: { name: 'electric', url: 'https://pokeapi.co/api/v2/type/13/' } },
      { slot: 2, type: { name: 'steel', url: 'https://pokeapi.co/api/v2/type/9/' } },
    ],
    past_types: [
      {
        generation: { name: 'generation-i' },
        types: [{ slot: 1, type: { name: 'electric', url: 'https://pokeapi.co/api/v2/type/13/' } }],
      },
    ],
    stats: [
      ['hp', 35],
      ['attack', 55],
      ['defense', 40],
      ['special-attack', 50],
      ['special-defense', 50],
      ['speed', 90],
    ].map(([name, base_stat]) => ({ base_stat, stat: { name } })),
    past_stats: [
      {
        generation: { name: 'generation-i' },
        stats: [{ base_stat: 50, stat: { name: 'special' } }],
      },
      {
        generation: { name: 'generation-v' },
        stats: [{ base_stat: 30, stat: { name: 'defense' } }],
      },
    ],
    sprites: {
      front_default: art,
      front_shiny: null,
      other: {
        'official-artwork': { front_default: null, front_shiny: null },
      },
      versions: { 'generation-vii': { icons: { front_default: null } } },
    },
  }

  const pikachu = mapPokemonPayload(payload, 'common')
  assert.deepEqual(pikachu.baseStats, {
    hp: 35,
    attack: 55,
    defense: 30,
    special: 50,
    speed: 90,
  })
  assert.equal(pikachu.currentBaseStats.defense, 40)
  assert.equal(pikachu.currentBaseStats.specialAttack, 50)
  assert.equal(pikachu.currentBaseStats.specialDefense, 50)
  assert.deepEqual(pikachu.types, ['electric'])
  assert.deepEqual(pikachu.currentTypes, ['electric', 'steel'])
  assert.equal(pikachu.api.name, 'pikachu')
})

test('keeps the shiny announcement visible when the image falls back to normal artwork', () => {
  const species = makeSpecies(25)
  species.artwork.shiny = null
  species.artworkFallbacks.shiny = null
  const presentation = createSpawnPresentation(species, { shiny: true })
  assert.equal(presentation.isShiny, true)
  assert.equal(presentation.artworkUrl, art)
  assert.match(presentation.content, /✨ SHINY POKÉMON! ✨/)
})

test('selects shiny artwork once with a documented fallback chain', () => {
  const species = makeSpecies(25)
  species.artwork.shiny = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/shiny/25.png'
  species.artworkFallbacks.normal = art
  assert.equal(getSpawnArtwork(species, true), species.artwork.shiny)
  species.artwork.shiny = null
  species.artworkFallbacks.shiny = null
  assert.equal(getSpawnArtwork(species, true), art)
  assert.equal(getSpawnArtwork({ artwork: {}, artworkFallbacks: {} }, false), null)
})

test('does not replace an existing catalog when an upstream import fails', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-pokemon-'))
  const outputPath = path.join(directory, 'pokemon-gen1.json')
  const previous = '{"valid":"previous catalog"}\n'
  const rarityMap = {
    status: 'proposed',
    tiers: { common: Array.from({ length: 151 }, (_, index) => index + 1) },
  }
  await writeFile(outputPath, previous)

  try {
    await assert.rejects(
      syncPokemonCatalog({
        outputPath,
        rarityMap,
        fetchImpl: async () => { throw new Error('upstream unavailable') },
        validateArtwork: false,
      }),
      /upstream unavailable/,
    )
    assert.equal(await readFile(outputPath, 'utf8'), previous)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('does not replace the catalog after receiving an incomplete species record', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'harmony-pokemon-partial-'))
  const outputPath = path.join(directory, 'pokemon-gen1.json')
  const previous = '{"valid":"previous catalog"}\n'
  const rarityMap = {
    status: 'proposed',
    tiers: { common: Array.from({ length: 151 }, (_, index) => index + 1) },
  }
  await writeFile(outputPath, previous)

  const payloadFor = (id) => ({
    id,
    name: `species-${id}`,
    types: [{ slot: 1, type: { name: 'normal' } }],
    stats: [
      ['hp', 45], ['attack', 49], ['defense', 49], ['special-attack', 65],
      ['special-defense', 65], ['speed', 45],
    ].map(([name, base_stat]) => ({ base_stat, stat: { name } })),
    past_stats: id === 151 ? [] : [{
      generation: { name: 'generation-i' },
      stats: [{ base_stat: 65, stat: { name: 'special' } }],
    }],
    sprites: {},
  })
  const fetchImpl = async (url) => {
    const id = Number(new URL(url).pathname.split('/').filter(Boolean).at(-1))
    return { ok: true, status: 200, json: async () => payloadFor(id) }
  }

  try {
    await assert.rejects(
      syncPokemonCatalog({ outputPath, rarityMap, fetchImpl, validateArtwork: false }),
      /missing the Generation I Special stat for species-151/,
    )
    assert.equal(await readFile(outputPath, 'utf8'), previous)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('uses the 60/30/9/1 rarity weights', () => {
  assert.deepEqual(
    Object.values(RARITIES).map((rarity) => rarity.spawnWeight),
    [60, 30, 9, 1],
  )
})

test('samples rarity tiers using configured 60/30/9/1 weights', () => {
  const at = (value) => chooseRarityTier(() => value, RARITIES)
  assert.equal(at(0), 'common')
  assert.equal(at(0.599999), 'common')
  assert.equal(at(0.6), 'uncommon')
  assert.equal(at(0.9), 'rare')
  assert.equal(at(0.99), 'legendary')
  assert.equal(at(0.999999), 'legendary')
  assert.throws(() => chooseRarityTier(() => 1, RARITIES), /random value must be in/)
})
