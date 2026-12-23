import test from 'node:test'
import assert from 'node:assert/strict'

import { createGameConfig, RARITIES } from '../src/config.mjs'
import { openDatabase } from '../src/db.mjs'
import { checkUniqueCollector } from '../src/dex-milestones.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { POKEMON_SPECIES } from '../src/pokemon.mjs'
import {
  createTradeService,
  instanceShortId,
  parsePokemonInput,
  resolveTradingSettings,
} from '../src/trade-service.mjs'

const SPECIES = Object.freeze(
  Object.fromEntries(
    Object.keys(RARITIES).map((rarity) => [
      rarity,
      POKEMON_SPECIES.find((species) => species.rarity === rarity),
    ]),
  ),
)

const USERS = Object.freeze([
  ['user-1', 'alice'],
  ['user-2', 'bob'],
  ['user-3', 'carol'],
])

function withTrade(run, { trading = {}, coins = 10_000, milestones = [] } = {}) {
  const clock = { current: new Date('2026-06-01T12:00:00.000Z') }
  const database = openDatabase()
  const store = createPlayerStore(database, { startingCoins: coins, now: () => clock.current })
  for (const [id, username] of USERS) store.registerPlayer({ id, username })
  let counter = 0
  const service = createTradeService({
    database,
    config: {
      game: {
        trading: {
          minAccountAgeMs: 0,
          minOwnCatches: 0,
          fees: { common: 100, uncommon: 250, rare: 750, legendary: 2500 },
          ...trading,
        },
        milestones,
        rarities: RARITIES,
      },
    },
    now: () => clock.current,
    codeGenerator: () => `T${String(++counter).padStart(3, '0')}`,
  })
  try {
    return run({ database, store, service, clock })
  } finally {
    database.close()
  }
}

function addPokemon(database, { id, owner, species, shiny = 0, at = '2026-05-01T10:00:00.000Z' }) {
  database.raw
    .prepare(`INSERT INTO pokemon_instances
      (id, owner_id, original_owner_id, species_id, shiny, spawn_id, ball, caught_at)
      VALUES (?, ?, ?, ?, ?, NULL, 'pokeball', ?)`)
    .run(id, owner, owner, species.id, shiny, at)
}

test('default trading settings match the agreed house numbers', () => {
  const settings = resolveTradingSettings({})
  assert.deepEqual(settings.fees, { common: 100, uncommon: 250, rare: 750, legendary: 2500 })
  assert.equal(settings.shinyFeeMultiplier, 2)
  assert.equal(settings.legendaryDailyLimit, 1)
  assert.equal(settings.dailyLimit, 10)
  assert.equal(settings.ttlMs, 10 * 60_000)
})

test('trading limits and fees can be tuned through the environment', () => {
  const game = createGameConfig({
    TRADE_FEE_COMMON: '5',
    TRADE_SHINY_FEE_MULTIPLIER: '3',
    TRADE_DAILY_LIMIT: '4',
    TRADE_LEGENDARY_DAILY_LIMIT: '0',
  })
  assert.equal(game.trading.fees.common, 5)
  assert.equal(game.trading.fees.rare, 750)
  assert.equal(game.trading.shinyFeeMultiplier, 3)
  assert.equal(game.trading.dailyLimit, 4)
  assert.equal(game.trading.legendaryDailyLimit, 0)
})

test('parses Pokémon offer input', () => {
  assert.equal(parsePokemonInput('').kind, 'empty')
  assert.equal(parsePokemonInput('025').species.id, 25)
  assert.equal(parsePokemonInput('#025').species.id, 25)
  assert.equal(parsePokemonInput('shiny 025').wantsShiny, true)
  assert.equal(parsePokemonInput('pikachu').species.id, 25)
  assert.equal(parsePokemonInput('a82f19c0-1234-4abc').kind, 'instance')
  assert.equal(parsePokemonInput('#A82F').kind, 'instance')
  assert.equal(parsePokemonInput('notapokemon').kind, 'unknown')
  assert.equal(instanceShortId('a82f19c0-1234-4abc-9def-001122334455'), 'A82F')
})

