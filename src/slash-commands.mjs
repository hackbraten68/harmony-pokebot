// Slash commands use Harmony interactions. Player data replies are ephemeral;
// game actions such as /catch answer publicly.

import { formatCatchResult } from './catch-service.mjs'
import { getPokemonById } from './pokemon.mjs'
import { pokemonDisplayName } from './pokemon-catalog.mjs'

const BALL_CHOICES = Object.freeze([
  Object.freeze({ name: 'Poké Ball', value: 'pokeball' }),
  Object.freeze({ name: 'Great Ball', value: 'greatball' }),
  Object.freeze({ name: 'Ultra Ball', value: 'ultraball' }),
])

// Public animated sprite, used only to test whether Harmony animates GIFs in
// an ephemeral interaction answer.
export const TEST_ANIMATED_GIF_URL =
  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-v/black-white/animated/25.gif'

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
    name: 'dex',
    description: 'Show your Pokédex progress',
    options: Object.freeze([
      Object.freeze({
        type: 3,
        name: 'filter',
        description: 'Species name, number or "shiny"',
        required: false,
      }),
    ]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'spawn',
    description: 'Admin: spawn a Pokémon in this channel right now',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'whoami',
    description: 'Show your Harmony user ID',
    options: Object.freeze([]),
    required_permissions: Object.freeze([]),
  }),
  Object.freeze({
    name: 'testgif',
    description: 'Admin: test whether Harmony shows an animated GIF',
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
    return `Coins: ${player.coins}\nPoké Balls: ${player.inventory.pokeball ?? 0}`
  }

  if (commandName === 'stats') {
    const stats = playerStore.getStats(user.id)
    if (!stats) return unregisteredMessage()
    return [
      `Coins: ${stats.coins}`,
      `Poké Balls: ${stats.pokeballs}`,
      `Pokémon caught: ${stats.totalCaught}`,
      `Unique species: ${stats.uniqueSpecies}/151`,
      `Shiny Pokémon: ${stats.shinyCount}`,
    ].join('\n')
  }

  if (commandName === 'dex') {
    if (!playerStore.getBalance(user.id)) return unregisteredMessage()
    const rows = playerStore.getDex(user.id)
    if (rows.length === 0) return 'Your Pokédex is empty. Catch a Pokémon with /catch!'

    const filterRaw = optionValue(interaction, 'filter')
    const filter = typeof filterRaw === 'string' ? filterRaw.trim().toLowerCase() : ''
    const matches = rows.filter((row) => {
      if (!filter) return true
      if (filter === 'shiny') return row.shiny > 0
      const species = getPokemonById(row.species_id)
      return (
        String(row.species_id) === filter ||
        String(row.species_id).padStart(3, '0') === filter ||
        Boolean(species?.name.includes(filter))
      )
    })
    if (matches.length === 0) return `No Pokédex entries match "${filterRaw}".`

    const lines = matches.slice(0, 20).map((row) => {
      const species = getPokemonById(row.species_id)
      const name = species ? pokemonDisplayName(species) : 'Unknown'
      const shiny = row.shiny > 0 ? ' ✨' : ''
      return `#${String(row.species_id).padStart(3, '0')} ${name} ×${row.caught}${shiny}`
    })
    if (matches.length > 20) lines.push(`…and ${matches.length - 20} more`)
    return [`📖 Pokédex: ${rows.length}/151 species`, '', ...lines].join('\n')
  }

  if (commandName === 'catch') {
    if (!catchService) return 'Catching is not available right now.'
    const result = catchService.attemptCatch({
      userId: user.id,
      channelId: interaction.channel_id,
      ballInput: optionValue(interaction, 'ball'),
      eventId: interaction.id,
    })
    return formatCatchResult(result) ?? 'That throw was already processed.'
  }

  if (commandName === 'spawn') {
    if (!config?.adminUserIds?.has(user.id)) return 'Only configured admins can force a spawn.'
    if (!scheduler?.spawnNow) return 'The spawn scheduler is not available.'
    const spawn = scheduler.spawnNow(interaction.channel_id)
    if (!spawn) return 'A spawn is already active in this channel, or the announcement failed (see logs).'
    return 'Spawn created.'
  }

  if (commandName === 'whoami') {
    return `Your user ID is ${user.id}`
  }

  if (commandName === 'testgif') {
    if (!config?.adminUserIds?.has(user.id)) return 'Only configured admins can run this test.'
    return [
      { type: 'text', text: 'GIF test – animated Pikachu sprite:' },
      { type: 'file', url: TEST_ANIMATED_GIF_URL, fileType: 'image', altText: 'Animated Pikachu sprite' },
    ]
  }

  if (commandName === 'help') {
    return [
      '/start – register and get 200 coins + 10 Poké Balls',
      '/bal – coins and Poké Balls',
      '/stats – collection statistics',
      '/dex [filter] – Pokédex progress, duplicates and shinies',
      '/catch [ball] – throw at the active spawn',
      '/whoami – your Harmony user ID',
    ].join('\n')
  }

  return 'This command is not available.'
}
