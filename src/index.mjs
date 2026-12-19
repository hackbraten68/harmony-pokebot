import { createApi } from './api.mjs'
import { loadConfig } from './config.mjs'
import { createGateway } from './gateway.mjs'
import { openDatabase } from './db.mjs'
import { createPlayerStore } from './player-store.mjs'
import { executeSlashCommand, isPublicSlashCommand, SLASH_COMMANDS } from './slash-commands.mjs'
import { createShutdownHandler } from './shutdown.mjs'
import { createSpawnStore } from './spawn-store.mjs'
import { createSpawnScheduler } from './spawn-scheduler.mjs'
import { createCatchService } from './catch-service.mjs'
import { shouldTrackChannelActivity } from './channel-activity.mjs'
import { createCaughtPresentation } from './pokemon-catalog.mjs'

const config = loadConfig()
const api = createApi(config)
const database = openDatabase(config.dbPath)
const playerStore = createPlayerStore(database, {
  startingCoins: config.game.startingCoins,
  startingItems: config.game.startingItems,
})
const spawnStore = createSpawnStore(database)
const spawnScheduler = createSpawnScheduler({ store: spawnStore, api, config })
const catchService = createCatchService({
  database,
  config,
  playerStore,
  // Update the original spawn message once the catch is committed.
  onCaught: ({ messageId, username, ball, species, shiny }) => {
    if (!messageId) return
    const presentation = createCaughtPresentation(species, { shiny, username, ballName: ball.name })
    if (!presentation) return
    const content = presentation.artworkUrl
      ? [
          { type: 'text', text: presentation.content },
          { type: 'file', url: presentation.artworkUrl, fileType: 'image', altText: `Artwork of ${species.name}` },
        ]
      : presentation.content
    api
      .editMessage(messageId, content)
      .catch((err) => console.error('Failed to update the caught spawn message:', err.message))
  },
})

let botId = null

const gateway = createGateway({
  ...config,
  onReady: (ready) => {
    botId = ready.bot.id
    console.log(`Connected as ${ready.bot.username}`)
    api.registerCommands(SLASH_COMMANDS)
      .then(() => console.log(`Registered slash commands: ${SLASH_COMMANDS.map((c) => `/${c.name}`).join(' ')}`))
      .catch((err) => console.error('Failed to register slash commands:', err.message))
  },
  onEvent: async (t, d) => {
    if (t === 'INTERACTION_CREATE') {
      if (!d?.id) {
        console.error('Received an interaction without an ID')
        return
      }

      try {
        await api.deferInteraction(d.id, { ephemeral: !isPublicSlashCommand(d.data?.name) })
      } catch (err) {
        console.error(`Failed to acknowledge interaction ${d.id}:`, err.message)
        return
      }

      let content
      try {
        content = executeSlashCommand(d, {
          playerStore,
          catchService,
          scheduler: spawnScheduler,
          config,
        })
      } catch (err) {
        console.error(`Slash command "${d.data?.name ?? 'unknown'}" failed:`, err.message)
        content = 'The game could not process your request. Please try again.'
      }

      try {
        await api.editInteractionResponse(d.id, content)
      } catch (err) {
        console.error(`Failed to complete interaction ${d.id}:`, err.message)
      }
      return
    }

    if (t !== 'MESSAGE_CREATE') return
    // Events can arrive before READY, and bots receive their own messages.
    if (!botId || !d.author || d.author.id === botId) return
    // Messages only feed spawn activity now; all commands are slash commands.
    if (shouldTrackChannelActivity(d, { botId, spawnChannels: config.spawnChannels })) {
      spawnScheduler.noteActivity(d.channel_id)
    }
  },
})

const shutdown = createShutdownHandler({ api, scheduler: spawnScheduler, gateway, database })
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    shutdown(signal)
    process.exitCode = 0
  })
}

try {
  spawnScheduler.start()
  gateway.start()
} catch (error) {
  console.error('Bot startup failed:', error.message)
  shutdown('startup-failure')
  process.exitCode = 1
}
