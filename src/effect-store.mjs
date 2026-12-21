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

export function createEffectStore(database) {
  if (!database?.raw) throw new TypeError('A database from openDatabase() is required')
  const { raw } = database

  function getEffect(id) {
    return raw.prepare('SELECT * FROM spawn_effects WHERE id = ?').get(assertText(id, 'effect ID')) ?? null
  }

  function listActiveEffects(at = new Date()) {
    const timestamp = toIso(at, 'effect time')
    return raw
      .prepare('SELECT * FROM spawn_effects WHERE expires_at > ? ORDER BY created_at, id')
      .all(timestamp)
  }

  function getChannelItemEffect(channelId, at = new Date()) {
    const channel = assertText(channelId, 'channel ID')
    const timestamp = toIso(at, 'effect time')
    return raw
      .prepare(`SELECT * FROM spawn_effects
        WHERE scope = 'channel' AND source = 'item' AND channel_id = ? AND expires_at > ?
        ORDER BY expires_at DESC LIMIT 1`)
      .get(channel, timestamp) ?? null
  }

  function createEffect({
    id,
    scope = 'channel',
    source = 'item',
    channelId = null,
    itemId = null,
    label,
    multiplier,
    createdBy = null,
    createdAt = new Date(),
    expiresAt,
  } = {}) {
    const effectId = assertText(id, 'effect ID')
    if (!['channel', 'server'].includes(scope)) throw new TypeError('effect scope is invalid')
    if (!['item', 'event'].includes(source)) throw new TypeError('effect source is invalid')
    if (scope === 'channel' && !channelId) throw new TypeError('channel effects need a channel ID')
    if (scope === 'server' && channelId) throw new TypeError('server effects cannot have a channel ID')
    const effectLabel = assertText(label, 'effect label')
    if (!Number.isFinite(multiplier) || multiplier <= 1) {
      throw new RangeError('effect multiplier must be greater than 1')
    }
    const start = toIso(createdAt, 'createdAt')
    const end = toIso(expiresAt, 'expiresAt')
    if (end <= start) throw new RangeError('effect expiration must be after its start')

    const result = raw
      .prepare(`INSERT INTO spawn_effects
        (id, scope, source, channel_id, item_id, label, multiplier, created_by, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`)
      .run(
        effectId,
        scope,
        source,
        channelId ?? null,
        itemId ?? null,
        effectLabel,
        multiplier,
        createdBy ?? null,
        start,
        end,
      )
    return result.changes === 1 ? getEffect(effectId) : null
  }

  function expireEffects(at = new Date()) {
    const timestamp = toIso(at, 'effect time')
    return raw.prepare('DELETE FROM spawn_effects WHERE expires_at <= ?').run(timestamp).changes
  }

  return {
    getEffect,
    listActiveEffects,
    getChannelItemEffect,
    createEffect,
    expireEffects,
  }
}
