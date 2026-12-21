// Picks the one-liner shown when a spawn flees. Lines live in
// src/data/flee-lines.json so they can be curated without code changes.
import DEFAULT_FLEE_LINES from './data/flee-lines.json' with { type: 'json' }

const PLACEHOLDER = '{pokemon}'

function sampleIndex(random, length) {
  const sample = random()
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
    throw new RangeError('random value must be in [0, 1)')
  }
  return Math.floor(sample * length)
}

function assertLine(line, label) {
  if (typeof line !== 'string' || line.trim() === '') {
    throw new Error(`${label} contains an empty flee line`)
  }
  if (!line.includes(PLACEHOLDER)) {
    throw new Error(`${label} flee line must contain ${PLACEHOLDER}: "${line}"`)
  }
  // The sparkle is reserved for the shiny prefix, so it always signals shiny.
  if (line.includes('✨')) {
    throw new Error(`${label} flee line must not contain ✨ (reserved for shiny): "${line}"`)
  }
}

export function validateFleeLines(data) {
  if (!data || typeof data !== 'object' || !data.categories || typeof data.categories !== 'object') {
    throw new Error('Flee lines must declare a categories object')
  }
  const categories = Object.entries(data.categories)
  if (categories.length === 0) throw new Error('Flee lines must declare at least one category')
  for (const [id, category] of categories) {
    if (!Number.isFinite(category?.weight) || category.weight <= 0) {
      throw new Error(`Flee category ${id} needs a positive weight`)
    }
    if (!Array.isArray(category.lines) || category.lines.length === 0) {
      throw new Error(`Flee category ${id} needs at least one line`)
    }
    for (const line of category.lines) assertLine(line, `Category ${id}`)
  }
  for (const [id, lines] of Object.entries(data.species ?? {})) {
    const speciesId = Number(id)
    if (!Number.isInteger(speciesId) || speciesId < 1 || speciesId > 151) {
      throw new Error(`Flee species key ${id} must be a National Dex ID from 1 to 151`)
    }
    if (!Array.isArray(lines) || lines.length === 0) {
      throw new Error(`Flee species ${id} needs at least one line`)
    }
    for (const line of lines) assertLine(line, `Species ${id}`)
  }
  return data
}

function displayName(species) {
  const name = typeof species?.name === 'string' ? species.name : ''
  if (!name) return 'Pokémon'
  return name.charAt(0).toUpperCase() + name.slice(1)
}

export function createFleeMessages({
  data = DEFAULT_FLEE_LINES,
  random = Math.random,
  recentLimit = 5,
  speciesChance = 0.5,
  safariChannelIds = [],
} = {}) {
  validateFleeLines(data)
  if (!Number.isSafeInteger(recentLimit) || recentLimit < 0) {
    throw new TypeError('recentLimit must be a non-negative integer')
  }
  if (!Number.isFinite(speciesChance) || speciesChance < 0 || speciesChance > 1) {
    throw new TypeError('speciesChance must be between 0 and 1')
  }
  if (!Array.isArray(safariChannelIds)) throw new TypeError('safariChannelIds must be an array')
  const safariChannels = new Set(safariChannelIds.map((id) => String(id)))
  const recent = []

  function pick(pool) {
    const fresh = pool.filter((line) => !recent.includes(line))
    const candidates = fresh.length > 0 ? fresh : pool
    const line = candidates[sampleIndex(random, candidates.length)]
    recent.push(line)
    if (recent.length > recentLimit) recent.shift()
    return line
  }

  function chooseCategory(inSafari) {
    const entries = Object.entries(data.categories).filter(([id]) => inSafari || id !== 'safari')
    const total = entries.reduce((sum, [, category]) => sum + category.weight, 0)
    let ticket = random() * total
    for (const [, category] of entries) {
      ticket -= category.weight
      if (ticket < 0) return category
    }
    return entries.at(-1)[1]
  }

  function next({ species, channelId = null, shiny = false } = {}) {
    const name = displayName(species)
    const speciesLines = data.species?.[String(species?.id)]
    let template
    if (Array.isArray(speciesLines) && speciesLines.length > 0 && random() < speciesChance) {
      template = pick(speciesLines)
    } else {
      const inSafari = channelId !== null && safariChannels.has(String(channelId))
      template = pick(chooseCategory(inSafari).lines)
    }
    const prefix = shiny ? '✨ SHINY: ' : ''
    return `${prefix}${template.replaceAll(PLACEHOLDER, name)}`
  }

  return { next }
}
