// Research-point exchange offers. Costs and items are data, not code.
import EXCHANGE_DATA from './data/exchange.json' with { type: 'json' }
import { BALLS } from './config.mjs'
import { ITEMS } from './items.mjs'

function normalize(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
}

function validateOffers(data) {
  if (!data || !Array.isArray(data.offers) || data.offers.length === 0) {
    throw new Error('Exchange must contain a non-empty offers array')
  }
  const seen = new Set()
  return data.offers.map((offer) => {
    if (!offer || typeof offer.item !== 'string') {
      throw new Error('Every exchange offer needs an item id')
    }
    if (seen.has(offer.item)) throw new Error(`Duplicate exchange offer for ${offer.item}`)
    seen.add(offer.item)
    if (!Number.isSafeInteger(offer.cost) || offer.cost <= 0) {
      throw new Error(`Exchange offer ${offer.item} needs a positive integer cost`)
    }
    const item = ITEMS[offer.item] ?? BALLS[offer.item]
    if (!item) throw new Error(`Exchange offer ${offer.item} is not a known item`)
    return Object.freeze({ ...offer, item: Object.freeze({ ...item }) })
  })
}

export const EXCHANGE_OFFERS = Object.freeze(validateOffers(EXCHANGE_DATA))

export const EXCHANGE_CHOICES = Object.freeze(
  EXCHANGE_OFFERS.map((offer) => Object.freeze({
    name: `${offer.item.emoji ? `${offer.item.emoji} ` : ''}${offer.item.name} (${offer.cost} pts)`,
    value: offer.item.id,
  })),
)

export function resolveOffer(input) {
  if (!input) return null
  const normalized = normalize(input)
  return (
    EXCHANGE_OFFERS.find((offer) => offer.item.id === normalized) ??
    EXCHANGE_OFFERS.find((offer) => normalize(offer.item.name) === normalized) ??
    null
  )
}
