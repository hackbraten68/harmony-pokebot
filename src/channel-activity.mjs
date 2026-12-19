const TEXT_CHANNEL_TYPES = new Set(['text', 'announcement', 'server_text', 'guild_text'])

function isHumanMessage(message, botId) {
  const author = message?.author
  if (!author || typeof author.id !== 'string' || author.bot === true) return false
  if (botId && author.id === botId) return false
  if (message.is_system === true || message.system === true) return false

  const messageType = message.type
  return messageType === undefined || messageType === 0 || messageType === 'default'
}

function isTextChannelMessage(message) {
  if (message.thread_id || message.is_thread === true) return false
  const type = message.channel_type ?? message.channel?.type
  if (type === undefined || type === null) return true
  if (type === 0) return true
  return typeof type === 'string' && TEXT_CHANNEL_TYPES.has(type.toLowerCase())
}

export function shouldTrackChannelActivity(message, { botId, spawnChannels = [] } = {}) {
  if (!isHumanMessage(message, botId)) return false
  if (typeof message.channel_id !== 'string' || message.channel_id.trim() === '') return false
  if (!isTextChannelMessage(message)) return false
  if (!Array.isArray(spawnChannels)) throw new TypeError('spawnChannels must be an array')
  if (spawnChannels.length > 0 && !spawnChannels.includes(message.channel_id)) return false
  return true
}

function messageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  const parts = Array.isArray(content)
    ? content
    : Array.isArray(message?.content_raw)
      ? message.content_raw
      : []
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
}

/** Anti-spam filter for chat-activity coins: a real human text message of some length. */
export function qualifiesForChatCoins(message, { botId, minLength = 5 } = {}) {
  if (!isHumanMessage(message, botId)) return false
  if (typeof message.id !== 'string' || message.id.trim() === '') return false
  if (typeof message.channel_id !== 'string' || message.channel_id.trim() === '') return false
  if (!isTextChannelMessage(message)) return false
  return messageText(message).replace(/\s+/g, '').length >= minLength
}
