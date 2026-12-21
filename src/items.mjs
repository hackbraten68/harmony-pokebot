// Consumable item catalog. Items are data-driven: a new berry is one JSON
// entry with a declarative effect, no code change in the stores or commands.
import ITEM_DATA from './data/items.json' with { type: 'json' }

const ITEM_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const EFFECT_KINDS = new Set(['spawn_rate', 'rare_boost', 'legendary_encounter'])

function normalize(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
}

function validateItems(data) {
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    throw new Error('Item catalog must contain a non-empty items array')
  }
  const ids = new Set()
  for (const item of data.items) {
    if (!item || typeof item.id !== 'string' || !ITEM_ID_PATTERN.test(item.id)) {
      throw new Error('Every item needs a slug id')
    }
    if (ids.has(item.id)) throw new Error(`Duplicate item id ${item.id}`)
    ids.add(item.id)
    if (typeof item.name !== 'string' || item.name.trim() === '') {
      throw new Error(`Item ${item.id} needs a name`)
    }
    if (!Number.isSafeInteger(item.price) || item.price <= 0) {
      throw new Error(`Item ${item.id} needs a positive integer price`)
    }
    const effect = item.effect
    if (!effect || !EFFECT_KINDS.has(effect.kind)) {
      throw new Error(`Item ${item.id} has an unsupported effect`)
    }
    if (effect.kind !== 'legendary_encounter') {
      if (!Number.isFinite(effect.multiplier) || effect.multiplier <= 1) {
        throw new Error(`Item ${item.id} needs a multiplier greater than 1`)
      }
    }
    if (effect.kind === 'spawn_rate') {
      if (!Number.isSafeInteger(effect.durationMinutes) || effect.durationMinutes <= 0) {
        throw new Error(`Item ${item.id} needs a positive integer duration`)
      }
    }
  }
  return data.items
}

const ITEM_LIST = Object.freeze(
  validateItems(ITEM_DATA).map((item) => Object.freeze({ ...item, effect: Object.freeze({ ...item.effect }) })),
)

export const ITEMS = Object.freeze(
  Object.fromEntries(ITEM_LIST.map((item) => [item.id, item])),
)

export const ITEM_CHOICES = Object.freeze(
  ITEM_LIST.map((item) => Object.freeze({ name: `${item.emoji} ${item.name}`, value: item.id })),
)

export function listItems() {
  return ITEM_LIST
}

export function resolveItem(input) {
  if (!input) return null
  const normalized = normalize(input)
  for (const item of ITEM_LIST) {
    if (item.id === normalized) return item
    if (normalize(item.name) === normalized) return item
    if ((item.aliases ?? []).some((alias) => normalize(alias) === normalized)) return item
  }
  return null
}
