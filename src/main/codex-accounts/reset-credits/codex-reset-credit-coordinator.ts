import type {
  CodexAutomaticResetPolicy,
  CodexAutomaticResetKind
} from '#shared/agent-accounts/codex/codex-automatic-reset-policy'
import { randomUUID } from 'node:crypto'
import type {
  CodexManagedAccount,
  CodexExpiringResetStatus,
  CodexManagedAccountSummary,
  CodexRateLimitAccountsState
} from '../../../shared/agent-accounts/managed-account-types'
import {
  buildCodexResetOfferRevision,
  type CodexResetCreditExpectedScope,
  type ShownCodexResetOffer
} from '../../../shared/agent-accounts/codex/codex-reset-credit-scope'
import type {
  CodexRateLimitResetResult,
  RateLimitState,
  RateLimitRuntimeTarget,
  ShownCodexResetResult
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import * as codec from '#shared/agent-accounts/account-cooldown-codec'
import { nextManagedSwitchState } from '../../providers/accounts/automatic-switch-source-recording'
import type { Store } from '../../persistence/loading-store/store'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import type { CodexRuntimeHomeService } from '../runtime-home-service'
import { getSelectedCodexAccountIdForTarget } from '../account-management/runtime-selection'
import { ManagedCodexHomeTemporarilyUnavailableError } from '../managed-homes/host-codex-managed-home-ownership'
import type {
  CodexResetCreditConsumeResult,
  CodexResetCreditConsumedResult
} from '../account-management/codex-account-service-types'
import type { CodexManagedHomePath } from '../managed-homes/codex-managed-home-path'
import {
  CodexResetCreditLedger,
  resetAccountScopeKey,
  resetScopeKey,
  type CodexResetCreditAttempt
} from './codex-reset-credit-ledger'
import {
  canDispatchAutomaticCodexReset,
  CodexResetCreditScopeRejection,
  validateCodexResetCreditScope,
  type CodexResetCreditScopeValidation
} from './codex-reset-credit-scope-validation'

import {
  createAutomaticCodexResetCheck,
  isExpiredAutomaticCodexReset
} from './codex-reset-credit-auto-use'

function sameTarget(left: RateLimitRuntimeTarget, right: RateLimitRuntimeTarget): boolean {
  return left.runtime === right.runtime && left.wslDistro === right.wslDistro
}

type CodexResetCreditCoordinatorDependencies = {
  store: Store
  rateLimits: RateLimitService
  runtimeHome: CodexRuntimeHomeService
  managedHomePaths: CodexManagedHomePath
  serializeMutation: <T>(operation: () => Promise<T>) => Promise<T>
  getSnapshot: () => Promise<CodexRateLimitAccountsState>
  toSummary: (account: CodexManagedAccount) => CodexManagedAccountSummary
  onAutomaticResult: (
    account: CodexManagedAccount,
    status: CodexExpiringResetStatus,
    kind: CodexAutomaticResetKind
  ) => void
}

export class CodexResetCreditCoordinator {
  private readonly ledger: CodexResetCreditLedger
  readonly checkAutomaticCredit: (usageChanged?: boolean) => Promise<void>

  constructor(private readonly dependencies: CodexResetCreditCoordinatorDependencies) {
    this.ledger = new CodexResetCreditLedger(dependencies.store.parts.codexResetCredits)
    this.checkAutomaticCredit = createAutomaticCodexResetCheck({
      store: dependencies.store,
      rateLimits: dependencies.rateLimits,
      ledger: this.ledger,
      onResult: dependencies.onAutomaticResult,
      consume: (key, scope, policy) => this.consume(key, scope, policy)
    })
  }

  consume(
    idempotencyKey: string,
    expectedScope: CodexResetCreditExpectedScope,
    automaticPolicy?: CodexAutomaticResetPolicy
  ): Promise<CodexResetCreditConsumeResult> {
    if (this.ledger.error) {
      return Promise.reject(this.ledger.error)
    }
    // Reuse unresolved account attempts even when provider refresh changes the offer revision.
    const found = this.ledger.findAttemptFor(
      idempotencyKey,
      resetScopeKey(expectedScope),
      resetAccountScopeKey(expectedScope)
    )
    if (!found) {
      return this.startAttempt(
        idempotencyKey,
        expectedScope,
        this.ledger.createFresh(idempotencyKey, expectedScope),
        automaticPolicy
      )
    }
    const { idempotencyKey: attemptKey, attempt: existing } = found
    if (attemptKey === idempotencyKey && existing.scopeKey !== resetScopeKey(expectedScope)) {
      return Promise.reject(new Error('That idempotency key belongs to a different reset scope.'))
    }
    // Preserve the recorded offer and spend key, but answer each caller with its target spelling.
    const replayScope = { ...existing.expectedScope, target: expectedScope.target }
    if (existing.state === 'settled' && existing.settledOutcome) {
      const outcome = existing.settledOutcome
      return this.dependencies.serializeMutation(async () => {
        const { rateLimits } = await this.validateScope(replayScope, {
          kind: 'settledReplay'
        })
        return {
          outcome,
          scope: replayScope,
          codex: await this.dependencies.getSnapshot(),
          rateLimits
        }
      })
    }
    if (isExpiredAutomaticCodexReset(attemptKey, existing.expectedScope)) {
      return Promise.reject(
        new Error('The automatic Codex reset expired before it could be verified.')
      )
    }
    if (existing.promise) {
      const pending = existing.promise as Promise<CodexResetCreditConsumeResult>
      return pending.then((result) => ({
        ...result,
        scope: replayScope,
        rateLimits:
          'outcome' in result
            ? { ...result.rateLimits, codexTarget: replayScope.target }
            : result.rateLimits
      }))
    }
    // Keep the original key and scope so the provider sees one operation.
    return this.startAttempt(attemptKey, replayScope, existing, automaticPolicy)
  }

  /** Spends a reset for this desktop's own window, only while the offer it shows is current. */
  async consumeShown(shown: ShownCodexResetOffer | null): Promise<ShownCodexResetResult> {
    if (this.ledger.error) {
      throw this.ledger.error
    }
    if (!shown) {
      return { outcome: null, state: await this.dependencies.rateLimits.getState() }
    }
    if (shown.accountId !== null) {
      // consume owns the mutation queue; entering it here first would deadlock.
      try {
        const result = await this.consume(randomUUID(), shown)
        return { outcome: 'status' in result ? null : result.outcome, state: result.rateLimits }
      } catch (error) {
        // An attempt with an unknown outcome must stay an error, so the window keeps offering Retry.
        if (
          error instanceof CodexResetCreditScopeRejection &&
          !this.ledger.getUnresolvedKey(resetAccountScopeKey(shown))
        ) {
          return { outcome: null, state: error.rateLimits }
        }
        throw error
      }
    }

    return this.dependencies.serializeMutation(async () => {
      if (this.ledger.error) {
        throw this.ledger.error
      }
      const state = await this.dependencies.rateLimits.getState()
      const target = state.codexTarget
      if (
        !sameTarget(target, shown.target) ||
        getSelectedCodexAccountIdForTarget(this.dependencies.store.getSettings(), target) ||
        !state.codex ||
        buildCodexResetOfferRevision(state.codex) !== shown.offerRevision
      ) {
        return { outcome: null, state }
      }
      if (this.ledger.hasPendingForTarget(target)) {
        throw new Error('A previous reset attempt for this target still has an unknown outcome.')
      }
      const homeResolution = await this.dependencies.runtimeHome.prepareForRateLimitFetch(target)
      // A skipped home cannot authorize spending a credit against system default (#STA-4422).
      if (homeResolution.kind === 'skip') {
        throw new ManagedCodexHomeTemporarilyUnavailableError()
      }
      return this.dependencies.rateLimits.consumeCodexRateLimitResetCredit({
        idempotencyKey: randomUUID(),
        target,
        codexHomePath: homeResolution.codexHomePath
      })
    })
  }

  discardForRemovedAccount(accountId: string): Promise<void> {
    return this.ledger.discardForRemovedAccount(accountId)
  }

  private startAttempt(
    idempotencyKey: string,
    expectedScope: CodexResetCreditExpectedScope,
    attempt: CodexResetCreditAttempt,
    automaticPolicy?: CodexAutomaticResetPolicy
  ): Promise<CodexResetCreditConsumeResult> {
    const promise = this.dependencies.serializeMutation(
      async (): Promise<CodexResetCreditConsumeResult> => {
        if (this.ledger.error) {
          throw this.ledger.error
        }
        const isFresh = attempt.state === 'fresh'
        let validation: { managedHomePath: string; rateLimits: RateLimitState }
        try {
          validation = await this.validateScope(expectedScope, {
            kind: 'providerMutation',
            requireCurrentOffer: isFresh,
            automaticPolicy
          })
        } catch (error) {
          if (isFresh && error instanceof CodexResetCreditScopeRejection) {
            this.ledger.releaseFresh(idempotencyKey, attempt)
            return {
              status: 'rejectedBeforeProvider',
              retryDisposition: 'discardAttempt',
              reason: error.reason,
              scope: expectedScope,
              codex: await this.dependencies.getSnapshot(),
              rateLimits: error.rateLimits
            }
          }
          throw error
        }
        if (isFresh) {
          await this.ledger.markProviderPending(idempotencyKey, attempt)
        }
        const refused = new Error(
          'The automatic Codex reset is disabled, expired, or no longer available.'
        )
        const beforeDispatch =
          automaticPolicy === undefined
            ? undefined
            : () => {
                if (
                  !canDispatchAutomaticCodexReset(
                    this.dependencies.store.getSettings(),
                    expectedScope,
                    automaticPolicy
                  )
                ) {
                  throw refused
                }
              }
        let reset: CodexRateLimitResetResult
        try {
          reset = await this.dependencies.rateLimits.consumeCodexRateLimitResetCredit({
            idempotencyKey,
            target: validation.rateLimits.codexTarget,
            codexHomePath: validation.managedHomePath,
            beforeDispatch
          })
        } catch (error) {
          if (error !== refused) {
            throw error
          }
          if (isFresh) {
            await this.ledger.discardBeforeProvider(idempotencyKey, attempt)
          }
          return {
            status: 'rejectedBeforeProvider',
            retryDisposition: 'discardAttempt',
            reason: 'offerUnavailable',
            scope: expectedScope,
            codex: await this.dependencies.getSnapshot(),
            rateLimits: validation.rateLimits
          }
        }
        const { outcome, state } = reset
        // Capture selection and usage before releasing the queue to the next account mutation.
        const result: CodexResetCreditConsumedResult = {
          outcome,
          scope: expectedScope,
          codex: await this.dependencies.getSnapshot(),
          rateLimits: state
        }
        await this.ledger.markSettled(idempotencyKey, attempt, outcome)
        if (outcome === 'reset' && expectedScope.target.runtime === 'host') {
          const { store } = this.dependencies
          const settings = store.getSettings()
          const marks = codec.indexProviderCooldowns('codex', settings.accountCooldowns?.codex)
          const payer = codec.cooldownPayerMapKey({ kind: 'managed', id: expectedScope.accountId })
          const keys = marks.get(payer)?.map((m) => m.key)
          if (keys?.length) {
            const empty = codec.emptyCooldownUpdates()
            store.updateSettings(
              nextManagedSwitchState(settings, 'codex', empty, [], Date.now(), keys, true)
            )
          }
        }
        return result
      }
    )
    attempt.promise = promise
    void promise.then(
      () => {
        attempt.promise = null
      },
      () => {
        attempt.promise = null
        if (attempt.state === 'fresh') {
          this.ledger.releaseFresh(idempotencyKey, attempt)
        }
      }
    )
    return promise
  }

  private async validateScope(
    expectedScope: CodexResetCreditExpectedScope,
    validation: CodexResetCreditScopeValidation
  ): Promise<{ managedHomePath: string; rateLimits: RateLimitState }> {
    return validateCodexResetCreditScope(expectedScope, validation, this.dependencies)
  }
}
