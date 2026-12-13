import { CodexAutoResetSchedule } from './codex-auto-reset-schedule'
import { RateLimitServiceFetchQueue } from './service-fetch-queue'
import {
  collectActiveProviderStates,
  computeNextFailureRetryAt,
  dueScheduledFailureRetryProviders,
  planActiveWindowRefresh,
  shouldRefreshAntigravityReading
} from './service-poll-scheduler'
import {
  canBootstrapVisibleRateLimitWindow,
  isCodexFullGateRecent,
  isWatchedRateLimitWindow
} from './service-window-lifecycle'
import { providerDisabledUsageSnapshot } from './disabled-usage-snapshot'
import {
  DEFERRED_STARTUP_ACTIVE_REFRESH_MS,
  normalizePollingInterval,
  type ActiveProviderState,
  type ActiveRateLimitProvider,
  type ActiveWindowRefreshPlan
} from './service-types'

export abstract class RateLimitServicePolling extends RateLimitServiceFetchQueue {
  private readonly codexAutoReset = new CodexAutoResetSchedule()
  setCodexAutoResetPoller(poller: (() => Promise<void>) | null): void {
    if (this.codexAutoReset.set(poller)) {
      this.syncPollTimer()
    }
  }

  protected pendingOrDisabledSnapshot(provider: 'opencode-go' | 'minimax' | 'zcode') {
    return this.isProviderUsageEnabled(provider)
      ? this.withFetchingStatus(null, provider)
      : providerDisabledUsageSnapshot(provider)
  }

  setPollingInterval(ms: number): void {
    this.pollInterval = normalizePollingInterval(ms)
    this.pollScheduler.clear()
    this.pollScheduler.markRegularPoll(Date.now())
    this.syncPollTimer()
  }

  protected override onFetchQueueSettled(): void {
    this.syncPollTimer()
  }

  protected syncPollTimer(): void {
    this.pollScheduler.sync({
      isStopped: () => this.publicationStopped,
      isWatched: () => this.shouldBackgroundPoll(),
      pollInterval: this.pollInterval,
      nextFailureRetryAt: (now) =>
        computeNextFailureRetryAt({
          now,
          fetchThrewAt: this.fetchThrewAt,
          isWithinRefetchLimit: (since) => this.isWithinRefetchLimit(since),
          activeProviders: this.getActiveProviderState(),
          isRetryAfterActive: (limits) => this.isRetryAfterActive(limits),
          shouldSkipAutomatedFetch: (provider, limits) =>
            this.shouldSkipAutomatedFetch(provider, limits),
          isAntigravityLaneBusy: this.isAntigravityLaneBusy(),
          isFetching: this.isFetching,
          streaks: this.activeFailureStreakByProvider,
          lastRetryAt: this.lastActiveFailureRetryAtByProvider
        }),
      nextBackgroundTaskAt: (now) => this.codexAutoReset.dueAt(now),
      onBackgroundTask: () => this.codexAutoReset.run(),
      onRegularPoll: () => this.fetchAll(),
      onFailureRetry: () => this.runScheduledFailureRetries(),
      resync: () => this.syncPollTimer()
    })
  }

  protected stopTimer(): void {
    this.pollScheduler.stop()
  }

  protected scheduleDeferredStartupRefresh(): void {
    this.clearDeferredStartupRefresh()
    this.deferredStartupRefreshTimer = setTimeout(() => {
      this.deferredStartupRefreshTimer = null
      void this.refreshIfWatched({ allowVisibleBootstrap: true })
    }, DEFERRED_STARTUP_ACTIVE_REFRESH_MS)
  }

  protected clearDeferredStartupRefresh(): void {
    if (this.deferredStartupRefreshTimer) {
      clearTimeout(this.deferredStartupRefreshTimer)
      this.deferredStartupRefreshTimer = null
    }
  }

  protected canBootstrapVisibleWindow(): boolean {
    return canBootstrapVisibleRateLimitWindow(this.mainWindow, this.getActiveProviderState())
  }

  protected shouldBackgroundPoll(): boolean {
    return isWatchedRateLimitWindow(this.usageViewers, this.mainWindow)
  }

