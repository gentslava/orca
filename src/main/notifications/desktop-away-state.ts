import { DESKTOP_AWAY_SECONDS } from '../../shared/app-lifecycle/presence/desktop-away-threshold'

type IdleMonitor = {
  getSystemIdleState(threshold: number): string
  getSystemIdleTime(): number
}

export function warmDesktopIdleMonitor(monitor: IdleMonitor): void {
  if (process.platform === 'linux') {
    // Chromium 156 lazily sends ext_idle_notifier_v1.get_idle_notification(5000) without calling
    // connection_->Flush(); warming up before window creation lets first-window Wayland traffic flush it.
    try {
      monitor.getSystemIdleTime()
    } catch {
      // Best-effort warmup must never fail startup.
    }
  }
}

export function readDesktopAwayState(
  monitor: IdleMonitor,
  thresholdSeconds = DESKTOP_AWAY_SECONDS
): boolean | undefined {
  try {
    const state = monitor.getSystemIdleState(thresholdSeconds)
    if (state === 'locked' || state === 'idle') {
      return true
    }
    const idle = monitor.getSystemIdleTime()
    return Number.isFinite(idle) && idle >= 0 ? idle >= thresholdSeconds : undefined
  } catch {
    // Unknown presence must not silence a phone.
    return undefined
  }
}
