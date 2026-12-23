import test from 'node:test'
import assert from 'node:assert/strict'

import { RARITIES } from '../src/config.mjs'
import { openDatabase } from '../src/db.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { POKEMON_SPECIES } from '../src/pokemon.mjs'
import { createTradeService } from '../src/trade-service.mjs'
import { executeSlashCommand } from '../src/slash-commands.mjs'

const COMMON = POKEMON_SPECIES.find((species) => species.rarity === 'common')
const RARE = POKEMON_SPECIES.find((species) => species.rarity === 'rare')

const ALICE = { id: 'user-1', username: 'alice' }
const BOB = { id: 'user-2', username: 'bob' }

function interaction(name, user = ALICE, options = []) {
  return {
    id: `interaction-${name}-${Math.random().toString(16).slice(2, 8)}`,
    type: 2,
    channel_id: 'channel-1',
    user,
    data: { name, type: 1, options },
  }
}

function addPokemon(database, { id, owner, species, shiny = 0 }) {
  database.raw
    .prepare(`INSERT INTO pokemon_instances
      (id, owner_id, original_owner_id, species_id, shiny, spawn_id, ball, caught_at)
      VALUES (?, ?, ?, ?, ?, NULL, 'pokeball', ?)`)
    .run(id, owner, owner, species.id, shiny, '2026-05-01T10:00:00.000Z')
}

