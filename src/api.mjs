// Thin wrapper around the Harmony bot REST API.
export function createApi({ apiUrl, token }) {
  async function request(method, path, body) {
    const res = await fetch(apiUrl + path, {
      method,
      headers: {
        Authorization: `Bot ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(`${method} ${path}: ${res.status} ${err.error ?? ''}`.trim())
    }
    return res.status === 204 ? null : res.json()
  }

  return {
    request,
    me: () => request('GET', '/users/@me'),
    sendMessage: (channelId, content, options = {}) =>
      request('POST', `/channels/${channelId}/messages`, { content, ...options }),
    // Answers in the same channel or thread, as a reply to the message.
    reply: (message, content) =>
      request('POST', `/channels/${message.channel_id}/messages`, {
        content,
        reply_to: message.id,
        ...(message.thread_id ? { thread_id: message.thread_id } : {}),
      }),
  }
}