test('opens a trade and only the invited partner can accept it', () => {
  withTrade(({ service }) => {
    const opened = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' })
    assert.equal(opened.status, 'opened')
    assert.equal(opened.trade.status, 'open')
    assert.equal(opened.trade.partner.id, 'user-2')

    assert.equal(
      service.acceptTrade({ userId: 'user-1', code: opened.trade.id }).status,
      'cannot_accept_own_trade',
    )
    const accepted = service.acceptTrade({ userId: 'user-2', code: opened.trade.id })
    assert.equal(accepted.status, 'accepted')
    assert.equal(accepted.trade.status, 'accepted')

    assert.equal(
      service.openTrade({ initiatorId: 'user-1', partnerInput: 'carol' }).status,
      'already_in_trade',
    )
  })
})

test('rejects self trades and unknown partners', () => {
  withTrade(({ service }) => {
    assert.equal(service.openTrade({ initiatorId: 'user-1', partnerInput: 'alice' }).status, 'self_trade')
    assert.equal(
      service.openTrade({ initiatorId: 'user-1', partnerInput: 'nobody' }).status,
      'partner_not_found',
    )
    assert.equal(service.openTrade({ initiatorId: 'user-1' }).status, 'partner_required')
  })
})

test('an open event ID is idempotent', () => {
  withTrade(({ service }) => {
    const first = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob', eventId: 'evt-1' })
    const second = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob', eventId: 'evt-1' })
    assert.equal(second.status, 'duplicate')
    assert.equal(second.trade.id, first.trade.id)
  })
})

test('requires the same rarity and the same shiny status on both sides', () => {
  withTrade(({ database, service }) => {
    addPokemon(database, { id: 'ac000001', owner: 'user-1', species: SPECIES.common })
    addPokemon(database, { id: 'ac000002', owner: 'user-2', species: SPECIES.rare })
    addPokemon(database, { id: 'ac000003', owner: 'user-2', species: SPECIES.common })
    addPokemon(database, { id: 'ac000004', owner: 'user-2', species: SPECIES.common, shiny: 1 })

    const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
    service.acceptTrade({ userId: 'user-2', code: trade.id })

    const first = service.offerPokemon({
      userId: 'user-1',
      code: trade.id,
      pokemonInput: String(SPECIES.common.id),
    })
    assert.equal(first.status, 'offered')
    assert.equal(first.trade.equivalence.ready, false)

    const wrongRarity = service.offerPokemon({
      userId: 'user-2',
      code: trade.id,
      pokemonInput: String(SPECIES.rare.id),
    })
    assert.equal(wrongRarity.trade.equivalence.reason, 'rarity_mismatch')
    assert.equal(wrongRarity.trade.equivalence.equivalent, false)

    const notEquivalent = service.confirmTrade({
      userId: 'user-1',
      code: trade.id,
      version: wrongRarity.trade.version,
    })
    assert.equal(notEquivalent.status, 'not_equivalent')

    const wrongShiny = service.offerPokemon({
      userId: 'user-2',
      code: trade.id,
      pokemonInput: `shiny ${SPECIES.common.id}`,
    })
    assert.equal(wrongShiny.trade.equivalence.reason, 'shiny_mismatch')

    const matching = service.offerPokemon({
      userId: 'user-2',
      code: trade.id,
      pokemonInput: String(SPECIES.common.id),
    })
    assert.equal(matching.trade.equivalence.equivalent, true)
    assert.equal(matching.trade.equivalence.feePerPlayer, 100)
  })
})

test('a shiny trade costs the shiny fee multiplier', () => {
  withTrade(({ database, service }) => {
    addPokemon(database, { id: 'a1000006', owner: 'user-1', species: SPECIES.rare, shiny: 1 })
    addPokemon(database, { id: 'a1000007', owner: 'user-2', species: SPECIES.rare, shiny: 1 })
    const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
    service.acceptTrade({ userId: 'user-2', code: trade.id })
    service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'shiny a1000006' })
    const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'shiny a1000007' })
    assert.equal(offered.trade.equivalence.feePerPlayer, 1500)
  })
})