function addDex(database, { owner, species, caught = 1, traded = 0, shiny = 0 }) {
  database.raw
    .prepare('INSERT INTO dex (user_id, species_id, caught, traded, shiny, first_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(owner, species.id, caught, traded, shiny, '2026-05-01T10:00:00.000Z')
}

function setup({ cards = true, admin = false } = {}) {
  const database = openDatabase()
  const store = createPlayerStore(database, { startingCoins: 10_000 })
  store.registerPlayer(ALICE)
  store.registerPlayer(BOB)
  const tradeService = createTradeService({
    database,
    config: {
      game: {
        trading: { minAccountAgeMs: 0, minOwnCatches: 0 },
        milestones: [],
        rarities: RARITIES,
      },
    },
    codeGenerator: (() => {
      let counter = 0
      return () => `T${String(++counter).padStart(3, '0')}`
    })(),
  })
  const dependencies = {
    playerStore: store,
    tradeService,
    config: admin ? { adminUserIds: new Set([ALICE.id]) } : {},
    capabilities: cards ? new Set(['cards']) : undefined,
  }
  return { database, store, tradeService, dependencies }
}

function withSetup(options, run) {
  const context = setup(options)
  try {
    run(context)
  } finally {
    context.database.close()
  }
}

const flat = (content) => (typeof content === 'string' ? content : JSON.stringify(content))

test('/trade runs the whole flow: open, accept, offer and confirm', () => {
  withSetup({}, ({ database, tradeService, dependencies }) => {
    addPokemon(database, { id: 'a1000001', owner: ALICE.id, species: COMMON })
    addPokemon(database, { id: 'a1000002', owner: BOB.id, species: COMMON })

    const opened = executeSlashCommand(
      interaction('trade', ALICE, [
        { name: 'action', type: 3, value: 'open' },
        { name: 'user', type: 3, value: 'bob' },
        { name: 'pokemon', type: 3, value: 'a1000001' },
      ]),
      dependencies,
    )
    assert.ok(Array.isArray(opened))
    assert.equal(opened[0].type, 'card')
    assert.match(opened[0].title, /alice ⇄ bob/)
    const code = opened[0].aside.value
    assert.equal(code, 'T001')

    const accepted = executeSlashCommand(
      interaction('trade', BOB, [
        { name: 'action', type: 3, value: 'accept' },
        { name: 'code', type: 3, value: code },
      ]),
      dependencies,
    )
    assert.match(flat(accepted), /Both sides can offer and confirm/)

    const offered = executeSlashCommand(
      interaction('trade', BOB, [
        { name: 'action', type: 3, value: 'offer' },
        { name: 'code', type: 3, value: code },
        { name: 'pokemon', type: 3, value: 'a1000002' },
      ]),
      dependencies,
    )
    assert.match(flat(offered), /Fee each/)
    assert.match(flat(offered), /100 coins/)

    const version = tradeService.getStatus({ userId: ALICE.id, code }).activeTrade.version
    const missingVersion = executeSlashCommand(
      interaction('trade', ALICE, [
        { name: 'action', type: 3, value: 'confirm' },
        { name: 'code', type: 3, value: code },
      ]),
      dependencies,
    )
    assert.match(missingVersion, /version:2/)

    const firstConfirm = executeSlashCommand(
      interaction('trade', ALICE, [
        { name: 'action', type: 3, value: 'confirm' },
        { name: 'code', type: 3, value: code },
        { name: 'version', type: 4, value: version },
      ]),
      dependencies,
    )
    assert.match(flat(firstConfirm), /✅ confirmed/)

    const completed = executeSlashCommand(
      interaction('trade', BOB, [
        { name: 'action', type: 3, value: 'confirm' },
        { name: 'code', type: 3, value: code },
        { name: 'version', type: 4, value: version },
      ]),
      dependencies,
    )
    assert.match(flat(completed), /COMPLETED/)
    assert.equal(
      database.raw.prepare('SELECT owner_id FROM pokemon_instances WHERE id = ?').get('a1000001').owner_id,
      BOB.id,
    )
    assert.equal(
      database.raw.prepare('SELECT owner_id FROM pokemon_instances WHERE id = ?').get('a1000002').owner_id,
      ALICE.id,
    )

    const history = executeSlashCommand(
      interaction('trade', ALICE, [{ name: 'action', type: 3, value: 'history' }]),
      dependencies,
    )
    assert.match(history, /Only configured admins/)
  })
})

test('/trade status, inspect and text fallback', () => {
  withSetup({ cards: false }, ({ database, dependencies }) => {
    addPokemon(database, { id: 'a1000001', owner: ALICE.id, species: COMMON })
    const status = executeSlashCommand(interaction('trade', ALICE, []), dependencies)
    assert.match(status, /No active trade/)

    const inspect = executeSlashCommand(
      interaction('trade', ALICE, [
        { name: 'action', type: 3, value: 'inspect' },
        { name: 'pokemon', type: 3, value: 'a1000001' },
      ]),
      dependencies,
    )
    assert.match(inspect, /Original Trainer: alice/)
    assert.match(inspect, /Current Trainer: alice/)
    assert.match(inspect, /Obtained: Wild Catch/)
    assert.match(inspect, /Trades: 0/)
    assert.match(inspect, /tradable/)

    const unknown = executeSlashCommand(
      interaction('trade', ALICE, [
        { name: 'action', type: 3, value: 'inspect' },
        { name: 'pokemon', type: 3, value: '999' },
      ]),
      dependencies,
    )
    assert.match(unknown, /Unknown Pokémon/)
  })
})

test('/trade history is available to admins', () => {
  withSetup({ admin: true }, ({ database, dependencies }) => {
    addPokemon(database, { id: 'a1000001', owner: ALICE.id, species: COMMON })
    addPokemon(database, { id: 'a1000002', owner: BOB.id, species: COMMON })
    executeSlashCommand(
      interaction('trade', ALICE, [
        { name: 'action', type: 3, value: 'open' },
        { name: 'user', type: 3, value: 'bob' },
        { name: 'pokemon', type: 3, value: 'a1000001' },
      ]),
      dependencies,
    )
    const history = executeSlashCommand(
      interaction('trade', ALICE, [{ name: 'action', type: 3, value: 'history' }]),
      dependencies,
    )
    assert.match(history, /Last 1 trade\(s\)/)
    assert.match(history, /alice ⇄ bob/)
    assert.match(history, /open/)
  })
})

test('/dex separates obtained species from original catches', () => {
  withSetup({ cards: false }, ({ database, dependencies }) => {
    addDex(database, { owner: ALICE.id, species: COMMON, caught: 1, shiny: 0 })
    addDex(database, { owner: ALICE.id, species: RARE, caught: 0, traded: 1, shiny: 0 })

    const dex = executeSlashCommand(interaction('dex'), dependencies)
    assert.match(dex, /Pokédex: 2\/151 species/)
    assert.match(dex, /Original catches: 1\/151 · obtained: 2\/151/)
    assert.match(dex, /Original catches: 1\/151/)

    const card = executeSlashCommand(interaction('dex'), {
      ...dependencies,
      capabilities: new Set(['cards']),
      config: { game: { milestones: [] } },
    })
    const progress = card[0].blocks.find((block) =>
      block.items?.some((item) => item.text?.startsWith('🎯')),
    )
    assert.ok(progress)
    assert.deepEqual(progress.items, [
      { text: '📖 Obtained 2/151' },
      { text: '🎯 Original catches 1/151' },
    ])
  })
})

test('/stats shows original catches, trades and the Unique Collector state', () => {
  withSetup({ cards: false }, ({ store, dependencies }) => {
    const text = executeSlashCommand(interaction('stats'), dependencies)
    assert.match(text, /Original catches: 0\/151/)
    assert.match(text, /Trades completed: 0/)
    assert.match(text, /Unique Collector: not yet/)

    store.getStats(ALICE.id)
    const card = executeSlashCommand(interaction('stats'), {
      ...dependencies,
      capabilities: new Set(['cards']),
    })
    const block = card[0].blocks.find((entry) =>
      entry.items?.some((item) => item.label === 'Collector'),
    )
    assert.deepEqual(block.items, [
      { label: 'Original', value: '0/151' },
      { label: 'Trades', value: '0' },
      { label: 'Collector', value: 'No' },
    ])
  })
})
