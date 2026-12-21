// Uses one consumable item in one channel. Inventory removal and effect
// creation share a single SQLite transaction, so a throw can never half-apply.
import { ITEMS, resolveItem } from './items.mjs'

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

// ISO week key ("2026-W51") for the server-wide Legendary Lure limit.
function isoWeek(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const weekday = day.getUTCDay() || 7
  day.setUTCDate(day.getUTCDate() + 4 - weekday)
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((day - yearStart) / 86_400_000 + 1) / 7)
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

export function createItemService({
  database,
  playerStore,
  effectStore,
  encounterStore = null,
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
    const at = now()

    if (item.effect.kind === 'rare_boost' || item.effect.kind === 'legendary_encounter') {
      if (!encounterStore) return { status: 'not_usable', item }
      const encounterId = `${event}:encounter`
      return database.transaction(() => {
        const existing = encounterStore.getById(encounterId)
        if (existing) return { status: 'duplicate', encounter: existing }
        const pending = encounterStore.getPending(channel)
        if (pending) return { status: 'effect_active', effect: pending, remainingMs: null }

        if (item.effect.kind === 'legendary_encounter') {
          const week = isoWeek(at)
          const used = database.raw
            .prepare('SELECT value FROM meta WHERE key = ?')
            .get('legendary_lure_week')?.value
          if (used === week) return { status: 'weekly_limit' }
        }

        const removed = playerStore.removeItem(user, item.id, 1)
        if (!removed.removed) return { status: 'no_item', item }

        const encounter = encounterStore.create({
          id: encounterId,
          channelId: channel,
          kind: item.effect.kind === 'legendary_encounter' ? 'legendary' : 'rare_boost',
          multiplier: item.effect.kind === 'rare_boost' ? item.effect.multiplier : null,
          createdBy: user,
          createdAt: at,
        })
        if (item.effect.kind === 'legendary_encounter') {
          database.raw
            .prepare(`INSERT INTO meta (key, value) VALUES ('legendary_lure_week', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
            .run(isoWeek(at))
        }
        return { status: 'used', item, encounter }
      })
    }

    if (item.effect.kind !== 'spawn_rate') return { status: 'not_usable', item }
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