test('locks an offered Pokémon and releases it on cancel', () => {
  withTrade(({ database, service }) => {
    addPokemon(database, { id: 'aa000001', owner: 'user-1', species: SPECIES.common })
    addPokemon(database, { id: 'aa000002', owner: 'user-2', species: SPECIES.common })
    const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
    service.acceptTrade({ userId: 'user-2', code: trade.id })
    assert.equal(
      service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'aa000001' }).status,
      'offered',
    )
    assert.deepEqual(service.isInstanceLocked('aa000001'), { locked: true, tradeId: trade.id })

    assert.equal(service.cancelTrade({ userId: 'user-1', code: trade.id }).status, 'cancelled')
    assert.deepEqual(service.isInstanceLocked('aa000001'), { locked: false, tradeId: null })
    assert.equal(database.raw.prepare('SELECT COUNT(*) AS c FROM trade_locks').get().c, 0)
  })
})

test('a changed offer invalidates both confirmations', () => {
  withTrade(({ database, service }) => {
    addPokemon(database, { id: 'aa000001', owner: 'user-1', species: SPECIES.common })
    addPokemon(database, { id: 'aa000002', owner: 'user-2', species: SPECIES.common })
    addPokemon(database, { id: 'aa000003', owner: 'user-2', species: SPECIES.common })
    const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
    service.acceptTrade({ userId: 'user-2', code: trade.id })
    service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'aa000001' })
    const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'aa000002' })

    const missingVersion = service.confirmTrade({ userId: 'user-1', code: trade.id })
    assert.equal(missingVersion.status, 'version_required')
    assert.equal(missingVersion.expectedVersion, offered.trade.version)

    const confirmed = service.confirmTrade({
      userId: 'user-1',
      code: trade.id,
      version: offered.trade.version,
    })
    assert.equal(confirmed.status, 'confirmed_waiting')

    const changed = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'aa000003' })
    assert.equal(changed.trade.initiatorConfirmed, false)
    assert.equal(changed.trade.partnerConfirmed, false)

    const stale = service.confirmTrade({
      userId: 'user-1',
      code: trade.id,
      version: offered.trade.version,
    })
    assert.equal(stale.status, 'version_mismatch')
    assert.equal(stale.expectedVersion, changed.trade.version)
  })
})

test('completes a trade atomically: ownership, fees, history and dex', () => {
  withTrade(({ database, store, service }) => {
    addPokemon(database, { id: 'a1000001', owner: 'user-1', species: SPECIES.rare })
    addPokemon(database, { id: 'a1000002', owner: 'user-2', species: SPECIES.rare })

    const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
    service.acceptTrade({ userId: 'user-2', code: trade.id })
    service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'a1000001' })
    const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'a1000002' })

    const first = service.confirmTrade({
      userId: 'user-1',
      code: trade.id,
      version: offered.trade.version,
    })
    assert.equal(first.status, 'confirmed_waiting')
    assert.equal(
      service.confirmTrade({ userId: 'user-2', code: trade.id, version: offered.trade.version }).status,
      'completed',
    )

    assert.equal(
      database.raw.prepare('SELECT owner_id FROM pokemon_instances WHERE id = ?').get('a1000001').owner_id,
      'user-2',
    )
    assert.equal(
      database.raw.prepare('SELECT owner_id FROM pokemon_instances WHERE id = ?').get('a1000002').owner_id,
      'user-1',
    )
    assert.equal(
      database.raw.prepare('SELECT original_owner_id FROM pokemon_instances WHERE id = ?').get('a1000001')
        .original_owner_id,
      'user-1',
    )
    assert.equal(store.getBalance('user-1').coins, 10_000 - 750)
    assert.equal(store.getBalance('user-2').coins, 10_000 - 750)
    assert.equal(
      database.raw.prepare("SELECT COUNT(*) AS c FROM transactions WHERE reason = 'trade_fee'").get().c,
      2,
    )
    assert.equal(database.raw.prepare('SELECT COUNT(*) AS c FROM pokemon_trades').get().c, 2)
    assert.equal(database.raw.prepare('SELECT COUNT(*) AS c FROM trade_locks').get().c, 0)

    const dex = database.raw
      .prepare('SELECT caught, traded FROM dex WHERE user_id = ? AND species_id = ?')
      .get('user-2', SPECIES.rare.id)
    assert.equal(dex.caught, 0, 'a trade never counts as a catch')
    assert.equal(dex.traded, 1)
  })
})

