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
    ['start', 'bal', 'bag', 'inv', 'stats', 'catch', 'shop', 'buy', 'use', 'daily', 'dex', 'spawn', 'announce', 'top', 'research', 'exchange', 'craft', 'trade', 'whoami', 'help'],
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

test('/use consumes an item and refreshes spawn timers', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const calls = []
    let refreshed = 0
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString()
    let next = {
      status: 'used',
      item: { id: 'razz-berry', name: 'Razz Berry', emoji: '🍓', effect: { durationMinutes: 15 } },
      effect: { multiplier: 1.5, expires_at: expiresAt },
    }
    const itemService = { useItem: (input) => { calls.push(input); return next } }
    const scheduler = { refreshSpawnTimers: () => { refreshed += 1 } }
    const dependencies = {
      playerStore: store,
      itemService,
      scheduler,
      capabilities: new Set(['cards']),
    }

    const reply = executeSlashCommand(
      interaction('use', undefined, [{ name: 'item', type: 3, value: 'razz-berry' }]),
      dependencies,
    )
    assert.equal(reply[0].type, 'card')
    assert.equal(reply[0].title, '🍓 Razz Berry')
    assert.equal(reply[0].aside.value, '×1.5')
    assert.equal(refreshed, 1)
    assert.deepEqual(calls[0], {
      userId: 'user-1',
      channelId: 'channel-1',
      itemInput: 'razz-berry',
      eventId: 'interaction-1',
    })

    next = { status: 'effect_active', effect: { expires_at: expiresAt } }
    assert.match(
      executeSlashCommand(
        interaction('use', undefined, [{ name: 'item', type: 3, value: 'razz-berry' }]),
        dependencies,
      ),
      /already active/,
    )

    next = { status: 'no_item', item: { name: 'Razz Berry' } }
    assert.match(
      executeSlashCommand(
        interaction('use', undefined, [{ name: 'item', type: 3, value: 'razz-berry' }]),
        dependencies,
      ),
      /You have no Razz Berry/,
    )

    delete dependencies.capabilities
    next = {
      status: 'used',
      item: { id: 'razz-berry', name: 'Razz Berry', emoji: '🍓', effect: { durationMinutes: 15 } },
      effect: { multiplier: 1.5, expires_at: expiresAt },
    }
    assert.match(
      executeSlashCommand(
        interaction('use', undefined, [{ name: 'item', type: 3, value: 'razz-berry' }]),
        dependencies,
      ),
      /Spawns ×1\.5 for 15 min/,
    )

    const announceCalls = []
    const cardDependencies = {
      ...dependencies,
      capabilities: ['cards'],
      lureAnnouncer: {
        announce: async (payload) => { announceCalls.push(payload) },
      },
    }
    next = {
      status: 'used',
      item: { id: 'rare-lure', name: 'Rare Lure', emoji: '🧲', effect: { kind: 'rare_boost' } },
      encounter: { kind: 'rare_boost', multiplier: 2 },
    }
    const rareCard = executeSlashCommand(
      interaction('use', undefined, [{ name: 'item', type: 3, value: 'rare-lure' }]),
      cardDependencies,
    )
    assert.equal(rareCard[0].type, 'card')
    assert.equal(rareCard[0].aside.value, '×2')
    assert.equal(rareCard[0].blocks[0].items[0].value, 'Rare boost ×2')
    assert.equal(announceCalls.length, 1)
    assert.equal(announceCalls[0].encounter.kind, 'rare_boost')
    assert.deepEqual(announceCalls[0].trainer, { id: 'user-1', name: 'alice' })

    next = {
      status: 'used',
      item: { id: 'legendary-lure', name: 'Legendary Lure', emoji: '🌟', effect: { kind: 'legendary_encounter' } },
      encounter: { kind: 'legendary' },
    }
    const legendaryCard = executeSlashCommand(
      interaction('use', undefined, [{ name: 'item', type: 3, value: 'legendary-lure' }]),
      cardDependencies,
    )
    assert.equal(legendaryCard[0].aside.value, 'Legendary')
    assert.equal(announceCalls.length, 2)
    assert.equal(announceCalls[1].encounter.kind, 'legendary')

    next = { status: 'weekly_limit' }
    assert.match(
      executeSlashCommand(
        interaction('use', undefined, [{ name: 'item', type: 3, value: 'legendary-lure' }]),
        cardDependencies,
      ),
      /already used this week/,
    )
  })
})

