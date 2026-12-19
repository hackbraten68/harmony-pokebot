// Slash commands use Harmony interactions. Every command answers ephemerally;
// public spawn/catch/flee events update the channel's spawn message directly.

import { formatCatchResult } from './catch-service.mjs'
import { BALLS, DEFAULT_CATCH_ANIMATION_URLS, resolveBall } from './config.mjs'
import { getPokemonById, POKEMON_SPECIES } from './pokemon.mjs'
import { pokemonDisplayName } from './pokemon-catalog.mjs'
import { createPokedexAssets, POKEDEX_PAGE_SIZE } from './pokedex-assets.mjs'

const BALL_CHOICES = Object.freeze([
  Object.freeze({ name: 'Poké Ball', value: 'pokeball' }),
  Object.freeze({ name: 'Great Ball', value: 'greatball' }),
  Object.freeze({ name: 'Ultra Ball', value: 'ultraball' }),
])

export const SLASH_COMMANDS = Object.freeze([
  Object.freeze({
    name: 'start',
    description: 'Register your player profile',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'bal',
    description: 'Show your coin balance and Poké Balls',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'stats',
    description: 'Show your Pokémon collection statistics',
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
        choices: BALL_CHOICES,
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
    description: 'Buy Poké Balls with your coins',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'ball',
        description: 'Ball to buy',
        required: true,
        choices: BALL_CHOICES,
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
        type: 4,
        name: 'page',
        description: 'Sprite page (12 species per page, implies detail)',
        required: false,
      }),
      Object.freeze({
        type: 5,
        name: 'detail',
        description: 'Show sprite pages instead of the 151 overview',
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
        ]),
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

function ballLines(inventory = {}, balls = BALLS) {
  return Object.values(balls).map((ball) => `${ball.name}: ${inventory[ball.id] ?? 0}`)
}

export function executeSlashCommand(
  interaction,
  { playerStore, catchService, scheduler, config } = {},
) {
  const commandName = interaction?.data?.name
  const user = interaction?.user
  if (typeof user?.id !== 'string' || typeof user?.username !== 'string') {
    return 'I could not identify your Harmony account. Please try again.'
  }

  if (commandName === 'start') {
    const result = playerStore.registerPlayer({ id: user.id, username: user.username })
    const balls = result.player.inventory.pokeball ?? 0
    if (!result.created) {
      return `You are already registered. Starting resources were not granted again. Balance: ${result.player.coins} coins; Poké Balls: ${balls}.`
    }
    return `Registered! Starting resources: ${result.player.coins} coins and ${balls} Poké Balls.`
  }

  if (commandName === 'bal') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    return [`Coins: ${player.coins}`, ...ballLines(player.inventory, config?.game?.balls)].join('\n')
  }

  if (commandName === 'shop') {
    const balls = config?.game?.balls ?? BALLS
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    return [
      '🛒 Poké Ball Shop',
      ...Object.values(balls).map((ball) => `${ball.name} – ${ball.price} coins`),
      '',
      `Your coins: ${player.coins}`,
      'Use /buy <ball> [count] to purchase.',
    ].join('\n')
  }

  if (commandName === 'buy') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    const balls = config?.game?.balls ?? BALLS
    const chosen = resolveBall(optionValue(interaction, 'ball'))
    const ball = chosen ? balls[chosen.id] ?? chosen : null
    if (!ball) return 'Unknown ball. Choose Poké Ball, Great Ball or Ultra Ball.'

    const maxQuantity = config?.game?.maxBuyQuantity ?? 100
    const rawCount = optionValue(interaction, 'count')
    const quantity = rawCount === undefined ? 1 : rawCount
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxQuantity) {
      return `Quantity must be a whole number between 1 and ${maxQuantity}.`
    }

    const result = playerStore.purchaseItems({
      userId: user.id,
      item: ball.id,
      quantity,
      unitPrice: ball.price,
      eventId: `${interaction.id}:buy`,
    })
    if (result.duplicate) return 'That purchase was already processed.'
    if (result.insufficientCoins) {
      return `You need ${result.cost} coins for ${quantity}× ${ball.name}, but you have ${result.coins}.`
    }
    return `Bought ${quantity}× ${ball.name} for ${result.cost} coins. You now have ${result.inventory} and ${result.coins} coins left.`
  }

  if (commandName === 'stats') {
    const stats = playerStore.getStats(user.id)
    if (!stats) return unregisteredMessage()
    const wallet = playerStore.getBalance(user.id)
    return [
      `Coins: ${stats.coins}`,
      ...ballLines(wallet?.inventory, config?.game?.balls),
      `Pokémon caught: ${stats.totalCaught}`,
      `Unique species: ${stats.uniqueSpecies}/151`,
      `Shiny Pokémon: ${stats.shinyCount}`,
    ].join('\n')
  }

  if (commandName === 'daily') {
    const player = playerStore.getBalance(user.id)
    if (!player) return unregisteredMessage()
    const result = playerStore.claimDaily({
      userId: user.id,
      reward: config?.game?.dailyRewardCoins ?? 100,
      cooldownMs: config?.game?.dailyCooldownMs ?? 24 * 3_600_000,
      eventId: `${interaction.id}:daily`,
    })
    if (result.duplicate) return 'That daily reward was already processed.'
    if (!result.claimed) {
      const totalMinutes = Math.ceil(result.waitMs / 60_000)
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60
      return `Daily reward already claimed. Come back in ${hours}h ${minutes}m.`
    }
    return `🎁 Daily reward: +${result.reward} coins. Balance: ${result.coins} coins.`
  }

  if (commandName === 'dex') {
    if (!playerStore.getBalance(user.id)) return unregisteredMessage()
    const rows = playerStore.getDex(user.id)
    if (rows.length === 0) return 'Your Pokédex is empty. Catch a Pokémon with /catch!'

    const bySpeciesId = new Map(rows.map((row) => [row.species_id, row]))
    const filterRaw = optionValue(interaction, 'filter')
    const filter = typeof filterRaw === 'string' ? filterRaw.trim().toLowerCase() : ''
    const requestedPage = Number(optionValue(interaction, 'page'))
    const wantsDetail =
      optionFlag(interaction, 'detail') ||
      filter !== '' ||
      (Number.isInteger(requestedPage) && requestedPage > 0)

    if (!wantsDetail) {
      const caught = POKEMON_SPECIES.filter((species) => bySpeciesId.has(species.id))
      const shinyCount = caught.filter((species) => bySpeciesId.get(species.id).shiny > 0).length
      const cells = POKEMON_SPECIES.map((species) => {
        const entry = bySpeciesId.get(species.id)
        const marker = entry ? (entry.shiny > 0 ? '✦' : '●') : '·'
        return `${String(species.id).padStart(3, '0')}${marker}`
      })
      const grid = []
      for (let index = 0; index < cells.length; index += 15) {
        grid.push(cells.slice(index, index + 15).join(' '))
      }
      const caughtLines = caught.slice(0, 40).map((species) => {
        const entry = bySpeciesId.get(species.id)
        const shiny = entry.shiny > 0 ? ' ✨' : ''
        return `#${String(species.id).padStart(3, '0')} ${pokemonDisplayName(species)} ×${entry.caught}${shiny}`
      })
      if (caught.length > 40) caughtLines.push(`…and ${caught.length - 40} more`)
      return [
        `📖 Pokédex: ${rows.length}/151 species · ✦ ${shinyCount} shiny`,
        '',
        '```',
        ...grid,
        '```',
        '',
        '● caught  ✦ shiny  · missing',
        '',
        `Caught: ${caughtLines.join(', ')}`,
        '',
        'Sprite pages: /dex detail · filters: /dex filter:shiny',
      ].join('\n')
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
    }
    if (speciesList.length === 0) return `No Pokédex entries match "${filterRaw}".`

    const totalPages = Math.max(1, Math.ceil(speciesList.length / POKEDEX_PAGE_SIZE))
    const page = Number.isInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, totalPages)
      : 1
    const visible = speciesList.slice((page - 1) * POKEDEX_PAGE_SIZE, page * POKEDEX_PAGE_SIZE)
    const assets = createPokedexAssets({ baseUrl: config?.pokedexAssetBaseUrl })

    const header = [`📖 Pokédex: ${rows.length}/151 species`, `Seite ${page}/${totalPages}`]
    if (filter) header.push(`Filter: ${filter}`)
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
    if (page < totalPages) {
      const suffix = filter ? ` filter:${filter}` : ''
      parts.push({ type: 'text', text: `\nWeiter: /dex page:${page + 1}${suffix}` })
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
    const animations = config?.game?.catchAnimations ?? DEFAULT_CATCH_ANIMATION_URLS
    const animationUrl =
      result?.status === 'caught' ? animations?.success
        : result?.status === 'miss' ? animations?.fail
          : null
    if (!animationUrl) return text

    const altText =
      result.status === 'caught'
        ? 'Successful Poké Ball capture animation'
        : 'Failed Poké Ball capture animation'
    return [
      { type: 'text', text },
      { type: 'file', url: animationUrl, fileType: 'image', altText },
    ]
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

  if (commandName === 'top') {
    const boards = { coins: 'Coins', dex: 'Pokédex', shinies: 'Shinies' }
    const requested = optionValue(interaction, 'board')
    const board = typeof requested === 'string' && requested in boards ? requested : 'coins'
    const rows = playerStore.getLeaderboard(board, 10)
    if (rows.length === 0) return 'No players yet – use /start to join!'
    const lines = rows.map((row, index) => `${index + 1}. ${row.username} – ${row.value}`)
    return [`🏆 Leaderboard – ${boards[board]}`, ...lines].join('\n')
  }

  if (commandName === 'whoami') {
    return `Your user ID is ${user.id}`
  }

  if (commandName === 'help') {
    return [
      '/start – register and get 200 coins + 10 Poké Balls',
      '/bal – coins and ball inventory',
      '/stats – collection statistics',
      '/shop – ball prices',
      '/buy <ball> [count] – buy Poké Balls',
      '/daily – claim your daily coin bonus',
      '/dex [filter] [page] [detail] – 151 overview, sprite pages, duplicates and shinies',
      '/catch [ball] – throw at the active spawn',
      '/top [coins|dex|shinies] – server leaderboard',
      '/whoami – your Harmony user ID',
    ].join('\n')
  }

  return 'This command is not available.'
}
