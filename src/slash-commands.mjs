// Player commands use Harmony interactions so their replies can be ephemeral.

export const PLAYER_SLASH_COMMANDS = Object.freeze([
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
])

function unregisteredMessage() {
  return 'You are not registered yet. Use /start to join the game.'
}

export function executePlayerSlashCommand(interaction, store) {
  const commandName = interaction?.data?.name
  const user = interaction?.user
  if (typeof user?.id !== 'string' || typeof user?.username !== 'string') {
    return 'I could not identify your Harmony account. Please try again.'
  }

  if (commandName === 'start') {
    const result = store.registerPlayer({ id: user.id, username: user.username })
    const balls = result.player.inventory.pokeball ?? 0
    if (!result.created) {
      return `You are already registered. Starting resources were not granted again. Balance: ${result.player.coins} coins; Poké Balls: ${balls}.`
    }
    return `Registered! Starting resources: ${result.player.coins} coins and ${balls} Poké Balls.`
  }

  if (commandName === 'bal') {
    const player = store.getBalance(user.id)
    if (!player) return unregisteredMessage()
    return `Coins: ${player.coins}\nPoké Balls: ${player.inventory.pokeball ?? 0}`
  }

  if (commandName === 'stats') {
    const stats = store.getStats(user.id)
    if (!stats) return unregisteredMessage()
    return [
      `Coins: ${stats.coins}`,
      `Poké Balls: ${stats.pokeballs}`,
      `Pokémon caught: ${stats.totalCaught}`,
      `Unique species: ${stats.uniqueSpecies}/151`,
      `Shiny Pokémon: ${stats.shinyCount}`,
    ].join('\n')
  }

  return 'This command is not available.'
}
