import test from 'node:test'
import assert from 'node:assert/strict'

import { openDatabase } from '../src/db.mjs'
import { createPlayerStore } from '../src/player-store.mjs'
import { PLAYER_SLASH_COMMANDS, executePlayerSlashCommand } from '../src/slash-commands.mjs'

function withStore(run) {
  const database = openDatabase()
  const store = createPlayerStore(database)
  try {
    run({ database, store })
  } finally {
    database.close()
  }
}

const interaction = (name, user = { id: 'user-1', username: 'alice' }) => ({
  id: 'interaction-1',
  type: 2,
  user,
  data: { name, type: 1 },
})

test('publishes the three requested ephemeral player slash commands', () => {
  assert.deepEqual(
    PLAYER_SLASH_COMMANDS.map(({ name }) => name),
    ['start', 'bal', 'stats'],
  )
  for (const command of PLAYER_SLASH_COMMANDS) {
    assert.ok(command.description.length > 0)
    assert.deepEqual(command.options, [])
    assert.deepEqual(command.required_permissions, [])
  }
})

test('/start registers once and does not grant starting resources twice', () => {
  withStore(({ store }) => {
    const first = executePlayerSlashCommand(interaction('start'), store)
    const second = executePlayerSlashCommand(interaction('start'), store)
    assert.match(first, /Registered.*200 coins.*10 Poké Balls/)
    assert.match(second, /already registered/i)
    assert.equal(store.getBalance('user-1').coins, 200)
    assert.equal(store.getItemCount('user-1', 'pokeball'), 10)
  })
})

test('/bal and /stats show private player data and ask unregistered players to start', () => {
  withStore(({ store }) => {
    assert.match(executePlayerSlashCommand(interaction('bal'), store), /Use \/start/)
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    assert.match(executePlayerSlashCommand(interaction('bal'), store), /Coins: 200[\s\S]*Poké Balls: 10/)
    const stats = executePlayerSlashCommand(interaction('stats'), store)
    assert.match(stats, /Coins: 200/)
    assert.match(stats, /Poké Balls: 10/)
    assert.match(stats, /Pokémon caught: 0/)
    assert.match(stats, /Unique species: 0\/151/)
    assert.match(stats, /Shiny Pokémon: 0/)
  })
})

test('rejects malformed or unknown interactions with safe user-facing messages', () => {
  withStore(({ store }) => {
    assert.match(executePlayerSlashCommand(interaction('unknown'), store), /not available/i)
    assert.match(executePlayerSlashCommand(interaction('start', null), store), /identify/i)
  })
})