test('a traded Pokémon can never be traded again', () => {
  withTrade(({ database, service }) => {
    addPokemon(database, { id: 'a1000001', owner: 'user-1', species: SPECIES.common })
    addPokemon(database, { id: 'a1000002', owner: 'user-2', species: SPECIES.common })
    const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
    service.acceptTrade({ userId: 'user-2', code: trade.id })
    service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'a1000001' })
    const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'a1000002' })
    service.confirmTrade({ userId: 'user-1', code: trade.id, version: offered.trade.version })
    service.confirmTrade({ userId: 'user-2', code: trade.id, version: offered.trade.version })

    const next = service.openTrade({ initiatorId: 'user-2', partnerInput: 'carol' }).trade
    service.acceptTrade({ userId: 'user-3', code: next.id })
    const rejected = service.offerPokemon({ userId: 'user-2', code: next.id, pokemonInput: 'a1000001' })
    assert.equal(rejected.status, 'already_traded')
  })
})

test('does not execute a trade when a trainer cannot pay the fee', () => {
  withTrade(
    ({ database, service }) => {
      addPokemon(database, { id: 'a1000001', owner: 'user-1', species: SPECIES.rare })
      addPokemon(database, { id: 'a1000002', owner: 'user-2', species: SPECIES.rare })
      const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
      service.acceptTrade({ userId: 'user-2', code: trade.id })
      service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'a1000001' })
      const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'a1000002' })
      const confirmed = service.confirmTrade({
        userId: 'user-1',
        code: trade.id,
        version: offered.trade.version,
      })
      assert.equal(confirmed.status, 'insufficient_coins')
      assert.equal(confirmed.needed, 750)
    },
    { coins: 500 },
  )
})

test('enforces the daily trade limit', () => {
  withTrade(
    ({ database, service }) => {
      addPokemon(database, { id: 'a1000001', owner: 'user-1', species: SPECIES.common })
      addPokemon(database, { id: 'a1000002', owner: 'user-2', species: SPECIES.common })
      const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
      service.acceptTrade({ userId: 'user-2', code: trade.id })
      service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'a1000001' })
      const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'a1000002' })
      service.confirmTrade({ userId: 'user-1', code: trade.id, version: offered.trade.version })
      service.confirmTrade({ userId: 'user-2', code: trade.id, version: offered.trade.version })

      const blocked = service.openTrade({ initiatorId: 'user-1', partnerInput: 'carol' })
      assert.equal(blocked.status, 'ineligible')
      assert.equal(blocked.reason, 'daily_limit_reached')
    },
    { trading: { dailyLimit: 1 } },
  )
})

test('limits legendary trades per day', () => {
  withTrade(
    ({ database, service }) => {
      addPokemon(database, { id: 'a1000003', owner: 'user-1', species: SPECIES.legendary })
      addPokemon(database, { id: 'a1000004', owner: 'user-2', species: SPECIES.legendary })
      const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
      service.acceptTrade({ userId: 'user-2', code: trade.id })
      service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'a1000003' })
      const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'a1000004' })
      service.confirmTrade({ userId: 'user-1', code: trade.id, version: offered.trade.version })
      service.confirmTrade({ userId: 'user-2', code: trade.id, version: offered.trade.version })

      addPokemon(database, { id: 'a1000005', owner: 'user-1', species: SPECIES.legendary })
      const next = service.openTrade({ initiatorId: 'user-1', partnerInput: 'carol' }).trade
      service.acceptTrade({ userId: 'user-3', code: next.id })
      const blocked = service.offerPokemon({ userId: 'user-1', code: next.id, pokemonInput: 'a1000005' })
      assert.equal(blocked.status, 'ineligible')
      assert.equal(blocked.reason, 'legendary_limit_reached')
      assert.equal(blocked.who, 'self')
    },
    { trading: { legendaryDailyLimit: 1 } },
  )
})

test('requires a minimum account age and self-caught Pokémon', () => {
  withTrade(
    ({ service }) => {
      const tooNew = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' })
      assert.equal(tooNew.status, 'ineligible')
      assert.equal(tooNew.reason, 'account_too_new')
    },
    { trading: { minAccountAgeMs: 24 * 3_600_000 } },
  )
  withTrade(
    ({ service }) => {
      const tooFew = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' })
      assert.equal(tooFew.status, 'ineligible')
      assert.equal(tooFew.reason, 'not_enough_catches')
      assert.equal(tooFew.ownCatches, 0)
    },
    { trading: { minOwnCatches: 3 } },
  )
})

