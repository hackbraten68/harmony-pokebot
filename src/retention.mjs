function toIso(value, label) {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) throw new TypeError(`${label} must be a valid timestamp`)
  return date.toISOString()
}

// Deletes old bot messages through the Harmony API and prunes local history.
// Every step tolerates failures: retention must never stop the bot.
export function createRetention({
  database,
  api,
  config = {},
  now = () => new Date(),
  log = console,
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  if (!api || typeof api.deleteMessage !== 'function') {
    throw new TypeError('Harmony API with deleteMessage is required')
  }
  const settings = {
    messageDays: config.messageDays ?? 30,
    spawnDays: config.spawnDays ?? 90,
    transactionDays: config.transactionDays ?? 365,
    batchSize: config.batchSize ?? 200,
  }
  for (const [key, value] of Object.entries(settings)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(`retention ${key} must be a non-negative integer`)
    }
  }

  async function deleteMessage(messageId) {
    try {
      await api.deleteMessage(messageId)
      return true
    } catch (error) {
      // Missing or forbidden messages will never become deletable.
      if (/\b(403|404)\b/.test(error.message)) return true
      log.error(`Retention: failed to delete message ${messageId}:`, error.message)
      return false
    }
  }

  async function pruneMessages(cutoff) {
    let deleted = 0
    const spawns = database.raw
      .prepare(`SELECT id, message_id FROM spawns
        WHERE status != 'active' AND message_id IS NOT NULL AND spawned_at < ?
        ORDER BY spawned_at LIMIT ?`)
      .all(cutoff, settings.batchSize)
    for (const spawn of spawns) {
      if (!(await deleteMessage(spawn.message_id))) continue
      database.raw.prepare('UPDATE spawns SET message_id = NULL WHERE id = ?').run(spawn.id)
      deleted += 1
    }

    // Announcements are marked keep = 1 and stay until an admin removes them.
    const botMessages = database.raw
      .prepare('SELECT id FROM bot_messages WHERE sent_at < ? AND keep = 0 ORDER BY sent_at LIMIT ?')
      .all(cutoff, settings.batchSize)
    for (const message of botMessages) {
      if (!(await deleteMessage(message.id))) continue
      database.raw.prepare('DELETE FROM bot_messages WHERE id = ?').run(message.id)
      deleted += 1
    }
    return deleted
  }

  function pruneRows(at) {
    const dayMs = 86_400_000
    return database.transaction(() => {
      let spawns = 0
      if (settings.spawnDays > 0) {
        const cutoff = new Date(at.getTime() - settings.spawnDays * dayMs).toISOString()
        // Only rows whose message is already gone: a failed API deletion keeps
        // the row so the message ID is retried instead of leaked.
        database.raw
          .prepare(`DELETE FROM throws WHERE spawn_id IN
            (SELECT id FROM spawns WHERE spawned_at < ? AND message_id IS NULL AND status != 'active')`)
          .run(cutoff)
        spawns = database.raw
          .prepare("DELETE FROM spawns WHERE spawned_at < ? AND message_id IS NULL AND status != 'active'")
          .run(cutoff).changes
      }

      let transactions = 0
      if (settings.transactionDays > 0) {
        const cutoff = new Date(at.getTime() - settings.transactionDays * dayMs).toISOString()
        transactions = database.raw.prepare('DELETE FROM transactions WHERE at < ?').run(cutoff).changes
      }
      return { spawns, transactions }
    })
  }

  async function runOnce(at = now()) {
    const atDate = new Date(toIso(at, 'retention time'))
    const messages = settings.messageDays > 0
      ? await pruneMessages(
          new Date(atDate.getTime() - settings.messageDays * 86_400_000).toISOString(),
        )
      : 0
    const rows = pruneRows(atDate)
    try {
      database.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch (error) {
      log.warn('Retention: WAL checkpoint failed:', error.message)
    }
    return { messages, ...rows }
  }

  return { runOnce }
}
