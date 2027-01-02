export function createWorktreeNameTimers(delay: number) {
  let poll: ReturnType<typeof setInterval> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  function stopPoll() {
    clearInterval(poll)
    poll = undefined
  }
  function cancelRetry() {
    clearTimeout(retry)
    retry = undefined
  }
  return {
    stopPoll,
    cancelRetry,
    startPoll(refresh: () => void) {
      if (!disposed && poll === undefined) {
        poll = setInterval(refresh, delay)
      }
    },
    scheduleRetry(read: () => void) {
      if (disposed) {
        return
      }
      cancelRetry()
      retry = setTimeout(() => {
        retry = undefined
        read()
      }, delay)
    },
    dispose() {
      disposed = true
      stopPoll()
      cancelRetry()
    }
  }
}
