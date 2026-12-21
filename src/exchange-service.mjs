// Spends research points for items. Points, inventory and the idempotency
// record change in one SQLite transaction.
import { EXCHANGE_OFFERS, resolveOffer } from './exchange.mjs'

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

export function createExchangeService({
  database,
  playerStore,
  offers = EXCHANGE_OFFERS,
  now = () => new Date(),
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!playerStore) throw new TypeError('player store is required')
  if (!Array.isArray(offers)) throw new TypeError('offers must be an array')
  const { raw } = database

  function getPoints(userId) {
    const id = assertText(userId, 'user ID')
    return raw.prepare('SELECT research_points FROM users WHERE id = ?').get(id)?.research_points ?? null
  }

  function redeem({ userId, itemInput, eventId } = {}) {
    const user = assertText(userId, 'user ID')
    const event = assertText(eventId, 'event ID')
    const offer = resolveOffer(itemInput)
    if (!offer) return { status: 'unknown_offer' }

    const at = now()
    return database.transaction(() => {
      if (raw.prepare('SELECT 1 FROM exchange_events WHERE event_id = ?').get(event)) {
        return { status: 'duplicate' }
      }
      const player = raw.prepare('SELECT research_points FROM users WHERE id = ?').get(user)
      if (!player) return { status: 'not_registered' }
      if (player.research_points < offer.cost) {
        return { status: 'not_enough', offer, points: player.research_points }
      }

      const debited = raw
        .prepare('UPDATE users SET research_points = research_points - ? WHERE id = ? AND research_points >= ?')
        .run(offer.cost, user, offer.cost)
      if (debited.changes !== 1) throw new Error('Research points changed during the exchange')
      playerStore.addItem(user, offer.item.id, 1)
      raw
        .prepare('INSERT INTO exchange_events (event_id, user_id, item, cost, at) VALUES (?, ?, ?, ?, ?)')
        .run(event, user, offer.item.id, offer.cost, at.toISOString())

      return {
        status: 'redeemed',
        offer,
        points: player.research_points - offer.cost,
      }
    })
  }

  return { redeem, getPoints, offers }
}
