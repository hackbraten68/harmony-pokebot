// Server-wide participation meter. It lives in memory only: a rolling window
// of the last message per human user, used to shorten spawn timers while the
// server is busy. A restart simply starts with an empty window.
import { card } from './cards.mjs'

export const HYPE_TIERS = Object.freeze([
  Object.freeze({ minUsers: 10, multiplier: 2 }),
  Object.freeze({ minUsers: 5, multiplier: 1.5 }),
  Object.freeze({ minUsers: 2, multiplier: 1.25 }),
])

export function hypeMultiplierForUsers(activeUsers, maxMultiplier = 2) {
  const cap = Math.max(1, Number(maxMultiplier) || 1)
  const tier = HYPE_TIERS.find((entry) => activeUsers >= entry.minUsers)
  return Math.max(1, Math.min(cap, tier?.multiplier ?? 1))
}

function toMs(value, label) {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime()
  if (!Number.isFinite(ms)) throw new TypeError(`${label} must be a valid timestamp`)
  return ms
}

export function createHypeTracker({
  windowMs = 10 * 60_000,
  maxMultiplier = 2,
  now = () => new Date(),
} = {}) {
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
    throw new TypeError('windowMs must be a positive integer')
  }
  const seen = new Map()

  function prune(atMs) {
    for (const [userId, timestamp] of seen) {
      if (atMs - timestamp > windowMs) seen.delete(userId)
    }
  }

  function snapshot(at = now()) {
    const atMs = toMs(at, 'hype time')
    prune(atMs)
    const activeUsers = seen.size
    const multiplier = hypeMultiplierForUsers(activeUsers, maxMultiplier)
    const nextTier = [...HYPE_TIERS]
      .reverse()
      .find((entry) => activeUsers < entry.minUsers) ?? null
    return { activeUsers, multiplier, nextTier }
  }

  function note(userId, at = now()) {
    if (typeof userId !== 'string' || userId.trim() === '') {
      throw new TypeError('user ID must be a non-empty string')
    }
    const atMs = toMs(at, 'hype time')
    seen.set(userId, Math.max(seen.get(userId) ?? -Infinity, atMs))
    prune(atMs)
    return snapshot(atMs)
  }

  return {
    note,
    snapshot,
    multiplier: (at) => snapshot(at).multiplier,
  }
}

export function createHypeCard({ activeUsers = 0, multiplier = 1, nextTier = null } = {}) {
  if (!Number.isFinite(multiplier) || multiplier <= 1) return null
  return card({
    eyebrow: 'Server hype',
    title: '🔥 Hype level up!',
    media: { kind: 'emoji', emoji: '🔥' },
    aside: { value: `×${multiplier}`, label: 'Spawns' },
    blocks: [
      {
        kind: 'stats',
        items: [
          { label: 'Active trainers', value: String(activeUsers) },
          ...(nextTier ? [{ label: 'Next level', value: `${nextTier.minUsers} trainers` }] : []),
        ],
      },
    ],
    footer: 'Wild Pokémon appear faster while the server is busy',
  })
}