test('/bal, /bag, /inv and /stats show private player data and ask unregistered players to start', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store }
    assert.match(executeSlashCommand(interaction('bal'), dependencies), /Use \/start/)
    assert.match(executeSlashCommand(interaction('bag'), dependencies), /Use \/start/)
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    store.addItem('user-1', 'razz-berry', 2)
    store.addItem('user-1', 'nanab-berry', 1)

    const bal = executeSlashCommand(interaction('bal'), dependencies)
    assert.match(bal, /Coins: 200/)
    assert.match(bal, /Balls: 10 · Items: 3/)
    assert.doesNotMatch(bal, /Poké Ball: 10/)

    const bag = executeSlashCommand(interaction('bag'), dependencies)
    assert.match(bag, /Poké Ball: 10/)
    assert.match(bag, /Razz Berry: 2/)
    assert.match(bag, /Nanab Berry: 1/)
    assert.equal(executeSlashCommand(interaction('inv'), dependencies), bag)

    const stats = executeSlashCommand(interaction('stats'), dependencies)
    assert.match(stats, /Trainer ID No\. 00001 · joined just now/)
    assert.match(stats, /Coins: 200 \(earned 0, spent 0\)/)
    assert.doesNotMatch(stats, /Poké Ball/)
    assert.match(stats, /Pokémon caught: 0/)
    assert.match(stats, /Unique species: 0\/151/)
    assert.match(stats, /Shiny Pokémon: 0/)
    assert.match(stats, /Catch streak: 0 \(best 0\)/)

    const cardDependencies = { ...dependencies, capabilities: new Set(['cards']) }
    const balCard = executeSlashCommand(interaction('bal'), cardDependencies)
    assert.ok(Array.isArray(balCard))
    assert.equal(balCard[0].type, 'card')
    assert.equal(balCard[0].title, '💰 alice')
    assert.deepEqual(balCard[0].media, { kind: 'user', user: 'user-1' })
    assert.equal(balCard[0].aside.value, '200')
    assert.deepEqual(balCard[0].blocks[0].items, [
      { label: 'Balls', value: '10' },
      { label: 'Items', value: '3' },
    ])

    const namedCard = executeSlashCommand(
      interaction('bal', { id: 'user-1', username: 'alice', display_name: 'Alice the Great' }),
      cardDependencies,
    )
    assert.equal(namedCard[0].title, '💰 Alice the Great')

    const bagCard = executeSlashCommand(interaction('bag'), cardDependencies)
    assert.equal(bagCard[0].type, 'card')
    assert.equal(bagCard[0].title, '🎒 Bag')
    assert.equal(bagCard[0].aside.value, '13')
    assert.deepEqual(bagCard[0].blocks[0].items[0], { label: 'Poké Ball', value: '10' })
    assert.deepEqual(bagCard[0].blocks[1].items[0], { label: '🍓 Razz Berry', value: '2' })

    const statsCard = executeSlashCommand(interaction('stats'), cardDependencies)
    assert.equal(statsCard[0].type, 'card')
    assert.equal(statsCard[0].title, '📊 alice')
    assert.equal(statsCard[0].aside.value, '00001')
    assert.ok(statsCard[0].blocks.every((block) => block.items.length <= 6))
    assert.ok(
      statsCard[0].blocks
        .flatMap((block) => block.items)
        .some((item) => item.label === 'Pokédex' && item.value === '0/151'),
    )
    assert.ok(
      statsCard[0].blocks
        .flatMap((block) => block.items)
        .every((item) => !/Ball/.test(item.label)),
    )

    const helpCard = executeSlashCommand(interaction('help'), cardDependencies)
    assert.equal(helpCard[0].type, 'card')
    assert.equal(helpCard[0].blocks[0].items[0].label, 'PKMN')
    assert.ok(helpCard[0].blocks.every((block) => block.items.length <= 6))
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
    assert.match(shop, /Rare Lure – 750 coins/)
    assert.doesNotMatch(shop, /Master Ball/)
    assert.match(shop, /Your coins: 200/)

    const bought = executeSlashCommand(
      interaction('buy', undefined, [{ name: 'item', type: 3, value: 'greatball' }, { name: 'count', type: 4, value: 2 }]),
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
      interaction('buy', undefined, [{ name: 'item', type: 3, value: 'greatball' }, { name: 'count', type: 4, value: 2 }]),
      dependencies,
    )
    assert.match(again, /already processed/)
    assert.equal(store.getBalance('user-1').coins, 50)

    const cardDependencies = { ...dependencies, capabilities: ['cards'] }
    const shopCard = executeSlashCommand(interaction('shop'), cardDependencies)
    assert.equal(shopCard[0].type, 'card')
    assert.equal(shopCard[0].title, '🛒 Shop')
    assert.equal(shopCard[0].blocks.length, 2)
    assert.ok(shopCard[0].blocks.every((block) => block.items.length <= 6))
    assert.ok(shopCard[0].blocks[1].items.some((item) => item.label.includes('Rare Lure')))

    store.registerPlayer({ id: 'user-2', username: 'bob' })
    const buyCard = executeSlashCommand(
      {
        ...interaction('buy', { id: 'user-2', username: 'bob' }, [
          { name: 'item', type: 3, value: 'pokeball' },
          { name: 'count', type: 4, value: 2 },
        ]),
        id: 'interaction-5',
      },
      cardDependencies,
    )
    assert.equal(buyCard[0].type, 'card')
    assert.equal(buyCard[0].title, '✅ 2× Poké Ball')
    assert.equal(buyCard[0].aside.value, '-50')

    const berry = executeSlashCommand(
      { ...interaction('buy', { id: 'user-2', username: 'bob' }, [{ name: 'item', type: 3, value: 'razz' }]), id: 'interaction-6' },
      dependencies,
    )
    assert.match(berry, /Bought 1× Razz Berry for 50 coins/)
    assert.equal(store.getItemCount('user-2', 'razz-berry'), 1)

    const notForSale = executeSlashCommand(
      { ...interaction('buy', undefined, [{ name: 'item', type: 3, value: 'masterball' }]), id: 'interaction-7' },
      dependencies,
    )
    assert.match(notForSale, /not for sale/)

    const tooMany = executeSlashCommand(
      { ...interaction('buy', undefined, [{ name: 'item', type: 3, value: 'ultraball' }, { name: 'count', type: 4, value: 101 }]), id: 'interaction-3' },
      dependencies,
    )
    assert.match(tooMany, /Quantity must be a whole number between 1 and 100/)

    const tooExpensive = executeSlashCommand(
      { ...interaction('buy', undefined, [{ name: 'item', type: 3, value: 'ultraball' }]), id: 'interaction-4' },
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
    assert.ok(Array.isArray(first))
    assert.equal(first[0].type, 'text')
    assert.match(first[0].text, /Daily reward: \+100 coins \(streak 1\)\. Balance: 300 coins/)
    assert.equal(first[1].type, 'file')
    assert.match(first[1].url, /events\/daily\/daily-reward-gacha-capsule-v2\.gif$/)
    assert.equal(store.getBalance('user-1').coins, 300)

    const again = executeSlashCommand({ ...interaction('daily'), id: 'interaction-2' }, dependencies)
    assert.match(again, /already claimed.*\d+h \d+m/)
    assert.equal(store.getBalance('user-1').coins, 300)

    store.registerPlayer({ id: 'user-2', username: 'bob' })
    const cardDependencies = { ...dependencies, capabilities: new Set(['cards']) }
    const claimCard = executeSlashCommand(
      { ...interaction('daily', { id: 'user-2', username: 'bob' }), id: 'interaction-3' },
      cardDependencies,
    )
    assert.ok(Array.isArray(claimCard))
    assert.equal(claimCard[0].type, 'card')
    assert.equal(claimCard[0].title, '🎁 Daily reward')
    assert.equal(claimCard[0].aside.value, '+100')
    assert.equal(claimCard[1].type, 'file')

    const cooldownCard = executeSlashCommand(
      { ...interaction('daily', { id: 'user-2', username: 'bob' }), id: 'interaction-4' },
      cardDependencies,
    )
    assert.equal(cooldownCard[0].title, '⏳ Already claimed')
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
    assert.match(overview, /Common: 0\/56/)
    assert.match(overview, /Uncommon: 0\/51/)
    assert.match(overview, /Rare: 2\/39/)
    assert.match(overview, /Legendary: 0\/5/)
    assert.match(overview, /Caught: #001 Bulbasaur ×1, #025 Pikachu ×2 ✨/)
    assert.match(overview, /Missing: 002–024, 026–151/)

    const overviewCard = executeSlashCommand(interaction('dex'), {
      playerStore: store,
      capabilities: new Set(['cards']),
      config: { game: { milestones: [{ count: 25, coins: 250 }] } },
    })
    assert.ok(Array.isArray(overviewCard))
    assert.equal(overviewCard[0].type, 'card')
    assert.equal(overviewCard[0].title, '📖 2/151 species')
    assert.equal(overviewCard[0].blocks[0].kind, 'progress')
    assert.equal(overviewCard[0].blocks[0].value, 2 / 151)
    assert.deepEqual(overviewCard[0].blocks[1].items, [
      { label: 'Caught', value: '3' },
      { label: 'Shiny', value: '1' },
    ])
    assert.deepEqual(overviewCard[0].blocks[2].items.slice(0, 2), [
      { label: 'Common', value: '0/56' },
      { label: 'Uncommon', value: '0/51' },
    ])
    assert.match(overviewCard[0].blocks[3].items[0].text, /25 species/)
    assert.match(overviewCard[1].text, /Caught:/)
    assert.match(overviewCard[1].text, /Missing: 002–024, 026–151/)

    const grid = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'grid', type: 5, value: true }]),
      dependencies,
    )
    assert.equal(typeof grid, 'string')
    assert.match(grid, /Pokédex grid: 2\/151 species/)
    assert.match(grid, /001●/)
    assert.match(grid, /025✦/)
    assert.equal((grid.match(/\d{3}[●✦·]/g) ?? []).length, 151)

    const gridCard = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'grid', type: 5, value: true }]),
      { playerStore: store, capabilities: ['cards'] },
    )
    assert.equal(gridCard.length, 1)
    assert.equal(gridCard[0].type, 'card')
    assert.equal(gridCard[0].title, '🗺️ Dex ranges')
    assert.equal(gridCard[0].aside.value, '2/151')
    const rangeBlock = gridCard[0].blocks.find((block) => block.kind === 'fields')
    assert.deepEqual(rangeBlock.items[0], { label: '001–030', value: '2/30' })
    assert.equal(rangeBlock.items.length, 6)

    const summaryAgain = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'detail', type: 5, value: false }]),
      dependencies,
    )
    assert.equal(typeof summaryAgain, 'string')
    assert.match(summaryAgain, /Common: 0\/56/)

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

