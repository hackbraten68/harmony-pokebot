// Native Harmony card parts. The client draws them in the viewer's own
// theme, so the bot sends structured data instead of rendering images.
export const CARDS_CAPABILITY = 'cards'

/** READY and GET /users/@me list capabilities as an array; callers may pass a Set. */
export function supportsCards(capabilities) {
  if (!capabilities) return false
  if (typeof capabilities.has === 'function') return capabilities.has(CARDS_CAPABILITY)
  return Array.isArray(capabilities) && capabilities.includes(CARDS_CAPABILITY)
}

/**
 * Builds a card message part.
 * Supported fields: eyebrow, title, text, media, aside, blocks, footer.
 */
export function card(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new TypeError('card fields must be an object')
  }
  return { type: 'card', ...fields }
}
