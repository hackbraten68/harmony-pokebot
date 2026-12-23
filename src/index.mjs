import { createApi } from './api.mjs'
import { loadConfig } from './config.mjs'
import { createGateway } from './gateway.mjs'
import { openDatabase } from './db.mjs'
import { createPlayerStore } from './player-store.mjs'
import { createQuestService } from './quest-service.mjs'
import { createExchangeService } from './exchange-service.mjs'
import { createCraftingService } from './crafting-service.mjs'
import { executeSlashCommand, isPublicSlashCommand, SLASH_COMMANDS } from './slash-commands.mjs'
import { createShutdownHandler } from './shutdown.mjs'
import { createSpawnStore } from './spawn-store.mjs'
import { createSpawnScheduler } from './spawn-scheduler.mjs'
import { createCatchService } from './catch-service.mjs'
import { qualifiesForChatCoins, shouldTrackChannelActivity } from './channel-activity.mjs'
import { createCaughtCard, createCaughtPresentation } from './pokemon-catalog.mjs'
import { createEmojiCatalog } from './emoji-catalog.mjs'
import { createPokedexAssets } from './pokedex-assets.mjs'
import { supportsCards } from './cards.mjs'
import { createEffectStore } from './effect-store.mjs'
import { createEncounterStore } from './encounter-store.mjs'
import { createItemService } from './item-service.mjs'
import { grantItemsOnce } from './grants.mjs'
import { createHypeCard, createHypeTracker } from './hype.mjs'
import { createLureAnnouncer } from './lure-announcer.mjs'
import { createAnnouncementService } from './announcements.mjs'
import { createCatchDigest } from './digest.mjs'
import { createTradeService } from './trade-service.mjs'
import { createTradeAnnouncer } from './trade-announcer.mjs'
import { createEventBroadcaster, loadEvents } from './events.mjs'
import { createRetention } from './retention.mjs'

const config = loadConfig()
const api = createApi(config)
const database = openDatabase(config.dbPath)
const playerStore = createPlayerStore(database, {
  startingCoins: config.game.startingCoins,
  startingItems: config.game.startingItems,
})
const spawnStore = createSpawnStore(database)
const effectStore = createEffectStore(database)
const encounterStore = createEncounterStore(database)
const emojiCatalog = createEmojiCatalog({ api, names: config.emojiNames, log: console })
const pokedexAssets = createPokedexAssets({
  baseUrl: config.pokedexAssetBaseUrl,
  shinyBaseUrl: config.pokedexShinyAssetBaseUrl,
})
const questService = createQuestService({ database, playerStore })
const exchangeService = createExchangeService({ database, playerStore })
const craftingService = createCraftingService({ database, playerStore })
const starterGrant = grantItemsOnce({
  database,
  playerStore,
  key: 'starter_berries_granted_v1',
  items: config.game.starterBerries,
})
if (starterGrant.granted) {
  console.log(`Granted starter berries to ${starterGrant.players} existing player(s)`)
}

const hypeTracker = createHypeTracker({
  windowMs: config.hype.windowMs,
  maxMultiplier: config.hype.maxMultiplier,
})
let announcedHypeMultiplier = 1

let capabilities = new Set()
let tradeService = null
const tradeAnnouncer = createTradeAnnouncer({
  api,
  database,
  config,
  supportsCards: () => supportsCards(capabilities),
  tradeService: {
    setTradeMessageId: (...args) => tradeService?.setTradeMessageId(...args),
  },
})
tradeService = createTradeService({
  database,
  config,
  onTradeEvent: (event) => tradeAnnouncer.handleEvent(event),
})
const lureAnnouncer = createLureAnnouncer({
  api,
  channelIds: config.lureAnnouncementChannelIds,
  supportsCards: () => supportsCards(capabilities),
})
const spawnScheduler = createSpawnScheduler({
  store: spawnStore,
  api,
  config,
  effects: effectStore,
  encounters: encounterStore,
  hype: () => (config.hype.enabled ? hypeTracker.multiplier() : 1),
  onFled: (spawn) =>
    playerStore.resetStreaksForSpawn(spawn.id, { maxThrows: config.game.maxThrowsPerSpawn }),
  supportsCards: () => supportsCards(capabilities),
})
const itemService = createItemService({ database, playerStore, effectStore, encounterStore })
const announcementService = createAnnouncementService({ api, database, config })
const catchDigest = createCatchDigest({
  api,
  database,
  config,
  supportsCards: () => supportsCards(capabilities),
})
let seasonEvents = []
try {
  seasonEvents = await loadEvents()
} catch (error) {
  console.error('Failed to load events.json:', error.message)
}
const eventBroadcaster = createEventBroadcaster({
  database,
  events: seasonEvents,
  announce: ({ title, body }) =>
    announcementService.send({
      channel: 'chat',
      title,
      body,
      eyebrow: 'Season event',
      footer: 'Kanto Adventure',
      purpose: 'season-event',
      cards: supportsCards(capabilities),
      keep: false,
    }),
})
const retention = createRetention({ database, api, config: config.retention })
const catchService = createCatchService({
  database,
  config,
  playerStore,
  // Update the original spawn message once the catch is committed. The
  // artwork is dropped: the result text is enough. The ball's custom emoji
  // is optional; a missing image must never hold up the catch announcement.
  onCaught: ({
    messageId,
    username,
    displayName,
    ball,
    species,
    shiny,
    reward,
    firstCatch,
    dexCount,
    milestones,
    catchStreak,
    streakBonus,
    streakItems,
    drop,
  }) => {
    if (!messageId) return
    emojiCatalog
      .load()
      .then(() => {
        const spritePart = pokedexAssets.spritePart(species, { shiny })
        if (supportsCards(capabilities)) {
          const caughtCard = createCaughtCard(species, {
            shiny,
            username: displayName ?? username,
            ballName: ball.name,
            reward,
            firstCatch,
            dexCount,
            milestones,
            catchStreak,
            streakBonus,
            streakItems,
            drop,
          })
          if (caughtCard) return api.editMessage(messageId, [caughtCard, ...(spritePart ? [spritePart] : [])])
        }
        const presentation = createCaughtPresentation(species, {
          shiny,
          username: displayName ?? username,
          ballName: ball.name,
          emojiPart: emojiCatalog.part(ball.id),
          spritePart,
          drop,
        })
        if (!presentation) return
        return api.editMessage(messageId, presentation.contentParts ?? presentation.content)
      })
      .catch((err) => console.error('Failed to update the caught spawn message:', err.message))
  },
})