  protected getActiveProviderState(): ActiveProviderState[] {
    return collectActiveProviderStates(
      this.state,
      (provider) => this.isProviderActiveForPolling(provider),
      this.isClaudeOAuthUsageEnabled()
    )
  }

  protected getActiveWindowRefreshPlan(now: number): ActiveWindowRefreshPlan {
    return planActiveWindowRefresh({
      now,
      activeProviders: this.getActiveProviderState(),
      codexGateIsRecent: (limits) =>
        isCodexFullGateRecent(
          this.lastCodexFullGate,
          this.codexFetchGeneration,
          this.codexFetchTarget,
          limits,
          now
        ),
      isAntigravityLaneBusy: this.isAntigravityLaneBusy(),
      shouldSkipAutomatedFetch: (provider, limits) =>
        this.shouldSkipAutomatedFetch(provider, limits),
      providerCheckedAt: (provider, limits) => this.providerCheckedAt(provider, limits),
      isRetryAfterActive: (limits) => this.isRetryAfterActive(limits),
      failureRetryDue: (provider) => this.failureRetryDue(provider, now)
    })
  }

  protected async runActiveWindowRefreshPlan(plan: ActiveWindowRefreshPlan): Promise<void> {
    if (plan.kind === 'none' || this.isWithinRefetchLimit(this.fetchThrewAt)) {
      return
    }
    if (plan.kind === 'full') {
      const now = Date.now()
      for (const { provider, limits } of this.getActiveProviderState()) {
        if (
          limits?.status === 'error' &&
          !this.shouldSkipAutomatedFetch(provider, limits) &&
          (provider === 'antigravity' ? !this.isAntigravityLaneBusy() : !this.isFetching)
        ) {
          this.lastActiveFailureRetryAtByProvider[provider] = now
        }
      }
      await this.fetchAll({ startedAt: now })
      return
    }
    const sharedProviders = plan.providers.filter((provider) => provider !== 'antigravity')
    if (plan.providers.includes('antigravity') && !this.isAntigravityLaneBusy()) {
      this.lastActiveFailureRetryAtByProvider.antigravity = Date.now()
      void this.fetchAntigravityOnly().catch(() => {})
    }
    if (sharedProviders.length === 0 || this.isFetching) {
      return
    }
    const now = Date.now()
    for (const provider of sharedProviders) {
      this.lastActiveFailureRetryAtByProvider[provider] = now
    }
    const singleFetchers: Partial<Record<ActiveRateLimitProvider, () => Promise<void>>> = {
      claude: () => this.fetchClaudeOnly(),
      codex: () => this.fetchCodexOnly(),
      kimi: () => this.fetchKimiOnly(),
      grok: () => this.fetchGrokOnly()
    }
    for (const provider of sharedProviders) {
      await singleFetchers[provider]?.()
    }
  }

  reconcileProviderUsage(options: { triggerRefresh?: boolean } = {}): boolean {
    return this.reconcileProviderUsageInternal(options).reEnabled
  }

  protected reconcileProviderUsageInternal(options: { triggerRefresh?: boolean } = {}): {
    reEnabled: boolean
    sharedReEnabled: boolean
    antigravityReEnabled: boolean
  } {
    const {
      nextState,
      stateChanged,
      reEnabled,
      sharedReEnabled,
      antigravityReEnabled,
      configuredOnlyChanged
    } = this.providerUsageGate.reconcileState(this.state, this.usageViewers > 0, (provider) => {
      this.activeFailureStreakByProvider[provider] = 0
      if (provider === 'antigravity') {
        this.antigravityFetchQueued = null
        this.antigravityFetchStartedAt = 0
        this.antigravityTargetUsageReads.abortAll()
        if (this.isAntigravityFetching) {
          this.antigravityInFlightAborted = true
        }
      }
    })

    if (stateChanged) {
      this.updateState(nextState)
    }
    this.syncPollTimer()
    if (
      options.triggerRefresh !== false &&
      (reEnabled || configuredOnlyChanged) &&
      this.shouldBackgroundPoll()
    ) {
      const now = Date.now()
      if (antigravityReEnabled) {
        this.triggerAntigravityLaneRefresh(now)
      }
      if (sharedReEnabled || configuredOnlyChanged) {
        if (this.isFetching) {
          if (configuredOnlyChanged || this.getActiveWindowRefreshPlan(now).kind !== 'none') {
            this.fullFetchQueued ??= { force: false }
          }
        } else if (configuredOnlyChanged) {
          void this.fetchAll().catch(() => {})
        } else {
          void this.refreshIfWatched()
        }
      }
    }
    return { reEnabled, sharedReEnabled, antigravityReEnabled }
  }

