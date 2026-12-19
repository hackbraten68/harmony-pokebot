import test from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULT_CATCH_ANIMATION_URLS } from '../src/config.mjs'
import { openDatabase } from '../src/db.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { executeSlashCommand, isPublicSlashCommand, SLASH_COMMANDS } from '../src/slash-commands.mjs'

function withStore(run) {
  const database = openDatabase()
  const store = createPlayerStore(database)
  try {
    run({ database, store })
  } finally {
    database.close()
  }
}

const interaction = (name, user = { id: 'user-1', username: 'alice' }, options = []) => ({
  id: 'interaction-1',
  type: 2,
  channel_id: 'channel-1',
  user,
  data: { name, type: 1, options },
})

test('publishes player commands, game actions and admin helpers as slash commands', () => {
  assert.deepEqual(
    SLASH_COMMANDS.map(({ name }) => name),
    ['start', 'bal', 'stats', 'catch', 'shop', 'buy', 'daily', 'dex', 'spawn', 'top', 'whoami', 'help'],
  )
  for (const command of SLASH_COMMANDS) {
    assert.ok(command.description.length > 0)
    assert.ok(Array.isArray(command.options))
    assert.deepEqual(command.required_permissions, [])
  }
  const catchCommand = SLASH_COMMANDS.find(({ name }) => name === 'catch')
  assert.equal(catchCommand.options[0].name, 'ball')
  assert.equal(catchCommand.options[0].type, 3)
  assert.equal(isPublicSlashCommand('catch'), false)
  assert.equal(isPublicSlashCommand('bal'), false)
})

test('/start registers once and does not grant starting resources twice', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store }
    const first = executeSlashCommand(interaction('start'), dependencies)
    const second = executeSlashCommand(interaction('start'), dependencies)
    assert.match(first, /Registered.*200 coins.*10 Poké Balls/)
    assert.match(second, /already registered/i)
    assert.equal(store.getBalance('user-1').coins, 200)
    assert.equal(store.getItemCount('user-1', 'pokeball'), 10)
  })
})

test('/bal and /stats show private player data and ask unregistered players to start', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store }
    assert.match(executeSlashCommand(interaction('bal'), dependencies), /Use \/start/)
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.match(executeSlashCommand(interaction('bal'), dependencies), /Coins: 200[\s\S]*Poké Ball: 10/)
    const stats = executeSlashCommand(interaction('stats'), dependencies)
    assert.match(stats, /Coins: 200/)
    assert.match(stats, /Poké Ball: 10/)
    assert.match(stats, /Pokémon caught: 0/)
    assert.match(stats, /Unique species: 0\/151/)
    assert.match(stats, /Shiny Pokémon: 0/)
  })
})

test('/shop lists the ball prices and /buy purchases atomically', () => {
  withStore(({ store, database }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const dependencies = { playerStore: store }

    const shop = executeSlashCommand(interaction('shop'), dependencies)
    assert.match(shop, /Poké Ball – 25 coins/)
    assert.match(shop, /Great Ball – 75 coins/)
    assert.match(shop, /Ultra Ball – 200 coins/)
    assert.match(shop, /Your coins: 200/)

    const bought = executeSlashCommand(
      interaction('buy', undefined, [{ name: 'ball', type: 3, value: 'greatball' }, { name: 'count', type: 4, value: 2 }]),
      dependencies,
    )
    assert.match(bought, /Bought 2× Great Ball for 150 coins/)
    assert.equal(store.getBalance('user-1').coins, 50)
    assert.equal(store.getItemCount('user-1', 'greatball'), 2)
    assert.equal(
      database.raw.prepare('SELECT COUNT(*) AS count FROM transactions WHERE event_id = ?').get('interaction-1:buy').count,
      1,
    )

    const again = executeSlashCommand(
      interaction('buy', undefined, [{ name: 'ball', type: 3, value: 'greatball' }, { name: 'count', type: 4, value: 2 }]),
      dependencies,
    )
    assert.match(again, /already processed/)
    assert.equal(store.getBalance('user-1').coins, 50)

    const tooMany = executeSlashCommand(
      { ...interaction('buy', undefined, [{ name: 'ball', type: 3, value: 'ultraball' }, { name: 'count', type: 4, value: 101 }]), id: 'interaction-3' },
      dependencies,
    )
    assert.match(tooMany, /Quantity must be a whole number between 1 and 100/)

    const tooExpensive = executeSlashCommand(
      { ...interaction('buy', undefined, [{ name: 'ball', type: 3, value: 'ultraball' }]), id: 'interaction-4' },
      dependencies,
    )
    assert.match(tooExpensive, /You need 200 coins/)
    assert.equal(store.getBalance('user-1').coins, 50)
    assert.equal(store.getItemCount('user-1', 'ultraball'), 0)
  })
})

