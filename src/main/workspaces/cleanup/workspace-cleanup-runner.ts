import { randomUUID } from 'node:crypto'
import { WorkspaceCleanupScheduleClock } from './workspace-cleanup-schedule-clock'
import {
  saveWorkspaceCleanupSchedule,
  readWorkspaceCleanupScheduleFinished,
  recordWorkspaceCleanupScheduleFinished
} from './workspace-cleanup-schedule-settings'
import type {
  WorkspaceCleanupSchedule,
  WorkspaceCleanupScheduleStatus
} from '../../../shared/workspace-cleanup/workspace-cleanup-schedule'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import {
  getDefaultWorkspaceCleanupRules,
  type WorkspaceCleanupRepoOverride,
  type WorkspaceCleanupRules
} from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import { errorMessage } from '../../../shared/errors/error-message'
import type {
  WorkspaceCleanupApplyResult,
  WorkspaceCleanupPreview,
  WorkspaceCleanupReport,
  WorkspaceCleanupRun,
  WorkspaceCleanupRunRow,
  WorkspaceCleanupRunTrigger
} from '../../../shared/workspace-cleanup/workspace-cleanup-run'
import { removeWorkspacesForCleanup } from './workspace-cleanup-removal-step'
import { measureRemovalSizes } from './workspace-cleanup-removal-sizes'
import { summarizeWorkspaceCleanupRun } from './workspace-cleanup-run-summary'
import { readWorkspaceCleanupRunHistory } from './workspace-cleanup-run-history'
import {
  createWorkspaceCleanupRunRecorder,
  evaluateWorkspaceCleanupPass,
  hasNewCleanupEntry,
  isWorkspaceCleanupRulesChangeEvent,
  listEnabledWorkspaceCleanupRules,
  partitionDecidedWorkspaceCleanups,
  resolveWorkspaceCleanupPreviewInput,
  type DecidedCleanupWorkspace
} from './workspace-cleanup-enabled-rules'
import {
  createPassBotAutomationIndex,
  type BotAutomationIndex
} from './workspace-cleanup-bot-automation-index'
import { ChatHistorySweepSchedule } from './chat-history/chat-history-sweep-schedule'
import { OldOrcaChats } from './chat-history/old-orca-chats'
import { runWithGitCause } from '../../observability/git-operation-cause'
import type { WorkspaceCleanupGitEvidencePass } from '../../ipc/workspace-cleanup/workspace-cleanup-git-evidence-reuse'
import { WorkspaceCleanupScanCancelledError } from '../../ipc/workspace-cleanup/workspace-cleanup-scan-primitives'
import { WorkspaceCleanupProgress } from './workspace-cleanup-progress'
import { deferStartupRun, reusesEvidence } from './workspace-cleanup-run-schedule'

const RUNNER_GIT_CAUSE = { family: 'cleanup', reason: 'cleanup-runner', cache: 'uncached' } as const
export type WorkspaceCleanupRunnerDeps = {
  runtime: OrcaRuntimeService
  store: RuntimeStore
  historyDirectory: string
}

export class WorkspaceCleanupRunner {
  private current: Promise<WorkspaceCleanupRun> | null = null
  private currentTrigger: WorkspaceCleanupRunTrigger | null = null
  private currentRunId: string | null = null
  private reportedRunning = false
  // Every caller asking for the same rules while one evaluation runs shares it: reopened pages, several clients.
  private readonly previews = new Map<string, Promise<WorkspaceCleanupPreview>>()
  private enabledRules = new Set<string>()
  readonly oldOrcaChats: OldOrcaChats
  private unsubscribe: (() => void) | null = null
  private readonly abort = new AbortController()
  private readonly runGate: WorkspaceCleanupRunGate
  private readonly progress: WorkspaceCleanupProgress
  private readonly scheduleClock: WorkspaceCleanupScheduleClock
  private readonly chatHistory: ChatHistorySweepSchedule
  private readonly recordRun: (
    run: WorkspaceCleanupRun,
    allRows?: readonly WorkspaceCleanupRunRow[]
  ) => Promise<boolean>

  constructor(private readonly deps: WorkspaceCleanupRunnerDeps) {
    this.runGate = new WorkspaceCleanupRunGate(deps.store, this.abort.signal)
    this.progress = new WorkspaceCleanupProgress(deps.historyDirectory, this.abort.signal)
    this.chatHistory = new ChatHistorySweepSchedule(deps.store, this.abort.signal)
    this.oldOrcaChats = new OldOrcaChats(deps.store, this.abort.signal, this.chatHistory)
    this.recordRun = createWorkspaceCleanupRunRecorder(deps.store, deps.historyDirectory)
    this.scheduleClock = new WorkspaceCleanupScheduleClock({
      readSchedule: () => deps.store.getSettings().workspaceCleanupSchedule,
      deferStartupRun: (defer) =>
        deferStartupRun(deps.historyDirectory, this.progress.load(), defer),
      readLastFinishedAt: () =>
        readWorkspaceCleanupScheduleFinished(deps.store, deps.historyDirectory),
      hasWork: () => this.enabledRules.size > 0 || this.oldOrcaChats.cleanupEnabled,
      hasWorkspaceRules: () => this.enabledRules.size > 0,
      chatHistoryDueAt: () => this.chatHistory.hourlyDueAt(),
      run: (trigger) => this.runScheduled(trigger)
    })
  }

