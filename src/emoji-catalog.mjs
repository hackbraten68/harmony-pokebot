// Resolves the bot's custom ball emojis through Harmony's `/emojis` bot route.
// Harmony renders custom emojis from `emoji` message parts; shortcodes inside a
// text part stay literal for already-stored bot messages, so we need id/name/url.
const RETRY_AFTER_MS = 60_000

export function createEmojiCatalog({ api, names = {}, log = console, now = Date.now } = {}) {
  let byName = null
  let failedAt = 0

  async function load({ force = false } = {}) {
    if (byName && !force) return byName
    if (!force && failedAt && now() - failedAt < RETRY_AFTER_MS) return null
    if (typeof api?.listEmojis !== 'function') return null

    try {
      const emojis = await api.listEmojis()
      const map = new Map()
      for (const emoji of Array.isArray(emojis) ? emojis : []) {
        if (!emoji || typeof emoji.name !== 'string' || !emoji.id || !emoji.url) continue
        const key = emoji.name.toLowerCase()
        // First row wins for duplicate shortcodes, matching the client's primary name.
        if (!map.has(key)) {
          map.set(key, { id: emoji.id, name: emoji.name, url: emoji.url })
        }
      }
      // An empty result is not cached: emojis may be uploaded after the bot
      // started, and the next catch should pick them up without a restart.
      byName = map.size ? map : null
      failedAt = 0
      return byName
    } catch (error) {
      failedAt = now()
      log?.warn?.(`Could not load custom emojis: ${error.message}`)
      return null
    }
  }

  function part(ballId) {
    if (!byName) return null
    const name = names[ballId] || ballId
    const emoji = byName.get(String(name).toLowerCase())
    if (!emoji) return null
    return { type: 'emoji', emoji }
  }

  return { load, part }
}
