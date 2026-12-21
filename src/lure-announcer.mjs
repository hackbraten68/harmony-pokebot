// Posts a short notice to every configured channel when a rare or legendary
// lure is activated. Failures are isolated per channel.
import { card } from './cards.mjs'

export function createLureAnnouncer({
  api,
  channelIds = [],
  supportsCards = () => false,
  log = console,
} = {}) {
  if (!api || typeof api.sendMessage !== 'function') {
    throw new TypeError('Harmony API with sendMessage is required')
  }
  if (!Array.isArray(channelIds)) throw new TypeError('channelIds must be an array')
  const channels = [...new Set(channelIds.map((id) => String(id).trim()).filter(Boolean))]

  async function announce({ item, encounter, trainer = null } = {}) {
    if (channels.length === 0 || !item || !encounter) return { sent: 0, failed: 0 }
    const legendary = encounter.kind === 'legendary'
    const baseText = legendary
      ? '🌟 A Legendary Lure was used! The next spawn in this channel is a guaranteed Legendary.'
      : '🧲 A Rare Lure was used! Rare Pokémon are more likely on the next spawn in this channel.'
    const text = trainer?.name ? `${baseText} Activated by ${trainer.name}.` : baseText
    // Cards notify nobody, so the mention is a separate part after the card.
    const mention = trainer?.id ? [{ type: 'mention', userId: trainer.id }] : []

    const content = supportsCards()
      ? [
          card({
            eyebrow: 'Lure activated',
            title: `${item.emoji} ${item.name}`,
            media: { kind: 'emoji', emoji: item.emoji },
            aside: legendary
              ? { value: 'Legendary', label: 'Next spawn' }
              : { value: `×${encounter.multiplier}`, label: 'Rare odds' },
            text,
            footer: 'Good luck, trainers!',
          }),
          ...mention,
        ]
      : mention.length > 0
        ? [{ type: 'text', text }, ...mention]
        : text

    const results = await Promise.allSettled(
      channels.map((channelId) => api.sendMessage(channelId, content)),
    )
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected') {
        log.error(`Lure announcement in ${channels[index]} failed:`, result.reason?.message ?? result.reason)
      }
    }
    return {
      sent: results.filter((result) => result.status === 'fulfilled').length,
      failed: results.filter((result) => result.status === 'rejected').length,
    }
  }

  return { announce, channelIds: channels }
}
