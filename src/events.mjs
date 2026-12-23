// Scheduled season events from src/data/events.json. The broadcaster posts a
// short start and end message to the trainer chat and remembers each phase in
// the database, so a restart never repeats a broadcast.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const DEFAULT_FILE = fileURLToPath(new URL('./data/events.json', import.meta.url))
const EVENT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function parseEvents(data) {
  const entries = Array.isArray(data) ? data : data?.events
  if (!Array.isArray(entries)) throw new Error('events.json must contain an events array')
  const ids = new Set()
  return entries.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new Error('every event must be an object')
    const { id, title, text } = entry
    if (typeof id !== 'string' || !EVENT_ID_PATTERN.test(id)) {
      throw new Error(`event id must be a slug, got "${id}"`)
    }
    if (ids.has(id)) throw new Error(`duplicate event id "${id}"`)
    ids.add(id)
    if (typeof title !== 'string' || title.trim() === '') throw new Error(`event ${id} needs a title`)
    if (typeof text !== 'string' || text.trim() === '') throw new Error(`event ${id} needs a text`)
    const start = Date.parse(entry.start)
    const end = Date.parse(entry.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      throw new Error(`event ${id} needs valid start and end timestamps`)
    }
    if (end <= start) throw new Error(`event ${id} must end after it starts`)
    return Object.freeze({
      id,
      title: title.trim(),
      text: text.trim(),
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
    })
  })
}

export async function loadEvents(file = DEFAULT_FILE, readFileFn = readFile) {
  return parseEvents(JSON.parse(await readFileFn(file, 'utf8')))
}

export function createEventBroadcaster({
  database,
  events = [],
  announce,
  now = () => new Date(),
  log = console,
} = {}) {
  if (!database?.raw || typeof database.raw.prepare !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (typeof announce !== 'function') throw new TypeError('announce must be a function')
  for (const event of events) {
    if (!EVENT_ID_PATTERN.test(event?.id ?? '')) throw new TypeError('events must be parsed with parseEvents')
  }

  const sent = database.raw.prepare(
    'SELECT 1 FROM event_broadcasts WHERE event_id = ? AND phase = ?',
  )
  const record = database.raw.prepare(
    `INSERT INTO event_broadcasts (event_id, phase, message_id, sent_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(event_id, phase) DO NOTHING`,
  )

  function hasSent(eventId, phase) {
    return sent.get(eventId, phase) !== undefined
  }

  function dueEvents(at = now()) {
    const time = at instanceof Date ? at.getTime() : Date.parse(at)
    if (!Number.isFinite(time)) throw new TypeError('now must return a valid date')
    const due = []
    for (const event of events) {
      const start = Date.parse(event.start)
      const end = Date.parse(event.end)
      if (time >= end) {
        // Never announce an event that ended before the bot saw it start.
        if (hasSent(event.id, 'start') && !hasSent(event.id, 'end')) due.push({ event, phase: 'end' })
      } else if (time >= start && !hasSent(event.id, 'start')) {
        due.push({ event, phase: 'start' })
      }
    }
    return due
  }

  async function runOnce(at = now()) {
    const atDate = at instanceof Date ? at : new Date(at)
    const posted = []
    for (const { event, phase } of dueEvents(atDate)) {
      const title = phase === 'start' ? `🎉 ${event.title}` : `🏁 ${event.title} ended`
      const body =
        phase === 'start'
          ? event.text
          : `The event is over. ${event.text}`
      let result
      try {
        result = await announce({ event, phase, title, body })
      } catch (error) {
        log.error(`Event broadcast ${event.id}:${phase} failed:`, error.message)
        continue
      }
      if (result?.status !== 'posted') continue
      record.run(event.id, phase, result.messageId ?? null, atDate.toISOString())
      posted.push({ id: event.id, phase, messageId: result.messageId ?? null })
    }
    return posted
  }

  return { runOnce, dueEvents }
}
