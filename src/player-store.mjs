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

  function registerPlayer({ id, username } = {}) {
    const userId = assertText(id, 'user ID')
    const name = assertText(username, 'username')
    return transaction(() => {
      const created = raw
        .prepare(`INSERT INTO users (id, username, coins, created_at)
          VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
        .run(userId, name, startingCoins, now().toISOString()).changes === 1

      if (created) {
        const insertItem = raw.prepare('INSERT INTO inventory (user_id, item, count) VALUES (?, ?, ?)')
        for (const [item, quantity] of initialItems) insertItem.run(userId, item, quantity)
      } else {
        raw.prepare('UPDATE users SET username = ? WHERE id = ?').run(name, userId)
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

  function getStats(userId) {
    const id = assertText(userId, 'user ID')
    const player = raw.prepare('SELECT id, username, coins FROM users WHERE id = ?').get(id)
    if (!player) return null

    const catches = raw
      .prepare(`SELECT COUNT(*) AS totalCaught, COALESCE(SUM(shiny), 0) AS shinyCount
        FROM pokemon_instances WHERE owner_id = ?`)
      .get(id)
    const dex = raw.prepare('SELECT COUNT(*) AS uniqueSpecies FROM dex WHERE user_id = ?').get(id)
    return {
      id: player.id,
      username: player.username,
      coins: player.coins,
      pokeballs: getItemCount(id, 'pokeball'),
      totalCaught: catches.totalCaught,
      uniqueSpecies: dex.uniqueSpecies,
      shinyCount: catches.shinyCount,
    }
  }

  function getDex(userId) {
    const id = assertText(userId, 'user ID')
    return raw
      .prepare('SELECT species_id, caught, shiny FROM dex WHERE user_id = ? ORDER BY species_id')
      .all(id)
  }

  return { registerPlayer, getBalance, getStats, getDex, getItemCount, hasItem, addItem, removeItem }
}
