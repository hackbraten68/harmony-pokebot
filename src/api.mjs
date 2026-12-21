// Thin wrapper around the Harmony bot REST API.
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000
const INTERACTION_ACK_TIMEOUT_MS = 3_000

export function createApi({
  apiUrl,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
}) {
  const pendingRequests = new Set()

  async function request(method, path, body, { timeoutMs: requestTimeout = timeoutMs } = {}) {
    if (!Number.isSafeInteger(requestTimeout) || requestTimeout <= 0) {
      throw new TypeError('request timeout must be a positive integer')
    }
    const controller = new AbortController()
    pendingRequests.add(controller)
    const timeout = setTimeout(() => controller.abort(), requestTimeout)

    try {
      const res = await fetchImpl(apiUrl + path, {
        method,
        headers: {
          Authorization: `Bot ${token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(`${method} ${path}: ${res.status} ${err.error ?? ''}`.trim())
      }
      return res.status === 204 ? null : await res.json()
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`${method} ${path}: request aborted`, { cause: error })
      }
      throw error
    } finally {
      clearTimeout(timeout)
      pendingRequests.delete(controller)
    }
  }

  return {
    request,
    me: () => request('GET', '/users/@me'),
    registerCommands: (definitions) => request('PUT', '/commands', definitions),
    listEmojis: () => request('GET', '/emojis'),
    listCategories: (serverId) =>
      request('GET', `/servers/${encodeURIComponent(serverId)}/categories`),
    listChannels: (serverId) =>
      request('GET', `/servers/${encodeURIComponent(serverId)}/channels`),
    deferInteraction: (interactionId, { ephemeral = true } = {}) =>
      request(
        'POST',
        `/interactions/${encodeURIComponent(interactionId)}/callback`,
        { type: 5, data: ephemeral ? { flags: 64 } : {} },
        { timeoutMs: INTERACTION_ACK_TIMEOUT_MS },
      ),
    editInteractionResponse: (interactionId, content) =>
      request('PATCH', `/interactions/${encodeURIComponent(interactionId)}/response`, { content }),
    respondToInteraction: (interactionId, content) =>
      request('POST', `/interactions/${encodeURIComponent(interactionId)}/callback`, {
        type: 4,
        data: { content, flags: 64 },
      }),
    abortPendingRequests: () => {
      for (const controller of pendingRequests) controller.abort()
    },
    sendMessage: (channelId, content, options = {}) =>
      request('POST', `/channels/${channelId}/messages`, { content, ...options }),
    // Edits one of the bot's own messages, identified by message ID alone.
    editMessage: (messageId, content) =>
      request('PATCH', `/messages/${encodeURIComponent(messageId)}`, { content }),
    deleteMessage: (messageId) =>
      request('DELETE', `/messages/${encodeURIComponent(messageId)}`),
    // Answers in the same channel or thread, as a reply to the message.
    reply: (message, content) =>
      request('POST', `/channels/${message.channel_id}/messages`, {
        content,
        reply_to: message.id,
        ...(message.thread_id ? { thread_id: message.thread_id } : {}),
      }),
  }
}