  start(): void {
    if (this.unsubscribe) {
      return
    }
    this.enabledRules = listEnabledWorkspaceCleanupRules(this.deps.store)
    this.oldOrcaChats.rememberEnabledParts()
    this.unsubscribe = this.deps.runtime.onClientEvent(
      (event) => {
        if (isWorkspaceCleanupRulesChangeEvent(event)) {
          this.noteRulesChanged()
        }
      },
      // Counting as a consumer would turn on per-chunk terminal output scanning on headless hosts.
      { consumesTerminalSideEffects: false }
    )
    void this.scheduleClock.start()
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.scheduleClock.stop()
    this.abort.abort()
  }

  isRunning(): boolean {
    return this.runGate.current !== null
  }

  async runNow(
    trigger: Extract<WorkspaceCleanupRunTrigger, 'run-now' | 'cli'>
  ): Promise<WorkspaceCleanupRun> {
    while (this.current && this.currentTrigger && reusesEvidence(this.currentTrigger)) {
      await this.current.catch(() => undefined)
    }
    if (this.current) {
      return this.current
    }
    const id = randomUUID()
    this.currentRunId = id
    return this.track(this.execute(trigger, id), trigger)
  }

  async startNow(trigger: Extract<WorkspaceCleanupRunTrigger, 'run-now' | 'cli'>): Promise<{
    id: string
    running: true
  }> {
    while (this.current && this.currentTrigger && reusesEvidence(this.currentTrigger)) {
      await this.current.catch(() => undefined)
    }
    if (this.current && this.currentRunId) {
      return { id: this.currentRunId, running: true }
    }
    const id = randomUUID()
    this.currentRunId = id
    void this.track(this.execute(trigger, id), trigger).catch((error) => {
      console.error('[workspace-cleanup] Background run failed', error)
    })
    return { id, running: true }
  }

  scheduleStatus(): WorkspaceCleanupScheduleStatus {
    return this.scheduleClock.status()
  }

  async configureSchedule(
    schedule: WorkspaceCleanupSchedule
  ): Promise<WorkspaceCleanupScheduleStatus> {
    await saveWorkspaceCleanupSchedule(this.deps.store, schedule)
    this.scheduleClock.changed()
    return this.scheduleStatus()
  }

  preview(
    rules?: unknown,
    repoOverride?: { repoId: string; policy: unknown }
  ): Promise<WorkspaceCleanupPreview> {
    const input = resolveWorkspaceCleanupPreviewInput(this.deps.store, rules, repoOverride)
    const key = JSON.stringify(input)
    const shared = this.previews.get(key)
    if (shared) {
      return shared
    }
    const evaluation = this.evaluatePreview(input)
    this.previews.set(key, evaluation)
    void evaluation
      .catch(() => undefined)
      .finally(() => {
        if (this.previews.get(key) === evaluation) {
          this.previews.delete(key)
        }
      })
    return evaluation
  }

  private async evaluatePreview(
    input: ReturnType<typeof resolveWorkspaceCleanupPreviewInput>
  ): Promise<WorkspaceCleanupPreview> {
    const evaluatedAt = Date.now()
    const decided = await this.evaluate(input.rules, evaluatedAt, {
      repoOverride: input.repoOverride
    })
    return {
      evaluatedAt,
      rows: decided.map(({ workspace, ref, evaluation }) => ({
        ...ref,
        ...(workspace.folderSiblings.length > 1
          ? { folderKey: workspace.localFolderKey ?? workspace.folderSiblings[0] }
          : {}),
        evaluation
      }))
    }
  }

  async report(): Promise<WorkspaceCleanupReport> {
    const runs = await readWorkspaceCleanupRunHistory(this.deps.historyDirectory)
    const running = this.isRunning()
    if (running) {
      this.runGate.reportedRunning = true
    }
    return {
      runs,
      running,
      ...(this.currentRunId ? { currentRunId: this.currentRunId } : {}),
      automaticSchedule: this.scheduleStatus(),
      nextRunAt: this.scheduleClock.status().nextRunAt
    }
  }

  private globalRules(): WorkspaceCleanupRules {
    return this.deps.store.getSettings().workspaceCleanupPolicy ?? getDefaultWorkspaceCleanupRules()
  }

  private async runScheduled(trigger: WorkspaceCleanupRunTrigger): Promise<void> {
    const joined = this.current
    await joined?.catch(() => undefined)
    if (joined && trigger !== 'settings') {
      return
    }
    if (
      !this.unsubscribe ||
      !(this.enabledRules.size > 0 || this.chatHistory.isDue(trigger, Date.now()))
    ) {
      return
    }
    let ranMs = 0
    try {
      const id = randomUUID()
      this.currentRunId = id
      ranMs = await this.progress.measureRun(() => this.track(this.execute(trigger, id), trigger))
    } catch (error) {
      console.error('[workspace-cleanup] Scheduled run failed', error)
    } finally {
      this.scheduleClock.finished(Date.now(), {
        ranMs,
        backlog: this.progress.hasBacklog(),
        nextDelayMs: this.progress.nextDelayMs(ranMs)
      })
    }
  }