test('/dex accepts a numeric range for sprite lists and the grid', () => {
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
    insert.run('user-1', 1, 1, 0, at)
    insert.run('user-1', 2, 2, 1, at)
    insert.run('user-1', 3, 1, 0, at)
    insert.run('user-1', 25, 1, 0, at)

    const detail = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'filter', type: 3, value: '001-003' }]),
      { playerStore: store },
    )
    assert.match(textOf(detail), /#001 Bulbasaur ×1/)
    assert.match(textOf(detail), /#002 Ivysaur ×2 ✨/)
    assert.match(textOf(detail), /#003 Venusaur ×1/)
    assert.doesNotMatch(textOf(detail), /Pikachu/)
    assert.equal(filesOf(detail).length, 3)

    const grid = executeSlashCommand(
      interaction('dex', undefined, [
        { name: 'grid', type: 5, value: true },
        { name: 'filter', type: 3, value: '1-3' },
      ]),
      { playerStore: store },
    )
    assert.match(grid, /Filter: 1-3/)
    assert.equal((grid.match(/\d{3}[●✦·]/g) ?? []).length, 3)
    assert.doesNotMatch(grid, /025/)

    const gridCard = executeSlashCommand(
      interaction('dex', undefined, [
        { name: 'grid', type: 5, value: true },
        { name: 'filter', type: 3, value: '001-003' },
      ]),
      { playerStore: store, capabilities: ['cards'] },
    )
    assert.equal(gridCard[0].title, '🗺️ 3 shown')

    const reversed = executeSlashCommand(
      interaction('dex', undefined, [{ name: 'filter', type: 3, value: '010-001' }]),
      { playerStore: store },
    )
    assert.match(reversed, /No Pokédex entries match/)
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
      dexCount: 3,
    }
    const caughtReply = executeSlashCommand(interaction('catch'), { playerStore: store, catchService })
    assert.ok(Array.isArray(caughtReply))
    assert.match(caughtReply[0].text, /Caught \*\*pikachu\*\*/)
    assert.equal(caughtReply[1].url, DEFAULT_CATCH_ANIMATION_URLS.success)
    assert.equal(caughtReply[1].fileType, 'image')

    const cardDependencies = { playerStore: store, catchService, capabilities: ['cards'] }
    const caughtCard = executeSlashCommand(interaction('catch'), cardDependencies)
    assert.equal(caughtCard[0].type, 'card')
    assert.equal(caughtCard[0].title, '🎉 Pikachu')
    assert.equal(caughtCard[0].aside.value, '+75')
    assert.ok(caughtCard[0].blocks[0].items.some((item) => item.label === 'Pokédex' && item.value === '3/151'))
    assert.equal(caughtCard[1].url, DEFAULT_CATCH_ANIMATION_URLS.success)

    nextResult = {
      status: 'miss',
      species: { name: 'pikachu' },
      ball: { name: 'Great Ball' },
      throwNumber: 1,
      maxThrows: 3,
    }
    const missCard = executeSlashCommand(interaction('catch'), cardDependencies)
    assert.equal(missCard[0].type, 'card')
    assert.equal(missCard[0].title, '💨 Pikachu broke free!')
    assert.ok(missCard[0].blocks[0].items.some((item) => item.label === 'Throws left' && item.value === '2'))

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

test('/catch reminds the trainer privately when research completes', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const catchService = {
      attemptCatch: () => ({
        status: 'caught',
        species: { name: 'pikachu' },
        shiny: false,
        ball: { name: 'Poké Ball' },
        reward: 25,
      }),
    }
    const calls = []
    const questService = {
      recordCatch: (input) => {
        calls.push(input)
        return [
          { slot: 1, quest: { text: 'Catch 2 Pokémon', target: 2 }, progress: 2 },
          { slot: 2, quest: { text: 'Catch a Shiny', target: 1 }, progress: 0 },
        ]
      },
    }
    const dependencies = {
      playerStore: store,
      catchService,
      questService,
      config: { game: { catchAnimations: { success: null, fail: null } } },
    }

    const reply = executeSlashCommand(interaction('catch'), dependencies)
    assert.equal(typeof reply, 'string')
    assert.match(reply, /Research complete: Catch 2 Pokémon/)
    assert.match(reply, /\/research claim:1/)
    assert.doesNotMatch(reply, /Catch a Shiny/)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].userId, 'user-1')

    const cardReply = executeSlashCommand(interaction('catch'), {
      ...dependencies,
      capabilities: new Set(['cards']),
    })
    assert.equal(cardReply[0].type, 'card')
    const chip = cardReply[0].blocks.find(
      (block) => block.kind === 'chips' && block.title === 'Research complete',
    )
    assert.ok(chip)
    assert.deepEqual(chip.items, [{ text: '🔬 Catch 2 Pokémon · /research claim:1' }])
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
    store.registerPlayer({ id: 'user-1', username: 'alice', displayName: 'Alice the Great' })
    store.registerPlayer({ id: 'user-2', username: 'bob', displayName: 'Bob' })
    store.purchaseItems({ userId: 'user-2', item: 'pokeball', quantity: 1, unitPrice: 25, eventId: 'e1' })

    const coins = executeSlashCommand(interaction('top'), { playerStore: store })
    assert.match(coins, /Leaderboard – Coins/)
    assert.match(coins, /1\. Alice the Great – 200\n2\. Bob – 175/)

    const dex = executeSlashCommand(interaction('top', undefined, [{ name: 'board', type: 3, value: 'dex' }]), { playerStore: store })
    assert.match(dex, /Leaderboard – Pokédex/)

    const streak = executeSlashCommand(interaction('top', undefined, [{ name: 'board', type: 3, value: 'streak' }]), { playerStore: store })
    assert.match(streak, /Leaderboard – Catch streak/)

    const cardReply = executeSlashCommand(interaction('top'), {
      playerStore: store,
      capabilities: new Set(['cards']),
    })
    assert.ok(Array.isArray(cardReply))
    assert.equal(cardReply.length, 1)
    assert.equal(cardReply[0].type, 'card')
    assert.equal(cardReply[0].title, '🏆 Coins')
    assert.equal(cardReply[0].blocks[0].kind, 'ranking')
    assert.deepEqual(cardReply[0].blocks[0].items, [
      { rank: 1, name: 'Alice the Great', value: '200', progress: 1 },
      { rank: 2, name: 'Bob', value: '175', progress: 0.875 },
    ])

    const dexCard = executeSlashCommand(
      interaction('top', undefined, [{ name: 'board', type: 3, value: 'dex' }]),
      { playerStore: store, capabilities: ['cards'] },
    )
    assert.equal(dexCard[0].title, '🏆 Pokédex')
    assert.equal(dexCard[0].blocks[0].items[0].value, '0/151')
  })
})

