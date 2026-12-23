// Daily catch digest: once a day (at DIGEST_HOUR_UTC) the bot posts a short
// summary of the previous UTC day. The last posted day lives in the meta table,
// so restarts and missed days never double-post.
import { card } from './cards.mjs'
import { RARITIES } from './config.mjs'
import { getPokemonById } from './pokemon.mjs'
import { pokemonDisplayName } from './pokemon-catalog.mjs'

const LAST_DAY_KEY = 'catch_digest_last_day'
const DAY_MS = 86_400_000
const SHINY_LIMIT = 10

function isoDay(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}

function shortDay(day) {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.`
}

// The most recent completed UTC day whose digest slot has already passed.
// At 09:00 with DIGEST_HOUR_UTC=8 this is yesterday; at 07:00 it is the day
// before yesterday (the digest for yesterday is not due yet).
export function latestDigestDay(now, hourUtc) {
  const date = now instanceof Date ? now : new Date(now)
  const todayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  const dueToday = todayStart + hourUtc * 3_600_000
  const due = date.getTime() >= dueToday ? dueToday : dueToday - DAY_MS
  return isoDay(due - DAY_MS)
}

export function createCatchDigest({
  api,
  database,
  config = {},
  rarities = RARITIES,
  supportsCards = () => false,
  now = () => new Date(),
  log = console,
} = {}) {
  if (!api || typeof api.sendMessage !== 'function') {
    throw new TypeError('Harmony API with sendMessage is required')
  }
  if (!database?.raw || typeof database.raw.prepare !== 'function') {
    throw new TypeError('A database from openDatabase() is required')
  }
  const { raw } = database
  const settings = config.digest ?? {}
  const enabled = Boolean(settings.enabled)
  const channelId = settings.channelId ?? null
  const hourUtc = Number.isInteger(settings.hourUtc) ? settings.hourUtc : 8
  const rarityOrder = new Map(Object.keys(rarities).map((id, index) => [id, index]))

  function lastPostedDay() {
    return raw.prepare('SELECT value FROM meta WHERE key = ?').get(LAST_DAY_KEY)?.value ?? null
  }

  function markPosted(day) {
    raw
      .prepare(`INSERT INTO meta (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(LAST_DAY_KEY, day)
  }

  function collect(day) {
    const start = `${day}T00:00:00.000Z`
    const end = `${isoDay(Date.parse(start) + DAY_MS)}T00:00:00.000Z`
    const catches = raw
      .prepare(`SELECT p.original_owner_id AS catcher_id, p.species_id, p.shiny, p.caught_at,
          COALESCE(u.display_name, u.username) AS name
        FROM pokemon_instances p JOIN users u ON u.id = p.original_owner_id
        WHERE p.caught_at >= ? AND p.caught_at < ?
        ORDER BY p.caught_at ASC`)
      .all(start, end)
    const newDex = raw
      .prepare('SELECT COUNT(*) AS count FROM dex WHERE caught > 0 AND first_at >= ? AND first_at < ?')
      .get(start, end).count

    const trainerCounts = new Map()
    for (const entry of catches) {
      const trainer = trainerCounts.get(entry.catcher_id) ?? { name: entry.name, count: 0 }
      trainer.count += 1
      trainerCounts.set(entry.catcher_id, trainer)
    }
    const topTrainers = [...trainerCounts.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 3)

    let rarest = null
    for (const entry of catches) {
      const species = getPokemonById(entry.species_id)
      const rarity = species?.rarity ?? 'common'
      const rank = rarityOrder.get(rarity) ?? 0
      if (!rarest || rank > rarest.rank) {
        rarest = { rank, rarity, species, name: entry.name, extra: 0 }
      } else if (rank === rarest.rank) {
        rarest.extra += 1
      }
    }

    return {
      day,
      total: catches.length,
      trainers: trainerCounts.size,
      shinies: catches.filter((entry) => entry.shiny > 0),
      newDex,
      topTrainers,
      rarest,
    }
  }

  function buildText(stats) {
    const lines = [
      `📰 Catch Digest · ${shortDay(stats.day)}`,
      `Catches: ${stats.total} · Trainers: ${stats.trainers} · Shinies: ${stats.shinies.length} · New dex: ${stats.newDex}`,
    ]
    if (stats.topTrainers.length > 0) {
      lines.push('', 'Top trainers')
      stats.topTrainers.forEach((trainer, index) => lines.push(`${index + 1}. ${trainer.name} – ${trainer.count}`))
    }
    if (stats.rarest) {
      const { species, rarity, name, extra } = stats.rarest
      const label = rarities[rarity]?.label ?? rarity
      lines.push('', `Rarest catch: ${pokemonDisplayName(species)} (${label}) – ${name}${extra > 0 ? ` (+${extra} more)` : ''}`)
    }
    if (stats.shinies.length > 0) {
      lines.push('', '✨ Shinies')
      for (const entry of stats.shinies.slice(0, SHINY_LIMIT)) {
        const species = getPokemonById(entry.species_id)
        lines.push(`#${String(entry.species_id).padStart(3, '0')} ${pokemonDisplayName(species)} – ${entry.name}`)
      }
      if (stats.shinies.length > SHINY_LIMIT) lines.push(`…and ${stats.shinies.length - SHINY_LIMIT} more`)
    }
    return lines.join('\n')
  }

  function buildCard(stats) {
    const shinyItems = stats.shinies.slice(0, SHINY_LIMIT).map((entry) => {
      const species = getPokemonById(entry.species_id)
      return {
        label: `#${String(entry.species_id).padStart(3, '0')} ${pokemonDisplayName(species)}`,
        value: entry.name,
      }
    })
    if (stats.shinies.length > SHINY_LIMIT) {
      shinyItems.push({ label: '…', value: `+${stats.shinies.length - SHINY_LIMIT} more` })
    }
    const top = stats.topTrainers
    const rarestLabel = stats.rarest
      ? `${pokemonDisplayName(stats.rarest.species)} (${rarities[stats.rarest.rarity]?.label ?? stats.rarest.rarity})`
      : null
    return card({
      eyebrow: `Catch digest · ${shortDay(stats.day)}`,
      title: `📰 Catch Digest · ${shortDay(stats.day)}`,
      media: { kind: 'emoji', emoji: '📰' },
      aside: { value: String(stats.total), label: 'Catches' },
      blocks: [
        {
          kind: 'stats',
          items: [
            { label: 'Catches', value: String(stats.total) },
            { label: 'Trainers', value: String(stats.trainers) },
            { label: 'Shinies', value: String(stats.shinies.length) },
            { label: 'New dex', value: String(stats.newDex) },
          ],
        },
        ...(top.length > 0
          ? [{
              kind: 'ranking',
              items: top.map((trainer, index) => ({
                rank: index + 1,
                name: trainer.name,
                value: String(trainer.count),
                progress: top[0].count > 0 ? trainer.count / top[0].count : 0,
              })),
            }]
          : []),
        ...(stats.rarest
          ? [{
              kind: 'fields',
              items: [{
                label: 'Rarest catch',
                value: `${rarestLabel} – ${stats.rarest.name}${stats.rarest.extra > 0 ? ` (+${stats.rarest.extra} more)` : ''}`,
              }],
            }]
          : []),
        ...(shinyItems.length > 0 ? [{ kind: 'fields', items: shinyItems }] : []),
      ],
      footer: 'UTC day · /stats for your numbers',
    })
  }

  async function post() {
    if (!enabled) return { status: 'disabled' }
    if (!channelId) return { status: 'no_channel' }
    const day = latestDigestDay(now(), hourUtc)
    const last = lastPostedDay()
    if (last && last >= day) return { status: 'already-posted', day }

    const stats = collect(day)
    if (stats.total === 0) {
      markPosted(day)
      return { status: 'empty', day }
    }

    const content = supportsCards() ? [buildCard(stats)] : buildText(stats)
    const message = await api.sendMessage(channelId, content)
    markPosted(day)
    const messageId = typeof message?.id === 'string' ? message.id : null
    if (messageId) {
      raw
        .prepare(`INSERT INTO bot_messages (id, channel_id, purpose, sent_at, keep)
          VALUES (?, ?, 'digest', ?, 0) ON CONFLICT(id) DO NOTHING`)
        .run(messageId, channelId, now().toISOString())
    }
    return { status: 'posted', day, messageId }
  }

  let running = null
  let timer = null
  // Concurrent triggers (READY plus the interval) share one run.
  function runOnce() {
    if (!running) {
      running = post().finally(() => {
        running = null
      })
    }
    return running
  }

  function start() {
    if (timer || !enabled) return false
    runOnce().catch((error) => log.error?.('Catch digest failed:', error.message))
    timer = setInterval(() => {
      runOnce().catch((error) => log.error?.('Catch digest failed:', error.message))
    }, 60_000)
    timer.unref?.()
    return true
  }

  function stop() {
    if (!timer) return
    clearInterval(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