  protected shouldRefreshAntigravityNow(now: number): boolean {
    const limits = this.state.antigravity
    return shouldRefreshAntigravityReading({
      active: this.isProviderActiveForPolling('antigravity'),
      limits,
      now,
      shouldSkipAutomatedFetch: this.shouldSkipAutomatedFetch('antigravity', limits),
      checkedAt: limits ? this.providerCheckedAt('antigravity', limits) : null,
      isRetryAfterActive: this.isRetryAfterActive(limits),
      failureRetryDue: this.failureRetryDue('antigravity', now)
    })
  }

  protected triggerAntigravityLaneRefresh(now: number): void {
    if (!this.shouldRefreshAntigravityNow(now) || this.isAntigravityLaneBusy()) {
      return
    }
    if (this.state.antigravity?.status === 'error') {
      this.lastActiveFailureRetryAtByProvider.antigravity = now
    }
    void this.fetchAntigravityOnly().catch(() => {})
  }

  private async runScheduledFailureRetries(): Promise<void> {
    if (!this.shouldBackgroundPoll() || this.publicationStopped) {
      return
    }
    const now = Date.now()
    const providers = dueScheduledFailureRetryProviders({
      activeProviders: this.getActiveProviderState(),
      isRetryAfterActive: (limits) => this.isRetryAfterActive(limits),
      shouldSkipAutomatedFetch: (p, limits) => this.shouldSkipAutomatedFetch(p, limits),
      failureRetryDue: (p) => this.failureRetryDue(p, now)
    })
    if (providers.length > 0) {
      await this.runActiveWindowRefreshPlan({ kind: 'providers', providers })
    }
  }

  protected refreshChangedCredentialProviders(isAllowed = (): boolean => true): Promise<void> {
    const canContinue = (): boolean => !this.publicationStopped && isAllowed()
    return this.credentialChangeWatcher.refreshAndDispatch({
      getLimits: (p) => this.state[p],
      canContinue,
      isEligible: (p) =>
        canContinue() &&
        this.isProviderActiveForPolling(p) &&
        (p !== 'claude' || this.isClaudeOAuthUsageEnabled()) &&
        !this.isRetryAfterActive(this.state[p]) &&
        !this.shouldSkipAutomatedFetch(p, this.state[p]),
      resetBackoff: (p, now) => {
        this.activeFailureStreakByProvider[p] = 0
        this.lastActiveFailureRetryAtByProvider[p] = now
      },
      canDeferToFullPlan: (now) =>
        !this.isFetching &&
        !this.isWithinRefetchLimit(this.fetchThrewAt) &&
        this.getActiveWindowRefreshPlan(now).kind === 'full',
      fetchProvider: (p) =>
        p === 'claude'
          ? this.fetchClaudeOnly({ force: true })
          : p === 'codex'
            ? this.fetchCodexOnly({ force: true })
            : this.fetchKimiOnly({ force: true })
    })
  }

  protected async refreshIfWatched(options?: { allowVisibleBootstrap?: boolean }): Promise<void> {
    const isAllowed = (): boolean =>
      this.shouldBackgroundPoll() ||
      (options?.allowVisibleBootstrap === true && this.canBootstrapVisibleWindow())
    if (isAllowed()) {
      await this.refreshChangedCredentialProviders(isAllowed)
      if (!this.publicationStopped && isAllowed()) {
        await this.runActiveWindowRefreshPlan(this.getActiveWindowRefreshPlan(Date.now()))
      }
    }
  }

  invalidateDeepSeekCredentialState(): void {
    this.providerUsageGate.clearSuspendedReading('deepseek')
    this.deepseekFetchGeneration += 1
    this.updateState({
      ...this.state,
      deepseek: this.isProviderUsageEnabled('deepseek')
        ? this.withFetchingStatus(null, 'deepseek')
        : providerDisabledUsageSnapshot('deepseek')
    })
  }
}
