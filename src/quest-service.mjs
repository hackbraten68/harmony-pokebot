// Daily field research: three deterministic quests per user and UTC day.
// Progress is fed by catch results; rewards are research points and items.
import QUEST_DATA from './data/quests.json' with { type: 'json' }

const QUEST_KINDS = new Set([
  'catch_total',
  'catch_type',
  'catch_rarity',
  'catch_shiny',
  'catch_streak',
])

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

function validatePool(data) {
  if (!data || !Array.isArray(data.quests) || data.quests.length === 0) {
    throw new Error('Quest pool must contain a non-empty quests array')
  }
  const ids = new Set()
  for (const quest of data.quests) {
    if (!quest || typeof quest.id !== 'string' || quest.id.trim() === '') {
      throw new Error('Every quest needs an id')
    }
    if (ids.has(quest.id)) throw new Error(`Duplicate quest id ${quest.id}`)
    ids.add(quest.id)
    if (typeof quest.text !== 'string' || quest.text.trim() === '') {
      throw new Error(`Quest ${quest.id} needs a text`)
    }
    if (!QUEST_KINDS.has(quest.kind)) throw new Error(`Quest ${quest.id} has an unknown kind`)
    if (!Number.isSafeInteger(quest.target) || quest.target <= 0) {
      throw new Error(`Quest ${quest.id} needs a positive target`)
    }
    if (!Number.isFinite(quest.weight) || quest.weight <= 0) {
      throw new Error(`Quest ${quest.id} needs a positive weight`)
    }
    if (quest.kind === 'catch_type' && typeof quest.type !== 'string') {
      throw new Error(`Quest ${quest.id} needs a type`)
    }
    if (quest.kind === 'catch_rarity' && typeof quest.rarity !== 'string') {
      throw new Error(`Quest ${quest.id} needs a rarity`)
    }
    if (quest.reward !== undefined) {
      const points = quest.reward?.points ?? 0
      if (!Number.isSafeInteger(points) || points < 0) {
        throw new Error(`Quest ${quest.id} has invalid reward points`)
      }
    }
  }
  return data.quests
}

function hashSeed(text) {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

function pickQuests(pool, count, random) {
  const remaining = [...pool]
  const picked = []
  while (picked.length < count && remaining.length > 0) {
    const total = remaining.reduce((sum, quest) => sum + quest.weight, 0)
    let ticket = random() * total
    let index = remaining.length - 1
    for (let cursor = 0; cursor < remaining.length; cursor += 1) {
      ticket -= remaining[cursor].weight
      if (ticket < 0) {
        index = cursor
        break
      }
    }
    picked.push(remaining[index])
    remaining.splice(index, 1)
  }
  return picked
}

const QUEST_POOL = Object.freeze(validatePool(QUEST_DATA).map((quest) => Object.freeze(quest)))

export function createQuestService({
  database,
  playerStore,
  now = () => new Date(),
  slots = 3,
  pool = QUEST_POOL,
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!playerStore) throw new TypeError('player store is required')
  if (!Number.isSafeInteger(slots) || slots <= 0) throw new TypeError('slots must be a positive integer')
  const { raw } = database
  const byId = new Map(pool.map((quest) => [quest.id, quest]))

  function dayKey(at = now()) {
    return (at instanceof Date ? at : new Date(at)).toISOString().slice(0, 10)
  }

  function readDay(userId, day) {
    return raw
      .prepare('SELECT * FROM player_quests WHERE user_id = ? AND day = ? ORDER BY slot')
      .all(userId, day)
  }

  function ensureQuests(userId, at = now()) {
    const id = assertText(userId, 'user ID')
    const day = dayKey(at)
    const existing = readDay(id, day)
    if (existing.length > 0) return existing

    const random = mulberry32(hashSeed(`${id}:${day}`))
    const picked = pickQuests(pool, slots, random)
    database.transaction(() => {
      const insert = raw.prepare(`INSERT INTO player_quests (user_id, day, slot, quest_id, progress, claimed)
        VALUES (?, ?, ?, ?, 0, 0) ON CONFLICT(user_id, day, slot) DO NOTHING`)
      picked.forEach((quest, index) => insert.run(id, day, index + 1, quest.id))
    })
    return readDay(id, day)
  }

  function decorate(rows) {
    return rows.map((row) => ({
      slot: row.slot,
      quest: byId.get(row.quest_id),
      progress: row.progress,
      claimed: row.claimed === 1,
      complete: row.progress >= (byId.get(row.quest_id)?.target ?? Infinity),
    }))
  }

  function getQuests(userId, at = now()) {
    const id = assertText(userId, 'user ID')
    const player = raw.prepare('SELECT research_points FROM users WHERE id = ?').get(id)
    if (!player) return null
    const rows = ensureQuests(id, at)
    return { day: dayKey(at), quests: decorate(rows), points: player.research_points }
  }

  function recordCatch({ userId, result, at = now() } = {}) {
    if (!result || result.status !== 'caught') return []
    const id = assertText(userId, 'user ID')
    const rows = ensureQuests(id, at)
    const day = dayKey(at)
    const species = result.species ?? {}
    const types = Array.isArray(species.types) ? species.types : []
    const updated = []

    for (const row of rows) {
      if (row.claimed === 1) continue
      const quest = byId.get(row.quest_id)
      if (!quest) continue
      let next = null
      if (quest.kind === 'catch_total') next = row.progress + 1
      else if (quest.kind === 'catch_type' && types.includes(quest.type)) next = row.progress + 1
      else if (quest.kind === 'catch_rarity' && species.rarity === quest.rarity) next = row.progress + 1
      else if (quest.kind === 'catch_shiny' && result.shiny) next = row.progress + 1
      else if (quest.kind === 'catch_streak') next = Math.max(row.progress, result.catchStreak ?? 0)
      if (next === null) continue

      const progress = Math.min(quest.target, next)
      if (progress === row.progress) continue
      raw
        .prepare('UPDATE player_quests SET progress = ? WHERE user_id = ? AND day = ? AND slot = ?')
        .run(progress, id, day, row.slot)
      updated.push({ slot: row.slot, quest, progress })
    }
    return updated
  }

  function claim({ userId, slot, at = now() } = {}) {
    const id = assertText(userId, 'user ID')
    const slotNumber = Number(slot)
    if (!Number.isSafeInteger(slotNumber) || slotNumber < 1) {
      throw new TypeError('quest slot must be a positive integer')
    }
    const rows = ensureQuests(id, at)
    const row = rows.find((entry) => entry.slot === slotNumber)
    if (!row) return { status: 'no_quest' }
    const quest = byId.get(row.quest_id)
    if (row.claimed === 1) return { status: 'already_claimed', quest }
    if (row.progress < quest.target) {
      return { status: 'not_complete', quest, progress: row.progress }
    }

    const day = dayKey(at)
    return database.transaction(() => {
      const changed = raw
        .prepare(`UPDATE player_quests SET claimed = 1
          WHERE user_id = ? AND day = ? AND slot = ? AND claimed = 0`)
        .run(id, day, slotNumber).changes
      if (changed !== 1) return { status: 'already_claimed', quest }

      const points = quest.reward?.points ?? 0
      if (points > 0) {
        raw.prepare('UPDATE users SET research_points = research_points + ? WHERE id = ?').run(points, id)
      }
      const items = quest.reward?.items ?? {}
      for (const [item, quantity] of Object.entries(items)) {
        playerStore.addItem(id, item, quantity)
      }
      return { status: 'claimed', quest, points, items }
    })
  }

  return { getQuests, recordCatch, claim }
}
