// Stop accepting gateway work and close persistent resources on process signals.
export function createShutdownHandler({ api, scheduler, gateway, database, log = console }) {
  let handled = false

  return (signal) => {
    if (handled) return
    handled = true
    log.log(`Shutting down (${signal})`)

    try {
      api?.abortPendingRequests?.()
    } catch (error) {
      log.error('Failed to abort pending API requests:', error.message)
    }

    try {
      scheduler?.stop()
    } catch (error) {
      log.error('Failed to stop spawn scheduler:', error.message)
    }

    try {
      gateway.stop()
    } catch (error) {
      log.error('Failed to stop gateway:', error.message)
    }

    try {
      database.close()
    } catch (error) {
      log.error('Failed to close database:', error.message)
    }
  }
}
