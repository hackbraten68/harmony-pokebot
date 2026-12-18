import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createApi } from './api.mjs'
import { loadCommands } from './commands.mjs'
import { loadConfig } from './config.mjs'
import { createGateway } from './gateway.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const config = loadConfig()
const api = createApi(config)
const commands = await loadCommands(path.join(here, 'commands'))

let botId = null

const gateway = createGateway({
  ...config,
  onReady: (ready) => {
    botId = ready.bot.id
    console.log(`Connected as ${ready.bot.username}`)
  },
  onEvent: async (t, d) => {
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

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    gateway.stop()
    process.exit(0)
  })
}
