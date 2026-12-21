import { RARITIES } from './config.mjs'

const SPAWN_MODES = new Set(['ambient', 'gamezone'])
const GAMEZONE_CURSOR_KEY = 'gamezone_round_robin_next'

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

function assertPositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive integer`)
  }
  return value
}

function readHistory(raw, limit) {
  const row = raw.prepare('SELECT value FROM meta WHERE key = ?').get('spawn_recent_species')
  if (!row || limit === 0) return []

  let history
  try {
    history = JSON.parse(row.value)
  } catch (error) {
    throw new Error('Stored recent spawn history is invalid JSON', { cause: error })
  }
  if (!Array.isArray(history) || history.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('Stored recent spawn history must be a list of positive species IDs')
  }
  return history.slice(0, limit)
}

export function createSpawnStore(database) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  const { raw, transaction } = database

  function recordActivity(channelId, at = new Date()) {
    const id = assertText(channelId, 'channel ID')
    const timestamp = toIso(at, 'activity timestamp')
    raw.prepare(`INSERT INTO channel_activity (channel_id, last_human_at) VALUES (?, ?)
      ON CONFLICT(channel_id) DO UPDATE SET last_human_at = MAX(channel_activity.last_human_at, excluded.last_human_at)`)
      .run(id, timestamp)
  }

  function listEligibleChannels({ since, allowedChannels = [] } = {}) {
    const cutoff = toIso(since, 'activity cutoff')
    if (!Array.isArray(allowedChannels)) throw new TypeError('allowedChannels must be an array')
    const rows = raw
      .prepare('SELECT channel_id FROM channel_activity WHERE last_human_at >= ? ORDER BY channel_id')
      .all(cutoff)
      .map((row) => row.channel_id)
    if (allowedChannels.length === 0) return rows
    const allowed = new Set(allowedChannels.map((id) => assertText(id, 'allowed channel ID')))
    return rows.filter((id) => allowed.has(id))
  }

  function getRecentSpeciesIds(limit = 10) {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new TypeError('history limit must be a non-negative integer')
    }
    return readHistory(raw, limit)
  }

  function createSpawn(
    spawn,
    historyLimit = 10,
    { roundRobinNext = null, maxActiveGameZoneSpawns = 1 } = {},
  ) {
    if (!spawn || typeof spawn !== 'object') throw new TypeError('spawn must be an object')
    const id = assertText(spawn.id, 'spawn ID')
    const channelId = assertText(spawn.channelId, 'channel ID')
    const mode = spawn.mode ?? 'ambient'
    if (!SPAWN_MODES.has(mode)) throw new TypeError('spawn mode is invalid')
    const speciesId = assertPositiveInteger(spawn.speciesId, 'species ID')
    if (!Object.hasOwn(RARITIES, spawn.rarity)) throw new TypeError('spawn rarity is invalid')
    if (typeof spawn.shiny !== 'boolean') throw new TypeError('spawn shiny flag must be boolean')
    const spawnedAt = toIso(spawn.spawnedAt, 'spawnedAt')
    const expiresAt = toIso(spawn.expiresAt, 'expiresAt')
    if (expiresAt <= spawnedAt) throw new RangeError('spawn expiration must be after spawn time')
    if (!Number.isSafeInteger(historyLimit) || historyLimit < 0) {
      throw new TypeError('history limit must be a non-negative integer')
    }
    const nextCursor = roundRobinNext === null ? null : assertText(roundRobinNext, 'round robin next channel')
    if (!Number.isSafeInteger(maxActiveGameZoneSpawns) || maxActiveGameZoneSpawns < 1) {
      throw new TypeError('maxActiveGameZoneSpawns must be a positive integer')
    }

    return transaction(() => {
      const existing = raw.prepare(`SELECT * FROM spawns
        WHERE channel_id = ? AND status = 'active'`).get(channelId)
      if (existing) return { created: false, spawn: existing }
      if (mode === 'gamezone') {
        const activeGameZoneSpawns = raw.prepare(
          "SELECT * FROM spawns WHERE status = 'active' AND mode = 'gamezone' ORDER BY spawned_at, id",
        ).all()
        if (activeGameZoneSpawns.length >= maxActiveGameZoneSpawns) {
          return { created: false, spawn: activeGameZoneSpawns[0] }
        }
      }

      raw.prepare(`INSERT INTO spawns
        (id, channel_id, mode, species_id, rarity, shiny, spawned_at, expires_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`)
        .run(id, channelId, mode, speciesId, spawn.rarity, Number(spawn.shiny), spawnedAt, expiresAt)

      if (nextCursor) {
        raw.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
          .run(GAMEZONE_CURSOR_KEY, nextCursor)
      }

      if (historyLimit > 0) {
        const history = readHistory(raw, Number.MAX_SAFE_INTEGER)
        const nextHistory = [speciesId, ...history.filter((recentId) => recentId !== speciesId)]
          .slice(0, historyLimit)
        raw.prepare(`INSERT INTO meta (key, value) VALUES ('spawn_recent_species', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
          .run(JSON.stringify(nextHistory))
      }

      return { created: true, spawn: raw.prepare('SELECT * FROM spawns WHERE id = ?').get(id) }
    })
  }

  function setMessageId(spawnId, messageId) {
    const id = assertText(spawnId, 'spawn ID')
    const message = assertText(messageId, 'message ID')
    const result = raw.prepare(`UPDATE spawns SET message_id = ?
      WHERE id = ? AND status = 'active' AND message_id IS NULL`).run(message, id)
    return result.changes === 1
  }

  function expireSpawn(spawnId) {
    const id = assertText(spawnId, 'spawn ID')
    const result = raw.prepare("UPDATE spawns SET status = 'expired' WHERE id = ? AND status = 'active'")
      .run(id)
    return result.changes === 1
  }

  function expireOverdueSpawns(now = new Date()) {
    const cutoff = toIso(now, 'current time')
    return raw.prepare("UPDATE spawns SET status = 'expired' WHERE status = 'active' AND expires_at <= ?")
      .run(cutoff).changes
  }

  function expireUndeliveredSpawns() {
    return raw.prepare("UPDATE spawns SET status = 'expired' WHERE status = 'active' AND message_id IS NULL")
      .run().changes
  }

  function getActiveSpawns() {
    return raw.prepare("SELECT * FROM spawns WHERE status = 'active' ORDER BY spawned_at, id").all()
  }

  function isSpawnActive(spawnId) {
    const id = assertText(spawnId, 'spawn ID')
    return Boolean(
      raw.prepare("SELECT 1 FROM spawns WHERE id = ? AND status = 'active'").get(id),
    )
  }

  function getActiveSpawnCount(mode = 'ambient') {
    if (!SPAWN_MODES.has(mode)) throw new TypeError('spawn mode is invalid')
    return raw
      .prepare("SELECT COUNT(*) AS count FROM spawns WHERE status = 'active' AND mode = ?")
      .get(mode).count
  }

  function getGameZoneCursor() {
    return raw.prepare('SELECT value FROM meta WHERE key = ?').get(GAMEZONE_CURSOR_KEY)?.value ?? null
  }

  function setGameZoneCursor(channelId) {
    const value = assertText(channelId, 'round robin next channel')
    raw.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(GAMEZONE_CURSOR_KEY, value)
  }

  return {
    recordActivity,
    listEligibleChannels,
    getRecentSpeciesIds,
    createSpawn,
    setMessageId,
    expireSpawn,
    expireOverdueSpawns,
    expireUndeliveredSpawns,
    getActiveSpawns,
    isSpawnActive,
    getActiveSpawnCount,
    getGameZoneCursor,
    setGameZoneCursor,
  }
}