test('/research lists quests and claims rewards', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    let claimResult = {
      status: 'claimed',
      quest: { text: 'Catch 2 Pokémon', target: 2 },
      points: 10,
      items: { greatball: 1 },
    }
    const questService = {
      getQuests: () => ({
        day: '2026-01-01',
        points: 5,
        quests: [
          {
            slot: 1,
            quest: { id: 'a', text: 'Catch 2 Pokémon', target: 2, reward: { points: 10 } },
            progress: 1,
            claimed: false,
            complete: false,
          },
          {
            slot: 2,
            quest: { id: 'b', text: 'Catch a Shiny', target: 1, reward: { points: 5, items: { greatball: 1 } } },
            progress: 1,
            claimed: false,
            complete: true,
          },
        ],
      }),
      claim: () => claimResult,
      recordCatch: () => [],
    }
    const dependencies = { playerStore: store, questService, capabilities: new Set(['cards']) }

    const list = executeSlashCommand(interaction('research'), dependencies)
    assert.equal(list[0].type, 'card')
    assert.equal(list[0].aside.value, '5')
    assert.match(list[0].blocks[0].items[0].value, /1\/2/)
    assert.match(list[0].blocks[0].items[1].value, /Ready/)

    const claim = executeSlashCommand(
      interaction('research', undefined, [{ name: 'claim', type: 4, value: 2 }]),
      dependencies,
    )
    assert.equal(claim[0].type, 'card')
    assert.equal(claim[0].aside.value, '+10')

    claimResult = {
      status: 'not_complete',
      quest: { text: 'Catch 2 Pokémon', target: 2 },
      progress: 1,
    }
    assert.match(
      executeSlashCommand(
        interaction('research', undefined, [{ name: 'claim', type: 4, value: 1 }]),
        dependencies,
      ),
      /Not done yet/,
    )
  })
})