test('/daily pays the configured reward once and reports the remaining cooldown', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store, config: { game: { dailyRewardCoins: 100, dailyCooldownMs: 86_400_000 } } }
    assert.match(executeSlashCommand(interaction('daily'), dependencies), /Use \/start/)
    store.registerPlayer({ id: 'user-1', username: 'alice' })

    const first = executeSlashCommand(interaction('daily'), dependencies)
    assert.match(first, /Daily reward: \+100 coins\. Balance: 300 coins/)
    assert.equal(store.getBalance('user-1').coins, 300)

    const again = executeSlashCommand({ ...interaction('daily'), id: 'interaction-2' }, dependencies)
    assert.match(again, /already claimed.*24h 0m/)
    assert.equal(store.getBalance('user-1').coins, 300)
  })
})

test('/dex shows a compact 151 grid and filtered sprite lists', () => {
  const textOf = (content) => Array.isArray(content)
    ? content.filter((part) => part.type === 'text').map((part) => part.text).join('')
    : content
  const filesOf = (content) => Array.isArray(content) ? content.filter((part) => part.type === 'file') : []

  withStore(({ store, database }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const at = new Date().toISOString()
    const insert = database.raw.prepare(
      'INSERT INTO dex (user_id, species_id, caught, shiny, first_at) VALUES (?, ?, ?, ?, ?)',
    )
    insert.run('user-1', 25, 2, 1, at)
    insert.run('user-1', 1, 1, 0, at)

    const dependencies = { playerStore: store }
    const overview = executeSlashCommand(interaction('dex'), dependencies)
    assert.equal(typeof overview, 'string')
    assert.match(overview, /Pokédex: 2\/151 species/)
    assert.match(overview, /001●/)
    assert.match(overview, /025✦/)
    assert.match(overview, /002·/)
    assert.match(overview, /151·/)
    assert.equal((overview.match(/\d{3}[●✦·]/g) ?? []).length, 151)
    assert.match(overview, /Caught: #001 Bulbasaur ×1, #025 Pikachu ×2 ✨/)

    const gridAgain = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'detail', type: 5, value: false }]),
      dependencies,
    )
    assert.equal(typeof gridAgain, 'string')
    assert.match(gridAgain, /001●/)

    const detail = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'detail', type: 5, value: 'true' }]),
      dependencies,
    )
    assert.match(textOf(detail), /Caught only/)
    assert.match(textOf(detail), /#001 Bulbasaur ×1/)
    assert.match(textOf(detail), /#025 Pikachu ×2 ✨/)
    assert.equal(filesOf(detail).length, 2)
    assert.ok(filesOf(detail).every((part) => !part.url.endsWith('unknown.png')))

    const shiny = executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'shiny' }]), dependencies)
    assert.match(textOf(shiny), /Pikachu/)
    assert.doesNotMatch(textOf(shiny), /Bulbasaur/)
    assert.equal(filesOf(shiny).length, 1)
    assert.ok(filesOf(shiny)[0].url.endsWith('025_pikachu.png'))

    const byName = executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'bulba' }]), dependencies)
    assert.match(textOf(byName), /Bulbasaur/)
    assert.equal(filesOf(byName).length, 1)

    const uncaught = executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'mewtwo' }]), dependencies)
    assert.match(textOf(uncaught), /Mewtwo/)
    assert.ok(filesOf(uncaught)[0].url.endsWith('unknown.png'))

    assert.match(
      executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'notreal' }]), dependencies),
      /No Pokédex entries match/,
    )
  })
})

test('/dex detail caps the sprite list and points to filters', () => {
  withStore(({ store, database }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const at = new Date().toISOString()
    const insert = database.raw.prepare(
      'INSERT INTO dex (user_id, species_id, caught, shiny, first_at) VALUES (?, ?, ?, ?, ?)',
    )
    for (let id = 1; id <= 25; id += 1) insert.run('user-1', id, 1, 0, at)

    const content = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'detail', type: 5, value: true }]),
      { playerStore: store },
    )
    assert.equal(content.filter((part) => part.type === 'file').length, 20)
    const text = content.filter((part) => part.type === 'text').map((part) => part.text).join('')
    assert.match(text, /20\/25 shown/)
    assert.match(text, /narrow it with \/dex filter/)
  })
})

