// Uses one consumable item in one channel. Inventory removal and effect
// creation share a single SQLite transaction, so a throw can never half-apply.
import { ITEMS, resolveItem } from './items.mjs'

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

export function createItemService({
  database,
  playerStore,
  effectStore,
  now = () => new Date(),
} = {}) {
  if (!database?.transaction || !database?.raw) {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!playerStore || !effectStore) {
    throw new TypeError('player store and effect store are required')
  }

  function useItem({ userId, channelId, itemInput, eventId } = {}) {
    const user = assertText(userId, 'user ID')
    const channel = assertText(channelId, 'channel ID')
    const event = assertText(eventId, 'event ID')
    const item = resolveItem(itemInput)
    if (!item) return { status: 'unknown_item' }
    if (item.effect.kind !== 'spawn_rate') return { status: 'not_usable', item }

    const at = now()
    const effectId = `${event}:effect`

    return database.transaction(() => {
      const existing = effectStore.getEffect(effectId)
      if (existing) return { status: 'duplicate', effect: existing }

      const active = effectStore.getChannelItemEffect(channel, at)
      if (active) {
        return {
          status: 'effect_active',
          effect: active,
          remainingMs: Math.max(0, Date.parse(active.expires_at) - at.getTime()),
        }
      }

      const removed = playerStore.removeItem(user, item.id, 1)
      if (!removed.removed) return { status: 'no_item', item }

      const effect = effectStore.createEffect({
        id: effectId,
        scope: 'channel',
        source: 'item',
        channelId: channel,
        itemId: item.id,
        label: `${item.emoji} ${item.name}`,
        multiplier: item.effect.multiplier,
        createdBy: user,
        createdAt: at,
        expiresAt: new Date(at.getTime() + item.effect.durationMinutes * 60_000),
      })
      return { status: 'used', item, effect }
    })
  }

  return { useItem, items: ITEMS }
}