let botId = null

const gateway = createGateway({
  ...config,
  onReady: (ready) => {
    botId = ready.bot.id
    capabilities = new Set(Array.isArray(ready.capabilities) ? ready.capabilities : [])
    console.log(`Connected as ${ready.bot.username}`)
    catchDigest.start()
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
        content = await executeSlashCommand(d, {
          playerStore,
          catchService,
          scheduler: spawnScheduler,
          config,
          capabilities,
          itemService,
          lureAnnouncer,
          questService,
          exchangeService,
          craftingService,
          tradeService,
          announcementService,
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
    if (qualifiesForChatCoins(d, { botId, minLength: config.game.chatCoinMinLength })) {
      if (config.hype.enabled) {
        const hype = hypeTracker.note(d.author.id)
        if (hype.multiplier !== announcedHypeMultiplier) {
          const increased = hype.multiplier > announcedHypeMultiplier
          announcedHypeMultiplier = hype.multiplier
          if (increased) {
            spawnScheduler.refreshSpawnTimers()
            if (config.hype.announcementChannelId) {
              const content = supportsCards(capabilities)
                ? [createHypeCard(hype)]
                : `🔥 Hype level up! ${hype.activeUsers} trainers active · spawns ${hype.multiplier}× faster`
              api
                .sendMessage(config.hype.announcementChannelId, content)
                .then((message) => {
                  if (typeof message?.id !== 'string') return
                  database.raw
                    .prepare(`INSERT INTO bot_messages (id, channel_id, purpose, sent_at)
                      VALUES (?, ?, 'hype', ?) ON CONFLICT(id) DO NOTHING`)
                    .run(message.id, config.hype.announcementChannelId, new Date().toISOString())
                })
                .catch((err) => console.error('Failed to announce hype:', err.message))
            }
          }
        }
      }
      try {
        playerStore.awardChatCoins({
          userId: d.author.id,
          eventId: `chat:${d.id}`,
          reward: config.game.chatCoinReward,
          cooldownMs: config.game.chatCoinCooldownMs,
          dailyCap: config.game.chatCoinDailyCap,
        })
      } catch (err) {
        console.error('Failed to award chat coins:', err.message)
      }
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

function runRetention() {
  retention
    .runOnce()
    .then((result) => {
      if (result.messages || result.spawns || result.transactions) {
        console.log(
          `Retention: ${result.messages} messages, ${result.spawns} spawns, ${result.transactions} transactions removed`,
        )
      }
    })
    .catch((error) => console.error('Retention failed:', error.message))
}

function runEvents() {
  eventBroadcaster
    .runOnce()
    .then((posted) => {
      if (posted.length > 0) {
        console.log(`Season events: ${posted.map((entry) => `${entry.id}:${entry.phase}`).join(', ')}`)
      }
    })
    .catch((error) => console.error('Season event broadcast failed:', error.message))
}

try {
  await spawnScheduler.start()
  gateway.start()
  runRetention()
  runEvents()
  const retentionTimer = setInterval(runRetention, config.retention.intervalMs)
  retentionTimer.unref?.()
  const eventTimer = setInterval(runEvents, 60_000)
  eventTimer.unref?.()
} catch (error) {
  console.error('Bot startup failed:', error.message)
  shutdown('startup-failure')
  process.exitCode = 1
}
