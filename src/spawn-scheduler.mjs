import { randomUUID } from 'node:crypto'

import { createFledPresentation, createSpawnPresentation } from './pokemon-catalog.mjs'
import { POKEMON_SPECIES } from './pokemon.mjs'
import { chooseSpawnSpecies, rollShiny } from './spawn-selection.mjs'

let activeScheduler = null

function asDate(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) throw new TypeError('clock must return a valid date')
  return date
}

function sampleIndex(random, length) {
  const value = random()
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError('random value must be in [0, 1)')
  }
  return Math.floor(value * length)
}

function asChannelId(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

export function createSpawnScheduler({
  store,
  api,
  config,
  catalog = POKEMON_SPECIES,
  random = Math.random,
  now = () => new Date(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  log = console,
} = {}) {
  if (!store || !api || typeof api.sendMessage !== 'function') {
    throw new TypeError('spawn store and Harmony API are required')
  }
  if (!config?.game || !Array.isArray(catalog)) {
    throw new TypeError('game config and a species catalog are required')
  }

  const game = config.game
  const spawnChannels = config.spawnChannels ?? []
  const spawnMode = config.spawnMode ?? 'ambient'
  if (!['ambient', 'gamezone', 'both'].includes(spawnMode)) {
    throw new TypeError(`unsupported SPAWN_MODE: ${spawnMode}`)
  }
  const wantsAmbient = spawnMode === 'ambient' || spawnMode === 'both'
  const wantsGameZone = spawnMode === 'gamezone' || spawnMode === 'both'
  const gameZoneConfig = {
    serverId: config.gameZone?.serverId ?? config.serverId ?? null,
    categoryId: config.gameZone?.categoryId ?? null,
    channelIds: config.gameZone?.channelIds ?? [],
    rotation: config.gameZone?.rotation ?? 'round-robin',
    maxActiveSpawns: config.gameZone?.maxActiveSpawns ?? 1,
    requireActivity: config.gameZone?.requireActivity ?? false,
    spawnMinMs: config.gameZone?.spawnMinMs ?? game.gameZoneSpawnMinMs ?? game.spawnMinMs,
    spawnMaxMs: config.gameZone?.spawnMaxMs ?? game.gameZoneSpawnMaxMs ?? game.spawnMaxMs,
  }
  if (!['round-robin', 'random'].includes(gameZoneConfig.rotation)) {
    throw new TypeError(`unsupported GAME_ROTATION: ${gameZoneConfig.rotation}`)
  }
  if (gameZoneConfig.maxActiveSpawns !== 1) {
    throw new TypeError('GAME_MAX_ACTIVE_SPAWNS must be 1 in the current schema')
  }

  const timers = new Map()
  const pendingAnnouncements = new Set()
  const spawnTimers = new Map()
  const timerDueAt = new Map()
  let quickSpawnArmed = false
  let gameZoneChannels = []
  let gameZoneEnabled = false
  let started = false

  function clearSpawnTimer(mode) {
    const timer = spawnTimers.get(mode)
    if (timer !== null && timer !== undefined) clearTimeoutFn(timer)
    spawnTimers.delete(mode)
    timerDueAt.delete(mode)
  }

  function clearAllSpawnTimers() {
    for (const mode of [...spawnTimers.keys()]) clearSpawnTimer(mode)
  }

  function clearExpiryTimer(spawnId) {
    const timer = timers.get(spawnId)
    if (timer !== undefined) clearTimeoutFn(timer)
    timers.delete(spawnId)
  }

  function retryExpiration(spawn) {
    const timer = setTimeoutFn(() => {
      timers.delete(spawn.id)
      persistExpiration(spawn)
    }, 1_000)
    timers.set(spawn.id, timer)
  }

  function announceFlee(spawn) {
    if (!spawn.message_id || typeof api.editMessage !== 'function') return
    const species = catalog.find((entry) => entry.id === spawn.species_id) ?? null
    const presentation = createFledPresentation(species, { shiny: Boolean(spawn.shiny) })
    if (!presentation) return
    // The result text replaces the artwork; the spawn is over.
    api
      .editMessage(spawn.message_id, presentation.content)
      .catch((error) => log.error(`Failed to update fled spawn ${spawn.id}:`, error.message))
  }

  function persistExpiration(spawn) {
    if (!started) return
    const deadline = new Date(spawn.expires_at).getTime()
    try {
      if (asDate(now()).getTime() < deadline) {
        expireAt(spawn)
        return
      }
      if (store.expireSpawn(spawn.id)) announceFlee(spawn)
    } catch (error) {
      log.error(`Failed to expire spawn ${spawn.id}:`, error.message)
      if (started) retryExpiration(spawn)
    }
  }

  function expireAt(spawn) {
    if (!started) return
    clearExpiryTimer(spawn.id)
    const deadline = new Date(spawn.expires_at).getTime()
    const remaining = Math.max(0, deadline - asDate(now()).getTime())
    const timer = setTimeoutFn(() => {
      timers.delete(spawn.id)
      persistExpiration(spawn)
    }, remaining)
    timers.set(spawn.id, timer)
  }

  function isGameZoneChannel(channelId) {
    return gameZoneChannels.includes(channelId)
  }

  async function onSpawnTick(mode) {
    clearSpawnTimer(mode)
    if (mode === 'ambient') quickSpawnArmed = false
    try {
      if (mode === 'gamezone') await createGameZoneSpawn()
      else await createAmbientSpawn()
    } catch (error) {
      log.error(`${mode} spawn attempt failed:`, error.message)
    } finally {
      scheduleNextSpawn(mode)
    }
  }

  function armSpawnTimer(mode, delay) {
    timerDueAt.set(mode, asDate(now()).getTime() + delay)
    spawnTimers.set(mode, setTimeoutFn(() => onSpawnTick(mode), delay))
  }

  function scheduleNextSpawn(mode) {
    if (!started) return
    if (mode === 'ambient' && !wantsAmbient) return
    if (mode === 'gamezone' && (!wantsGameZone || !gameZoneEnabled)) return
    if (spawnTimers.has(mode)) return
    const min = mode === 'gamezone' ? gameZoneConfig.spawnMinMs : game.spawnMinMs
    const max = mode === 'gamezone' ? gameZoneConfig.spawnMaxMs : game.spawnMaxMs
    const range = max - min + 1
    armSpawnTimer(mode, min + sampleIndex(random, range))
  }

  async function publishSpawn(channelId, spawn, species) {
    const presentation = createSpawnPresentation(species, {
      shiny: Boolean(spawn.shiny),
    })
    if (!presentation) throw new Error(`Could not create presentation for species ${species.id}`)

    const content = presentation.artworkUrl
      ? [
          { type: 'text', text: presentation.content },
          {
            type: 'file',
            url: presentation.artworkUrl,
            fileType: 'image',
            altText: `Artwork of ${species.name}`,
          },
        ]
      : presentation.content
    const message = await api.sendMessage(channelId, content)
    if (typeof message?.id !== 'string' || message.id.length === 0) {
      throw new Error('Harmony did not return a message ID for the spawn announcement')
    }
    if (!store.setMessageId(spawn.id, message.id)) {
      throw new Error(`Spawn ${spawn.id} stopped being active before its message was recorded`)
    }
    // The expiry timer holds this same object; keep it in sync.
    spawn.message_id = message.id
  }

  function chooseSelection(speciesId) {
    if (speciesId !== undefined && speciesId !== null) {
      const species = catalog.find((entry) => entry.id === speciesId)
      if (!species) throw new RangeError(`Unknown species ID ${speciesId}`)
      return { species, rarity: species.rarity }
    }
    return chooseSpawnSpecies({
      species: catalog,
      recentSpeciesIds: store.getRecentSpeciesIds(game.antiRepeatHistory),
      random,
    })
  }

  async function announceNewSpawn(channelId, selection, { mode = 'ambient', roundRobinNext = null } = {}) {
    const shiny = rollShiny(random, game.shinyOdds)
    const spawnedAt = asDate(now())
    const spawn = {
      id: randomUUID(),
      channelId,
      mode,
      speciesId: selection.species.id,
      rarity: selection.rarity,
      shiny,
      spawnedAt,
      expiresAt: new Date(spawnedAt.getTime() + game.spawnWindowMs),
    }
    const result = store.createSpawn(spawn, game.antiRepeatHistory, { roundRobinNext })
    if (!result.created) return null

    pendingAnnouncements.add(result.spawn.id)
    expireAt(result.spawn)
    try {
      await publishSpawn(channelId, result.spawn, selection.species)
      return result.spawn
    } catch (error) {
      clearExpiryTimer(result.spawn.id)
      try {
        store.expireSpawn(result.spawn.id)
      } catch (cleanupError) {
        log.error(`Failed to clean up unpublished spawn ${result.spawn.id}:`, cleanupError.message)
      }
      log.error(`Failed to announce spawn ${result.spawn.id}:`, error.message)
      return null
    } finally {
      pendingAnnouncements.delete(result.spawn.id)
    }
  }

  // Safety net for leftovers without a live expiry timer. Spawns with a timer
  // expire there, so their flee notice is not skipped by this sweep.
  function sweepOverdueSpawns() {
    const currentTime = asDate(now())
    for (const spawn of store.getActiveSpawns()) {
      if (timers.has(spawn.id)) continue
      if (Date.parse(spawn.expires_at) <= currentTime.getTime()) store.expireSpawn(spawn.id)
    }
  }

  async function createAmbientSpawn() {
    const currentTime = asDate(now())
    sweepOverdueSpawns()
    const cutoff = new Date(currentTime.getTime() - game.activeChannelWindowMs)
    const activeChannels = new Set(store.getActiveSpawns().map((spawn) => spawn.channel_id))
    const candidates = store
      .listEligibleChannels({ since: cutoff, allowedChannels: spawnChannels })
      .filter((channelId) => !isGameZoneChannel(channelId) && !activeChannels.has(channelId))
    if (candidates.length === 0) return null

    const channelId = candidates[sampleIndex(random, candidates.length)]
    return announceNewSpawn(channelId, chooseSelection(), { mode: 'ambient' })
  }

  function chooseGameZoneChannel(candidates) {
    if (gameZoneConfig.rotation === 'random') {
      const index = sampleIndex(random, candidates.length)
      return { channelId: candidates[index], roundRobinNext: candidates[(index + 1) % candidates.length] }
    }
    const cursor = typeof store.getGameZoneCursor === 'function' ? store.getGameZoneCursor() : null
    const cursorIndex = candidates.indexOf(cursor)
    const index = cursorIndex >= 0 ? cursorIndex : 0
    return { channelId: candidates[index], roundRobinNext: candidates[(index + 1) % candidates.length] }
  }

  async function createGameZoneSpawn() {
    if (!gameZoneEnabled || gameZoneChannels.length === 0) return null
    sweepOverdueSpawns()
    const activeChannels = new Set(store.getActiveSpawns().map((spawn) => spawn.channel_id))
    let candidates = gameZoneChannels.filter((channelId) => !activeChannels.has(channelId))
    if (gameZoneConfig.requireActivity) {
      const cutoff = new Date(asDate(now()).getTime() - game.activeChannelWindowMs)
      const eligible = new Set(
        store.listEligibleChannels({ since: cutoff, allowedChannels: gameZoneChannels }),
      )
      candidates = candidates.filter((channelId) => eligible.has(channelId))
    }
    if (candidates.length === 0) return null

    const { channelId, roundRobinNext } = chooseGameZoneChannel(candidates)
    return announceNewSpawn(channelId, chooseSelection(), { mode: 'gamezone', roundRobinNext })
  }

  async function resolveGameZoneChannels() {
    if (!Array.isArray(gameZoneConfig.channelIds)) {
      throw new TypeError('game zone channelIds must be an array')
    }

    // Explicit channel IDs win: no category lookup happens when they are set.
    const explicit = []
    for (const rawId of gameZoneConfig.channelIds) {
      const id = asChannelId(rawId, 'game zone channel ID')
      if (!explicit.includes(id)) explicit.push(id)
    }
    if (explicit.length > 0) return explicit

    const categoryId = gameZoneConfig.categoryId
    if (!categoryId) throw new Error('Game zone needs GAME_CHANNEL_IDS or GAME_CATEGORY_ID')
    if (!gameZoneConfig.serverId) {
      throw new Error('GAME_CATEGORY_ID requires HARMONY_SERVER_ID')
    }
    if (typeof api.listCategories !== 'function' || typeof api.listChannels !== 'function') {
      throw new Error('Harmony category/channel REST helpers are unavailable')
    }
    const categories = await api.listCategories(gameZoneConfig.serverId)
    if (!Array.isArray(categories) || !categories.some((category) => category?.id === categoryId)) {
      throw new Error(`Game category ${categoryId} was not found`)
    }
    const channels = await api.listChannels(gameZoneConfig.serverId)
    if (!Array.isArray(channels)) throw new Error('Harmony returned no channel list')
    const resolved = []
    for (const channel of channels) {
      if (Number(channel?.type) !== 0) continue
      if ((channel.category_id ?? channel.parent_id) !== categoryId) continue
      const id = asChannelId(channel.id, 'game zone channel ID')
      if (!resolved.includes(id)) resolved.push(id)
    }
    if (resolved.length === 0) throw new Error(`Game category ${categoryId} has no eligible text channels`)
    return resolved
  }

  // Admin/testing entry point: spawn in a specific channel without waiting.
  // The one-active-spawn-per-channel and game-zone cap rules still apply.
  async function spawnNow(channelId, speciesId = null) {
    const id = asChannelId(channelId, 'channel ID')
    sweepOverdueSpawns()
    const mode = isGameZoneChannel(id) ? 'gamezone' : 'ambient'
    const index = gameZoneChannels.indexOf(id)
    const roundRobinNext = mode === 'gamezone' && index >= 0
      ? gameZoneChannels[(index + 1) % gameZoneChannels.length]
      : null
    return announceNewSpawn(id, chooseSelection(speciesId), { mode, roundRobinNext })
  }

  async function start() {
    if (started) return false
    if (activeScheduler && activeScheduler !== scheduler) {
      log.warn('Spawn scheduler is already running in this process')
      return false
    }
    started = true
    activeScheduler = scheduler
    try {
      const currentTime = asDate(now())
      store.expireOverdueSpawns(currentTime)
      store.expireUndeliveredSpawns()
      for (const spawn of store.getActiveSpawns()) expireAt(spawn)
      if (wantsAmbient) scheduleNextSpawn('ambient')
      if (wantsGameZone) {
        const configured = gameZoneConfig.channelIds.length > 0 || Boolean(gameZoneConfig.categoryId)
        if (!configured) {
          log.warn('Game zone is enabled but GAME_CHANNEL_IDS and GAME_CATEGORY_ID are unset; skipping')
        } else {
          try {
            gameZoneChannels = await resolveGameZoneChannels()
            gameZoneEnabled = true
            scheduleNextSpawn('gamezone')
          } catch (error) {
            gameZoneEnabled = false
            gameZoneChannels = []
            log.error(`Game zone disabled: ${error.message}`)
          }
        }
      }
      return true
    } catch (error) {
      stop()
      throw error
    }
  }

  function stop() {
    if (started) {
      started = false
      clearAllSpawnTimers()
      for (const spawnId of timers.keys()) clearExpiryTimer(spawnId)
      for (const spawnId of pendingAnnouncements) {
        try {
          store.expireSpawn(spawnId)
        } catch (error) {
          log.error(`Failed to expire pending spawn ${spawnId}:`, error.message)
        }
      }
      pendingAnnouncements.clear()
      gameZoneEnabled = false
      if (activeScheduler === scheduler) activeScheduler = null
    }
  }

  function noteActivity(channelId, at = asDate(now())) {
    if (!wantsAmbient) return
    const id = asChannelId(channelId, 'channel ID')
    if (isGameZoneChannel(id)) return
    const currentTime = asDate(now())
    const cutoff = new Date(currentTime.getTime() - game.activeChannelWindowMs)
    const hadRecentActivity = store
      .listEligibleChannels({ since: cutoff, allowedChannels: spawnChannels })
      .some((candidate) => !isGameZoneChannel(candidate))

    store.recordActivity(id, at)

    // A quiet server wakes up: bring the next attempt forward once, without
    // ever adding a second timer or replaying missed attempts.
    if (!started || quickSpawnArmed || hadRecentActivity || !game.quickSpawnMaxMs) return
    quickSpawnArmed = true
    const range = game.quickSpawnMaxMs - game.quickSpawnMinMs + 1
    const quickDelay = game.quickSpawnMinMs + sampleIndex(random, range)
    const dueAt = currentTime.getTime() + quickDelay
    const ambientDueAt = timerDueAt.get('ambient')
    if (!wantsAmbient || (ambientDueAt !== undefined && ambientDueAt <= dueAt)) return
    clearSpawnTimer('ambient')
    armSpawnTimer('ambient', quickDelay)
  }

  const scheduler = {
    start,
    stop,
    noteActivity,
    spawnNow,
    isGameZoneEnabled: () => gameZoneEnabled,
    gameZoneChannels: () => [...gameZoneChannels],
  }
  return scheduler
}
