// Catch attempts: ball consumption, throw limits, rewards and Pokédex updates
// run in one SQLite transaction so a spawn can never be half-caught.

import { randomUUID } from 'node:crypto'

import { BALLS, resolveBall } from './config.mjs'
import { ITEMS } from './items.mjs'
import { getPokemonById } from './pokemon.mjs'

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

function toIso(value, label) {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) throw new TypeError(`${label} must be a valid timestamp`)
  return date.toISOString()
}

function sample(random) {
  const value = random()
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError('random value must be in [0, 1)')
  }
  return value
}

// One weighted roll for a successful catch. Returns the chosen entry or null.
export function rollCatchDrop(catchDrops, random = Math.random) {
  const chance = catchDrops?.chance ?? 0
  if (!(chance > 0)) return null
  if (sample(random) >= chance) return null
  const entries = (catchDrops.entries ?? []).filter((entry) => entry.weight > 0)
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0)
  if (total <= 0) return null
  let roll = sample(random) * total
  for (const entry of entries) {
    roll -= entry.weight
    if (roll < 0) return entry
  }
  return entries.at(-1)
}

function itemName(item) {
  return BALLS[item]?.name ?? ITEMS[item]?.name ?? item
}

export function createCatchService({
  database,
  config,
  playerStore,
  now = () => new Date(),
  random = Math.random,
  idFactory = randomUUID,
  onCaught = null,
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!config?.game?.rarities || !config.game.balls) {
    throw new TypeError('Game configuration with rarities and balls is required')
  }
  const game = config.game
  const { raw, transaction } = database

  function attemptCatch({ userId, channelId, ballInput, eventId } = {}) {
    const id = assertText(userId, 'user ID')
    const channel = assertText(channelId, 'channel ID')
    const event = assertText(eventId, 'event ID')
    const at = toIso(now())
    const ball = resolveBall(ballInput)

    const result = transaction(() => {
      if (!ball) return { status: 'unknown_ball' }

      const player = raw.prepare('SELECT id, username, display_name FROM users WHERE id = ?').get(id)
      if (!player) return { status: 'not_registered' }

      if (raw.prepare('SELECT 1 FROM throws WHERE event_id = ?').get(event)) {
        return { status: 'duplicate' }
      }

      const spawn = raw
        .prepare("SELECT * FROM spawns WHERE channel_id = ? AND status = 'active'")
        .get(channel)
      if (!spawn || spawn.expires_at <= at) {
        if (spawn) {
          raw.prepare("UPDATE spawns SET status = 'expired' WHERE id = ? AND status = 'active'").run(spawn.id)
        }
        return { status: 'no_spawn' }
      }

      const usedThrows = raw
        .prepare('SELECT COUNT(*) AS count FROM throws WHERE spawn_id = ? AND user_id = ?')
        .get(spawn.id, id).count
      if (usedThrows >= game.maxThrowsPerSpawn) {
        return { status: 'limit', maxThrows: game.maxThrowsPerSpawn, species: getPokemonById(spawn.species_id) }
      }

      const lastThrow = raw
        .prepare('SELECT at FROM throws WHERE spawn_id = ? AND user_id = ? ORDER BY at DESC, id DESC LIMIT 1')
        .get(spawn.id, id)
      if (lastThrow) {
        const elapsed = Date.parse(at) - Date.parse(lastThrow.at)
        if (elapsed < game.throwCooldownMs) {
          return { status: 'cooldown', waitMs: game.throwCooldownMs - elapsed }
        }
      }

      const consumed = playerStore
        ? playerStore.removeItem(id, ball.id, 1)
        : (() => {
            const result = raw
              .prepare('UPDATE inventory SET count = count - 1 WHERE user_id = ? AND item = ? AND count >= 1')
              .run(id, ball.id)
            return { removed: result.changes === 1 }
          })()
      if (!consumed.removed) return { status: 'no_ball', ball }

      const rarity = game.rarities[spawn.rarity]
      const chance = ball.guaranteed
        ? 1
        : Math.min(rarity.baseCatchChance * ball.multiplier, game.maxCatchChance)
      const rolled = sample(random)
      const caught = rolled < chance
      const species = getPokemonById(spawn.species_id)

      raw
        .prepare(`INSERT INTO throws (event_id, spawn_id, user_id, ball, chance, rolled, caught, at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(event, spawn.id, id, ball.id, chance, rolled, caught ? 1 : 0, at)

      if (!caught) {
        return {
          status: 'miss',
          species,
          ball,
          throwNumber: usedThrows + 1,
          maxThrows: game.maxThrowsPerSpawn,
        }
      }

      const instanceId = idFactory()
      raw
        .prepare(`INSERT INTO pokemon_instances
          (id, owner_id, original_owner_id, species_id, shiny, spawn_id, ball, caught_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(instanceId, id, id, spawn.species_id, spawn.shiny, spawn.id, ball.id, at)

      const firstCatch = !raw
        .prepare('SELECT 1 FROM dex WHERE user_id = ? AND species_id = ?')
        .get(id, spawn.species_id)
      if (firstCatch) {
        raw
          .prepare(`INSERT INTO dex (user_id, species_id, caught, shiny, first_instance_id, first_at)
            VALUES (?, ?, 1, ?, ?, ?)`)
          .run(id, spawn.species_id, spawn.shiny, instanceId, at)
      } else {
        raw
          .prepare('UPDATE dex SET caught = caught + 1, shiny = shiny + ? WHERE user_id = ? AND species_id = ?')
          .run(spawn.shiny, id, spawn.species_id)
      }
      const dexCount = raw.prepare('SELECT COUNT(*) AS count FROM dex WHERE user_id = ?').get(id).count

      const milestones = []
      for (const milestone of game.milestones ?? []) {
        if (dexCount < milestone.count) continue
        const claimed = raw
          .prepare(`INSERT INTO milestones (user_id, milestone, claimed_at) VALUES (?, ?, ?)
            ON CONFLICT(user_id, milestone) DO NOTHING`)
          .run(id, milestone.count, at)
        if (claimed.changes !== 1) continue

        const milestoneCoins = milestone.coins ?? 0
        if (milestoneCoins > 0) {
          raw.prepare('UPDATE users SET coins = coins + ?, coins_earned = coins_earned + ? WHERE id = ?')
            .run(milestoneCoins, milestoneCoins, id)
          raw.prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
            .run(`${event}:milestone:${milestone.count}`, id, milestoneCoins, 'milestone', at)
        }
        for (const [item, quantity] of Object.entries(milestone.items ?? {})) {
          raw.prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)
            ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + excluded.count`)
            .run(id, item, quantity)
        }
        milestones.push({ count: milestone.count, coins: milestoneCoins, items: milestone.items ?? {} })
      }

      // Catch streak: a successful catch extends it, a flee resets it.
      const streakRow = raw
        .prepare('SELECT catch_streak, best_catch_streak FROM users WHERE id = ?')
        .get(id)
      const catchStreak = streakRow.catch_streak + 1
      const bestCatchStreak = Math.max(streakRow.best_catch_streak, catchStreak)
      raw
        .prepare('UPDATE users SET catch_streak = ?, best_catch_streak = ? WHERE id = ?')
        .run(catchStreak, bestCatchStreak, id)

      const streakBonus = Math.min(
        game.streakCoinCap ?? 25,
        (catchStreak - 1) * (game.streakCoinStep ?? 2),
      )
      const streakItems = {}
      for (const entry of game.streakRewards ?? []) {
        if (entry.streak !== catchStreak) continue
        streakItems[entry.item] = (streakItems[entry.item] ?? 0) + entry.quantity
      }
      const repeat = game.streakRepeat
      if (
        repeat &&
        catchStreak % repeat.every === 0 &&
        !(game.streakRewards ?? []).some((entry) => entry.streak === catchStreak)
      ) {
        streakItems[repeat.item] = (streakItems[repeat.item] ?? 0) + repeat.quantity
      }
      for (const [item, quantity] of Object.entries(streakItems)) {
        raw.prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)
          ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + excluded.count`)
          .run(id, item, quantity)
      }

      // Drops only happen on a successful catch, inside the same transaction.
      const dropped = rollCatchDrop(game.catchDrops, random)
      if (dropped) {
        if (typeof playerStore?.addItem === 'function') playerStore.addItem(id, dropped.item, 1)
        else {
          raw.prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, 1)
            ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + 1`)
            .run(id, dropped.item)
        }
      }
      const drop = dropped ? { item: dropped.item, name: itemName(dropped.item), quantity: 1 } : null

      const reward = firstCatch ? rarity.catchCoins * game.firstCatchMultiplier : rarity.catchCoins
      const totalReward = reward + streakBonus
      raw
        .prepare('UPDATE users SET coins = coins + ?, coins_earned = coins_earned + ? WHERE id = ?')
        .run(totalReward, totalReward, id)
      raw
        .prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
        .run(`${event}:catch-reward`, id, reward, 'catch', at)
      if (streakBonus > 0) {
        raw
          .prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
          .run(`${event}:streak`, id, streakBonus, 'streak', at)
      }

      const closed = raw
        .prepare("UPDATE spawns SET status = 'caught', caught_by = ?, caught_instance_id = ? WHERE id = ? AND status = 'active'")
        .run(id, instanceId, spawn.id)
      if (closed.changes !== 1) throw new Error('Spawn changed while the catch was being processed')

      return {
        status: 'caught',
        species,
        shiny: Boolean(spawn.shiny),
        ball,
        reward,
        firstCatch,
        dexCount,
        milestones,
        catchStreak,
        bestCatchStreak,
        streakBonus,
        streakItems,
        drop,
        instanceId,
        username: player.username,
        displayName: player.display_name ?? player.username,
        channelId: channel,
        messageId: spawn.message_id,
      }
    })

    // The public spawn message is updated after the catch is committed.
    if (result.status === 'caught' && typeof onCaught === 'function') {
      try {
        onCaught(result)
      } catch {
        // A failed announcement must never undo or fail the catch itself.
      }
    }
    return result
  }

  return { attemptCatch }
}

export function formatCatchResult(result) {
  if (!result || typeof result !== 'object') return null
  const name = result.species?.name ?? 'the Pokémon'

  switch (result.status) {
    case 'caught': {
      const milestones = (result.milestones ?? [])
        .map((milestone) => {
          const items = Object.entries(milestone.items ?? {})
            .map(([item, quantity]) => `${quantity}× ${item}`)
            .join(', ')
          return `\n🏅 Milestone ${milestone.count} species! +${milestone.coins} coins${items ? `, ${items}` : ''}`
        })
        .join('')
      return `🎉 Caught **${name}**${result.shiny ? ' ✨ SHINY!' : ''} with a ${result.ball.name}! +${result.reward} coins${
        result.firstCatch ? ' (new Pokédex entry, bonus applied)' : ''
      }${result.drop ? `\n🎁 Found: ${result.drop.name}` : ''}${milestones}`
    }
    case 'miss':
      return `💨 ${name} broke free! Throws left: ${result.maxThrows - result.throwNumber}`
    case 'limit':
      return `You already used all ${result.maxThrows} throws on this ${name}.`
    case 'cooldown':
      return `Wait ${Math.ceil(result.waitMs / 1000)}s before your next throw.`
    case 'no_ball':
      return `You have no ${result.ball.name} left.`
    case 'unknown_ball':
      return 'Unknown ball. Try `/catch pokeball`, `/catch greatball` or `/catch ultraball`.'
    case 'not_registered':
      return 'Use `/start` first to join the game.'
    case 'no_spawn':
      return 'There is no Pokémon to catch here right now.'
    case 'duplicate':
      return null
    default:
      return null
  }
}
