// Slash commands use Harmony interactions. Every command answers ephemerally;
// public spawn/catch/flee events update the channel's spawn message directly.

import { card, supportsCards } from './cards.mjs'
import { formatCatchResult } from './catch-service.mjs'
import {
  BALLS,
  DEFAULT_CATCH_ANIMATION_URLS,
  DEFAULT_EVENT_ANIMATION_URLS,
  RARITIES,
  resolveBall,
  resolveCatchAnimation,
  resolveEventAnimation,
} from './config.mjs'
import { ITEM_CHOICES, listItems, resolveItem } from './items.mjs'
import { EXCHANGE_CHOICES } from './exchange.mjs'
import { CRAFTING_CHOICES, ingredientSummary, itemEmoji, itemLabel } from './crafting.mjs'
import { getPokemonById, POKEMON_SPECIES } from './pokemon.mjs'
import { pokemonDisplayName } from './pokemon-catalog.mjs'
import { createPokedexAssets, POKEDEX_DETAIL_LIMIT } from './pokedex-assets.mjs'

const PURCHASABLE_BALL_CHOICES = Object.freeze([
  Object.freeze({ name: 'Poké Ball', value: 'pokeball' }),
  Object.freeze({ name: 'Great Ball', value: 'greatball' }),
  Object.freeze({ name: 'Ultra Ball', value: 'ultraball' }),
])
const CATCH_BALL_CHOICES = Object.freeze([
  ...PURCHASABLE_BALL_CHOICES,
  Object.freeze({ name: 'Master Ball', value: 'masterball' }),
])
const SHOP_CHOICES = Object.freeze([...PURCHASABLE_BALL_CHOICES, ...ITEM_CHOICES])

