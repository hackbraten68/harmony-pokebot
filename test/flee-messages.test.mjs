import test from 'node:test'
import assert from 'node:assert/strict'

import { createFleeMessages, validateFleeLines } from '../src/flee-messages.mjs'
import fleeLines from '../src/data/flee-lines.json' with { type: 'json' }

const pikachu = { id: 25, name: 'pikachu' }
const fixture = (lines) => ({ categories: { classic: { weight: 100, lines } } })

test('every checked-in line names the Pokémon', () => {
  validateFleeLines(fleeLines)
  const allLines = [
    ...Object.values(fleeLines.categories).flatMap((category) => category.lines),
    ...Object.values(fleeLines.species).flat(),
  ]
  assert.ok(allLines.length >= 40, 'keep a healthy pool of lines')
  for (const line of allLines) {
    assert.ok(line.includes('{pokemon}'), line)
    assert.equal(line.includes('✨'), false, `✨ is reserved for shiny: ${line}`)
  }
})

test('rejects lines without the name placeholder or invalid species keys', () => {
  assert.throws(() => validateFleeLines(fixture(['no placeholder'])), /pokemon/)
  assert.throws(
    () => validateFleeLines(fixture(['✨ {pokemon} vanished!'])),
    /reserved for shiny/,
  )
  assert.throws(
    () => validateFleeLines({ categories: { classic: { weight: 1, lines: [] } } }),
    /at least one line/,
  )
  assert.throws(
    () => validateFleeLines({ categories: { classic: { weight: 0, lines: ['{pokemon}'] } } }),
    /positive weight/,
  )
  assert.throws(
    () => validateFleeLines({ ...fixture(['{pokemon}']), species: { '152': ['{pokemon}'] } }),
    /National Dex/,
  )
})

test('avoids the last five lines while alternatives exist', () => {
  const messages = createFleeMessages({
    data: fixture(['a {pokemon}', 'b {pokemon}', 'c {pokemon}', 'd {pokemon}', 'e {pokemon}', 'f {pokemon}']),
    random: () => 0,
  })
  const seen = []
  for (let index = 0; index < 6; index += 1) seen.push(messages.next({ species: pikachu }))
  assert.deepEqual(seen, [
    'a Pikachu',
    'b Pikachu',
    'c Pikachu',
    'd Pikachu',
    'e Pikachu',
    'f Pikachu',
  ])
})

test('reuses the full pool when every line is recent', () => {
  const messages = createFleeMessages({
    data: fixture(['a {pokemon}', 'b {pokemon}']),
    random: () => 0,
  })
  assert.equal(messages.next({ species: pikachu }), 'a Pikachu')
  assert.equal(messages.next({ species: pikachu }), 'b Pikachu')
  assert.equal(messages.next({ species: pikachu }), 'a Pikachu')
})

test('uses species easter eggs on the configured chance', () => {
  const data = {
    categories: { classic: { weight: 100, lines: ['{pokemon} left.'] } },
    species: { '25': ['⚡ {pokemon} zapped away!'] },
  }
  const always = createFleeMessages({ data, random: () => 0, speciesChance: 1 })
  assert.equal(always.next({ species: pikachu }), '⚡ Pikachu zapped away!')

  const never = createFleeMessages({ data, random: () => 0.99, speciesChance: 0.5 })
  assert.equal(never.next({ species: pikachu }), 'Pikachu left.')
})

test('uses Safari lines only in configured Safari channels', () => {
  const data = {
    categories: {
      classic: { weight: 100, lines: ['classic {pokemon}'] },
      safari: { weight: 100, lines: ['safari {pokemon}'] },
    },
  }
  const inSafari = createFleeMessages({ data, random: () => 0.99, safariChannelIds: ['safari-1'] })
  assert.equal(inSafari.next({ species: pikachu, channelId: 'safari-1' }), 'safari Pikachu')

  const outside = createFleeMessages({ data, random: () => 0.99, safariChannelIds: ['safari-1'] })
  assert.equal(outside.next({ species: pikachu, channelId: 'other-channel' }), 'classic Pikachu')
})

test('marks shiny flees with an explicit prefix', () => {
  const messages = createFleeMessages({ data: fixture(['{pokemon} left.']), random: () => 0 })
  assert.equal(messages.next({ species: pikachu, shiny: true }), '✨ SHINY: Pikachu left.')
  assert.equal(messages.next({ species: pikachu, shiny: false }), 'Pikachu left.')
})