test('expires a stale trade and releases its locks', () => {
  withTrade(
    ({ database, service, clock }) => {
      addPokemon(database, { id: 'aa000001', owner: 'user-1', species: SPECIES.common })
      const trade = service.openTrade({
        initiatorId: 'user-1',
        partnerInput: 'bob',
        pokemonInput: 'aa000001',
      }).trade
      assert.equal(service.isInstanceLocked('aa000001').locked, true)

      clock.current = new Date(clock.current.getTime() + 5_000)
      const status = service.getStatus({ userId: 'user-1', code: trade.id })
      assert.equal(status.activeTrade.status, 'expired')
      assert.equal(service.isInstanceLocked('aa000001').locked, false)
      assert.equal(database.raw.prepare('SELECT COUNT(*) AS c FROM trade_locks').get().c, 0)
    },
    { trading: { ttlMs: 1_000 } },
  )
})

test('pays Pokédex milestones for a species obtained through a trade', () => {
  withTrade(
    ({ database, store, service }) => {
      addPokemon(database, { id: 'a1000001', owner: 'user-1', species: SPECIES.common })
      addPokemon(database, { id: 'a1000002', owner: 'user-2', species: SPECIES.common })
      const before = store.getBalance('user-2').coins
      const trade = service.openTrade({ initiatorId: 'user-1', partnerInput: 'bob' }).trade
      service.acceptTrade({ userId: 'user-2', code: trade.id })
      service.offerPokemon({ userId: 'user-1', code: trade.id, pokemonInput: 'a1000001' })
      const offered = service.offerPokemon({ userId: 'user-2', code: trade.id, pokemonInput: 'a1000002' })
      service.confirmTrade({ userId: 'user-1', code: trade.id, version: offered.trade.version })
      const completed = service.confirmTrade({
        userId: 'user-2',
        code: trade.id,
        version: offered.trade.version,
      })
      assert.equal(completed.status, 'completed')
      assert.equal(completed.milestones['user-2'].length, 1)
      assert.equal(completed.milestones['user-2'][0].coins, 250)
      // fee 100 paid, milestone 250 earned
      assert.equal(store.getBalance('user-2').coins, before - 100 + 250)
    },
    { milestones: [{ count: 1, coins: 250, items: {} }] },
  )
})

test('recognizes a Unique Collector only when every species was self-caught', () => {
  const database = openDatabase()
  try {
    const store = createPlayerStore(database)
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    store.registerPlayer({ id: 'user-2', username: 'bob' })
    const insert = database.raw.prepare(
      'INSERT INTO dex (user_id, species_id, caught, shiny, first_at) VALUES (?, ?, ?, 0, ?)',
    )
    for (const species of POKEMON_SPECIES) {
      insert.run('user-1', species.id, 1, '2026-01-01T00:00:00.000Z')
    }
    // user-2 has all species, but one only through a trade
    for (const species of POKEMON_SPECIES) {
      insert.run('user-2', species.id, species.id === POKEMON_SPECIES[0].id ? 0 : 1, '2026-01-01T00:00:00.000Z')
    }

    assert.deepEqual(
      checkUniqueCollector({ raw: database.raw, userId: 'user-1', at: '2026-01-02T00:00:00.000Z' }),
      { unlocked: true, originalSpecies: 151 },
    )
    assert.equal(
      database.raw.prepare('SELECT unique_collector_at FROM users WHERE id = ?').get('user-1')
        .unique_collector_at,
      '2026-01-02T00:00:00.000Z',
    )
    assert.deepEqual(
      checkUniqueCollector({ raw: database.raw, userId: 'user-1', at: '2026-01-03T00:00:00.000Z' }),
      { unlocked: false, originalSpecies: 151 },
      'the message is only unlocked once',
    )
    assert.deepEqual(
      checkUniqueCollector({ raw: database.raw, userId: 'user-2', at: '2026-01-02T00:00:00.000Z' }),
      { unlocked: false, originalSpecies: 150 },
    )
  } finally {
    database.close()
  }
})
