// Harmony bot gateway client: identify, heartbeat, dispatch, reconnect.
// Protocol reference: harmony/docs/build/gateway.md
export function createGateway({
  gatewayUrl,
  token,
  onReady,
  onEvent,
  log = console,
  WebSocketImpl = globalThis.WebSocket,
}) {
  let ws = null
  let heartbeat = null
  let reconnectTimer = null
  let attempt = 0
  let stopped = false

  function clearHeartbeat() {
    if (heartbeat) clearInterval(heartbeat)
    heartbeat = null
  }

  function scheduleReconnect(code, reason) {
    if (stopped) return
    // 4001 and 4004 refuse the token; retrying with it fails again, unless the
    // gateway could not check it.
    if (code === 4001) return
    if (code === 4004 && reason !== 'Token verification unavailable') return

    const delay = Math.min(60_000, 1000 * 2 ** attempt++)
    log.log(`Reconnecting in ${delay} ms`)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connect()
    }, delay)
  }

  function connect() {
    if (stopped) return

    let settled = false
    const handleDisconnect = (code, reason) => {
      if (settled) return
      settled = true
      clearHeartbeat()
      log.log(`Gateway closed: ${code} ${reason}`)
      scheduleReconnect(code, reason)
    }

    ws = new WebSocketImpl(gatewayUrl)

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ op: 2, d: { token } }))
    })

    ws.addEventListener('message', (event) => {
      let payload
      try {
        payload = JSON.parse(event.data)
      } catch {
        return
      }

      const { op, t, d } = payload
      if (op !== 0) return // op 11 acknowledges a heartbeat

      if (t === 'READY') {
        attempt = 0
        clearHeartbeat()
        heartbeat = setInterval(() => ws.send(JSON.stringify({ op: 1 })), d.heartbeat_interval)
        onReady?.(d)
        return
      }

      Promise.resolve(onEvent?.(t, d)).catch((err) => log.error(`Event ${t} failed:`, err.message))
    })

    ws.addEventListener('close', (event) => handleDisconnect(event.code, event.reason))

    // A failed connect emits only an error, no close event.
    ws.addEventListener('error', () => handleDisconnect(1006, 'Connection error'))
  }

  return {
    start: connect,
    stop() {
      stopped = true
      clearHeartbeat()
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = null
      ws?.close(1000)
    },
  }
}
