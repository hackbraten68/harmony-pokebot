// Player registration and inventory persistence over the SQLite schema.

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

function assertPositiveInteger(value, label = 'quantity') {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive integer`)
  }
  return value
}

function assertNonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative integer`)
  }
  return value
}

function normalizeStartingItems(startingItems) {
  if (!startingItems || typeof startingItems !== 'object' || Array.isArray(startingItems)) {
    throw new TypeError('startingItems must be an item-to-quantity object')
  }
  return Object.entries(startingItems).map(([item, quantity]) => [
    assertText(item, 'item'),
    assertPositiveInteger(quantity, `starting quantity for ${item}`),
  ])
}

export function createPlayerStore(
  database,
  { startingCoins = 200, startingItems = { pokeball: 10 }, now = () => new Date() } = {},
) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  assertNonNegativeInteger(startingCoins, 'startingCoins')
  const initialItems = normalizeStartingItems(startingItems)
  const { raw, transaction } = database

  function requirePlayer(userId) {
    const id = assertText(userId, 'user ID')
    const player = raw.prepare('SELECT id FROM users WHERE id = ?').get(id)
    if (!player) throw new Error(`Player is not registered: ${id}`)
    return id
  }

  function getItemCount(userId, item) {
    const id = assertText(userId, 'user ID')
    const itemId = assertText(item, 'item')
    const row = raw.prepare('SELECT count FROM inventory WHERE user_id = ? AND item = ?').get(id, itemId)
    return row?.count ?? 0
  }

  function getBalance(userId) {
    const id = assertText(userId, 'user ID')
    const player = raw.prepare('SELECT id, username, coins FROM users WHERE id = ?').get(id)
    if (!player) return null

    const inventory = Object.fromEntries(
      raw
        .prepare('SELECT item, count FROM inventory WHERE user_id = ? AND count > 0 ORDER BY item')
        .all(id)
        .map((row) => [row.item, row.count]),
    )
    return { id: player.id, username: player.username, coins: player.coins, inventory }
  }

  function registerPlayer({ id, username, displayName } = {}) {
    const userId = assertText(id, 'user ID')
    const name = assertText(username, 'username')
    const shown = displayName === undefined || displayName === null || String(displayName).trim() === ''
      ? name
      : assertText(displayName, 'display name')
    return transaction(() => {
      const trainerNo = raw
        .prepare('SELECT COALESCE(MAX(trainer_no), 0) + 1 AS next FROM users')
        .get().next
      const created = raw
        .prepare(`INSERT INTO users (id, username, display_name, coins, trainer_no, created_at)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
        .run(userId, name, shown, startingCoins, trainerNo, now().toISOString()).changes === 1

      if (created) {
        const insertItem = raw.prepare('INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)')
        for (const [item, quantity] of initialItems) insertItem.run(userId, item, quantity)
      } else {
        raw.prepare('UPDATE users SET username = ?, display_name = ? WHERE id = ?').run(name, shown, userId)
      }

      return { created, player: getBalance(userId) }
    })
  }

  function hasItem(userId, item, quantity = 1) {
    const requested = assertPositiveInteger(quantity)
    return getItemCount(userId, item) >= requested
  }

  function addItem(userId, item, quantity) {
    const id = assertText(userId, 'user ID')
    const itemId = assertText(item, 'item')
    const amount = assertPositiveInteger(quantity)
    return transaction(() => {
      requirePlayer(id)
      raw.prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)
        ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + excluded.count`)
        .run(id, itemId, amount)
      return getItemCount(id, itemId)
    })
  }

  function removeItem(userId, item, quantity) {
    const id = assertText(userId, 'user ID')
    const itemId = assertText(item, 'item')
    const amount = assertPositiveInteger(quantity)
    return transaction(() => {
      requirePlayer(id)
      const available = getItemCount(id, itemId)
      if (available < amount) return { removed: false, available }

      const result = raw
        .prepare('UPDATE inventory SET count = count - ? WHERE user_id = ? AND item = ? AND count >= ?')
        .run(amount, id, itemId, amount)
      if (result.changes !== 1) throw new Error('Inventory changed during removal')
      return { removed: true, available: available - amount }
    })
  }

  function purchaseItems({ userId, item, quantity, unitPrice, eventId, reason = 'purchase' } = {}) {
    const id = assertText(userId, 'user ID')
    const itemId = assertText(item, 'item')
    const amount = assertPositiveInteger(quantity)
    const price = assertPositiveInteger(unitPrice, 'unit price')
    const event = assertText(eventId, 'event ID')
    const cost = price * amount
    if (!Number.isSafeInteger(cost)) throw new TypeError('total price is too large')

    return transaction(() => {
      requirePlayer(id)
      if (raw.prepare('SELECT 1 FROM transactions WHERE event_id = ?').get(event)) {
        return { purchased: false, duplicate: true, coins: getBalance(id).coins }
      }

      const player = raw.prepare('SELECT coins FROM users WHERE id = ?').get(id)
      if (player.coins < cost) {
        return { purchased: false, insufficientCoins: true, cost, coins: player.coins }
      }

      const debited = raw
        .prepare('UPDATE users SET coins = coins - ?, coins_spent = coins_spent + ? WHERE id = ? AND coins >= ?')
        .run(cost, cost, id, cost)
      if (debited.changes !== 1) throw new Error('Coin balance changed during purchase')

      raw.prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)
        ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + excluded.count`)
        .run(id, itemId, amount)
      raw
        .prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
        .run(event, id, -cost, reason, now().toISOString())

      return {
        purchased: true,
        cost,
        coins: player.coins - cost,
        inventory: getItemCount(id, itemId),
      }
    })
  }

  // Daily reward with a UTC-day streak. Missing a day restarts at 1; reaching
  // maxStreak pays the final milestone, raises prestige and restarts the run.
  function claimDaily({
    userId,
    reward,
    eventId,
    coinGrowth = 10,
    maxStreak = 30,
    streakRewards = [],
    prestigeTitles = [],
    prestigeMultiplier = 2,
  } = {}) {
    const id = assertText(userId, 'user ID')
    const amount = assertPositiveInteger(reward, 'daily reward')
    const event = assertText(eventId, 'event ID')
    const growth = assertNonNegativeInteger(coinGrowth, 'daily coin growth')
    const maxDays = assertPositiveInteger(maxStreak, 'daily max streak')
    if (!Array.isArray(streakRewards)) throw new TypeError('streakRewards must be an array')
    if (!Array.isArray(prestigeTitles)) throw new TypeError('prestigeTitles must be an array')
    const at = now()
    const day = at.toISOString().slice(0, 10)

    return transaction(() => {
      requirePlayer(id)
      if (raw.prepare('SELECT 1 FROM transactions WHERE event_id = ?').get(event)) {
        return { claimed: false, duplicate: true }
      }

      const player = raw
        .prepare('SELECT coins, daily_streak, daily_day, prestige, title FROM users WHERE id = ?')
        .get(id)
      if (player.daily_day === day) {
        const nextMidnight = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1)
        return {
          claimed: false,
          waitMs: nextMidnight - at.getTime(),
          coins: player.coins,
          streak: player.daily_streak,
          prestige: player.prestige,
        }
      }

      const yesterday = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() - 1))
        .toISOString()
        .slice(0, 10)
      const streak = player.daily_day === yesterday ? player.daily_streak + 1 : 1
      const multiplier = player.prestige > 0 ? prestigeMultiplier : 1
      const milestone = streakRewards.find((entry) => entry?.day === streak) ?? null
      const baseCoins = amount + growth * (streak - 1)
      const earnedCoins = Math.round((baseCoins + (milestone?.coins ?? 0)) * multiplier)
      const items = {}
      for (const [item, quantity] of Object.entries(milestone?.items ?? {})) {
        items[item] = (items[item] ?? 0) + quantity * multiplier
      }

      const reachedMax = streak >= maxDays
      const prestige = reachedMax ? player.prestige + 1 : player.prestige
      const title = reachedMax
        ? prestigeTitles[Math.min(prestige - 1, prestigeTitles.length - 1)] ?? player.title
        : player.title
      const nextStreak = reachedMax ? 0 : streak

      raw
        .prepare(`UPDATE users SET coins = coins + ?, coins_earned = coins_earned + ?,
            daily_at = ?, daily_day = ?, daily_streak = ?, prestige = ?, title = ? WHERE id = ?`)
        .run(earnedCoins, earnedCoins, at.toISOString(), day, nextStreak, prestige, title, id)
      raw
        .prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
        .run(event, id, earnedCoins, 'daily', at.toISOString())
      for (const [item, quantity] of Object.entries(items)) {
        raw.prepare(`INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)
          ON CONFLICT(user_id, item) DO UPDATE SET count = inventory.count + excluded.count`)
          .run(id, item, quantity)
      }

      return {
        claimed: true,
        reward: earnedCoins,
        baseCoins,
        milestoneCoins: milestone?.coins ?? 0,
        milestoneDay: milestone?.day ?? null,
        items,
        streak,
        prestige,
        title,
        reset: reachedMax,
        multiplier,
        coins: player.coins + earnedCoins,
      }
    })
  }

  function awardChatCoins({ userId, eventId, reward, cooldownMs, dailyCap } = {}) {
    const id = assertText(userId, 'user ID')
    const event = assertText(eventId, 'event ID')
    const amount = assertPositiveInteger(reward, 'chat reward')
    const cooldown = assertNonNegativeInteger(cooldownMs, 'chat cooldown')
    const cap = assertNonNegativeInteger(dailyCap, 'daily cap')
    const at = now()
    const day = at.toISOString().slice(0, 10)

    return transaction(() => {
      requirePlayer(id)
      if (raw.prepare('SELECT 1 FROM transactions WHERE event_id = ?').get(event)) {
        return { awarded: false, duplicate: true }
      }

      const player = raw
        .prepare('SELECT coins, last_coin_at, coins_today, coins_day FROM users WHERE id = ?')
        .get(id)
      if (player.last_coin_at && at.getTime() - Date.parse(player.last_coin_at) < cooldown) {
        return { awarded: false, cooldown: true }
      }

      const today = player.coins_day === day ? player.coins_today : 0
      if (today + amount > cap) return { awarded: false, capped: true, coinsToday: today }

      raw
        .prepare(`UPDATE users SET coins = coins + ?, coins_earned = coins_earned + ?,
            last_coin_at = ?, coins_today = ?, coins_day = ? WHERE id = ?`)
        .run(amount, amount, at.toISOString(), today + amount, day, id)
      raw
        .prepare('INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)')
        .run(event, id, amount, 'chat', at.toISOString())

      return { awarded: true, reward: amount, coins: player.coins + amount }
    })
  }

  function getLeaderboard(board = 'coins', limit = 10) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new TypeError('limit must be a positive integer')
    if (board === 'coins') {
      return raw
        .prepare(`SELECT COALESCE(display_name, username) AS username, coins AS value
          FROM users ORDER BY coins DESC, COALESCE(display_name, username) ASC LIMIT ?`)
        .all(limit)
    }
    if (board === 'dex') {
      return raw
        .prepare(`SELECT COALESCE(u.display_name, u.username) AS username,
            (SELECT COUNT(*) FROM dex d WHERE d.user_id = u.id) AS value
          FROM users u
          ORDER BY value DESC, COALESCE(u.display_name, u.username) ASC LIMIT ?`)
        .all(limit)
    }
    if (board === 'shinies') {
      return raw
        .prepare(`SELECT COALESCE(u.display_name, u.username) AS username,
            (SELECT COALESCE(SUM(p.shiny), 0) FROM pokemon_instances p WHERE p.owner_id = u.id) AS value
          FROM users u
          ORDER BY value DESC, COALESCE(u.display_name, u.username) ASC LIMIT ?`)
        .all(limit)
    }
    if (board === 'streak') {
      return raw
        .prepare(`SELECT COALESCE(display_name, username) AS username, best_catch_streak AS value
          FROM users ORDER BY value DESC, COALESCE(display_name, username) ASC LIMIT ?`)
        .all(limit)
    }
    throw new TypeError(`unknown leaderboard: ${board}`)
  }

  // A spawn fled: every player who used all their throws on it loses their
  // active streak. A later catch on another spawn does not protect it.
  function resetStreaksForSpawn(spawnId, { maxThrows = 3 } = {}) {
    const id = assertText(spawnId, 'spawn ID')
    if (!Number.isSafeInteger(maxThrows) || maxThrows < 1) {
      throw new TypeError('maxThrows must be a positive integer')
    }
    return transaction(() => {
      const throwers = raw
        .prepare(`SELECT t.user_id, COUNT(*) AS throws_used
          FROM throws t WHERE t.spawn_id = ? GROUP BY t.user_id`)
        .all(id)
      const reset = raw.prepare('UPDATE users SET catch_streak = 0 WHERE id = ? AND catch_streak > 0')
      let changed = 0
      for (const row of throwers) {
        if (row.throws_used < maxThrows) continue
        changed += reset.run(row.user_id).changes
      }
      return { players: throwers.length, reset: changed }
    })
  }

  function getStats(userId) {
    const id = assertText(userId, 'user ID')
    const player = raw
      .prepare(`SELECT id, username, coins, coins_earned, coins_spent, catch_streak,
          best_catch_streak, daily_streak, prestige, title, trainer_no, created_at,
          unique_collector_at
        FROM users WHERE id = ?`)
      .get(id)
    if (!player) return null

    const owned = raw
      .prepare(`SELECT COUNT(*) AS totalOwned, COALESCE(SUM(shiny), 0) AS shinyCount
        FROM pokemon_instances WHERE owner_id = ?`)
      .get(id)
    const dex = raw
      .prepare(`SELECT COUNT(*) AS uniqueSpecies,
          COALESCE(SUM(CASE WHEN caught > 0 THEN 1 ELSE 0 END), 0) AS originalSpecies,
          COALESCE(SUM(caught), 0) AS caughtTotal
        FROM dex WHERE user_id = ?`)
      .get(id)
    const tradesCompleted = raw
      .prepare("SELECT COUNT(*) AS count FROM trades WHERE status = 'completed' AND (initiator_id = ? OR partner_id = ?)")
      .get(id, id).count
    return {
      id: player.id,
      username: player.username,
      coins: player.coins,
      coinsEarned: player.coins_earned,
      coinsSpent: player.coins_spent,
      trainerNo: player.trainer_no,
      createdAt: player.created_at,
      pokeballs: getItemCount(id, 'pokeball'),
      totalCaught: dex.caughtTotal,
      totalOwned: owned.totalOwned,
      uniqueSpecies: dex.uniqueSpecies,
      originalSpecies: dex.originalSpecies,
      shinyCount: owned.shinyCount,
      tradesCompleted,
      uniqueCollectorAt: player.unique_collector_at ?? null,
      catchStreak: player.catch_streak,
      bestCatchStreak: player.best_catch_streak,
      dailyStreak: player.daily_streak,
      prestige: player.prestige,
      title: player.title,
    }
  }

  function getDex(userId) {
    const id = assertText(userId, 'user ID')
    return raw
      .prepare('SELECT species_id, caught, traded, shiny FROM dex WHERE user_id = ? ORDER BY species_id')
      .all(id)
  }

  return { registerPlayer, getBalance, getStats, getDex, getLeaderboard, getItemCount, hasItem, addItem, removeItem, purchaseItems, claimDaily, awardChatCoins, resetStreaksForSpawn }
}
