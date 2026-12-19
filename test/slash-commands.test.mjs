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
    ['start', 'bal', 'stats', 'catch', 'dex', 'spawn', 'whoami', 'help'],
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
    assert.match(executeSlashCommand(interaction('bal'), dependencies), /Coins: 200[\s\S]*Poké Balls: 10/)
    const stats = executeSlashCommand(interaction('stats'), dependencies)
    assert.match(stats, /Coins: 200/)
    assert.match(stats, /Poké Balls: 10/)
    assert.match(stats, /Pokémon caught: 0/)
    assert.match(stats, /Unique species: 0\/151/)
    assert.match(stats, /Shiny Pokémon: 0/)
  })
})

test('/dex lists caught species with counts, shiny marks and filters', () => {
  withStore(({ store, database }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const at = new Date().toISOString()
    const insert = database.raw.prepare(
      'INSERT INTO dex (user_id, species_id, caught, shiny, first_at) VALUES (?, ?, ?, ?, ?)',
    )
    insert.run('user-1', 25, 2, 1, at)
    insert.run('user-1', 1, 1, 0, at)

    const dependencies = { playerStore: store }
    const all = executeSlashCommand(interaction('dex'), dependencies)
    assert.match(all, /Pokédex: 2\/151/)
    assert.match(all, /#001 Bulbasaur ×1/)
    assert.match(all, /#025 Pikachu ×2 ✨/)

    const shiny = executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'shiny' }]), dependencies)
    assert.match(shiny, /Pikachu/)
    assert.doesNotMatch(shiny, /Bulbasaur/)

    const byName = executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'bulba' }]), dependencies)
    assert.match(byName, /Bulbasaur/)
    assert.match(
      executeSlashCommand(interaction('dex', undefined, [{ name: 'filter', type: 3, value: 'mewtwo' }]), dependencies),
      /No Pokédex entries match/,
    )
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
      scheduler: { spawnNow: (channelId) => { spawned.push(channelId); return { id: 'spawn-1' } } },
    }

    assert.match(executeSlashCommand(interaction('spawn'), dependencies), /Only configured admins/)
    assert.deepEqual(spawned, [])
    assert.equal(executeSlashCommand(interaction('spawn', adminUser), dependencies), 'Spawn created.')
    assert.deepEqual(spawned, ['channel-1'])
    assert.match(executeSlashCommand(interaction('whoami', adminUser), dependencies), /admin-1/)
  })
})

test('rejects malformed or unknown interactions with safe user-facing messages', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store }
    assert.match(executeSlashCommand(interaction('unknown'), dependencies), /not available/i)
    assert.match(executeSlashCommand(interaction('start', null), dependencies), /identify/i)
  })
})
