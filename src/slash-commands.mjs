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
        description: 'Species name, number or "shiny"',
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

// Native card for /catch outcomes that carry useful numbers. Other statuses
// (cooldown, missing ball, no spawn, …) stay plain text.
function createCatchCard(result) {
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
      footer: 'Try again with /catch',
    })
  }

  return null
}

export function executeSlashCommand(
  interaction,
  { playerStore, catchService, scheduler, config, capabilities, itemService, lureAnnouncer, questService, exchangeService, craftingService, announcementService } = {},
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
      `Shiny Pokémon: ${stats.shinyCount}`,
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
    const wantsDetail = optionFlag(interaction, 'detail') || filter !== ''

    const caught = POKEMON_SPECIES.filter((species) => bySpeciesId.has(species.id))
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
      const cells = POKEMON_SPECIES.map((species) => {
        const entry = bySpeciesId.get(species.id)
        const marker = entry ? (entry.shiny > 0 ? '✦' : '●') : '·'
        return `${String(species.id).padStart(3, '0')}${marker}`
      })
      const grid = []
      for (let index = 0; index < cells.length; index += 15) {
        grid.push(cells.slice(index, index + 15).join(' '))
      }
      const gridText = ['```', ...grid, '```'].join('\n')

      if (!supportsCards(capabilities)) {
        return [`📖 Pokédex grid: ${rows.length}/151 species`, '', gridText].join('\n')
      }
      return [
        card({
          eyebrow: 'Dex grid',
          title: '🗺️ All 151',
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

    if (!wantsDetail) {
      const caughtLines = caught.slice(0, 40).map((species) => {
        const entry = bySpeciesId.get(species.id)
        const shiny = entry.shiny > 0 ? ' ✨' : ''
        return `#${String(species.id).padStart(3, '0')} ${pokemonDisplayName(species)} ×${entry.caught}${shiny}`
      })
      if (caught.length > 40) caughtLines.push(`…and ${caught.length - 40} more`)
      const detailLines = [
        `Caught: ${caughtLines.join(', ')}`,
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
          ],
          footer: 'Grid: /dex grid · Sprites: /dex detail',
        }),
        { type: 'text', text: detailLines.join('\n') },
      ]
    }

    let speciesList = [...POKEMON_SPECIES]
    if (filter === 'shiny') {
      speciesList = speciesList.filter((species) => (bySpeciesId.get(species.id)?.shiny ?? 0) > 0)
    } else if (filter) {
      speciesList = speciesList.filter((species) => (
        String(species.id) === filter ||
        String(species.id).padStart(3, '0') === filter ||
        species.name.includes(filter)
      ))
    } else {
      // Detail without a filter: only the player's caught species.
      speciesList = speciesList.filter((species) => bySpeciesId.has(species.id))
    }
    if (speciesList.length === 0) return `No Pokédex entries match "${filterRaw}".`

    const visible = speciesList.slice(0, POKEDEX_DETAIL_LIMIT)
    const assets = createPokedexAssets({ baseUrl: config?.pokedexAssetBaseUrl })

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
        url: entry ? assets.spriteUrl(species) : assets.placeholderUrl(),
        fileType: 'image',
        altText: entry ? name : 'Not caught yet',
      })
    }
    if (speciesList.length > visible.length) {
      parts.push({
        type: 'text',
        text: `\n${speciesList.length - visible.length} more – narrow it with /dex filter:<name|number|shiny>`,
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
    const text = formatCatchResult(result) ?? 'That throw was already processed.'
    if (result?.status === 'caught' && questService) {
      try {
        questService.recordCatch({ userId: user.id, result })
      } catch (err) {
        console.error('Failed to record quest progress:', err.message)
      }
    }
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
      const catchCard = createCatchCard(result)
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
      '/dex [filter] [detail] [grid] – summary, 151 grid or filtered sprite list, shinies',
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
