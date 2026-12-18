import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createApi } from './api.mjs'
import { loadCommands } from './commands.mjs'
import { loadConfig } from './config.mjs'
import { createGateway } from './gateway.mjs'
import { openDatabase } from './db.mjs'
import { createPlayerStore } from './player-store.mjs'
import { executePlayerSlashCommand, PLAYER_SLASH_COMMANDS } from './slash-commands.mjs'
import { createShutdownHandler } from './shutdown.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const config = loadConfig()
const api = createApi(config)
const database = openDatabase(config.dbPath)
const playerStore = createPlayerStore(database, {
  startingCoins: config.game.startingCoins,
  startingItems: config.game.startingItems,
})
const commands = await loadCommands(path.join(here, 'commands'))

let botId = null

const gateway = createGateway({
  ...config,
  onReady: (ready) => {
    botId = ready.bot.id
    console.log(`Connected as ${ready.bot.username}`)
    api.registerCommands(PLAYER_SLASH_COMMANDS)
      .then(() => console.log('Registered /start, /bal, and /stats'))
      .catch((err) => console.error('Failed to register slash commands:', err.message))
  },
  onEvent: async (t, d) => {
    if (t === 'INTERACTION_CREATE') {
      if (!d?.id) {
        console.error('Received an interaction without an ID')
        return
      }

      try {
        await api.deferInteraction(d.id)
      } catch (err) {
        console.error(`Failed to acknowledge interaction ${d.id}:`, err.message)
        return
      }

      let content
      try {
        content = executePlayerSlashCommand(d, playerStore)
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
    if (!d.content?.startsWith(config.prefix)) return

    const [name, ...args] = d.content.slice(config.prefix.length).trim().split(/\s+/)
    const command = commands.get(name?.toLowerCase())
    if (!command) return

    try {
      await command.execute({ message: d, args, api, config, commands })
    } catch (err) {
      console.error(`Command "${name}" failed:`, err.message)
    }
  },
})

gateway.start()

const shutdown = createShutdownHandler({ api, gateway, database })
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    shutdown(signal)
    process.exitCode = 0
  })
}