export const SLASH_COMMANDS = Object.freeze([
  Object.freeze({
    name: 'start',
    description: 'Register your player profile',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'bal',
    description: 'Show your coin balance',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'bag',
    description: 'Show all balls and items you own',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'inv',
    description: 'Short alias for /bag',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'stats',
    description: 'Show your trainer profile',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'catch',
    description: 'Throw a ball at the active Pokémon spawn',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'ball',
        description: 'Ball to throw (default: Poké Ball)',
        required: false,
        choices: CATCH_BALL_CHOICES,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'shop',
    description: 'List Poké Balls and their prices',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'buy',
    description: 'Buy Poké Balls or items with your coins',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'item',
        description: 'Ball or item to buy',
        required: true,
        choices: SHOP_CHOICES,
      }),
      Object.freeze({
        type: 4,
        name: 'count',
        description: 'How many to buy (default 1)',
        required: false,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'use',
    description: 'Use a berry or lure to boost spawns in this channel',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'item',
        description: 'Item to use',
        required: true,
        choices: ITEM_CHOICES,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'daily',
    description: 'Claim your daily coin bonus',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'dex',
    description: 'Show your Pokédex progress',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'filter',
        description: 'Species name, number, range (001-003) or "shiny"',
        required: false,
      }),
      Object.freeze({
        type: 5,
        name: 'detail',
        description: 'Show sprites instead of the summary',
        required: false,
      }),
      Object.freeze({
        type: 5,
        name: 'grid',
        description: 'Show the 151-species grid',
        required: false,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'spawn',
    description: 'Admin: spawn a Pokémon in this channel right now',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'species',
        description: 'Species name or National Dex number (default: random)',
        required: false,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'announce',
    description: 'Admin: post an announcement or trainer guide update',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'post',
        description: 'Announcement slug (omit to list available posts)',
        required: false,
      }),
      Object.freeze({
        type: 3,
        name: 'channel',
        description: 'Where to post (default: announcements)',
        required: false,
        choices: Object.freeze([
          Object.freeze({ name: 'Announcements', value: 'announcement' }),
          Object.freeze({ name: 'Trainer guide', value: 'guide' }),
          Object.freeze({ name: 'Trainer chat', value: 'chat' }),
        ]),
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'top',
    description: 'Show the server leaderboard',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'board',
        description: 'Which ranking (default: coins)',
        required: false,
        choices: Object.freeze([
          Object.freeze({ name: 'Coins', value: 'coins' }),
          Object.freeze({ name: 'Pokédex', value: 'dex' }),
          Object.freeze({ name: 'Shinies', value: 'shinies' }),
          Object.freeze({ name: 'Catch streak', value: 'streak' }),
        ]),
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'research',
    description: 'Daily field research tasks and rewards',
    options: Object.freeze([
      Object.freeze({
        type: 4,
        name: 'claim',
        description: 'Quest slot to claim (1-3)',
        required: false,
        min_value: 1,
        max_value: 3,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'exchange',
    description: 'Spend research points on items',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'item',
        description: 'Item to redeem (default: list offers)',
        required: false,
        choices: EXCHANGE_CHOICES,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'craft',
    description: 'Craft items from ingredients',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'recipe',
        description: 'Recipe to craft (default: list recipes)',
        required: false,
        choices: CRAFTING_CHOICES,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'trade',
    description: 'Trade Pokémon with another trainer',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'action',
        description: 'What to do (default: show your trade status)',
        required: false,
        choices: Object.freeze([
          Object.freeze({ name: 'Status', value: 'status' }),
          Object.freeze({ name: 'Open a trade', value: 'open' }),
          Object.freeze({ name: 'Accept', value: 'accept' }),
          Object.freeze({ name: 'Offer a Pokémon', value: 'offer' }),
          Object.freeze({ name: 'Confirm', value: 'confirm' }),
          Object.freeze({ name: 'Cancel', value: 'cancel' }),
          Object.freeze({ name: 'Inspect a Pokémon', value: 'inspect' }),
          Object.freeze({ name: 'History (admin)', value: 'history' }),
        ]),
      }),
      Object.freeze({
        type: 3,
        name: 'user',
        description: 'Trainer to trade with (open) or filter by (history)',
        required: false,
      }),
      Object.freeze({
        type: 3,
        name: 'pokemon',
        description: 'Pokémon to offer or inspect (name, number, #tag or ID)',
        required: false,
      }),
      Object.freeze({
        type: 3,
        name: 'code',
        description: 'Trade code (default: your active trade)',
        required: false,
      }),
      Object.freeze({
        type: 4,
        name: 'version',
        description: 'Offer version shown on the trade card (confirm)',
        required: false,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'whoami',
    description: 'Show your Harmony user ID',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'help',
    description: 'List the game commands',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
])

// Public answers are visible to the channel; the rest only to the caller.
// Spawn and catch outcomes are announced by updating the spawn message, so
// every interaction answer can stay private.
const PUBLIC_COMMANDS = new Set()

export function isPublicSlashCommand(name) {
  return PUBLIC_COMMANDS.has(name)
}

function unregisteredMessage() {
  return 'You are not registered yet. Use /start to join the game.'
}

// Optional event GIF for command answers, resolved from the game config.
function eventAnimationPart(config, event, altText) {
  const animations = config?.game?.eventAnimations ?? DEFAULT_EVENT_ANIMATION_URLS
  const url = resolveEventAnimation(animations, event)
  return url ? { type: 'file', url, fileType: 'image', altText } : null
}

function optionValue(interaction, name) {
  const options = Array.isArray(interaction?.data?.options) ? interaction.data.options : []
  return options.find((option) => option?.name === name)?.value
}

// Harmony/Discord clients may send boolean options as true or "true".
function optionFlag(interaction, name) {
  const value = optionValue(interaction, name)
  if (value === true || value === 1) return true
  if (typeof value === 'string') return ['true', '1', 'yes', 'on'].includes(value.trim().toLowerCase())
  return false
}

function inventoryTotals(inventory = {}, balls = BALLS) {
  const ballIds = new Set(Object.keys(balls))
  let ballCount = 0
  let itemCount = 0
  for (const [id, count] of Object.entries(inventory)) {
    if (ballIds.has(id)) ballCount += count
    else itemCount += count
  }
  return { ballCount, itemCount, total: ballCount + itemCount }
}

function trainerIdLabel(trainerNo) {
  if (!Number.isSafeInteger(trainerNo) || trainerNo <= 0) return 'ID No. ?????'
  return `ID No. ${String(trainerNo).padStart(5, '0')}`
}

// Compact relative age for the trainer card, e.g. "3 days ago".
function relativeTime(iso, now = Date.now()) {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return 'unknown'
  const seconds = Math.max(0, Math.floor((now - then) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`
  const years = Math.floor(months / 12)
  return `${years} year${years === 1 ? '' : 's'} ago`
}

// "001–005, 007, 009–012" for sorted Dex IDs, capped with an ellipsis.
function formatDexRanges(ids, limit = 10) {
  const pad = (id) => String(id).padStart(3, '0')
  const ranges = []
  let start = null
  let previous = null
  const flush = () => {
    if (start === null) return
    ranges.push(start === previous ? pad(start) : `${pad(start)}–${pad(previous)}`)
  }
  for (const id of ids) {
    if (start === null) {
      start = id
    } else if (id !== previous + 1) {
      flush()
      start = id
    }
    previous = id
  }
  flush()
  const shown = ranges.slice(0, limit)
  if (ranges.length > limit) shown.push('…')
  return shown.join(', ')
}

// Matches a Pokédex filter: "shiny", a species name, a number ("025") or a
// range ("001-003", also with an en dash).
function matchesDexFilter(species, filter, bySpeciesId) {
  if (filter === 'shiny') return (bySpeciesId.get(species.id)?.shiny ?? 0) > 0
  const range = /^(\d{1,3})\s*[-–]\s*(\d{1,3})$/.exec(filter)
  if (range) {
    const start = Number(range[1])
    const end = Number(range[2])
    return start <= end && species.id >= start && species.id <= end
  }
  return (
    String(species.id) === filter ||
    String(species.id).padStart(3, '0') === filter ||
    species.name.includes(filter)
  )
}

// Native card for /catch outcomes that carry useful numbers. Other statuses
// (cooldown, missing ball, no spawn, …) stay plain text.
function createCatchCard(result, questCompletions = []) {
  if (!result || typeof result !== 'object') return null
  const name = result.species ? pokemonDisplayName(result.species) : 'Pokémon'

  if (result.status === 'caught') {
    const milestones = result.milestones ?? []
    return card({
      eyebrow: 'Catch successful',
      title: `🎉 ${name}${result.shiny ? ' ✨' : ''}`,
      media: { kind: 'emoji', emoji: '🎉' },
      aside: { value: `+${result.reward}`, label: 'Coins' },
      blocks: [
        {
          kind: 'stats',
          items: [
            { label: 'Ball', value: result.ball?.name ?? 'Ball' },
            { label: 'New species', value: result.firstCatch ? 'Yes' : 'No' },
            ...(result.drop ? [{ label: 'Found', value: result.drop.name }] : []),
            ...(Number.isInteger(result.dexCount)
              ? [{ label: 'Pokédex', value: `${result.dexCount}/151` }]
              : []),
          ],
        },
        ...(milestones.length > 0
          ? [{
              kind: 'chips',
              title: 'Milestones',
              items: milestones.map((milestone) => ({
                text: `🏅 ${milestone.count} species · +${milestone.coins} coins`,
              })),
            }]
          : []),
        ...(questCompletions.length > 0
          ? [{
              kind: 'chips',
              title: 'Research complete',
              items: questCompletions.map((entry) => ({
                text: `🔬 ${entry.quest.text} · /research claim:${entry.slot}`,
              })),
            }]
          : []),
        ...(result.uniqueCollector
          ? [{
              kind: 'chips',
              title: 'Unique Collector',
              items: [{ text: '👑 All 151 species caught yourself!' }],
            }]
          : []),
      ],
      footer: 'Check /dex for your collection',
    })
  }

  if (result.status === 'miss') {
    return card({
      eyebrow: 'Catch failed',
      title: `💨 ${name} broke free!`,
      media: { kind: 'emoji', emoji: '💨' },
      blocks: [
        {
          kind: 'stats',
          items: [
            { label: 'Ball', value: result.ball?.name ?? 'Ball' },
            { label: 'Throws left', value: String(result.maxThrows - result.throwNumber) },
          ],
        },
      ],
      footer: result.streakBroken ? '💔 Catch streak lost · try again with /catch' : 'Try again with /catch',
    })
  }

  return null
}

const TRADE_STATUS_LABELS = Object.freeze({
  open: 'Waiting for the partner',
  accepted: 'Both sides can offer and confirm',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
})

const TRADE_REASON_TEXT = Object.freeze({
  incomplete: 'both trainers must offer a Pokémon',
  rarity_mismatch: 'rarities must match exactly',
  shiny_mismatch: 'shiny only trades for shiny',
})

function tradePokemonLabel(offer) {
  if (!offer) return '– nothing offered yet'
  return `${offer.shiny ? '✨ ' : ''}${offer.name} (#${offer.shortId}) · ${offer.rarityLabel}`
}

function tradeFeeText(trade) {
  if (trade.status === 'completed') return `${trade.feePerPlayer} coins`
  if (trade.equivalence?.equivalent) return `${trade.equivalence.feePerPlayer} coins`
  return '–'
}

function tradeConfirmHint(trade) {
  if (trade.status !== 'accepted' || !trade.equivalence?.equivalent) return null
  return `/trade action:confirm code:${trade.id} version:${trade.version}`
}

function tradeStatusLine(trade) {
  const label = TRADE_STATUS_LABELS[trade.status] ?? trade.status
  if (trade.status === 'completed') return `${label} · ${trade.feePerPlayer} coins fee each`
  if (trade.status === 'cancelled' && trade.cancelReason) {
    return `${label} (${String(trade.cancelReason).replace(/_/g, ' ')})`
  }
  return `${label} · v${trade.version}`
}

function createTradeCard(trade) {
  const hint = tradeConfirmHint(trade)
  const reason = trade.equivalence?.reason
  return card({
    eyebrow: `Trade #${trade.id} · ${String(trade.status).toUpperCase()}`,
    title: `🤝 ${trade.initiator.name} ⇄ ${trade.partner.name}`,
    media: { kind: 'emoji', emoji: '🤝' },
    aside:
      trade.status === 'completed'
        ? { value: String(trade.feePerPlayer), label: 'Fee each' }
        : { value: trade.id, label: 'Trade code' },
    blocks: [
      {
        kind: 'fields',
        items: [
          {
            label: `${trade.initiator.name} offers`,
            value: `${tradePokemonLabel(trade.initiatorOffer)}${trade.initiatorConfirmed ? ' · ✅ confirmed' : ''}`,
          },
          {
            label: `${trade.partner.name} offers`,
            value: `${tradePokemonLabel(trade.partnerOffer)}${trade.partnerConfirmed ? ' · ✅ confirmed' : ''}`,
          },
        ],
      },
      {
        kind: 'stats',
        items: [
          { label: 'Status', value: tradeStatusLine(trade) },
          ...(trade.initiatorOffer || trade.partnerOffer
            ? [{ label: 'Fee each', value: tradeFeeText(trade) }]
            : []),
          ...(reason
            ? [{ label: 'Rule', value: `Not allowed – ${TRADE_REASON_TEXT[reason] ?? reason}` }]
            : []),
        ],
      },
      ...(hint
        ? [{ kind: 'chips', title: 'Confirm this exact offer', items: [{ text: hint }] }]
        : []),
    ],
    footer:
      trade.status === 'completed'
        ? 'Traded Pokémon are permanently bound to their new trainer'
        : 'Every offer change resets both confirmations',
  })
}

function formatTradeText(trade) {
  const hint = tradeConfirmHint(trade)
  const reason = trade.equivalence?.reason
  return [
    `🤝 Trade #${trade.id} · ${tradeStatusLine(trade)}`,
    `${trade.initiator.name} offers: ${tradePokemonLabel(trade.initiatorOffer)}${trade.initiatorConfirmed ? ' ✅' : ''}`,
    `${trade.partner.name} offers: ${tradePokemonLabel(trade.partnerOffer)}${trade.partnerConfirmed ? ' ✅' : ''}`,
    ...(reason ? [`Rule: not allowed – ${TRADE_REASON_TEXT[reason] ?? reason}`] : []),
    ...(trade.initiatorOffer || trade.partnerOffer ? [`Fee per trainer: ${tradeFeeText(trade)}`] : []),
    ...(hint ? [`Both must confirm this exact version: ${hint}`] : []),
  ].join('\n')
}

function tradeEligibilityText(result, userLabel = 'You') {
  if (!result || result.ok) return null
  switch (result.reason) {
    case 'not_registered':
      return `${userLabel} are not registered – use /start first.`
    case 'account_too_new':
      return `${userLabel}: the account must be at least ${result.minHours}h old.`
    case 'not_enough_catches':
      return `${userLabel}: need ${result.requiredCatches} self-caught Pokémon (you have ${result.ownCatches}).`
    case 'daily_limit_reached':
      return `${userLabel}: daily trade limit reached (${result.tradesToday}/${result.dailyLimit}).`
    case 'legendary_limit_reached':
      return `${userLabel}: legendary trade limit reached (${result.legendaryToday}/${result.legendaryDailyLimit} today).`
    case 'legendary_disabled':
      return `${userLabel}: legendary trading is disabled.`
    default:
      return `${userLabel}: cannot trade right now (${result.reason}).`
  }
}

function tradeErrorText(result) {
  switch (result.status) {
    case 'not_registered':
      return 'Use /start first to join the game.'
    case 'partner_required':
      return 'Name the trainer to trade with: /trade action:open user:<name>.'
    case 'partner_not_found':
      return `No trainer found for "${result.query}".`
    case 'ambiguous_partner':
      return `Several trainers match – use the exact username or user ID: ${(result.matches ?? []).map((entry) => entry.username).join(', ')}.`
    case 'self_trade':
      return 'You cannot trade with yourself.'
    case 'already_in_trade':
      return `You already have an active trade (#${result.trade?.id}). Finish or cancel it first.`
    case 'partner_busy':
      return `${result.partner?.display_name ?? 'That trainer'} is already in another trade.`
    case 'ineligible':
      return tradeEligibilityText(result, result.who === 'partner' ? 'The other trainer' : 'You')
    case 'not_found':
      return `Trade #${result.code} does not exist.`
    case 'not_participant':
      return `You are not part of trade #${result.code}.`
    case 'no_active_trade':
      return 'No active trade. Start one with /trade action:open user:<name>.'
    case 'code_required':
      return `You have several open requests – add code:<CODE>. Active: ${(result.invites ?? []).map((trade) => trade.id).join(', ')}.`
    case 'expired':
      return `Trade #${result.trade?.id} expired. Nothing was exchanged.`
    case 'already_cancelled':
      return `Trade #${result.trade?.id} was cancelled.`
    case 'already_completed':
      return `Trade #${result.trade?.id} is already completed.`
    case 'cannot_accept_own_trade':
      return 'You cannot accept your own trade request.'
    case 'already_accepted':
      return `Trade #${result.trade?.id} is already accepted – offer your Pokémon.'`
    case 'incomplete_offers':
      return 'Both trainers must offer a Pokémon before confirming.'
    case 'not_accepted_yet':
      return 'The other trainer must accept the trade first.'
    case 'ownership_changed':
      return 'An offered Pokémon changed owner – the trade was not executed.'
    case 'lock_missing':
      return 'The offer reservation was lost – re-offer your Pokémon.'
    case 'not_equivalent':
      return `Not allowed – ${TRADE_REASON_TEXT[result.equivalence?.reason] ?? 'the offers are not equivalent'}.`
    case 'version_required':
      return `Confirm the exact offer version: /trade action:confirm code:${result.trade?.id} version:${result.expectedVersion}.`
    case 'version_mismatch':
      return `The offer changed (now v${result.expectedVersion}) – read the card again and confirm again.`
    case 'already_confirmed':
      return 'You already confirmed this version – waiting for the other trainer.'
    case 'insufficient_coins':
      return `You need ${result.needed} coins for the trade fee but have ${result.coins}.`
    case 'partner_insufficient_coins':
      return `${result.partner?.display_name ?? 'The other trainer'} needs ${result.needed} coins but has ${result.coins}.`
    case 'already_traded':
      return `${result.instance?.name ?? 'That Pokémon'} was already traded once and can never be traded again.`
    case 'species_not_owned':
      return `You do not own ${result.species?.name ?? 'that Pokémon'}.`
    case 'unknown_species':
      return `Unknown Pokémon "${result.query}". Use a Gen 1 name or a number from 1 to 151.`
    case 'not_owned':
      return `You do not own "${result.query}".`
    case 'ambiguous_instance':
      return `Several Pokémon match – use a longer ID tag: ${(result.matches ?? []).map((instance) => `#${instance.shortId}`).join(', ')}.`
    case 'instance_locked':
      return `${result.instance?.name ?? 'That Pokémon'} is reserved in another trade.`
    case 'only_shiny_owned':
      return `You only own a shiny ${result.species?.name ?? 'copy'} – use "shiny ${result.species?.name ?? ''}".`
    case 'shiny_not_owned':
      return `You do not own a shiny ${result.species?.name ?? 'Pokémon'}.`
    case 'invalid_pokemon':
      return 'Choose a Pokémon to offer: /trade action:offer pokemon:<name|number|#tag>.'
    case 'duplicate':
      return 'That request was already processed.'
    default:
      return `The trade could not be processed (${result.status}).`
  }
}

function formatInstance(instance) {
  return [
    `${instance.shiny ? '✨ ' : ''}${instance.name} (#${instance.shortId}) · ${instance.rarityLabel}`,
    `Original Trainer: ${instance.originalOwnerName} · Current Trainer: ${instance.ownerName}`,
    `Obtained: ${instance.obtainedVia} · Trades: ${instance.tradeCount} · ${
      instance.tradeCount > 0
        ? 'bound (already traded)'
        : instance.lockedTradeId
          ? `reserved in trade #${instance.lockedTradeId}`
          : 'tradable'
    }`,
  ].join('\n')
}

function formatTradeHistoryLine(trade) {
  const left = trade.initiatorOffer ? `${trade.initiatorOffer.shiny ? '✨ ' : ''}${trade.initiatorOffer.name}` : '–'
  const right = trade.partnerOffer ? `${trade.partnerOffer.shiny ? '✨ ' : ''}${trade.partnerOffer.name}` : '–'
  const when = trade.completedAt ?? trade.createdAt
  return `#${trade.id} · ${trade.initiator.name} ⇄ ${trade.partner.name} · ${trade.status} · ${left} ⇄ ${right} · ${when.slice(0, 16).replace('T', ' ')} UTC`
}

function handleTradeCommand(interaction, user, { tradeService, capabilities, config }) {
  const action = String(optionValue(interaction, 'action') ?? 'status').trim().toLowerCase()
  const code = optionValue(interaction, 'code')
  const pokemonInput = optionValue(interaction, 'pokemon')
  const userInput = optionValue(interaction, 'user')
  const version = optionValue(interaction, 'version')
  const cards = supportsCards(capabilities)
  const renderTrade = (trade) => (cards ? [createTradeCard(trade)] : formatTradeText(trade))

  if (action === 'status') {
    const result = tradeService.getStatus({ userId: user.id, code })
    if (result.status !== 'ok') return tradeErrorText(result)
    if (result.activeTrade) return renderTrade(result.activeTrade)
    const lines = ['🤝 No active trade. Start one with `/trade action:open user:<name>`.' ]
    for (const invite of result.incomingInvites) {
      lines.push(`📨 #${invite.id} from ${invite.initiator.name} – /trade action:accept code:${invite.id}`)
    }
    lines.push(
      `Today: ${result.daily.total} trade(s)${result.daily.legendary > 0 ? ` · ${result.daily.legendary} legendary` : ''}`,
    )
    const ineligible = tradeEligibilityText(result.eligibility)
    if (ineligible) lines.push(ineligible)
    return lines.join('\n')
  }

  if (action === 'open') {
    const result = tradeService.openTrade({
      initiatorId: user.id,
      partnerInput: userInput,
      pokemonInput,
      channelId: interaction.channel_id,
      eventId: `${interaction.id}:trade-open`,
    })
    if (result.status !== 'opened') return tradeErrorText(result)
    return renderTrade(result.trade)
  }

  if (action === 'accept') {
    const result = tradeService.acceptTrade({ userId: user.id, code })
    if (result.status !== 'accepted') return tradeErrorText(result)
    return renderTrade(result.trade)
  }

  if (action === 'offer') {
    const result = tradeService.offerPokemon({ userId: user.id, pokemonInput, code })
    if (result.status !== 'offered') return tradeErrorText(result)
    return renderTrade(result.trade)
  }

  if (action === 'confirm') {
    const result = tradeService.confirmTrade({ userId: user.id, code, version })
    if (result.status === 'completed') {
      const parts = [createTradeCard(result.trade)]
      const milestones = result.milestones?.[user.id] ?? []
      if (milestones.length > 0) {
        parts.push({
          type: 'text',
          text: milestones
            .map((milestone) => `🏅 Milestone ${milestone.count} species! +${milestone.coins} coins`)
            .join('\n'),
        })
      }
      return cards ? parts : formatTradeText(result.trade)
    }
    if (result.status !== 'confirmed_waiting') return tradeErrorText(result)
    return renderTrade(result.trade)
  }

  if (action === 'cancel') {
    const result = tradeService.cancelTrade({ userId: user.id, code })
    if (result.status !== 'cancelled') return tradeErrorText(result)
    return renderTrade(result.trade)
  }

  if (action === 'inspect') {
    const result = tradeService.inspectPokemon({ userId: user.id, pokemonInput })
    if (result.status === 'single') return formatInstance(result.instances[0])
    if (result.status === 'list') {
      if (result.instances.length === 0) return 'You have no Pokémon yet.'
      return ['Matching Pokémon:', ...result.instances.map(formatInstance)].join('\n\n')
    }
    return tradeErrorText(result)
  }

  if (action === 'history') {
    if (!config?.adminUserIds?.has(user.id)) {
      return 'Only configured admins can view the trade history.'
    }
    const result = tradeService.getHistory({ limit: 15, userInput })
    if (result.status !== 'ok') return tradeErrorText(result)
    if (result.trades.length === 0) return 'No trades recorded yet.'
    return [
      `📜 Last ${result.trades.length} trade(s)${result.filterUser ? ` for ${result.filterUser.display_name}` : ''}:`,
      ...result.trades.map(formatTradeHistoryLine),
    ].join('\n')
  }

  return 'Unknown trade action. Use open, accept, offer, confirm, cancel, status, inspect or history.'
}

export function executeSlashCommand(
  interaction,
  { playerStore, catchService, scheduler, config, capabilities, itemService, lureAnnouncer, questService, exchangeService, craftingService, announcementService, tradeService } = {},
) {
  const commandName = interaction?.data?.name
  const user = interaction?.user
  if (typeof user?.id !== 'string' || typeof user?.username !== 'string') {
    return 'I could not identify your Harmony account. Please try again.'
  }
  const displayName =
    (typeof user.display_name === 'string' && user.display_name.trim()) ||
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    user.username

  if (commandName === 'start') {
    const result = playerStore.registerPlayer({
      id: user.id,
      username: user.username,
      displayName,
    })
    const balls = result.player.inventory.pokeball ?? 0
    if (!result.created) {
      return `You are already registered. Starting resources were not granted again. Balance: ${result.player.coins} coins; Poké Balls: ${balls}.`
    }
    return `Registered! Starting resources: ${result.player.coins} coins and ${balls} Poké Balls.`
  }

  if (commandName === 'bal') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    const totals = inventoryTotals(player.inventory, config?.game?.balls)
    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'MONEY',
          title: `💰 ${displayName}`,
          media: { kind: 'user', user: user.id },
          aside: { value: String(player.coins), label: 'Coins' },
          blocks: [
            {
              kind: 'stats',
              items: [
                { label: 'Balls', value: String(totals.ballCount) },
                { label: 'Items', value: String(totals.itemCount) },
              ],
            },
          ],
          footer: 'ITEM → /bag · SHOP → /shop',
        }),
      ]
    }
    return `Coins: ${player.coins}\nBalls: ${totals.ballCount} · Items: ${totals.itemCount}\nITEM → /bag`
  }

  if (commandName === 'bag' || commandName === 'inv') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    const balls = config?.game?.balls ?? BALLS
    const totals = inventoryTotals(player.inventory, balls)
    const ballEntries = Object.values(balls)
      .filter((ball) => (player.inventory[ball.id] ?? 0) > 0)
      .map((ball) => ({ label: ball.name, value: String(player.inventory[ball.id]) }))
    const itemEntries = listItems()
      .filter((item) => (player.inventory[item.id] ?? 0) > 0)
      .map((item) => ({
        label: `${item.emoji ? `${item.emoji} ` : ''}${item.name}`,
        value: String(player.inventory[item.id]),
      }))
    const empty = [{ label: 'None', value: '0' }]

    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'ITEM',
          title: '🎒 Bag',
          media: { kind: 'user', user: user.id },
          aside: { value: String(totals.total), label: 'Items' },
          blocks: [
            { kind: 'stats', items: ballEntries.length > 0 ? ballEntries : empty },
            { kind: 'stats', items: itemEntries.length > 0 ? itemEntries : empty },
          ],
          footer: 'Catch with /catch · Buy more with /shop',
        }),
      ]
    }
    return [
      `🎒 Bag · ${totals.total} items`,
      'Balls:',
      ...(ballEntries.length > 0 ? ballEntries.map((entry) => `${entry.label}: ${entry.value}`) : ['None']),
      'Items:',
      ...(itemEntries.length > 0 ? itemEntries.map((entry) => `${entry.label}: ${entry.value}`) : ['None']),
    ].join('\n')
  }

  if (commandName === 'shop') {
    const balls = config?.game?.balls ?? BALLS
    const items = listItems()
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'Poké Ball Shop',
          title: '🛒 Shop',
          media: { kind: 'emoji', emoji: '🛒' },
          blocks: [
            {
              kind: 'stats',
              items: Object.values(balls)
                .filter((ball) => ball.purchasable !== false)
                .map((ball) => ({
                  label: ball.name,
                  value: `${ball.price} coins`,
                })),
            },
            {
              kind: 'stats',
              items: items.map((item) => ({
                label: `${item.emoji} ${item.name}`,
                value: `${item.price} coins`,
              })),
            },
          ],
          footer: `Your coins: ${player.coins} · buy with /buy <item> [count]`,
        }),
      ]
    }
    return [
      '🛒 Poké Ball Shop',
      ...Object.values(balls)
        .filter((ball) => ball.purchasable !== false)
        .map((ball) => `${ball.name} – ${ball.price} coins`),
      ...items.map((item) => `${item.name} – ${item.price} coins`),
      '',
      `Your coins: ${player.coins}`,
      'Use /buy <item> [count] to purchase.',
    ].join('\n')
  }

  if (commandName === 'buy') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    const balls = config?.game?.balls ?? BALLS
    const chosenBall = resolveBall(optionValue(interaction, 'item'))
    const chosenItem = chosenBall ? null : resolveItem(optionValue(interaction, 'item'))
    const product = chosenBall ? balls[chosenBall.id] ?? chosenBall : chosenItem
    if (!product) return 'Unknown item. Choose a Poké Ball, berry or lure.'
    if (product.purchasable === false) return 'That ball is not for sale.'

    const maxQuantity = config?.game?.maxBuyQuantity ?? 100
    const rawCount = optionValue(interaction, 'count')
    const quantity = rawCount === undefined ? 1 : rawCount
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxQuantity) {
      return `Quantity must be a whole number between 1 and ${maxQuantity}.`
    }

    const result = playerStore.purchaseItems({
      userId: user.id,
      item: product.id,
      quantity,
      unitPrice: product.price,
      eventId: `${interaction.id}:buy`,
    })
    if (result.duplicate) return 'That purchase was already processed.'
    if (result.insufficientCoins) {
      return `You need ${result.cost} coins for ${quantity}× ${product.name}, but you have ${result.coins}.`
    }
    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'Purchase complete',
          title: `✅ ${quantity}× ${product.name}`,
          media: { kind: 'emoji', emoji: '🎒' },
          aside: { value: `-${result.cost}`, label: 'Coins' },
          blocks: [
            {
              kind: 'stats',
              items: [
                { label: product.name, value: String(result.inventory) },
                { label: 'Coins left', value: String(result.coins) },
              ],
            },
          ],
          footer: chosenBall ? 'Use /catch to throw it' : 'Use /use to activate it here',
        }),
      ]
    }
    return `Bought ${quantity}× ${product.name} for ${result.cost} coins. You now have ${result.inventory} and ${result.coins} coins left.`
  }

  if (commandName === 'use') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    if (!itemService) return 'Items are not available right now.'
    const result = itemService.useItem({
      userId: user.id,
      channelId: interaction.channel_id,
      itemInput: optionValue(interaction, 'item'),
      eventId: interaction.id,
    })
    scheduler?.refreshSpawnTimers?.()

    const remaining = (effect) => {
      const ms = Math.max(0, Date.parse(effect.expires_at) - Date.now())
      return `${Math.max(1, Math.ceil(ms / 60_000))} min`
    }
    if (result.status === 'unknown_item') return 'Unknown item. Check /shop.'
    if (result.status === 'not_usable') return `${result.item.name} cannot be used here.`
    if (result.status === 'duplicate') return 'That item use was already processed.'
    if (result.status === 'effect_active') {
      const left = result.remainingMs === null ? '' : ` (${remaining(result.effect)} left)`
      return `An effect is already active in this channel${left}.`
    }
    if (result.status === 'weekly_limit') return 'The Legendary Lure was already used this week.'
    if (result.status === 'no_item') return `You have no ${result.item.name}. Buy one with /buy.`
    if (result.status !== 'used') return 'The item could not be used.'

    const { item, effect, encounter } = result
    if (encounter) {
      lureAnnouncer
        ?.announce({ item, encounter, trainer: { id: user.id, name: displayName } })
        .catch((err) => console.error('Lure announcement failed:', err.message))
      const legendary = encounter.kind === 'legendary'
      const label = legendary ? 'Guaranteed Legendary' : `Rare boost ×${encounter.multiplier}`
      if (supportsCards(capabilities)) {
        return [
          card({
            eyebrow: 'Item used',
            title: `${item.emoji} ${item.name}`,
            media: { kind: 'emoji', emoji: item.emoji },
            aside: {
              value: legendary ? 'Legendary' : `×${encounter.multiplier}`,
              label: 'Next spawn',
            },
            blocks: [
              {
                kind: 'stats',
                items: [
                  { label: 'Effect', value: label },
                  { label: 'Channel', value: 'this one' },
                ],
              },
            ],
            footer: 'The next spawn in this channel is affected',
          }),
        ]
      }
      return `${item.emoji} ${item.name} used! The next spawn in this channel: ${label}.`
    }

    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'Item used',
          title: `${item.emoji} ${item.name}`,
          media: { kind: 'emoji', emoji: item.emoji },
          aside: { value: `×${effect.multiplier}`, label: 'Spawns' },
          blocks: [
            {
              kind: 'stats',
              items: [
                { label: 'Duration', value: `${item.effect.durationMinutes} min` },
                { label: 'Expires in', value: remaining(effect) },
              ],
            },
          ],
          footer: 'Spawns in this channel are faster while the effect lasts',
        }),
      ]
    }
    return `${item.emoji} ${item.name} used! Spawns ×${effect.multiplier} for ${item.effect.durationMinutes} min in this channel.`
  }

  if (commandName === 'stats') {
    const stats = playerStore.getStats(user.id)
    if (!stats) return unregisteredMessage()
    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'TRAINR',
          title: `📊 ${displayName}`,
          media: { kind: 'user', user: user.id },
          aside: {
            value: Number.isSafeInteger(stats.trainerNo)
              ? String(stats.trainerNo).padStart(5, '0')
              : '?????',
            label: 'Trainer ID',
          },
          blocks: [
            {
              kind: 'stats',
              items: [
                { label: 'Joined', value: relativeTime(stats.createdAt) },
                { label: 'Money', value: String(stats.coins) },
                { label: 'Pokédex', value: `${stats.uniqueSpecies}/151` },
                { label: 'Caught', value: String(stats.totalCaught) },
                { label: 'Shiny', value: String(stats.shinyCount) },
                ...(stats.title ? [{ label: 'Title', value: stats.title }] : []),
              ],
            },
            {
              kind: 'stats',
              items: [
                { label: 'Streak', value: String(stats.catchStreak) },
                { label: 'Best', value: String(stats.bestCatchStreak) },
                { label: 'Daily', value: String(stats.dailyStreak) },
                { label: 'Prestige', value: String(stats.prestige) },
                { label: 'Earned', value: String(stats.coinsEarned) },
                { label: 'Spent', value: String(stats.coinsSpent) },
              ],
            },
            {
              kind: 'stats',
              items: [
                { label: 'Original', value: `${stats.originalSpecies}/151` },
                { label: 'Trades', value: String(stats.tradesCompleted) },
                { label: 'Collector', value: stats.uniqueCollectorAt ? 'Unique 👑' : 'No' },
              ],
            },
          ],
          footer: 'PKMN /dex · ITEM /bag · SHOP /shop',
        }),
      ]
    }
    return [
      `Trainer ${trainerIdLabel(stats.trainerNo)} · joined ${relativeTime(stats.createdAt)}`,
      `Coins: ${stats.coins} (earned ${stats.coinsEarned}, spent ${stats.coinsSpent})`,
      `Pokémon caught: ${stats.totalCaught}`,
      `Unique species: ${stats.uniqueSpecies}/151`,
      `Original catches: ${stats.originalSpecies}/151`,
      `Shiny Pokémon: ${stats.shinyCount}`,
      `Trades completed: ${stats.tradesCompleted}`,
      `Unique Collector: ${stats.uniqueCollectorAt ? 'yes 👑' : 'not yet'}`,
      `Catch streak: ${stats.catchStreak} (best ${stats.bestCatchStreak})`,
      `Daily streak: ${stats.dailyStreak} · Prestige: ${stats.prestige}`,
      ...(stats.title ? [`Title: ${stats.title}`] : []),
    ].join('\n')
  }

  if (commandName === 'daily') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    const result = playerStore.claimDaily({
      userId: user.id,
      reward: config?.game?.dailyRewardCoins ?? 100,
      eventId: `${interaction.id}:daily`,
      coinGrowth: config?.game?.dailyCoinGrowth ?? 10,
      maxStreak: config?.game?.dailyMaxStreak ?? 30,
      streakRewards: config?.game?.dailyStreakRewards ?? [],
      prestigeTitles: config?.game?.dailyPrestigeTitles ?? [],
      prestigeMultiplier: config?.game?.dailyPrestigeMultiplier ?? 2,
    })
    if (result.duplicate) return 'That daily reward was already processed.'
    if (!result.claimed) {
      const totalMinutes = Math.ceil(result.waitMs / 60_000)
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60
      if (supportsCards(capabilities)) {
        return [
          card({
            eyebrow: 'Daily reward',
            title: '⏳ Already claimed',
            media: { kind: 'user', user: user.id },
            blocks: [
              {
                kind: 'stats',
                items: [
                  { label: 'Come back in', value: `${hours}h ${minutes}m` },
                  ...(result.streak > 0 ? [{ label: 'Streak', value: `${result.streak} days` }] : []),
                ],
              },
            ],
            footer: 'Claim again with /daily',
          }),
        ]
      }
      return `Daily reward already claimed. Come back in ${hours}h ${minutes}m.${
        result.streak > 0 ? ` Streak: ${result.streak} days.` : ''
      }`
    }

    const rewardItems = Object.entries(result.items ?? {}).map(
      ([item, quantity]) => `${quantity}× ${BALLS[item]?.name ?? item}`,
    )
    const dailyAnimation = eventAnimationPart(config, 'daily', 'Daily reward animation')
    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: 'Daily reward',
          title: result.reset ? `🏆 Prestige ${result.prestige}!` : '🎁 Daily reward',
          media: { kind: 'user', user: user.id },
          aside: { value: `+${result.reward}`, label: 'Coins' },
          blocks: [
            {
              kind: 'stats',
              items: [
                { label: 'Streak', value: `${result.streak} days` },
                { label: 'Balance', value: String(result.coins) },
                ...(result.title ? [{ label: 'Title', value: result.title }] : []),
              ],
            },
            ...(rewardItems.length > 0
              ? [{ kind: 'chips', title: `Day ${result.milestoneDay}`, items: rewardItems.map((text) => ({ text })) }]
              : []),
          ],
          footer: result.reset ? 'Your next streak starts tomorrow' : 'Come back tomorrow',
        }),
        ...(dailyAnimation ? [dailyAnimation] : []),
      ]
    }
    const extras = [
      ...(rewardItems.length > 0 ? [` Day ${result.milestoneDay} milestone: ${rewardItems.join(', ')}.`] : []),
      ...(result.reset ? [` Prestige ${result.prestige}! New title: ${result.title}.`] : []),
    ].join('')
    const dailyText = `🎁 Daily reward: +${result.reward} coins (streak ${result.streak}). Balance: ${result.coins} coins.${extras}`
    return dailyAnimation ? [{ type: 'text', text: dailyText }, dailyAnimation] : dailyText
  }

  if (commandName === 'dex') {
    if (!playerStore.getBalance(user.id)) return unregisteredMessage()
    const rows = playerStore.getDex(user.id)
    if (rows.length === 0) return 'Your Pokédex is empty. Catch a Pokémon with /catch!'

    const bySpeciesId = new Map(rows.map((row) => [row.species_id, row]))
    const filterRaw = optionValue(interaction, 'filter')
    const filter = typeof filterRaw === 'string' ? filterRaw.trim().toLowerCase() : ''
    const wantsGrid = optionFlag(interaction, 'grid')
    const wantsDetail = optionFlag(interaction, 'detail') || (filter !== '' && !wantsGrid)

    const caught = POKEMON_SPECIES.filter((species) => bySpeciesId.has(species.id))
    const originalCaught = caught.filter((species) => (bySpeciesId.get(species.id)?.caught ?? 0) > 0)
    const shinyCount = caught.filter((species) => bySpeciesId.get(species.id).shiny > 0).length
    const totalCaught = caught.reduce(
      (sum, species) => sum + (bySpeciesId.get(species.id)?.caught ?? 0),
      0,
    )
    const rarityItems = Object.values(config?.game?.rarities ?? RARITIES).map((tier) => {
      const tierSpecies = POKEMON_SPECIES.filter((species) => species.rarity === tier.id)
      const owned = tierSpecies.filter((species) => bySpeciesId.has(species.id)).length
      return { label: tier.label, value: `${owned}/${tierSpecies.length}` }
    })
    const missingText = formatDexRanges(
      POKEMON_SPECIES.filter((species) => !bySpeciesId.has(species.id)).map((species) => species.id),
      10,
    )

    if (!wantsDetail && wantsGrid) {
      const gridSpecies = filter
        ? POKEMON_SPECIES.filter((species) => matchesDexFilter(species, filter, bySpeciesId))
        : POKEMON_SPECIES
      if (gridSpecies.length === 0) return `No Pokédex entries match "${filterRaw}".`
      const cells = gridSpecies.map((species) => {
        const entry = bySpeciesId.get(species.id)
        const marker = entry ? (entry.shiny > 0 ? '✦' : '●') : '·'
        return `${String(species.id).padStart(3, '0')}${marker}`
      })
      const grid = []
      for (let index = 0; index < cells.length; index += 15) {
        grid.push(cells.slice(index, index + 15).join(' '))
      }
      const gridText = ['```', ...grid, '```'].join('\n')

      const filterLine = filter ? ` · Filter: ${filter}` : ''
      if (!supportsCards(capabilities)) {
        return [`📖 Pokédex grid: ${rows.length}/151 species${filterLine}`, '', gridText].join('\n')
      }
      if (filter) {
        return [
          card({
            eyebrow: 'Dex grid',
            title: `🗺️ ${gridSpecies.length} shown`,
            media: { kind: 'emoji', emoji: '🗺️' },
            aside: { value: `${rows.length}/151`, label: 'Caught' },
            blocks: [
              { kind: 'progress', value: rows.length / 151 },
              {
                kind: 'chips',
                title: 'Legend',
                items: [{ text: '● caught' }, { text: '✦ shiny' }, { text: '· missing' }],
              },
            ],
            footer: 'Summary: /dex · Sprites: /dex detail',
          }),
          { type: 'text', text: gridText },
        ]
      }
      // Without a filter the full 151-cell wall is useless on a card: show an
      // index of 30-species ranges instead and open one range on demand.
      const pad = (id) => String(id).padStart(3, '0')
      const rangeItems = []
      for (let start = 1; start <= 151; start += 30) {
        const end = Math.min(start + 29, 151)
        const owned = POKEMON_SPECIES.filter(
          (species) => species.id >= start && species.id <= end && bySpeciesId.has(species.id),
        ).length
        rangeItems.push({ label: `${pad(start)}–${pad(end)}`, value: `${owned}/${end - start + 1}` })
      }
      return [
        card({
          eyebrow: 'Dex grid',
          title: '🗺️ Dex ranges',
          media: { kind: 'emoji', emoji: '🗺️' },
          aside: { value: `${rows.length}/151`, label: 'Caught' },
          blocks: [
            { kind: 'progress', value: rows.length / 151 },
            { kind: 'stats', items: rarityItems },
            { kind: 'fields', items: rangeItems },
            {
              kind: 'chips',
              title: 'Legend',
              items: [{ text: '● caught' }, { text: '✦ shiny' }, { text: '· missing' }],
            },
          ],
          footer: 'Open a range: /dex grid filter:001-030',
        }),
      ]
    }

    if (!wantsDetail) {
      const caughtLines = caught.slice(0, 40).map((species) => {
        const entry = bySpeciesId.get(species.id)
        const shiny = entry.shiny > 0 ? ' ✨' : ''
        return `#${String(species.id).padStart(3, '0')} ${pokemonDisplayName(species)} ×${entry.caught}${entry.traded ? ' ⇄' : ''}${shiny}`
      })
      if (caught.length > 40) caughtLines.push(`…and ${caught.length - 40} more`)
      const detailLines = [
        `Caught: ${caughtLines.join(', ')}`,
        `Original catches: ${originalCaught.length}/151 · obtained: ${rows.length}/151`,
        ...(missingText ? [`Missing: ${missingText}`] : []),
      ]

      if (!supportsCards(capabilities)) {
        return [
          `📖 Pokédex: ${rows.length}/151 species · ✦ ${shinyCount} shiny`,
          '',
          ...rarityItems.map((item) => `${item.label}: ${item.value}`),
          '',
          ...detailLines,
          '',
          'Grid: /dex grid · Sprites: /dex detail · Filters: /dex filter:shiny',
        ].join('\n')
      }

      const nextMilestone = (config?.game?.milestones ?? []).find(
        (milestone) => milestone.count > rows.length,
      )
      const milestoneChips = nextMilestone
        ? [{
            kind: 'chips',
            title: 'Next milestone',
            items: [{ text: `🏅 ${nextMilestone.count} species · +${nextMilestone.coins} coins` }],
          }]
        : rows.length >= 151
          ? [{ kind: 'chips', title: 'Milestone', items: [{ text: '🏆 All 151 caught!' }] }]
          : []

      return [
        card({
          eyebrow: 'Pokédex',
          title: `📖 ${rows.length}/151 species`,
          media: { kind: 'emoji', emoji: '📖' },
          aside: { value: `${Math.floor((rows.length / 151) * 100)}%`, label: 'Complete' },
          blocks: [
            { kind: 'progress', value: rows.length / 151, start: `${rows.length} caught`, end: '151' },
            {
              kind: 'stats',
              items: [
                { label: 'Caught', value: String(totalCaught) },
                { label: 'Shiny', value: String(shinyCount) },
              ],
            },
            { kind: 'stats', items: rarityItems },
            ...milestoneChips,
            {
              kind: 'chips',
              title: 'Progress',
              items: [
                { text: `📖 Obtained ${rows.length}/151` },
                { text: `🎯 Original catches ${originalCaught.length}/151` },
              ],
            },
          ],
          footer: 'Grid: /dex grid · Sprites: /dex detail',
        }),
        { type: 'text', text: detailLines.join('\n') },
      ]
    }

    let speciesList = [...POKEMON_SPECIES]
    if (filter) {
      speciesList = speciesList.filter((species) => matchesDexFilter(species, filter, bySpeciesId))
    } else {
      // Detail without a filter: only the player's caught species.
      speciesList = speciesList.filter((species) => bySpeciesId.has(species.id))
    }
    if (speciesList.length === 0) return `No Pokédex entries match "${filterRaw}".`

    const visible = speciesList.slice(0, POKEDEX_DETAIL_LIMIT)
    const assets = createPokedexAssets({
      baseUrl: config?.pokedexAssetBaseUrl,
      shinyBaseUrl: config?.pokedexShinyAssetBaseUrl,
    })

    const header = [`📖 Pokédex: ${rows.length}/151 species`]
    header.push(filter ? `Filter: ${filter}` : 'Caught only')
    if (speciesList.length > visible.length) {
      header.push(`${visible.length}/${speciesList.length} shown`)
    }
    const parts = [{ type: 'text', text: `${header.join(' · ')}\n\n` }]
    for (const species of visible) {
      const entry = bySpeciesId.get(species.id)
      const name = pokemonDisplayName(species)
      const shiny = entry && entry.shiny > 0 ? ' ✨' : ''
      const count = entry ? ` ×${entry.caught}` : ''
      parts.push({ type: 'text', text: `#${String(species.id).padStart(3, '0')} ${name}${count}${shiny}\n` })
      parts.push({
        type: 'file',
        url: entry ? assets.spriteUrl(species, { shiny: entry.shiny > 0 }) : assets.placeholderUrl(),
        fileType: 'image',
        altText: entry ? name : 'Not caught yet',
      })
    }
    if (speciesList.length > visible.length) {
      parts.push({
        type: 'text',
        text: `\n${speciesList.length - visible.length} more – narrow it with /dex filter:<name|number|range|shiny>`,
      })
    }
    return parts
  }

  if (commandName === 'catch') {
    if (!catchService) return 'Catching is not available right now.'
    const result = catchService.attemptCatch({
      userId: user.id,
      channelId: interaction.channel_id,
      ballInput: optionValue(interaction, 'ball'),
      eventId: interaction.id,
    })
    let completedQuests = []
    if (result?.status === 'caught' && questService) {
      try {
        completedQuests = (questService.recordCatch({ userId: user.id, result }) ?? []).filter(
          (entry) => entry.progress >= (entry.quest?.target ?? Infinity),
        )
      } catch (err) {
        console.error('Failed to record quest progress:', err.message)
      }
    }
    // The catch reply is ephemeral, so this reminder is only visible to the
    // trainer – a nudge to claim before the daily quests rotate.
    const questReminder =
      completedQuests.length > 0
        ? completedQuests
            .map((entry) => `🔬 Research complete: ${entry.quest.text} – claim with /research claim:${entry.slot}`)
            .join('\n')
        : ''
    const text = `${formatCatchResult(result) ?? 'That throw was already processed.'}${
      questReminder ? `\n\n${questReminder}` : ''
    }`
    const animations = config?.game?.catchAnimations ?? DEFAULT_CATCH_ANIMATION_URLS
    const animationOutcome =
      result?.status === 'caught' ? 'success' : result?.status === 'miss' ? 'fail' : null
    const animationUrl = animationOutcome
      ? resolveCatchAnimation(animations, result?.ball?.id, animationOutcome)
      : null
    const altText =
      result?.status === 'caught'
        ? 'Successful Poké Ball capture animation'
        : 'Failed Poké Ball capture animation'
    const animationPart = animationUrl
      ? { type: 'file', url: animationUrl, fileType: 'image', altText }
      : null

    if (supportsCards(capabilities)) {
      const catchCard = createCatchCard(result, completedQuests)
      if (catchCard) return [catchCard, ...(animationPart ? [animationPart] : [])]
    }
    if (!animationPart) return text
    return [{ type: 'text', text }, animationPart]
  }

  if (commandName === 'spawn') {
    if (!config?.adminUserIds?.has(user.id)) return 'Only configured admins can force a spawn.'
    if (!scheduler?.spawnNow) return 'The spawn scheduler is not available.'

    let speciesId = null
    const speciesInput = optionValue(interaction, 'species')
    if (speciesInput !== undefined && speciesInput !== null) {
      const numeric = Number(speciesInput)
      const species = Number.isInteger(numeric)
        ? getPokemonById(numeric)
        : POKEMON_SPECIES.find((entry) => entry.name === String(speciesInput).trim().toLowerCase())
      if (!species) return `Unknown Pokémon "${speciesInput}". Use a Gen 1 name or a number from 1 to 151.`
      speciesId = species.id
    }

    const pending = scheduler.spawnNow(interaction.channel_id, speciesId)
    if (pending && typeof pending.then === 'function') {
      pending.catch((err) => console.error('Admin spawn failed:', err.message))
      return 'Spawn requested – see the channel.'
    }
    if (!pending) return 'A spawn is already active in this channel, or the announcement failed (see logs).'
    return 'Spawn created.'
  }

  if (commandName === 'announce') {
    if (!config?.adminUserIds?.has(user.id)) return 'Only configured admins can post announcements.'
    if (!announcementService) return 'Announcements are not available right now.'
    const slug = String(optionValue(interaction, 'post') ?? '').trim()
    if (!slug) {
      return announcementService
        .list()
        .then((slugs) =>
          slugs.length > 0
            ? `Available announcements: ${slugs.join(', ')}. Post one with /announce post:<slug>.`
            : 'No announcements found in src/data/announcements/.',
        )
        .catch((err) => `Could not list announcements: ${err.message}`)
    }
    const channel = optionValue(interaction, 'channel') ?? 'announcement'
    return announcementService
      .post({ slug, channel, cards: supportsCards(capabilities) })
      .then((result) => {
        if (result.status === 'posted') {
          return `✅ Posted **${result.title}** in ${result.channelId} (message ${result.messageId ?? 'unknown'}).`
        }
        if (result.status === 'no_channel') {
          return result.channel === 'guide'
            ? 'TRAINER_GUIDE_CHANNEL_ID is not configured.'
            : result.channel === 'chat'
              ? 'TRAINER_CHAT_CHANNEL_ID is not configured.'
              : 'ANNOUNCEMENT_CHANNEL_ID is not configured.'
        }
        if (result.status === 'not_found' || result.status === 'invalid_slug') {
          return `Unknown announcement "${slug}". Available: ${result.available.join(', ') || 'none'}.`
        }
        if (result.status === 'unknown_channel') {
          return 'Unknown channel. Use announcement, guide or chat.'
        }
        return `The announcement could not be posted (${result.status}).`
      })
      .catch((err) => {
        console.error('Announcement failed:', err.message)
        return `The announcement could not be posted: ${err.message}`
      })
  }

  if (commandName === 'top') {
    const boards = { coins: 'Coins', dex: 'Pokédex', shinies: 'Shinies', streak: 'Catch streak' }
    const requested = optionValue(interaction, 'board')
    const board = typeof requested === 'string' && requested in boards ? requested : 'coins'
    const rows = playerStore.getLeaderboard(board, 10)
    if (rows.length === 0) return 'No players yet – use /start to join!'

    if (supportsCards(capabilities)) {
      const leader = rows[0].value
      return [
        card({
          eyebrow: 'Server leaderboard',
          title: `🏆 ${boards[board]}`,
          blocks: [
            {
              kind: 'ranking',
              items: rows.map((row, index) => ({
                rank: index + 1,
                name: row.username,
                value: board === 'dex' ? `${row.value}/151` : String(row.value),
                progress: board === 'dex'
                  ? Math.min(1, row.value / 151)
                  : leader > 0 ? row.value / leader : 0,
              })),
            },
          ],
          footer: 'Switch boards with /top board:<coins|dex|shinies>',
        }),
      ]
    }

    const lines = rows.map((row, index) => `${index + 1}. ${row.username} – ${row.value}`)
    return [`🏆 Leaderboard – ${boards[board]}`, ...lines].join('\n')
  }

  if (commandName === 'research') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    if (!questService) return 'Field research is not available right now.'

    const rewardLabel = (reward = {}) => {
      const parts = []
      if (reward.points) parts.push(`+${reward.points} pts`)
      for (const [item, quantity] of Object.entries(reward.items ?? {})) {
        parts.push(`${quantity}× ${BALLS[item]?.name ?? item}`)
      }
      return parts.join(' · ')
    }

    const claimSlot = optionValue(interaction, 'claim')
    if (claimSlot !== undefined) {
      const claimed = questService.claim({ userId: user.id, slot: claimSlot })
      if (claimed.status === 'no_quest') return 'There is no quest in that slot.'
      if (claimed.status === 'already_claimed') return 'That quest was already claimed.'
      if (claimed.status === 'not_complete') {
        return `Not done yet: ${claimed.quest.text} (${claimed.progress}/${claimed.quest.target}).`
      }
      if (claimed.status === 'claimed') {
        const itemEntries = Object.entries(claimed.items ?? {})
        if (supportsCards(capabilities)) {
          return [
            card({
              eyebrow: 'Quest complete',
              title: `✅ ${claimed.quest.text}`,
              media: { kind: 'emoji', emoji: '🔬' },
              aside: { value: `+${claimed.points}`, label: 'Research' },
              ...(itemEntries.length > 0
                ? {
                    blocks: [{
                      kind: 'stats',
                      items: itemEntries.map(([item, quantity]) => ({
                        label: BALLS[item]?.name ?? item,
                        value: String(quantity),
                      })),
                    }],
                  }
                : {}),
              footer: 'Use /research to see today\'s tasks',
            }),
          ]
        }
        return `✅ Quest complete: ${claimed.quest.text} – +${claimed.points} research points${
          itemEntries.length > 0
            ? `, ${itemEntries.map(([item, quantity]) => `${quantity}× ${BALLS[item]?.name ?? item}`).join(', ')}`
            : ''
        }.`
      }
    }

    const state = questService.getQuests(user.id)
    if (!state) return unregisteredMessage()
    const lines = state.quests.map((entry) => {
      const status = entry.claimed
        ? 'claimed ✅'
        : entry.complete
          ? `ready – /research claim:${entry.slot}`
          : `${entry.progress}/${entry.quest.target}`
      return `${entry.slot}. ${entry.quest.text} – ${status} (${rewardLabel(entry.quest.reward)})`
    })
    if (supportsCards(capabilities)) {
      return [
        card({
          eyebrow: `Field research · ${state.day}`,
          title: `🔬 ${displayName}`,
          media: { kind: 'user', user: user.id },
          aside: { value: String(state.points), label: 'Research pts' },
          blocks: [
            {
              kind: 'fields',
              items: state.quests.map((entry) => ({
                label: `${entry.slot}. ${entry.quest.text}${entry.claimed ? ' ✅' : ''}`,
                value: entry.claimed
                  ? 'Claimed'
                  : entry.complete
                    ? `Ready – /research claim:${entry.slot}`
                    : `${entry.progress}/${entry.quest.target} · ${rewardLabel(entry.quest.reward)}`,
              })),
            },
          ],
          footer: 'Quests rotate at UTC midnight',
        }),
      ]
    }
    return [
      `🔬 Field research · ${state.day} · ${state.points} research points`,
      ...lines,
      '',
      'Claim with /research claim:<slot>',
    ].join('\n')
  }

  if (commandName === 'exchange') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    if (!exchangeService) return 'The research exchange is not available right now.'
    const points = exchangeService.getPoints?.(user.id) ?? 0
    const itemInput = optionValue(interaction, 'item')

    if (itemInput === undefined) {
      const offers = exchangeService.offers ?? []
      if (supportsCards(capabilities)) {
        return [
          card({
            eyebrow: 'Research exchange',
            title: "🔬 Oak's Exchange",
            media: { kind: 'emoji', emoji: '🔬' },
            aside: { value: String(points), label: 'Research pts' },
            blocks: [
              {
                kind: 'stats',
                items: offers.slice(0, 6).map((offer) => ({
                  label: `${offer.item.emoji ? `${offer.item.emoji} ` : ''}${offer.item.name}`,
                  value: `${offer.cost} pts`,
                })),
              },
            ],
            footer: 'Redeem with /exchange item:<name>',
          }),
        ]
      }
      return [
        `🔬 Oak's Exchange · ${points} research points`,
        ...offers.map((offer) => `${offer.item.name} – ${offer.cost} pts`),
        '',
        'Redeem with /exchange item:<name>',
      ].join('\n')
    }

    const result = exchangeService.redeem({
      userId: user.id,
      itemInput,
      eventId: `${interaction.id}:exchange`,
    })
    if (result.status === 'unknown_offer') return 'Unknown exchange offer. Use /exchange to see them.'
    if (result.status === 'duplicate') return 'That exchange was already processed.'
    if (result.status === 'not_registered') return unregisteredMessage()
    if (result.status === 'not_enough') {
      return `You need ${result.offer.cost} research points for ${result.offer.item.name}, but you have ${result.points}.`
    }
    if (result.status === 'redeemed') {
      const exchangeAnimation = eventAnimationPart(config, 'exchange', 'Exchange portal animation')
      if (supportsCards(capabilities)) {
        return [
          card({
            eyebrow: 'Exchange complete',
            title: `✅ ${result.offer.item.name}`,
            media: { kind: 'emoji', emoji: result.offer.item.emoji ?? '🎁' },
            aside: { value: `-${result.offer.cost}`, label: 'Research' },
            blocks: [
              {
                kind: 'stats',
                items: [{ label: 'Research left', value: String(result.points) }],
              },
            ],
            footer: 'Check /bal for your inventory',
          }),
          ...(exchangeAnimation ? [exchangeAnimation] : []),
        ]
      }
      const exchangeText = `✅ Redeemed ${result.offer.item.name} for ${result.offer.cost} research points. You have ${result.points} left.`
      return exchangeAnimation ? [{ type: 'text', text: exchangeText }, exchangeAnimation] : exchangeText
    }
    return 'The exchange could not be completed.'
  }

  if (commandName === 'craft') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    if (!craftingService) return 'Crafting is not available right now.'
    const recipeInput = optionValue(interaction, 'recipe')

    if (recipeInput === undefined) {
      const recipes = craftingService.recipes ?? []
      if (supportsCards(capabilities)) {
        return [
          card({
            eyebrow: 'Crafting',
            title: '🛠️ Crafting bench',
            media: { kind: 'emoji', emoji: '🛠️' },
            aside: { value: String(recipes.length), label: 'Recipes' },
            blocks: [
              {
                kind: 'stats',
                items: recipes.slice(0, 6).map((recipe) => ({
                  label: itemLabel(recipe.result.item),
                  value: ingredientSummary(recipe),
                })),
              },
            ],
            footer: 'Craft with /craft recipe:<name>',
          }),
        ]
      }
      return [
        '🛠️ Crafting bench',
        ...recipes.map((recipe) => `${itemLabel(recipe.result.item)} = ${ingredientSummary(recipe)}`),
        '',
        'Craft with /craft recipe:<name>',
      ].join('\n')
    }

    const result = craftingService.craft({
      userId: user.id,
      recipeInput,
      eventId: `${interaction.id}:craft`,
    })
    if (result.status === 'unknown_recipe') return 'Unknown recipe. Use /craft to see them.'
    if (result.status === 'duplicate') return 'That craft was already processed.'
    if (result.status === 'not_registered') return unregisteredMessage()
    if (result.status === 'missing') {
      return [
        `You are missing ingredients for ${itemLabel(result.recipe.result.item)}:`,
        ...result.missing.map(
          (entry) => `${itemLabel(entry.item)}: need ${entry.needed}, have ${entry.available}`,
        ),
      ].join('\n')
    }
    if (result.status === 'crafted') {
      if (supportsCards(capabilities)) {
        return [
          card({
            eyebrow: 'Crafting complete',
            title: `✅ ${itemLabel(result.recipe.result.item)}`,
            media: { kind: 'emoji', emoji: itemEmoji(result.recipe.result.item) },
            aside: { value: String(result.inventory), label: 'In inventory' },
            blocks: [
              {
                kind: 'stats',
                items: Object.entries(result.recipe.ingredients).map(([item, count]) => ({
                  label: itemLabel(item),
                  value: `-${count}`,
                })),
              },
            ],
            footer: 'Check /bal for your inventory',
          }),
        ]
      }
      return `✅ Crafted ${itemLabel(result.recipe.result.item)}. You now have ${result.inventory}.`
    }
    return 'The craft could not be completed.'
  }

  if (commandName === 'trade') {
    if (!tradeService) return 'Trading is not available right now.'
    return handleTradeCommand(interaction, user, { tradeService, capabilities, config })
  }

  if (commandName === 'whoami') {
    return `Your user ID is ${user.id}`
  }

  if (commandName === 'help') {
    const menu = [
      ['PKMN', '/dex'],
      ['ITEM', '/bag'],
      ['TRAINR', '/stats'],
      ['SHOP', '/shop'],
      ['DAILY', '/daily'],
      ['RANK', '/top'],
      ['QUEST', '/research'],
      ['EXCHG', '/exchange'],
      ['CRAFT', '/craft'],
      ['TRADE', '/trade'],
    ]
    if (supportsCards(capabilities)) {
      const menuBlock = (entries) => ({
        kind: 'stats',
        items: entries.map(([label, value]) => ({ label, value })),
      })
      return [
        card({
          eyebrow: 'MENU',
          title: '📜 Help',
          media: { kind: 'user', user: user.id },
          blocks: [
            menuBlock(menu.slice(0, 6)),
            ...(menu.length > 6 ? [menuBlock(menu.slice(6))] : []),
          ],
          footer: 'START /start · CATCH /catch · BALL /buy · USE /use · ID /whoami',
        }),
      ]
    }
    return [
      '/start – register and get 200 coins + 10 Poké Balls',
      '/bal – coins and item totals',
      '/bag, /inv – all balls and items you own',
      '/stats – trainer profile, collection and records',
      '/shop – ball prices',
      '/buy <ball|item> [count] – buy Poké Balls, berries or lures',
      '/use <item> – boost spawns in this channel for a while',
      '/daily – claim your daily coin bonus',
      '/dex [filter] [detail] [grid] – summary, range grid or filtered sprite list (name, number, 001-003, shiny)',
      '/catch [ball] – throw at the active spawn',
      '/top [coins|dex|shinies|streak] – server leaderboard',
      '/research [claim] – daily quests and rewards',
      '/exchange [item] – spend research points on items',
      '/craft [recipe] – craft items from ingredients',
      '/whoami – your Harmony user ID',
    ].join('\n')
  }

  return 'This command is not available.'
}