test('/exchange lists offers and redeems items', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const calls = []
    let next = {
      status: 'redeemed',
      offer: { item: { id: 'rare-lure', name: 'Rare Lure', emoji: '🧲' }, cost: 40 },
      points: 60,
    }
    const exchangeService = {
      offers: [{ item: { id: 'rare-lure', name: 'Rare Lure', emoji: '🧲' }, cost: 40 }],
      getPoints: () => 100,
      redeem: (input) => {
        calls.push(input)
        return next
      },
    }
    const dependencies = { playerStore: store, exchangeService, capabilities: ['cards'] }

    const list = executeSlashCommand(interaction('exchange'), dependencies)
    assert.equal(list[0].type, 'card')
    assert.equal(list[0].aside.value, '100')
    assert.equal(list[0].blocks[0].items[0].value, '40 pts')

    const redeemed = executeSlashCommand(
      interaction('exchange', undefined, [{ name: 'item', type: 3, value: 'rare-lure' }]),
      dependencies,
    )
    assert.equal(redeemed[0].type, 'card')
    assert.equal(redeemed[0].aside.value, '-40')
    assert.deepEqual(calls[0], {
      userId: 'user-1',
      itemInput: 'rare-lure',
      eventId: 'interaction-1:exchange',
    })

    next = {
      status: 'not_enough',
      offer: { item: { name: 'Legendary Lure' }, cost: 250 },
      points: 60,
    }
    assert.match(
      executeSlashCommand(
        interaction('exchange', undefined, [{ name: 'item', type: 3, value: 'legendary-lure' }]),
        dependencies,
      ),
      /need 250 research points/,
    )
  })
})

