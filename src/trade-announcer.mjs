// Public channel notifications for trade invites, completions and cancellations.
// Mirrors the spawn-message pattern: one message is sent when the trade opens
// (mentioning the invited partner) and edited in place when the trade ends.

import { card } from './cards.mjs'
import { DEFAULT_EVENT_ANIMATION_URLS, resolveEventAnimation } from './config.mjs'

function formatPokemonTag(offer) {
  if (!offer) return 'Pokémon'
  return `${offer.shiny ? '✨ ' : ''}${offer.name} (#${offer.shortId})`
}

export function createTradeAnnouncer({
  api,
  database,
  tradeService,
  config = {},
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

  function exchangeAnimationPart() {
    const animations = config?.game?.eventAnimations ?? DEFAULT_EVENT_ANIMATION_URLS
    const url = resolveEventAnimation(animations, 'trade')
    return url ? { type: 'file', url, fileType: 'image', altText: 'Pokémon trade animation' } : null
  }

  async function handleOpened(trade) {
    if (!trade?.channelId) return
    const text = `🤝 **${trade.initiator.name}** invited **${trade.partner.name}** to trade (code \`${trade.id}\`). Accept with \`/trade action:accept code:${trade.id}\`.`
    const mention = [{ type: 'mention', userId: trade.partner.id }]
    const content = supportsCards()
      ? [
          card({
            eyebrow: `Trade request · #${trade.id}`,
            title: `🤝 ${trade.initiator.name} ⇄ ${trade.partner.name}`,
            media: { kind: 'emoji', emoji: '🤝' },
            aside: { value: trade.id, label: 'Code' },
            text: `Accept with /trade action:accept code:${trade.id}`,
            footer: 'Expires in 10 minutes · Both trainers must confirm the final offer',
          }),
          ...mention,
        ]
      : [{ type: 'text', text }, ...mention]

    const message = await api.sendMessage(trade.channelId, content)
    if (typeof message?.id === 'string') {
      tradeService?.setTradeMessageId?.(trade.id, message.id)
      database.raw
        .prepare(`INSERT INTO bot_messages (id, channel_id, purpose, sent_at, keep)
          VALUES (?, ?, 'trade', ?, 0) ON CONFLICT(id) DO NOTHING`)
        .run(message.id, trade.channelId, now().toISOString())
    }
  }

  async function handleCompleted(trade) {
    if (!trade?.messageId || typeof api.editMessage !== 'function') return
    const left = formatPokemonTag(trade.initiatorOffer)
    const right = formatPokemonTag(trade.partnerOffer)
    const anim = exchangeAnimationPart()
    const content = supportsCards()
      ? [
          card({
            eyebrow: `Trade complete · #${trade.id}`,
            title: `🤝 ${trade.initiator.name} ⇄ ${trade.partner.name}`,
            media: { kind: 'emoji', emoji: '🤝' },
            aside: { value: `-${trade.feePerPlayer}`, label: 'Fee each' },
            blocks: [
              {
                kind: 'fields',
                items: [
                  { label: trade.initiator.name, value: `sent ${left} → received ${right}` },
                  { label: trade.partner.name, value: `sent ${right} → received ${left}` },
                ],
              },
            ],
            footer: 'Pokédex updated · Traded Pokémon are permanently bound',
          }),
          ...(anim ? [anim] : []),
        ]
      : anim
        ? [
            {
              type: 'text',
              text: `🤝 Trade \`${trade.id}\` completed! **${trade.initiator.name}** (${left}) ⇄ **${trade.partner.name}** (${right}).`,
            },
            anim,
          ]
        : `🤝 Trade \`${trade.id}\` completed! **${trade.initiator.name}** (${left}) ⇄ **${trade.partner.name}** (${right}).`

    await api.editMessage(trade.messageId, content)
  }

  async function handleCancelled(trade) {
    if (!trade?.messageId || typeof api.editMessage !== 'function') return
    const content = supportsCards()
      ? [
          card({
            eyebrow: `Trade cancelled · #${trade.id}`,
            title: `✖️ ${trade.initiator.name} ⇄ ${trade.partner.name}`,
            media: { kind: 'emoji', emoji: '✖️' },
            text: 'This trade was cancelled. No coins or Pokémon were exchanged.',
          }),
        ]
      : `✖️ Trade \`${trade.id}\` between **${trade.initiator.name}** and **${trade.partner.name}** was cancelled.`
    await api.editMessage(trade.messageId, content)
  }

  function handleEvent(event) {
    if (!event?.trade) return Promise.resolve()
    const task =
      event.type === 'opened'
        ? handleOpened(event.trade)
        : event.type === 'completed'
          ? handleCompleted(event.trade)
          : event.type === 'cancelled'
            ? handleCancelled(event.trade)
            : Promise.resolve()
    return Promise.resolve(task).catch((err) => {
      log.error(`Trade announcement (${event.type}) failed:`, err.message)
    })
  }

  return { handleEvent }
}