  private noteRulesChanged(): void {
    const previous = this.enabledRules
    this.enabledRules = listEnabledWorkspaceCleanupRules(this.deps.store)
    const newChatHistoryParts = this.oldOrcaChats.hasNewEnabledParts()
    if (hasNewCleanupEntry(this.enabledRules, previous) || newChatHistoryParts) {
      this.scheduleClock.rulesChanged()
    }
  }

  private track(
    run: Promise<WorkspaceCleanupRun>,
    trigger: WorkspaceCleanupRunTrigger
  ): Promise<WorkspaceCleanupRun> {
    this.current = run
    this.currentTrigger = trigger
    this.reportedRunning = false
    const clear = (): void => {
      if (this.current === run) {
        this.current = null
        this.currentRunId = null
        this.reportedRunning = false
      }
    }
    void run.then(clear, clear)
    return run
  }

  private evaluate(
    globalRules: WorkspaceCleanupRules,
    now: number,
    options: {
      readAutomationIndex?: () => BotAutomationIndex
      gitEvidenceReuse?: WorkspaceCleanupGitEvidencePass
      repoOverride?: WorkspaceCleanupRepoOverride
      onlyWorktreeIds?: ReadonlySet<string>
    }
  ): Promise<DecidedCleanupWorkspace[]> {
    const { store, runtime, historyDirectory } = this.deps
    return runWithGitCause(RUNNER_GIT_CAUSE, undefined, () =>
      evaluateWorkspaceCleanupPass({
        store,
        runtime,
        historyDirectory,
        globalRules,
        now,
        reviewNow: () => Date.now(),
        ...options,
        signal: this.abort.signal
      })
    )
  }

  private async execute(
    trigger: WorkspaceCleanupRunTrigger,
    id: string
  ): Promise<WorkspaceCleanupRun> {
    const startedAt = Date.now()
    const rows: WorkspaceCleanupRunRow[] = []
    let error: string | undefined
    const passAutomationIndex = createPassBotAutomationIndex(this.deps.store, this.deps.runtime)
    try {
      const pass = only ? undefined : await this.progress.beginPass(trigger, startedAt)
      // With no rule on every workspace is kept unwatched, so skip the Git reads behind that verdict.
      const decided =
        only || this.enabledRules.size > 0
          ? await this.evaluate(this.globalRules(), startedAt, {
              readAutomationIndex: passAutomationIndex.read,
              gitEvidenceReuse: pass,
              onlyWorktreeIds: only?.ids
            })
          : []
      const { keptRows, keptIds, removals } = partitionDecidedWorkspaceCleanups(
        only ? filterScopedCleanupDecided(decided, only) : decided
      )
      rows.push(...keptRows)
      pass?.commit(keptIds)
      await measureRemovalSizes(removals, this.abort.signal)
      // Nested checkouts first, so a parent's removal never sweeps a child it did not re-check.
      removals.sort((a, b) => b.ref.path.length - a.ref.path.length)
      const removalResults = await runWithGitCause(RUNNER_GIT_CAUSE, undefined, () =>
        removeWorkspacesForCleanup({
          runtime: this.deps.runtime,
          store: this.deps.store,
          globalRules: () => this.globalRules(),
          removals,
          now: () => Date.now(),
          readAutomationIndex: passAutomationIndex.read,
          expectedBranches: only?.expectedBranches,
          signal: this.abort.signal
        })
      )
      for (const { ref, reason, outcome } of removalResults) {
        rows.push({ ...ref, reason, ...outcome })
      }
    } catch (cause) {
      if (!(cause instanceof WorkspaceCleanupScanCancelledError && this.abort.signal.aborted)) {
        error = errorMessage(cause)
      }
    } finally {
      passAutomationIndex.dispose()
    }
    const stopped = this.abort.signal.aborted
    // After removals, so this run's deleted workspaces are gone from disk; a rule failure doesn't block it.
    const sweep = stopped || only ? {} : await this.chatHistory.sweepIfDue(trigger, startedAt)
    const run = summarizeWorkspaceCleanupRun({
      id,
      trigger,
      startedAt,
      finishedAt: Date.now(),
      rows,
      chatHistory: sweep.chatHistory,
      error: [error, sweep.error].filter(Boolean).join('\n') || undefined
    })
    if (!stopped || run.counts.removed > 0 || run.counts.archived > 0) {
      this.progress.noteRun(run)
      await recordWorkspaceCleanupScheduleFinished(this.deps.store, run.finishedAt)
      const shouldNotify = (await this.recordRun(run, rows)) || this.reportedRunning
      this.current = null
      this.currentRunId = null
      this.scheduleClock.finished(run.finishedAt)
      this.reportedRunning = false
      if (shouldNotify) {
        const { rows: _rows, ...summary } = run
        this.deps.runtime.notifyWorkspaceCleanupRunFinished(summary)
      }
    }
    return run
  }
}