test('/craft lists recipes and crafts items', () => {
  withStore(({ store }) => {
    store.registerPlayer({ id: 'user-1', username: 'alice' })
    const calls = []
    let next = {
      status: 'crafted',
      recipe: {
        id: 'lure',
        result: { item: 'lure', quantity: 1 },
        ingredients: { 'razz-berry': 2, pokeball: 1 },
      },
      inventory: 1,
    }
    const craftingService = {
      recipes: [{ result: { item: 'lure' }, ingredients: { 'razz-berry': 2, pokeball: 1 } }],
      craft: (input) => {
        calls.push(input)
        return next
      },
    }
    const dependencies = { playerStore: store, craftingService, capabilities: ['cards'] }

    const list = executeSlashCommand(interaction('craft'), dependencies)
    assert.equal(list[0].type, 'card')
    assert.equal(list[0].aside.value, '1')
    assert.equal(list[0].blocks[0].items[0].label, '🎣 Lure')

    const crafted = executeSlashCommand(
      interaction('craft', undefined, [{ name: 'recipe', type: 3, value: 'lure' }]),
      dependencies,
    )
    assert.equal(crafted[0].type, 'card')
    assert.equal(crafted[0].aside.value, '1')
    assert.deepEqual(calls[0], {
      userId: 'user-1',
      recipeInput: 'lure',
      eventId: 'interaction-1:craft',
    })

    next = {
      status: 'missing',
      recipe: { result: { item: 'lure' }, ingredients: { 'razz-berry': 2 } },
      missing: [{ item: 'razz-berry', needed: 2, available: 1 }],
    }
    assert.match(
      executeSlashCommand(
        interaction('craft', undefined, [{ name: 'recipe', type: 3, value: 'lure' }]),
        dependencies,
      ),
      /need 2, have 1/,
    )
  })
})

