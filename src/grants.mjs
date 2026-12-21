// One-time item grants for players that already existed before an item was
// added. A meta flag makes the grant idempotent across restarts.
export function grantItemsOnce({
  database,
  playerStore,
  key,
  items,
  now = () => new Date(),
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!playerStore) throw new TypeError('player store is required')
  if (typeof key !== 'string' || key.trim() === '') throw new TypeError('grant key is required')
  if (!items || typeof items !== 'object' || Array.isArray(items)) {
    throw new TypeError('grant items must be an item-to-quantity object')
  }
  const raw = database.raw
  const grantKey = key.trim()

  if (raw.prepare('SELECT 1 FROM meta WHERE key = ?').get(grantKey)) {
    return { granted: false, players: 0 }
  }

  return database.transaction(() => {
    if (raw.prepare('SELECT 1 FROM meta WHERE key = ?').get(grantKey)) {
      return { granted: false, players: 0 }
    }
    const players = raw.prepare('SELECT id FROM users ORDER BY id').all()
    for (const player of players) {
      for (const [item, quantity] of Object.entries(items)) {
        playerStore.addItem(player.id, item, quantity)
      }
    }
    raw.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(grantKey, now().toISOString())
    return { granted: true, players: players.length }
  })
}