test('/catch forwards the ball option and attaches the outcome animation GIF', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const calls = []
    let nextResult = {
      status: 'miss',
      species: { name: 'pikachu' },
      ball: { name: 'Great Ball' },
      throwNumber: 1,
      maxThrows: 3,
    }
    const catchService = {
      attemptCatch(input) {
        calls.push(input)
        return nextResult
      },
    }

    const missReply = executeSlashCommand(
      interaction('catch', undefined, [{ name: 'ball', type: 3, value: 'greatball' }]),
      { playerStore: store, catchService },
    )
    assert.ok(Array.isArray(missReply))
    assert.match(missReply[0].text, /pikachu broke free/)
    assert.deepEqual(missReply[1], {
      type: 'file',
      url: DEFAULT_CATCH_ANIMATION_URLS.fail,
      fileType: 'image',
      altText: 'Failed Poké Ball capture animation',
    })
    assert.deepEqual(calls, [{
      userId: 'user-1',
      channelId: 'channel-1',
      ballInput: 'greatball',
      eventId: 'interaction-1',
    }])

    nextResult = {
      status: 'caught',
      species: { name: 'pikachu' },
      shiny: false,
      ball: { name: 'Ultra Ball' },
      reward: 75,
      firstCatch: true,
    }
    const caughtReply = executeSlashCommand(interaction('catch'), { playerStore: store, catchService })
    assert.ok(Array.isArray(caughtReply))
    assert.match(caughtReply[0].text, /Caught \*\*pikachu\*\*/)
    assert.equal(caughtReply[1].url, DEFAULT_CATCH_ANIMATION_URLS.success)
    assert.equal(caughtReply[1].fileType, 'image')

    nextResult = { status: 'no_spawn' }
    const noSpawnReply = executeSlashCommand(interaction('catch'), { playerStore: store, catchService })
    assert.equal(typeof noSpawnReply, 'string')
    assert.match(noSpawnReply, /no Pokémon to catch/i)

    nextResult = {
      status: 'caught',
      species: { name: 'pikachu' },
      shiny: false,
      ball: { name: 'Poké Ball' },
      reward: 25,
      firstCatch: false,
    }
    const disabledReply = executeSlashCommand(interaction('catch'), {
      playerStore: store,
      catchService,
      config: { game: { catchAnimations: { success: null, fail: null } } },
    })
    assert.equal(typeof disabledReply, 'string')
    assert.match(disabledReply, /Caught \*\*pikachu\*\*/)
  })
})

test('/spawn is admin-only and /whoami reveals the caller ID', () => {
  withStore(({ store }) => {
    const adminUser = { id: 'admin-1', username: 'admin' }
    const spawned = []
    const dependencies = {
      playerStore: store,
      config: { adminUserIds: new Set(['admin-1']) },
      scheduler: { spawnNow: (channelId, speciesId) => { spawned.push([channelId, speciesId]); return { id: 'spawn-1' } } },
    }

    assert.match(executeSlashCommand(interaction('spawn'), dependencies), /Only configured admins/)
    assert.deepEqual(spawned, [])
    assert.equal(executeSlashCommand(interaction('spawn', adminUser), dependencies), 'Spawn created.')
    assert.deepEqual(spawned, [['channel-1', null]])

    // Species by name or number, and an async scheduler result.
    const asyncSpawn = { spawnNow: (channelId, speciesId) => { spawned.push([channelId, speciesId]); return Promise.resolve({ id: 'spawn-2' }) } }
    const asyncDependencies = { ...dependencies, scheduler: asyncSpawn }
    assert.match(
      executeSlashCommand(interaction('spawn', adminUser, [{ name: 'species', type: 3, value: 'Pikachu' }]), asyncDependencies),
      /Spawn requested/,
    )
    assert.match(
      executeSlashCommand(interaction('spawn', adminUser, [{ name: 'species', type: 3, value: '6' }]), asyncDependencies),
      /Spawn requested/,
    )
    assert.match(
      executeSlashCommand(interaction('spawn', adminUser, [{ name: 'species', type: 3, value: 'Mewthree' }]), asyncDependencies),
      /Unknown Pokémon/,
    )
    assert.deepEqual(spawned, [['channel-1', null], ['channel-1', 25], ['channel-1', 6]])
    assert.match(executeSlashCommand(interaction('whoami', adminUser), dependencies), /admin-1/)
  })
})

test('/top shows the requested leaderboard', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    store.registerPlayer({ id: 'user-2', username: 'bob' })
    store.purchaseItems({ userId: 'user-2', item: 'pokeball', quantity: 1, unitPrice: 25, eventId: 'e1' })

    const coins = executeSlashCommand(interaction('top'), { playerStore: store })
    assert.match(coins, /Leaderboard – Coins/)
    assert.match(coins, /1\. alice – 200\n2\. bob – 175/)

    const dex = executeSlashCommand(interaction('top', undefined, [{ name: 'board', type: 3, value: 'dex' }]), { playerStore: store })
    assert.match(dex, /Leaderboard – Pokédex/)
  })
})

test('rejects malformed or unknown interactions with safe user-facing messages', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store }
    assert.match(executeSlashCommand(interaction('unknown'), dependencies), /not available/i)
    assert.match(executeSlashCommand(interaction('start', null), dependencies), /identify/i)
  })
})