test('rejects malformed or unknown interactions with safe user-facing messages', () => {
  withStore(({ store }) => {
    const dependencies = { playerStore: store }
    assert.match(executeSlashCommand(interaction('unknown'), dependencies), /not available/i)
    assert.match(executeSlashCommand(interaction('start', null), dependencies), /identify/i)
  })
})

test('/announce is admin-only and posts through the announcement service', async () => {
  const posts = []
  const announcementService = {
    async post(input) {
      posts.push(input)
      return { status: 'posted', title: 'Hello Trainers', channelId: 'ann-1', messageId: 'message-1' }
    },
  }
  const dependencies = {
    config: { adminUserIds: new Set(['user-1']) },
    announcementService,
  }
  const reply = await executeSlashCommand(
    interaction('announce', undefined, [{ name: 'post', type: 3, value: 'hello-trainers' }]),
    dependencies,
  )
  assert.match(reply, /Posted \*\*Hello Trainers\*\* in ann-1/)
  assert.deepEqual(posts[0], { slug: 'hello-trainers', channel: 'announcement', cards: false })

  const denied = await executeSlashCommand(
    interaction(
      'announce',
      { id: 'user-2', username: 'bob' },
      [{ name: 'post', type: 3, value: 'hello-trainers' }],
    ),
    dependencies,
  )
  assert.match(denied, /Only configured admins/)
  assert.equal(posts.length, 1)

  const listed = await executeSlashCommand(interaction('announce'), {
    ...dependencies,
    announcementService: { async list() { return ['economy-update', 'trainer-guide'] } },
  })
  assert.match(listed, /Available announcements: economy-update, trainer-guide/)

  const unknown = await executeSlashCommand(
    interaction('announce', undefined, [{ name: 'post', type: 3, value: 'nope' }]),
    {
      ...dependencies,
      announcementService: {
        async post() {
          return { status: 'not_found', slug: 'nope', available: ['economy-update'] }
        },
      },
    },
  )
  assert.match(unknown, /Unknown announcement "nope". Available: economy-update/)

  const missingChannel = await executeSlashCommand(
    interaction('announce', undefined, [
      { name: 'post', type: 3, value: 'hello-trainers' },
      { name: 'channel', type: 3, value: 'guide' },
    ]),
    {
      ...dependencies,
      announcementService: {
        async post() {
          return { status: 'no_channel', channel: 'guide' }
        },
      },
    },
  )
  assert.match(missingChannel, /TRAINER_GUIDE_CHANNEL_ID/)
})
