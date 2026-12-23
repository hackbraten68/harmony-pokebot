// User-to-user Pokémon escrow trading. All ownership transfers, fee debits,
// Pokédex registrations, milestone checks, lock releases and immutable Pokémon
// trade history inserts execute in a single SQLite IMMEDIATE transaction.

import { randomInt } from 'node:crypto'

import { DEFAULT_MILESTONES, DEFAULT_TRADE_FEES, RARITIES } from './config.mjs'
import { claimDexMilestones } from './dex-milestones.mjs'
import { pokemonDisplayName } from './pokemon-catalog.mjs'
import { getPokemonById, POKEMON_SPECIES } from './pokemon.mjs'

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const DAY_MS = 86_400_000

function assertText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  return value.trim()
}

function toDate(value, label = 'timestamp') {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) throw new TypeError(`${label} must be a valid timestamp`)
  return date
}

export function instanceShortId(instanceId, length = 4) {
  const compact = String(instanceId ?? '')
    .replace(/[^0-9a-z]/gi, '')
    .toUpperCase()
  return compact.slice(0, Math.max(4, length)) || '????'
}

function normalizeCode(code) {
  if (typeof code !== 'string') return ''
  return code.trim().replace(/^#/, '').toUpperCase()
}

function utcDayBounds(date) {
  const startMs = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  return {
    day: new Date(startMs).toISOString().slice(0, 10),
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(startMs + DAY_MS).toISOString(),
  }
}

function resolveSpeciesQuery(rawQuery) {
  const cleaned = rawQuery.trim().toLowerCase()
  if (!cleaned) return null
  const dexMatch = /^#?(\d{1,3})$/.exec(cleaned)
  if (dexMatch) {
    const id = Number(dexMatch[1])
    return id >= 1 && id <= 151 ? getPokemonById(id) : null
  }
  return (
    POKEMON_SPECIES.find(
      (entry) =>
        entry.name === cleaned ||
        pokemonDisplayName(entry).toLowerCase() === cleaned ||
        entry.name.replace(/[^a-z0-9]/g, '') === cleaned.replace(/[^a-z0-9]/g, ''),
    ) ?? null
  )
}

export function parsePokemonInput(rawInput) {
  if (typeof rawInput !== 'string' || rawInput.trim() === '') {
    return { kind: 'empty' }
  }
  let text = rawInput.trim()
  let wantsShiny = false
  if (/^(?:shiny|✨)\s+/i.test(text)) {
    wantsShiny = true
    text = text.replace(/^(?:shiny|✨)\s+/i, '').trim()
  } else if (/^✨/.test(text)) {
    wantsShiny = true
    text = text.replace(/^✨\s*/, '').trim()
  }
  if (!text) return { kind: 'empty' }

  // 1..151 (with optional leading # or zero-padding up to 3 digits) is a Dex number.
  const dexMatch = /^#?(\d{1,3})$/.exec(text)
  if (dexMatch) {
    const id = Number(dexMatch[1])
    if (id >= 1 && id <= 151) {
      return { kind: 'species', species: getPokemonById(id), wantsShiny }
    }
  }

  // UUID or 4+ hex/alphanumeric instance tag (#A82F, a82f19c0-...).
  // None of the 151 Gen 1 Pokémon names are pure hex strings.
  const hasHash = text.startsWith('#')
  const stripped = text.replace(/^#/, '')
  const isUuid = /^[0-9a-f]{8}-[0-9a-f-]{4,}$/i.test(stripped)
  const isHexTag = /^[0-9a-f]{4,32}$/i.test(stripped)
  if (isUuid || isHexTag || (hasHash && /^[0-9a-z_-]{2,}$/i.test(stripped))) {
    return { kind: 'instance', prefix: stripped.toLowerCase(), explicitShiny: wantsShiny }
  }

  const species = resolveSpeciesQuery(text)
  if (species) return { kind: 'species', species, wantsShiny }
  return { kind: 'unknown', query: text }
}

export function resolveTradingSettings(config = {}) {
  const trading = config?.game?.trading ?? config?.trading ?? {}
  const fees = trading.fees ?? DEFAULT_TRADE_FEES
  return {
    ttlMs: trading.ttlMs ?? 10 * 60_000,
    dailyLimit: trading.dailyLimit ?? 10,
    legendaryDailyLimit: trading.legendaryDailyLimit ?? 1,
    minAccountAgeMs: trading.minAccountAgeMs ?? 24 * 3_600_000,
    minOwnCatches: trading.minOwnCatches ?? 10,
    shinyFeeMultiplier: trading.shinyFeeMultiplier ?? 2,
    fees: {
      common: fees.common ?? DEFAULT_TRADE_FEES.common,
      uncommon: fees.uncommon ?? DEFAULT_TRADE_FEES.uncommon,
      rare: fees.rare ?? DEFAULT_TRADE_FEES.rare,
      legendary: fees.legendary ?? DEFAULT_TRADE_FEES.legendary,
    },
    milestones: config?.game?.milestones ?? DEFAULT_MILESTONES,
    rarities: config?.game?.rarities ?? RARITIES,
  }
}

export function createTradeService({
  database,
  config = {},
  now = () => new Date(),
  codeGenerator = null,
  onTradeEvent = null,
} = {}) {
  if (!database?.raw || typeof database.transaction !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  const { raw, transaction } = database
  const settings = resolveTradingSettings(config)

  function calculateFee(rarity, shiny = false) {
    const base = settings.fees[rarity] ?? 0
    return Math.round(base * (shiny ? settings.shinyFeeMultiplier : 1))
  }

  function generateCode(length = 4) {
    if (typeof codeGenerator === 'function') return normalizeCode(codeGenerator())
    let out = ''
    for (let index = 0; index < length; index += 1) {
      out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)]
    }
    return out
  }

  function uniqueTradeCode() {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const code = generateCode(attempt < 12 ? 4 : 6)
      if (code && !raw.prepare('SELECT 1 FROM trades WHERE id = ?').get(code)) {
        return code
      }
    }
    throw new Error('Could not allocate a unique trade code')
  }

  function emit(event) {
    if (typeof onTradeEvent !== 'function') return
    try {
      onTradeEvent(event)
    } catch {
      // Public notifications must never roll back or break a committed trade action.
    }
  }

  function expireStaleTrades(atIso) {
    const stale = raw
      .prepare("SELECT id FROM trades WHERE status IN ('open', 'accepted') AND expires_at <= ?")
      .all(atIso)
    if (stale.length === 0) return []
    const markExpired = raw.prepare(
      "UPDATE trades SET status = 'expired' WHERE id = ? AND status IN ('open', 'accepted')",
    )
    const releaseLocks = raw.prepare('DELETE FROM trade_locks WHERE trade_id = ?')
    for (const row of stale) {
      markExpired.run(row.id)
      releaseLocks.run(row.id)
    }
    return stale.map((row) => row.id)
  }

  function getUserRow(userId) {
    return (
      raw
        .prepare(`SELECT id, username, COALESCE(display_name, username) AS display_name,
            coins, trainer_no, created_at
          FROM users WHERE id = ?`)
        .get(userId) ?? null
    )
  }

  function resolveUser(input) {
    if (typeof input !== 'string' || input.trim() === '') {
      return { status: 'missing' }
    }
    const trimmed = input.trim()
    const mention = /^<@!?([^>]+)>$/.exec(trimmed)
    if (mention) {
      const byMention = getUserRow(mention[1].trim())
      return byMention ? { status: 'ok', user: byMention } : { status: 'not_found' }
    }

    const byId = getUserRow(trimmed)
    if (byId) return { status: 'ok', user: byId }

    const cleaned = trimmed.replace(/^@/, '').trim()
    if (!cleaned) return { status: 'missing' }

    const byExactId = getUserRow(cleaned)
    if (byExactId) return { status: 'ok', user: byExactId }

    const byUsername = raw
      .prepare(`SELECT id, username, COALESCE(display_name, username) AS display_name,
          coins, trainer_no, created_at
        FROM users WHERE LOWER(username) = LOWER(?)`)
      .all(cleaned)
    if (byUsername.length === 1) return { status: 'ok', user: byUsername[0] }
    if (byUsername.length > 1) return { status: 'ambiguous', matches: byUsername }

    const byDisplay = raw
      .prepare(`SELECT id, username, COALESCE(display_name, username) AS display_name,
          coins, trainer_no, created_at
        FROM users WHERE LOWER(display_name) = LOWER(?)`)
      .all(cleaned)
    if (byDisplay.length === 1) return { status: 'ok', user: byDisplay[0] }
    if (byDisplay.length > 1) return { status: 'ambiguous', matches: byDisplay }

    const trainerMatch = /^#(\d{1,6})$/.exec(cleaned)
    if (trainerMatch) {
      const byTrainerNo = raw
        .prepare(`SELECT id, username, COALESCE(display_name, username) AS display_name,
            coins, trainer_no, created_at
          FROM users WHERE trainer_no = ?`)
        .get(Number(trainerMatch[1]))
      if (byTrainerNo) return { status: 'ok', user: byTrainerNo }
    }

    return { status: 'not_found' }
  }

  function countOwnCatches(userId) {
    const wildInstances = raw
      .prepare('SELECT COUNT(*) AS count FROM pokemon_instances WHERE original_owner_id = ?')
      .get(userId).count
    const dexCaught = raw
      .prepare('SELECT COALESCE(SUM(caught), 0) AS count FROM dex WHERE user_id = ?')
      .get(userId).count
    return Math.max(wildInstances, dexCaught)
  }

  function countDailyTrades(userId, atDate) {
    const { startIso, endIso } = utcDayBounds(atDate)
    const total = raw
      .prepare(`SELECT COUNT(*) AS count FROM trades
        WHERE status = 'completed'
          AND completed_at >= ? AND completed_at < ?
          AND (initiator_id = ? OR partner_id = ?)`)
      .get(startIso, endIso, userId, userId).count
    const legendary = raw
      .prepare(`SELECT COUNT(*) AS count FROM trades
        WHERE status = 'completed' AND rarity = 'legendary'
          AND completed_at >= ? AND completed_at < ?
          AND (initiator_id = ? OR partner_id = ?)`)
      .get(startIso, endIso, userId, userId).count
    return { total, legendary }
  }

  function checkPlayerEligibility(userId, atDate, { requireLegendarySlot = false } = {}) {
    const user = getUserRow(userId)
    if (!user) return { ok: false, reason: 'not_registered', userId }

    if (settings.minAccountAgeMs > 0) {
      const createdMs = Date.parse(user.created_at)
      const ageMs = Number.isFinite(createdMs) ? atDate.getTime() - createdMs : 0
      if (ageMs < settings.minAccountAgeMs) {
        return {
          ok: false,
          reason: 'account_too_new',
          user,
          waitMs: Math.max(0, settings.minAccountAgeMs - Math.max(0, ageMs)),
          minHours: Math.round(settings.minAccountAgeMs / 3_600_000),
        }
      }
    }

    const ownCatches = countOwnCatches(userId)
    if (ownCatches < settings.minOwnCatches) {
      return {
        ok: false,
        reason: 'not_enough_catches',
        user,
        ownCatches,
        requiredCatches: settings.minOwnCatches,
      }
    }

    const daily = countDailyTrades(userId, atDate)
    if (daily.total >= settings.dailyLimit) {
      return {
        ok: false,
        reason: 'daily_limit_reached',
        user,
        tradesToday: daily.total,
        dailyLimit: settings.dailyLimit,
      }
    }

    if (requireLegendarySlot) {
      if (settings.legendaryDailyLimit <= 0) {
        return { ok: false, reason: 'legendary_disabled', user }
      }
      if (daily.legendary >= settings.legendaryDailyLimit) {
        return {
          ok: false,
          reason: 'legendary_limit_reached',
          user,
          legendaryToday: daily.legendary,
          legendaryDailyLimit: settings.legendaryDailyLimit,
        }
      }
    }

    return { ok: true, user, ownCatches, daily }
  }

  function findConsentedActiveTrade(userId) {
    return (
      raw
        .prepare(`SELECT * FROM trades
          WHERE (initiator_id = ? AND status IN ('open', 'accepted'))
             OR (partner_id = ? AND status = 'accepted')
          ORDER BY created_at DESC LIMIT 1`)
        .get(userId, userId) ?? null
    )
  }

  function hydrateInstance(instanceId) {
    if (!instanceId) return null
    const row = raw
      .prepare(`SELECT p.id, p.owner_id, p.original_owner_id, p.species_id, p.shiny,
          p.ball, p.caught_at,
          COALESCE(owner.display_name, owner.username) AS owner_name,
          owner.trainer_no AS owner_trainer_no,
          COALESCE(orig.display_name, orig.username) AS original_owner_name,
          orig.trainer_no AS original_trainer_no,
          pt.trade_id AS traded_in_trade_id,
          pt.from_user_id AS traded_from_user_id,
          COALESCE(prev.display_name, prev.username) AS traded_from_name,
          pt.at AS traded_at,
          tl.trade_id AS locked_trade_id
        FROM pokemon_instances p
        JOIN users owner ON owner.id = p.owner_id
        JOIN users orig ON orig.id = p.original_owner_id
        LEFT JOIN pokemon_trades pt ON pt.instance_id = p.id
        LEFT JOIN users prev ON prev.id = pt.from_user_id
        LEFT JOIN trade_locks tl ON tl.instance_id = p.id
        WHERE p.id = ?`)
      .get(instanceId)
    if (!row) return null
    const species = getPokemonById(row.species_id)
    const traded = Boolean(row.traded_in_trade_id)
    return {
      id: row.id,
      shortId: instanceShortId(row.id),
      speciesId: row.species_id,
      species,
      name: species ? pokemonDisplayName(species) : `#${row.species_id}`,
      rarity: species?.rarity ?? 'common',
      rarityLabel: settings.rarities[species?.rarity]?.label ?? species?.rarity ?? 'Common',
      shiny: Boolean(row.shiny),
      ball: row.ball,
      caughtAt: row.caught_at,
      ownerId: row.owner_id,
      ownerName: row.owner_name,
      ownerTrainerNo: row.owner_trainer_no,
      originalOwnerId: row.original_owner_id,
      originalOwnerName: row.original_owner_name,
      originalTrainerNo: row.original_trainer_no,
      obtainedVia: traded ? 'Trade' : 'Wild Catch',
      tradeCount: traded ? 1 : 0,
      tradedInTradeId: row.traded_in_trade_id ?? null,
      tradedFromUserId: row.traded_from_user_id ?? null,
      tradedFromName: row.traded_from_name ?? null,
      tradedAt: row.traded_at ?? null,
      lockedTradeId: row.locked_trade_id ?? null,
      canTrade: !traded && !row.locked_trade_id,
    }
  }

  function evaluateEquivalence(initiatorOffer, partnerOffer) {
    if (!initiatorOffer || !partnerOffer) {
      return { ready: false, equivalent: false, reason: 'incomplete', feePerPlayer: 0 }
    }
    if (initiatorOffer.rarity !== partnerOffer.rarity) {
      return {
        ready: true,
        equivalent: false,
        reason: 'rarity_mismatch',
        initiatorRarity: initiatorOffer.rarity,
        partnerRarity: partnerOffer.rarity,
        feePerPlayer: 0,
      }
    }
    if (initiatorOffer.shiny !== partnerOffer.shiny) {
      return {
        ready: true,
        equivalent: false,
        reason: 'shiny_mismatch',
        initiatorShiny: initiatorOffer.shiny,
        partnerShiny: partnerOffer.shiny,
        feePerPlayer: 0,
      }
    }
    return {
      ready: true,
      equivalent: true,
      reason: null,
      rarity: initiatorOffer.rarity,
      shiny: initiatorOffer.shiny,
      feePerPlayer: calculateFee(initiatorOffer.rarity, initiatorOffer.shiny),
    }
  }

  function hydrateTrade(tradeRow) {
    if (!tradeRow) return null
    const initiator = getUserRow(tradeRow.initiator_id)
    const partner = getUserRow(tradeRow.partner_id)
    const initiatorOffer = hydrateInstance(tradeRow.initiator_instance_id)
    const partnerOffer = hydrateInstance(tradeRow.partner_instance_id)
    const equivalence = evaluateEquivalence(initiatorOffer, partnerOffer)
    return {
      id: tradeRow.id,
      status: tradeRow.status,
      channelId: tradeRow.channel_id,
      messageId: tradeRow.message_id,
      version: tradeRow.version,
      initiator: initiator
        ? { id: initiator.id, username: initiator.username, name: initiator.display_name, coins: initiator.coins }
        : { id: tradeRow.initiator_id, username: tradeRow.initiator_id, name: tradeRow.initiator_id, coins: 0 },
      partner: partner
        ? { id: partner.id, username: partner.username, name: partner.display_name, coins: partner.coins }
        : { id: tradeRow.partner_id, username: tradeRow.partner_id, name: tradeRow.partner_id, coins: 0 },
      initiatorOffer,
      partnerOffer,
      equivalence,
      feePerPlayer:
        tradeRow.status === 'completed'
          ? tradeRow.fee_per_player
          : equivalence.equivalent
            ? equivalence.feePerPlayer
            : 0,
      initiatorConfirmed:
        tradeRow.version > 0 && tradeRow.initiator_confirmed_version === tradeRow.version,
      partnerConfirmed:
        tradeRow.version > 0 && tradeRow.partner_confirmed_version === tradeRow.version,
      initiatorConfirmedVersion: tradeRow.initiator_confirmed_version,
      partnerConfirmedVersion: tradeRow.partner_confirmed_version,
      cancelReason: tradeRow.cancel_reason,
      createdAt: tradeRow.created_at,
      expiresAt: tradeRow.expires_at,
      completedAt: tradeRow.completed_at,
    }
  }

  function locateTargetTrade(userId, code, { allowIncomingOpen = true } = {}) {
    const normalized = normalizeCode(code)
    if (normalized) {
      const row = raw.prepare('SELECT * FROM trades WHERE id = ?').get(normalized)
      if (!row) return { status: 'not_found', code: normalized }
      if (row.initiator_id !== userId && row.partner_id !== userId) {
        return { status: 'not_participant', code: normalized }
      }
      return { status: 'ok', row }
    }

    const active = findConsentedActiveTrade(userId)
    if (active) return { status: 'ok', row: active }

    if (allowIncomingOpen) {
      const invites = raw
        .prepare("SELECT * FROM trades WHERE partner_id = ? AND status = 'open' ORDER BY created_at DESC")
        .all(userId)
      if (invites.length === 1) return { status: 'ok', row: invites[0] }
      if (invites.length > 1) {
        return { status: 'code_required', invites: invites.map(hydrateTrade) }
      }
    }

    return { status: 'no_active_trade' }
  }

  function resolveOwnedInstance(userId, pokemonInput, currentTradeId = null) {
    const parsed = parsePokemonInput(pokemonInput)
    if (parsed.kind === 'empty') return { status: 'invalid_pokemon' }
    if (parsed.kind === 'unknown' || (parsed.kind === 'species' && !parsed.species)) {
      return { status: 'unknown_species', query: pokemonInput }
    }

    if (parsed.kind === 'instance') {
      const rows = raw
        .prepare(`SELECT id FROM pokemon_instances
          WHERE owner_id = ? AND LOWER(REPLACE(id, '-', '')) LIKE ?
          ORDER BY caught_at DESC, id ASC`)
        .all(userId, `${parsed.prefix.replace(/-/g, '')}%`)
      if (rows.length === 0) return { status: 'not_owned', query: pokemonInput }
      if (rows.length > 1) {
        return {
          status: 'ambiguous_instance',
          matches: rows.slice(0, 5).map((row) => hydrateInstance(row.id)),
        }
      }
      const instance = hydrateInstance(rows[0].id)
      if (parsed.explicitShiny && !instance.shiny) {
        return { status: 'shiny_not_owned', species: instance.species }
      }
      if (instance.tradeCount > 0) return { status: 'already_traded', instance }
      if (instance.lockedTradeId && instance.lockedTradeId !== currentTradeId) {
        return { status: 'instance_locked', instance }
      }
      return { status: 'ok', instance }
    }

    const { species, wantsShiny } = parsed
    const firstInstanceId =
      raw
        .prepare('SELECT first_instance_id FROM dex WHERE user_id = ? AND species_id = ?')
        .get(userId, species.id)?.first_instance_id ?? null
    const ownedRows = raw
      .prepare('SELECT id FROM pokemon_instances WHERE owner_id = ? AND species_id = ? ORDER BY caught_at DESC, id ASC')
      .all(userId, species.id)
      .map((row) => hydrateInstance(row.id))

    if (ownedRows.length === 0) return { status: 'species_not_owned', species }

    const matchingShiny = ownedRows.filter((inst) => inst.shiny === wantsShiny)
    if (matchingShiny.length === 0) {
      if (!wantsShiny) {
        const shinyCopy = ownedRows.find((inst) => inst.shiny)
        return { status: 'only_shiny_owned', species, instance: shinyCopy }
      }
      return { status: 'shiny_not_owned', species }
    }

    const untraded = matchingShiny.filter((inst) => inst.tradeCount === 0)
    if (untraded.length === 0) {
      return { status: 'already_traded', species, instance: matchingShiny[0] }
    }

    const unlocked = untraded.filter(
      (inst) => !inst.lockedTradeId || inst.lockedTradeId === currentTradeId,
    )
    if (unlocked.length === 0) {
      return { status: 'instance_locked', species, instance: untraded[0] }
    }

    // Prefer trading a newer duplicate over the trainer's very first catch.
    unlocked.sort((a, b) => {
      const aFirst = a.id === firstInstanceId ? 1 : 0
      const bFirst = b.id === firstInstanceId ? 1 : 0
      if (aFirst !== bFirst) return aFirst - bFirst
      return b.caughtAt.localeCompare(a.caughtAt)
    })

    return { status: 'ok', instance: unlocked[0] }
  }

  function applyOfferInTx({ tradeRow, userId, pokemonInput, atDate, atIso }) {
    const picked = resolveOwnedInstance(userId, pokemonInput, tradeRow.id)
    if (picked.status !== 'ok') return picked

    const { instance } = picked
    if (instance.rarity === 'legendary') {
      const selfElig = checkPlayerEligibility(userId, atDate, { requireLegendarySlot: true })
      if (!selfElig.ok) return { status: 'ineligible', who: 'self', ...selfElig }
      const otherId = userId === tradeRow.initiator_id ? tradeRow.partner_id : tradeRow.initiator_id
      const otherElig = checkPlayerEligibility(otherId, atDate, { requireLegendarySlot: true })
      if (!otherElig.ok) return { status: 'ineligible', who: 'partner', ...otherElig }
    }

    raw.prepare('DELETE FROM trade_locks WHERE trade_id = ? AND user_id = ?').run(tradeRow.id, userId)
    raw
      .prepare('INSERT INTO trade_locks (instance_id, trade_id, user_id, locked_at) VALUES (?, ?, ?, ?)')
      .run(instance.id, tradeRow.id, userId, atIso)

    const isInitiator = userId === tradeRow.initiator_id
    const nextInitiatorInst = isInitiator ? instance : hydrateInstance(tradeRow.initiator_instance_id)
    const nextPartnerInst = isInitiator ? hydrateInstance(tradeRow.partner_instance_id) : instance
    const eq = evaluateEquivalence(nextInitiatorInst, nextPartnerInst)

    const column = isInitiator ? 'initiator_instance_id' : 'partner_instance_id'
    raw
      .prepare(`UPDATE trades
        SET ${column} = ?,
            version = version + 1,
            rarity = ?,
            shiny = ?,
            fee_per_player = ?,
            initiator_confirmed_version = NULL,
            partner_confirmed_version = NULL,
            initiator_confirmed_at = NULL,
            partner_confirmed_at = NULL
        WHERE id = ?`)
      .run(
        instance.id,
        eq.equivalent ? eq.rarity : null,
        eq.equivalent ? (eq.shiny ? 1 : 0) : null,
        eq.equivalent ? eq.feePerPlayer : 0,
        tradeRow.id,
      )

    const updated = raw.prepare('SELECT * FROM trades WHERE id = ?').get(tradeRow.id)
    return {
      status: 'offered',
      offeredSide: isInitiator ? 'initiator' : 'partner',
      instance,
      trade: hydrateTrade(updated),
    }
  }

  function cancelOtherOpenInvitesForPartner(partnerId, keepTradeId) {
    const others = raw
      .prepare("SELECT id FROM trades WHERE partner_id = ? AND status = 'open' AND id <> ?")
      .all(partnerId, keepTradeId)
    const cancelStmt = raw.prepare(
      "UPDATE trades SET status = 'cancelled', cancel_reason = 'partner_accepted_other' WHERE id = ? AND status = 'open'",
    )
    const unlockStmt = raw.prepare('DELETE FROM trade_locks WHERE trade_id = ?')
    for (const row of others) {
      cancelStmt.run(row.id)
      unlockStmt.run(row.id)
    }
  }

  function openTrade({
    initiatorId,
    partnerInput,
    pokemonInput = null,
    channelId = null,
    eventId = null,
  } = {}) {
    const userId = assertText(initiatorId, 'initiator ID')
    const atDate = toDate(now(), 'now')
    const atIso = atDate.toISOString()

    const outcome = transaction(() => {
      expireStaleTrades(atIso)

      if (eventId) {
        const existing = raw.prepare('SELECT * FROM trades WHERE open_event_id = ?').get(eventId)
        if (existing) return { status: 'duplicate', trade: hydrateTrade(existing) }
      }

      if (!getUserRow(userId)) return { status: 'not_registered' }

      const resolvedPartner = resolveUser(partnerInput)
      if (resolvedPartner.status === 'missing') return { status: 'partner_required' }
      if (resolvedPartner.status === 'ambiguous') {
        return { status: 'ambiguous_partner', matches: resolvedPartner.matches }
      }
      if (resolvedPartner.status !== 'ok') {
        return { status: 'partner_not_found', query: partnerInput }
      }
      const partner = resolvedPartner.user
      if (partner.id === userId) return { status: 'self_trade' }

      const activeSelf = findConsentedActiveTrade(userId)
      if (activeSelf) return { status: 'already_in_trade', trade: hydrateTrade(activeSelf) }

      const activePartner = findConsentedActiveTrade(partner.id)
      if (activePartner) return { status: 'partner_busy', partner }

      const selfElig = checkPlayerEligibility(userId, atDate)
      if (!selfElig.ok) return { status: 'ineligible', who: 'self', ...selfElig }

      const partnerElig = checkPlayerEligibility(partner.id, atDate)
      if (!partnerElig.ok) return { status: 'ineligible', who: 'partner', ...partnerElig }

      const code = uniqueTradeCode()
      const expiresIso = new Date(atDate.getTime() + settings.ttlMs).toISOString()
      raw
        .prepare(`INSERT INTO trades
          (id, open_event_id, initiator_id, partner_id, channel_id, status, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`)
        .run(code, eventId ?? null, userId, partner.id, channelId ?? null, atIso, expiresIso)

      let createdRow = raw.prepare('SELECT * FROM trades WHERE id = ?').get(code)
      if (typeof pokemonInput === 'string' && pokemonInput.trim() !== '') {
        // Use a savepoint via nested transaction so a bad initial offer cancels the open cleanly.
        const offered = applyOfferInTx({
          tradeRow: createdRow,
          userId,
          pokemonInput,
          atDate,
          atIso,
        })
        if (offered.status !== 'offered') {
          raw.prepare('DELETE FROM trade_locks WHERE trade_id = ?').run(code)
          raw.prepare('DELETE FROM trades WHERE id = ?').run(code)
          return offered
        }
        createdRow = raw.prepare('SELECT * FROM trades WHERE id = ?').get(code)
      }

      return { status: 'opened', trade: hydrateTrade(createdRow) }
    })

    if (outcome.status === 'opened') {
      emit({ type: 'opened', trade: outcome.trade })
    }
    return outcome
  }

  function acceptTrade({ userId: rawUserId, code = null } = {}) {
    const userId = assertText(rawUserId, 'user ID')
    const atDate = toDate(now(), 'now')
    const atIso = atDate.toISOString()

    return transaction(() => {
      expireStaleTrades(atIso)
      if (!getUserRow(userId)) return { status: 'not_registered' }

      const located = locateTargetTrade(userId, code, { allowIncomingOpen: true })
      if (located.status !== 'ok') return located
      const row = located.row

      if (row.status === 'expired') return { status: 'expired', trade: hydrateTrade(row) }
      if (row.status === 'cancelled') return { status: 'already_cancelled', trade: hydrateTrade(row) }
      if (row.status === 'completed') return { status: 'already_completed', trade: hydrateTrade(row) }
      if (row.initiator_id === userId) {
        return { status: 'cannot_accept_own_trade', trade: hydrateTrade(row) }
      }
      if (row.status === 'accepted') {
        return { status: 'already_accepted', trade: hydrateTrade(row) }
      }

      const activeSelf = findConsentedActiveTrade(userId)
      if (activeSelf && activeSelf.id !== row.id) {
        return { status: 'already_in_trade', trade: hydrateTrade(activeSelf) }
      }

      const selfElig = checkPlayerEligibility(userId, atDate)
      if (!selfElig.ok) return { status: 'ineligible', who: 'self', ...selfElig }
      const initElig = checkPlayerEligibility(row.initiator_id, atDate)
      if (!initElig.ok) return { status: 'ineligible', who: 'partner', ...initElig }

      const changed = raw
        .prepare("UPDATE trades SET status = 'accepted' WHERE id = ? AND status = 'open'")
        .run(row.id)
      if (changed.changes !== 1) throw new Error('Trade state changed during accept')

      cancelOtherOpenInvitesForPartner(userId, row.id)
      const updated = raw.prepare('SELECT * FROM trades WHERE id = ?').get(row.id)
      return { status: 'accepted', trade: hydrateTrade(updated) }
    })
  }

  function offerPokemon({ userId: rawUserId, pokemonInput, code = null } = {}) {
    const userId = assertText(rawUserId, 'user ID')
    const atDate = toDate(now(), 'now')
    const atIso = atDate.toISOString()

    return transaction(() => {
      expireStaleTrades(atIso)
      if (!getUserRow(userId)) return { status: 'not_registered' }

      const located = locateTargetTrade(userId, code, { allowIncomingOpen: true })
      if (located.status !== 'ok') return located
      let row = located.row

      if (row.status === 'expired') return { status: 'expired', trade: hydrateTrade(row) }
      if (row.status === 'cancelled') return { status: 'already_cancelled', trade: hydrateTrade(row) }
      if (row.status === 'completed') return { status: 'already_completed', trade: hydrateTrade(row) }

      // Convenience: the invited partner offering into an open trade accepts it first.
      if (row.status === 'open' && row.partner_id === userId) {
        const activeSelf = findConsentedActiveTrade(userId)
        if (activeSelf && activeSelf.id !== row.id) {
          return { status: 'already_in_trade', trade: hydrateTrade(activeSelf) }
        }
        const selfElig = checkPlayerEligibility(userId, atDate)
        if (!selfElig.ok) return { status: 'ineligible', who: 'self', ...selfElig }
        const initElig = checkPlayerEligibility(row.initiator_id, atDate)
        if (!initElig.ok) return { status: 'ineligible', who: 'partner', ...initElig }

        raw.prepare("UPDATE trades SET status = 'accepted' WHERE id = ? AND status = 'open'").run(row.id)
        cancelOtherOpenInvitesForPartner(userId, row.id)
        row = raw.prepare('SELECT * FROM trades WHERE id = ?').get(row.id)
      }

      return applyOfferInTx({ tradeRow: row, userId, pokemonInput, atDate, atIso })
    })
  }

  function registerTradedDex({ recipientId, instance, atIso }) {
    const exists = raw
      .prepare('SELECT 1 FROM dex WHERE user_id = ? AND species_id = ?')
      .get(recipientId, instance.speciesId)
    const shinyBit = instance.shiny ? 1 : 0
    if (!exists) {
      raw
        .prepare(`INSERT INTO dex (user_id, species_id, caught, traded, shiny, first_instance_id, first_at)
          VALUES (?, ?, 0, 1, ?, ?, ?)`)
        .run(recipientId, instance.speciesId, shinyBit, instance.id, atIso)
      return true
    }
    raw
      .prepare('UPDATE dex SET traded = traded + 1, shiny = MAX(shiny, ?) WHERE user_id = ? AND species_id = ?')
      .run(shinyBit, recipientId, instance.speciesId)
    return false
  }

  function confirmTrade({ userId: rawUserId, code = null, version = null } = {}) {
    const userId = assertText(rawUserId, 'user ID')
    const atDate = toDate(now(), 'now')
    const atIso = atDate.toISOString()

    const outcome = transaction(() => {
      expireStaleTrades(atIso)
      if (!getUserRow(userId)) return { status: 'not_registered' }

      const located = locateTargetTrade(userId, code, { allowIncomingOpen: true })
      if (located.status !== 'ok') return located
      const row = located.row

      if (row.status === 'expired') return { status: 'expired', trade: hydrateTrade(row) }
      if (row.status === 'cancelled') return { status: 'already_cancelled', trade: hydrateTrade(row) }
      if (row.status === 'completed') return { status: 'already_completed', trade: hydrateTrade(row) }
      if (row.status === 'open') return { status: 'not_accepted_yet', trade: hydrateTrade(row) }

      if (!row.initiator_instance_id || !row.partner_instance_id) {
        return { status: 'incomplete_offers', trade: hydrateTrade(row) }
      }

      const initiatorOffer = hydrateInstance(row.initiator_instance_id)
      const partnerOffer = hydrateInstance(row.partner_instance_id)
      if (
        !initiatorOffer ||
        !partnerOffer ||
        initiatorOffer.ownerId !== row.initiator_id ||
        partnerOffer.ownerId !== row.partner_id
      ) {
        return { status: 'ownership_changed', trade: hydrateTrade(row) }
      }

      if (initiatorOffer.tradeCount > 0 || partnerOffer.tradeCount > 0) {
        return {
          status: 'already_traded',
          instance: initiatorOffer.tradeCount > 0 ? initiatorOffer : partnerOffer,
          trade: hydrateTrade(row),
        }
      }

      if (
        initiatorOffer.lockedTradeId !== row.id ||
        partnerOffer.lockedTradeId !== row.id
      ) {
        return { status: 'lock_missing', trade: hydrateTrade(row) }
      }

      const eq = evaluateEquivalence(initiatorOffer, partnerOffer)
      if (!eq.equivalent) {
        return { status: 'not_equivalent', equivalence: eq, trade: hydrateTrade(row) }
      }

      if (version === undefined || version === null || version === '') {
        return { status: 'version_required', expectedVersion: row.version, trade: hydrateTrade(row) }
      }
      const numericVersion = Number(version)
      if (!Number.isSafeInteger(numericVersion) || numericVersion !== row.version) {
        return {
          status: 'version_mismatch',
          expectedVersion: row.version,
          providedVersion: version,
          trade: hydrateTrade(row),
        }
      }

      const requireLegendarySlot = eq.rarity === 'legendary'
      const selfIsInitiator = userId === row.initiator_id
      const initElig = checkPlayerEligibility(row.initiator_id, atDate, { requireLegendarySlot })
      if (!initElig.ok) {
        return {
          status: 'ineligible',
          who: selfIsInitiator ? 'self' : 'partner',
          ...initElig,
        }
      }
      const partnerElig = checkPlayerEligibility(row.partner_id, atDate, { requireLegendarySlot })
      if (!partnerElig.ok) {
        return {
          status: 'ineligible',
          who: selfIsInitiator ? 'partner' : 'self',
          ...partnerElig,
        }
      }

      const fee = eq.feePerPlayer
      const initiatorUser = initElig.user
      const partnerUser = partnerElig.user
      const confirmingUser = selfIsInitiator ? initiatorUser : partnerUser
      if (confirmingUser.coins < fee) {
        return {
          status: 'insufficient_coins',
          needed: fee,
          coins: confirmingUser.coins,
          trade: hydrateTrade(row),
        }
      }

      const alreadyConfirmedSelf = selfIsInitiator
        ? row.initiator_confirmed_version === row.version
        : row.partner_confirmed_version === row.version
      const otherConfirmed = selfIsInitiator
        ? row.partner_confirmed_version === row.version
        : row.initiator_confirmed_version === row.version

      if (alreadyConfirmedSelf && !otherConfirmed) {
        return { status: 'already_confirmed', trade: hydrateTrade(row) }
      }

      if (!otherConfirmed) {
        const colVersion = selfIsInitiator ? 'initiator_confirmed_version' : 'partner_confirmed_version'
        const colAt = selfIsInitiator ? 'initiator_confirmed_at' : 'partner_confirmed_at'
        raw
          .prepare(`UPDATE trades SET ${colVersion} = ?, ${colAt} = ? WHERE id = ? AND version = ? AND status = 'accepted'`)
          .run(row.version, atIso, row.id, row.version)
        const updated = raw.prepare('SELECT * FROM trades WHERE id = ?').get(row.id)
        return { status: 'confirmed_waiting', trade: hydrateTrade(updated) }
      }

      // Both players confirmed the exact same offer version: check partner coins and execute atomically.
      const otherUser = selfIsInitiator ? partnerUser : initiatorUser
      if (otherUser.coins < fee) {
        return {
          status: 'partner_insufficient_coins',
          partner: otherUser,
          needed: fee,
          coins: otherUser.coins,
          trade: hydrateTrade(row),
        }
      }

      // 1. Debit trade fee from BOTH trainers before any milestone payouts.
      if (fee > 0) {
        const debitInitiator = raw
          .prepare('UPDATE users SET coins = coins - ?, coins_spent = coins_spent + ? WHERE id = ? AND coins >= ?')
          .run(fee, fee, row.initiator_id, fee)
        const debitPartner = raw
          .prepare('UPDATE users SET coins = coins - ?, coins_spent = coins_spent + ? WHERE id = ? AND coins >= ?')
          .run(fee, fee, row.partner_id, fee)
        if (debitInitiator.changes !== 1 || debitPartner.changes !== 1) {
          throw new Error('Coin balance changed during trade commit')
        }
        const insertTx = raw.prepare(
          'INSERT INTO transactions (event_id, user_id, delta, reason, at) VALUES (?, ?, ?, ?, ?)',
        )
        insertTx.run(`trade:${row.id}:fee:${row.initiator_id}`, row.initiator_id, -fee, 'trade_fee', atIso)
        insertTx.run(`trade:${row.id}:fee:${row.partner_id}`, row.partner_id, -fee, 'trade_fee', atIso)
      }

      // 2. Swap Pokémon ownership atomically (original_owner_id stays immutable).
      const moveInitiatorPokemon = raw
        .prepare('UPDATE pokemon_instances SET owner_id = ? WHERE id = ? AND owner_id = ?')
        .run(row.partner_id, initiatorOffer.id, row.initiator_id)
      const movePartnerPokemon = raw
        .prepare('UPDATE pokemon_instances SET owner_id = ? WHERE id = ? AND owner_id = ?')
        .run(row.initiator_id, partnerOffer.id, row.partner_id)
      if (moveInitiatorPokemon.changes !== 1 || movePartnerPokemon.changes !== 1) {
        throw new Error('Pokémon ownership changed during trade commit')
      }

      // 3. Record immutable per-Pokémon trade history (PRIMARY KEY enforces max 1 trade ever).
      const insertHistory = raw.prepare(
        'INSERT INTO pokemon_trades (instance_id, trade_id, from_user_id, to_user_id, at) VALUES (?, ?, ?, ?, ?)',
      )
      insertHistory.run(initiatorOffer.id, row.id, row.initiator_id, row.partner_id, atIso)
      insertHistory.run(partnerOffer.id, row.id, row.partner_id, row.initiator_id, atIso)

      // 4. Register obtained species in Pokédex (caught is NEVER incremented by a trade).
      const newForPartner = registerTradedDex({
        recipientId: row.partner_id,
        instance: initiatorOffer,
        atIso,
      })
      const newForInitiator = registerTradedDex({
        recipientId: row.initiator_id,
        instance: partnerOffer,
        atIso,
      })

      // 5. Check Pokédex completion milestones (ever-obtained species count).
      const initiatorDexCount = raw
        .prepare('SELECT COUNT(*) AS count FROM dex WHERE user_id = ?')
        .get(row.initiator_id).count
      const partnerDexCount = raw
        .prepare('SELECT COUNT(*) AS count FROM dex WHERE user_id = ?')
        .get(row.partner_id).count
      const initiatorMilestones = claimDexMilestones({
        raw,
        userId: row.initiator_id,
        dexCount: initiatorDexCount,
        milestones: settings.milestones,
        eventPrefix: `trade:${row.id}:${row.initiator_id}`,
        at: atIso,
      })
      const partnerMilestones = claimDexMilestones({
        raw,
        userId: row.partner_id,
        dexCount: partnerDexCount,
        milestones: settings.milestones,
        eventPrefix: `trade:${row.id}:${row.partner_id}`,
        at: atIso,
      })

      // 6. Release active trade locks and finalize trade record.
      raw.prepare('DELETE FROM trade_locks WHERE trade_id = ?').run(row.id)

      const finalize = raw
        .prepare(`UPDATE trades
          SET status = 'completed',
              rarity = ?,
              shiny = ?,
              fee_per_player = ?,
              initiator_confirmed_version = ?,
              initiator_confirmed_at = COALESCE(initiator_confirmed_at, ?),
              partner_confirmed_version = ?,
              partner_confirmed_at = COALESCE(partner_confirmed_at, ?),
              completed_at = ?
          WHERE id = ? AND status = 'accepted' AND version = ?`)
        .run(
          eq.rarity,
          eq.shiny ? 1 : 0,
          fee,
          row.version,
          atIso,
          row.version,
          atIso,
          atIso,
          row.id,
          row.version,
        )
      if (finalize.changes !== 1) throw new Error('Trade state changed during finalization')

      const completedRow = raw.prepare('SELECT * FROM trades WHERE id = ?').get(row.id)
      return {
        status: 'completed',
        trade: hydrateTrade(completedRow),
        milestones: {
          [row.initiator_id]: initiatorMilestones,
          [row.partner_id]: partnerMilestones,
        },
        newSpecies: {
          [row.initiator_id]: newForInitiator,
          [row.partner_id]: newForPartner,
        },
        dexCounts: {
          [row.initiator_id]: initiatorDexCount,
          [row.partner_id]: partnerDexCount,
        },
      }
    })

    if (outcome.status === 'completed') {
      emit({ type: 'completed', trade: outcome.trade })
    }
    return outcome
  }

  function cancelTrade({ userId: rawUserId, code = null, reason = 'user_cancelled' } = {}) {
    const userId = assertText(rawUserId, 'user ID')
    const atIso = toDate(now(), 'now').toISOString()

    const outcome = transaction(() => {
      expireStaleTrades(atIso)
      if (!getUserRow(userId)) return { status: 'not_registered' }

      const located = locateTargetTrade(userId, code, { allowIncomingOpen: true })
      if (located.status !== 'ok') return located
      const row = located.row

      if (row.status === 'expired') return { status: 'expired', trade: hydrateTrade(row) }
      if (row.status === 'cancelled') return { status: 'already_cancelled', trade: hydrateTrade(row) }
      if (row.status === 'completed') return { status: 'already_completed', trade: hydrateTrade(row) }

      const changed = raw
        .prepare("UPDATE trades SET status = 'cancelled', cancel_reason = ? WHERE id = ? AND status IN ('open', 'accepted')")
        .run(reason, row.id)
      if (changed.changes !== 1) throw new Error('Trade state changed during cancel')
      raw.prepare('DELETE FROM trade_locks WHERE trade_id = ?').run(row.id)

      const updated = raw.prepare('SELECT * FROM trades WHERE id = ?').get(row.id)
      return { status: 'cancelled', trade: hydrateTrade(updated), cancelledBy: userId }
    })

    if (outcome.status === 'cancelled') {
      emit({ type: 'cancelled', trade: outcome.trade, cancelledBy: outcome.cancelledBy })
    }
    return outcome
  }

  function getStatus({ userId: rawUserId, code = null } = {}) {
    const userId = assertText(rawUserId, 'user ID')
    const atDate = toDate(now(), 'now')
    const atIso = atDate.toISOString()

    return transaction(() => {
      expireStaleTrades(atIso)
      if (!getUserRow(userId)) return { status: 'not_registered' }

      if (code) {
        const located = locateTargetTrade(userId, code, { allowIncomingOpen: true })
        if (located.status !== 'ok') return located
        return {
          status: 'ok',
          activeTrade: hydrateTrade(located.row),
          incomingInvites: [],
          eligibility: checkPlayerEligibility(userId, atDate),
          daily: countDailyTrades(userId, atDate),
          settings,
        }
      }

      const active = findConsentedActiveTrade(userId)
      const incoming = raw
        .prepare("SELECT * FROM trades WHERE partner_id = ? AND status = 'open' ORDER BY created_at DESC")
        .all(userId)
        .map(hydrateTrade)

      return {
        status: 'ok',
        activeTrade: hydrateTrade(active),
        incomingInvites: incoming,
        eligibility: checkPlayerEligibility(userId, atDate),
        daily: countDailyTrades(userId, atDate),
        settings,
      }
    })
  }

  function inspectPokemon({ userId: rawUserId, pokemonInput } = {}) {
    const userId = assertText(rawUserId, 'user ID')
    const atIso = toDate(now(), 'now').toISOString()

    return transaction(() => {
      expireStaleTrades(atIso)
      if (!getUserRow(userId)) return { status: 'not_registered' }

      const parsed = parsePokemonInput(pokemonInput)
      if (parsed.kind === 'empty') {
        const recent = raw
          .prepare('SELECT id FROM pokemon_instances WHERE owner_id = ? ORDER BY caught_at DESC, id ASC LIMIT 10')
          .all(userId)
          .map((row) => hydrateInstance(row.id))
        return { status: 'list', instances: recent }
      }
      if (parsed.kind === 'unknown' || (parsed.kind === 'species' && !parsed.species)) {
        return { status: 'unknown_species', query: pokemonInput }
      }
      if (parsed.kind === 'instance') {
        const rows = raw
          .prepare(`SELECT id FROM pokemon_instances
            WHERE owner_id = ? AND LOWER(REPLACE(id, '-', '')) LIKE ?
            ORDER BY caught_at DESC, id ASC LIMIT 10`)
          .all(userId, `${parsed.prefix.replace(/-/g, '')}%`)
          .map((row) => hydrateInstance(row.id))
        if (rows.length === 0) return { status: 'not_owned', query: pokemonInput }
        return { status: rows.length === 1 ? 'single' : 'list', instances: rows }
      }

      const rows = raw
        .prepare(`SELECT id FROM pokemon_instances
          WHERE owner_id = ? AND species_id = ? ${parsed.wantsShiny ? 'AND shiny = 1' : ''}
          ORDER BY caught_at DESC, id ASC LIMIT 10`)
        .all(userId, parsed.species.id)
        .map((row) => hydrateInstance(row.id))
      if (rows.length === 0) return { status: 'species_not_owned', species: parsed.species }
      return { status: rows.length === 1 ? 'single' : 'list', instances: rows }
    })
  }

  function getHistory({ limit = 15, userInput = null } = {}) {
    const safeLimit = Math.max(1, Math.min(50, Math.trunc(Number(limit) || 15)))
    const atIso = toDate(now(), 'now').toISOString()

    return transaction(() => {
      expireStaleTrades(atIso)
      let filterUser = null
      if (typeof userInput === 'string' && userInput.trim() !== '') {
        const resolved = resolveUser(userInput)
        if (resolved.status !== 'ok') return { status: 'user_not_found', query: userInput }
        filterUser = resolved.user
      }

      const rows = filterUser
        ? raw
            .prepare(`SELECT * FROM trades
              WHERE initiator_id = ? OR partner_id = ?
              ORDER BY COALESCE(completed_at, created_at) DESC LIMIT ?`)
            .all(filterUser.id, filterUser.id, safeLimit)
        : raw
            .prepare('SELECT * FROM trades ORDER BY COALESCE(completed_at, created_at) DESC LIMIT ?')
            .all(safeLimit)

      return {
        status: 'ok',
        filterUser,
        trades: rows.map(hydrateTrade),
      }
    })
  }

  function isInstanceLocked(instanceId) {
    const id = assertText(instanceId, 'instance ID')
    const atIso = toDate(now(), 'now').toISOString()
    return transaction(() => {
      expireStaleTrades(atIso)
      const row = raw.prepare('SELECT trade_id FROM trade_locks WHERE instance_id = ?').get(id)
      return row ? { locked: true, tradeId: row.trade_id } : { locked: false, tradeId: null }
    })
  }

  function setTradeMessageId(tradeId, messageId) {
    const id = normalizeCode(tradeId)
    if (!id || typeof messageId !== 'string' || !messageId.trim()) return
    raw.prepare('UPDATE trades SET message_id = ? WHERE id = ?').run(messageId.trim(), id)
  }

  return {
    openTrade,
    acceptTrade,
    offerPokemon,
    confirmTrade,
    cancelTrade,
    getStatus,
    inspectPokemon,
    getHistory,
    isInstanceLocked,
    setTradeMessageId,
    calculateFee,
    settings,
  }
}
