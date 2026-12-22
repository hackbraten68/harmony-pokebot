import { randomUUID } from 'node:crypto'

import { DEFAULT_EVENT_ANIMATION_URLS, RARITIES, resolveEventAnimation } from './config.mjs'
import { createFledPresentation, createSpawnPresentation } from './pokemon-catalog.mjs'
import { createFleeMessages } from './flee-messages.mjs'
import { POKEMON_SPECIES } from './pokemon.mjs'
import { applyRareBoost, chooseSpawnSpecies, rollShiny } from './spawn-selection.mjs'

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
  supportsCards = () => false,
  effects = null,
  encounters = null,
  hype = null,
  onFled = null,
  log = console,
} = {}) {
  if (!store || !api || typeof api.sendMessage !== 'function') {
    throw new TypeError('spawn store and Harmony API are required')
  }
  if (!config?.game || !Array.isArray(catalog)) {
    throw new TypeError('game config and a species catalog are required')
  }

  const game = config.game
  const effectCap = game.spawnEffectMaxMultiplier ?? 4
  const spawnChannels = config.spawnChannels ?? []
  let fleeMessages = null
  try {
    fleeMessages = createFleeMessages({
      random,
      safariChannelIds: config.safariChannelIds ?? [],
    })
  } catch (error) {
    // A broken line file must never break fleeing; the plain fallback stays.
    log.error(`Flee messages disabled: ${error.message}`)
  }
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
  if (
    !Number.isSafeInteger(gameZoneConfig.maxActiveSpawns) ||
    gameZoneConfig.maxActiveSpawns < 1 ||
    gameZoneConfig.maxActiveSpawns > 4
  ) {
    throw new TypeError('GAME_MAX_ACTIVE_SPAWNS must be between 1 and 4')
  }

  const timers = new Map()
  const hintTimers = new Map()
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
    let line = null
    if (fleeMessages && species) {
      try {
        line = fleeMessages.next({
          species,
          channelId: spawn.channel_id,
          shiny: Boolean(spawn.shiny),
        })
      } catch (error) {
        log.error(`Failed to build flee message for spawn ${spawn.id}:`, error.message)
      }
    }
    const presentation = createFledPresentation(species, { shiny: Boolean(spawn.shiny), line })
    if (!presentation) return
    // The result text replaces the artwork; the spawn is over.
    api
      .editMessage(spawn.message_id, presentation.content)
      .catch((error) => log.error(`Failed to update fled spawn ${spawn.id}:`, error.message))
  }

  function notifyFled(spawn) {
    if (typeof onFled !== 'function') return
    try {
      onFled(spawn)
    } catch (error) {
      log.error(`onFled failed for spawn ${spawn.id}:`, error.message)
    }
  }

  function persistExpiration(spawn) {
    if (!started) return
    const deadline = new Date(spawn.expires_at).getTime()
    try {
      if (asDate(now()).getTime() < deadline) {
        expireAt(spawn)
        return
      }
      if (store.expireSpawn(spawn.id)) {
        clearHintTimer(spawn.id)
        announceFlee(spawn)
        notifyFled(spawn)
      }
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

  function readActiveEffects() {
    if (!effects || typeof effects.listActiveEffects !== 'function') return []
    try {
      return effects.listActiveEffects(asDate(now()))
    } catch (error) {
      log.error('Failed to read spawn effects:', error.message)
      return []
    }
  }

  function effectState(active = readActiveEffects()) {
    let serverMultiplier = 1
    const perChannel = new Map()
    for (const effect of active) {
      const multiplier = Number(effect?.multiplier)
      if (!Number.isFinite(multiplier) || multiplier <= 1) continue
      if (effect.scope === 'server') {
        serverMultiplier *= multiplier
      } else if (typeof effect.channel_id === 'string') {
        perChannel.set(effect.channel_id, (perChannel.get(effect.channel_id) ?? 1) * multiplier)
      }
    }
    return { serverMultiplier, perChannel }
  }

  function multiplierForChannel(channelId, state) {
    return Math.min(effectCap, state.serverMultiplier * (state.perChannel.get(channelId) ?? 1))
  }

  function bestMultiplier(mode, state) {
    const channels = mode === 'gamezone' ? gameZoneChannels : [...state.perChannel.keys()]
    let best = Math.min(effectCap, state.serverMultiplier)
    for (const channelId of channels) {
      best = Math.max(best, multiplierForChannel(channelId, state))
    }
    return best
  }

  function hypeMultiplier() {
    if (typeof hype !== 'function') return 1
    try {
      const value = Number(hype())
      return Number.isFinite(value) && value > 1 ? value : 1
    } catch (error) {
      log.error('Failed to read hype multiplier:', error.message)
      return 1
    }
  }

  function effectiveDelay(mode, multiplier) {
    const min = mode === 'gamezone' ? gameZoneConfig.spawnMinMs : game.spawnMinMs
    const max = mode === 'gamezone' ? gameZoneConfig.spawnMaxMs : game.spawnMaxMs
    const base = min + sampleIndex(random, max - min + 1)
    if (multiplier <= 1) return base
    const floor = mode === 'gamezone'
      ? game.spawnEffectMinGameZoneMs ?? 0
      : game.spawnEffectMinAmbientMs ?? 0
    // The floor may never make a boosted spawn slower than the base interval.
    return Math.max(Math.min(base, floor), Math.round(base / multiplier))
  }

  function scheduleNextSpawn(mode) {
    if (!started) return
    if (mode === 'ambient' && !wantsAmbient) return
    if (mode === 'gamezone' && (!wantsGameZone || !gameZoneEnabled)) return
    if (spawnTimers.has(mode)) return
    const multiplier = bestMultiplier(mode, effectState()) * hypeMultiplier()
    armSpawnTimer(mode, effectiveDelay(mode, multiplier))
  }

  // Called after an item creates an effect: pull pending timers forward once.
  function refreshSpawnTimers() {
    if (!started) return
    const state = effectState()
    for (const mode of ['ambient', 'gamezone']) {
      if (!spawnTimers.has(mode)) continue
      const dueAt = timerDueAt.get(mode)
      if (dueAt === undefined) continue
      const multiplier = bestMultiplier(mode, state) * hypeMultiplier()
      if (multiplier <= 1) continue
      const remaining = Math.max(0, dueAt - asDate(now()).getTime())
      const delay = effectiveDelay(mode, multiplier)
      if (delay >= remaining) continue
      clearSpawnTimer(mode)
      armSpawnTimer(mode, delay)
    }
  }

  function spawnContent(presentation, species, spawn) {
    const shiny = Boolean(spawn.shiny)
    const artworkPart = presentation.artworkUrl
      ? {
          type: 'file',
          url: presentation.artworkUrl,
          fileType: 'image',
          altText: `${shiny ? 'Shiny artwork' : 'Artwork'} of ${species.name}`,
        }
      : null
    // A legendary boss spawn outranks the shiny sparkle when both apply.
    const event = spawn.rarity === 'legendary' ? 'legendary' : shiny ? 'shiny' : null
    const eventUrl = event
      ? resolveEventAnimation(config?.game?.eventAnimations ?? DEFAULT_EVENT_ANIMATION_URLS, event)
      : null
    const eventPart = eventUrl
      ? {
          type: 'file',
          url: eventUrl,
          fileType: 'image',
          altText: event === 'legendary' ? 'Legendary boss spawn animation' : 'Shiny spawn animation',
        }
      : null
    const extras = [artworkPart, eventPart].filter(Boolean)
    if (presentation.cardPart && supportsCards()) {
      return [presentation.cardPart, ...extras]
    }
    return extras.length > 0
      ? [{ type: 'text', text: presentation.content }, ...extras]
      : presentation.content
  }

  function clearHintTimer(spawnId) {
    const timer = hintTimers.get(spawnId)
    if (timer !== undefined) clearTimeoutFn(timer)
    hintTimers.delete(spawnId)
  }

  // One edit when a minute is left; Harmony has no live countdown.
  function armHintTimer(spawn, species) {
    clearHintTimer(spawn.id)
    if (!spawn.message_id || typeof api.editMessage !== 'function') return
    const remaining = new Date(spawn.expires_at).getTime() - asDate(now()).getTime()
    const delay = remaining - 60_000
    if (delay <= 0) return
    const timer = setTimeoutFn(() => {
      hintTimers.delete(spawn.id)
      if (!started) return
      try {
        if (!store.isSpawnActive(spawn.id)) return
      } catch (error) {
        log.error(`Failed to check spawn ${spawn.id} before the hint edit:`, error.message)
        return
      }
      const presentation = createSpawnPresentation(species, {
        shiny: Boolean(spawn.shiny),
        timeRemainingMinutes: 1,
      })
      if (!presentation) return
      api
        .editMessage(spawn.message_id, spawnContent(presentation, species, spawn))
        .catch((error) => log.error(`Failed to update spawn timer ${spawn.id}:`, error.message))
    }, delay)
    hintTimers.set(spawn.id, timer)
  }

  async function publishSpawn(channelId, spawn, species) {
    const presentation = createSpawnPresentation(species, {
      shiny: Boolean(spawn.shiny),
    })
    if (!presentation) throw new Error(`Could not create presentation for species ${species.id}`)

    const content = spawnContent(presentation, species, spawn)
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

  function chooseSelection(speciesId, channelId = null) {
    if (speciesId !== undefined && speciesId !== null) {
      const species = catalog.find((entry) => entry.id === speciesId)
      if (!species) throw new RangeError(`Unknown species ID ${speciesId}`)
      return { species, rarity: species.rarity }
    }

    const encounter = channelId && encounters?.getPending
      ? encounters.getPending(channelId)
      : null
    if (encounter?.kind === 'legendary') {
      const legendaries = catalog.filter((entry) => entry.rarity === 'legendary')
      if (legendaries.length === 0) throw new Error('No legendary species available')
      const species = legendaries[sampleIndex(random, legendaries.length)]
      return { species, rarity: species.rarity, encounter }
    }

    const rarityConfig = encounter?.kind === 'rare_boost'
      ? applyRareBoost(RARITIES, encounter.multiplier)
      : RARITIES
    return {
      ...chooseSpawnSpecies({
        species: catalog,
        recentSpeciesIds: store.getRecentSpeciesIds(game.antiRepeatHistory),
        random,
        rarityConfig,
      }),
      encounter,
    }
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
    const result = store.createSpawn(spawn, game.antiRepeatHistory, {
      roundRobinNext,
      maxActiveGameZoneSpawns: gameZoneConfig.maxActiveSpawns,
    })
    if (!result.created) return null
    if (selection.encounter && typeof encounters?.consume === 'function') {
      try {
        encounters.consume(channelId)
      } catch (error) {
        log.error(`Failed to consume encounter in ${channelId}:`, error.message)
      }
    }

    pendingAnnouncements.add(result.spawn.id)
    expireAt(result.spawn)
    try {
      await publishSpawn(channelId, result.spawn, selection.species)
      armHintTimer(result.spawn, selection.species)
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
      if (Date.parse(spawn.expires_at) <= currentTime.getTime()) {
        if (store.expireSpawn(spawn.id)) notifyFled(spawn)
      }
    }
  }

  async function createAmbientSpawn() {
    const currentTime = asDate(now())
    sweepOverdueSpawns()
    const cutoff = new Date(currentTime.getTime() - game.activeChannelWindowMs)
    const activeChannels = new Set(store.getActiveSpawns().map((spawn) => spawn.channel_id))
    let candidates = store
      .listEligibleChannels({ since: cutoff, allowedChannels: spawnChannels })
      .filter((channelId) => !isGameZoneChannel(channelId) && !activeChannels.has(channelId))

    // While an item effect runs, spawns are aimed at its channel(s). A berry
    // also attracts into a channel without recent chat, so it is not gated by
    // the activity window.
    const state = effectState()
    if (state.perChannel.size > 0) {
      let boosted = [...state.perChannel.keys()].filter(
        (channelId) => !isGameZoneChannel(channelId) && !activeChannels.has(channelId),
      )
      if (spawnChannels.length > 0) {
        boosted = boosted.filter((channelId) => spawnChannels.includes(channelId))
      }
      if (boosted.length > 0) candidates = boosted
    }
    if (candidates.length === 0) return null

    const channelId = candidates[sampleIndex(random, candidates.length)]
    return announceNewSpawn(channelId, chooseSelection(null, channelId), { mode: 'ambient' })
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

    const state = effectState()
    if (state.perChannel.size > 0) {
      const boosted = candidates.filter((channelId) => state.perChannel.has(channelId))
      if (boosted.length > 0) candidates = boosted
    }

    const { channelId, roundRobinNext } = chooseGameZoneChannel(candidates)
    return announceNewSpawn(channelId, chooseSelection(null, channelId), { mode: 'gamezone', roundRobinNext })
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
    return announceNewSpawn(id, chooseSelection(speciesId, id), { mode, roundRobinNext })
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
      for (const spawn of store.getActiveSpawns()) {
        if (Date.parse(spawn.expires_at) <= currentTime.getTime()) notifyFled(spawn)
      }
      store.expireOverdueSpawns(currentTime)
      store.expireUndeliveredSpawns()
      try {
        effects?.expireEffects?.(currentTime)
      } catch (error) {
        log.error('Failed to expire spawn effects:', error.message)
      }
      for (const spawn of store.getActiveSpawns()) {
        expireAt(spawn)
        const species = catalog.find((entry) => entry.id === spawn.species_id)
        if (species) armHintTimer(spawn, species)
      }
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
      for (const spawnId of hintTimers.keys()) clearHintTimer(spawnId)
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
    refreshSpawnTimers,
    isGameZoneEnabled: () => gameZoneEnabled,
    gameZoneChannels: () => [...gameZoneChannels],
  }
  return scheduler
}
