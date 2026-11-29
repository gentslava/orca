import { join, relative } from 'node:path'
import type {
  ProviderRateLimits,
  RateLimitRuntimeTarget
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import { getAntigravityAccountService } from '../../antigravity/native-account-host'
import { fetchAntigravityRateLimits } from '../providers/antigravity/antigravity-usage-fetcher'
import { deriveMostConstrainedWindow } from '../rate-limit-bucket-summary'
import { localAccountRuntimeTargetKey } from '../../../shared/agent-accounts/local-account-runtime'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { formatAgyErrorForDisplay } from '../providers/antigravity/antigravity-usage-error'
import { hostShellEnvironment } from '../../runtime/agent-session/environment/structured-agent-shell-environment'
import { resolveLoginShellEnvironment } from '../../startup/shell-environment/login-shell-environment'

const MAX_ANTIGRAVITY_USAGE_AGE_MS = 30 * 60_000

type AntigravityUsageReceipt = {
  target: RateLimitRuntimeTarget
  login: string
  limits: ProviderRateLimits
}

async function antigravityUsageEnvironment(): Promise<NodeJS.ProcessEnv> {
  // A repaired or reinstalled macOS CLI can move ahead of an older install in the login PATH.
  const env =
    process.platform === 'darwin'
      ? await resolveLoginShellEnvironment({ startedAfter: Date.now() })
      : await hostShellEnvironment()
  const accountHome = getAppEnvironment().getPath('home')
  const shellHome = env.HOME ?? env.USERPROFILE ?? accountHome
  const geminiHome = env.GEMINI_HOME ?? join(shellHome, '.gemini')
  if (relative(join(accountHome, '.gemini'), geminiHome) !== '') {
    throw new Error('The Antigravity CLI uses a different account directory on this host.')
  }
  return env
}

export class AntigravityCliQuota {
  private antigravityUsage: AntigravityUsageReceipt | null = null
  private lastFailure: ProviderRateLimits | null = null
  private targetKey: string | undefined
  private expirationTimer: ReturnType<typeof setTimeout> | undefined
  private antigravityRead: {
    target: string
    controller: AbortController
    work: Promise<void>
  } | null = null
  constructor(
    private readonly readProxySettings: () => NetworkProxySettings | undefined,
    private readonly onChange: () => void
  ) {}

  refresh(target: RateLimitRuntimeTarget): Promise<void> {
    const targetKey = localAccountRuntimeTargetKey(target)
    if (this.antigravityRead?.target === targetKey) {
      return this.antigravityRead.work
    }
    if (targetKey !== this.targetKey) {
      this.clear()
      this.targetKey = targetKey
    }
    const previousFailure = this.lastFailure
    const controller = new AbortController()
    const work = this.readAntigravityCli(target, controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          if (this.lastFailure === previousFailure) {
            this.lastFailure = {
              provider: 'antigravity',
              session: null,
              weekly: null,
              updatedAt: Date.now(),
              error:
                formatAgyErrorForDisplay(error instanceof Error ? error.message : '') ??
                'Antigravity quota could not be refreshed.',
              status: 'error'
            }
          }
          this.onChange()
        }
        throw error
      })
      .finally(() => {
        if (this.antigravityRead?.controller === controller) {
          this.antigravityRead = null
        }
      })
    this.antigravityRead = { target: targetKey, controller, work }
    return work
  }

  private async readAntigravityCli(
    target: RateLimitRuntimeTarget,
    signal: AbortSignal
  ): Promise<void> {
    const accounts = await getAntigravityAccountService(target)
    const login = await accounts.readUsageLogin()
    if (signal.aborted) {
      return
    }
    if (!login) {
      throw new Error('Sign in to Antigravity on this host before refreshing its quota.')
    }
    const limits = await fetchAntigravityRateLimits({
      signal,
      target,
      ...(target.runtime === 'host' ? { resolveEnvironment: antigravityUsageEnvironment } : {}),
      networkProxySettings: this.readProxySettings()
    })
    if (signal.aborted) {
      return
    }
    if (login !== (await accounts.readUsageLogin())) {
      throw new Error('The Antigravity account changed during refresh. Refresh again.')
    }
    if (signal.aborted) {
      return
    }
    if (limits.status !== 'ok') {
      this.lastFailure = {
        provider: 'antigravity',
        session: null,
        weekly: null,
        updatedAt: limits.updatedAt,
        error: limits.error,
        status: 'error',
        usageMetadata: limits.usageMetadata
      }
      throw new Error(limits.error ?? 'Antigravity did not return quota.')
    }
    this.lastFailure = null
    this.antigravityUsage = { target, login, limits }
    clearTimeout(this.expirationTimer)
    this.expirationTimer = setTimeout(
      () => {
        this.expirationTimer = undefined
        this.antigravityUsage = null
        this.onChange()
      },
      Math.max(0, limits.updatedAt + MAX_ANTIGRAVITY_USAGE_AGE_MS - Date.now())
    )
    this.onChange()
  }

  clear(): void {
    this.antigravityRead?.controller.abort()
    this.antigravityRead = null
    clearTimeout(this.expirationTimer)
    this.expirationTimer = undefined
    this.antigravityUsage = null
    this.lastFailure = null
    this.targetKey = undefined
  }

  async getCurrent(): Promise<ProviderRateLimits | null> {
    const reading = this.antigravityUsage
    if (!reading || Date.now() - reading.limits.updatedAt >= MAX_ANTIGRAVITY_USAGE_AGE_MS) {
      return this.lastFailure
    }
    const account = await getAntigravityAccountService(reading.target)
    const login = await account.readUsageLogin().catch(() => null)
    if (reading !== this.antigravityUsage || login !== reading.login) {
      return this.lastFailure
    }
    const now = Date.now()
    const buckets = reading.limits.buckets?.filter(
      (bucket) => bucket.resetsAt === null || bucket.resetsAt > now
    )
    if (!buckets?.length) {
      return this.lastFailure
    }
    return {
      ...reading.limits,
      buckets,
      session: deriveMostConstrainedWindow(
        buckets.filter((bucket) => bucket.windowMinutes === 300)
      ),
      weekly: deriveMostConstrainedWindow(
        buckets.filter((bucket) => bucket.windowMinutes === 10_080)
      )
    }
  }
}
