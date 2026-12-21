// One pending special encounter per channel (rare boost or guaranteed
// legendary). It is separate from spawn_effects so a rate berry and an
// encounter lure can run in the same channel.
const KINDS = new Set(['rare_boost', 'legendary'])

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

export function createEncounterStore(database) {
  if (!database?.raw) throw new TypeError('A database from openDatabase() is required')
  const { raw } = database

  function getPending(channelId) {
    const id = assertText(channelId, 'channel ID')
    return raw.prepare('SELECT * FROM encounter_effects WHERE channel_id = ?').get(id) ?? null
  }

  function getById(id) {
    return raw.prepare('SELECT * FROM encounter_effects WHERE id = ?').get(assertText(id, 'encounter ID')) ?? null
  }

  function create({
    id,
    channelId,
    kind,
    multiplier = null,
    createdBy = null,
    createdAt = new Date(),
  } = {}) {
    const encounterId = assertText(id, 'encounter ID')
    const channel = assertText(channelId, 'channel ID')
    if (!KINDS.has(kind)) throw new TypeError('encounter kind is invalid')
    if (kind === 'rare_boost' && (!Number.isFinite(multiplier) || multiplier <= 1)) {
      throw new RangeError('rare boost needs a multiplier greater than 1')
    }
    if (kind === 'legendary' && multiplier !== null) {
      throw new TypeError('legendary encounters have no multiplier')
    }
    const at = toIso(createdAt, 'createdAt')
    const result = raw
      .prepare(`INSERT INTO encounter_effects (id, channel_id, kind, multiplier, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`)
      .run(encounterId, channel, kind, multiplier, createdBy, at)
    return result.changes === 1 ? getById(encounterId) : null
  }

  function consume(channelId) {
    const id = assertText(channelId, 'channel ID')
    return raw.prepare('DELETE FROM encounter_effects WHERE channel_id = ?').run(id).changes === 1
  }

  return { getPending, getById, create, consume }
}
