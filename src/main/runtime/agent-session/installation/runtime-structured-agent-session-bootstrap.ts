import {
  openCodeProfileStatus,
  replacementOpenCodeHome
} from '../../../opencode/accounts/opencode-account-removal'
import type { RuntimeBots } from '../runtime-bots-contract'
import type { agentModelCatalogDeps } from '../../session-tabs/chat/agent-model-catalog-deps'
import type { botChatHostDeps } from '../../session-tabs/chat/bot-chat-host-deps'
import { getProfileUserDataPath } from '../../../orca-profiles/profile-storage-paths'
import { createStructuredExternalPermissionReviewer } from '../../../acp/requests/acp-external-permission-reviewer-runner'
import { bindWorkerRuntime } from '../../orchestration/workers/launch/worker-runtime'
import { parseWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { listedWorkspacePaths } from '../../../workspaces/cleanup/chat-history/deleted-workspace-folders'
import { nativeChatTemporaryGitExpiry } from '../../../native-chat/conversation-files/native-chat-temporary-expiry'
import { crewChatStatusChange } from '../../orchestration/crew/crew-changes'
import { resolveHostStructuredAgentLaunchEnvironment } from '../launch/structured-agent-launch-support'
import {
  ensureStructuredAgentSessionHost as installStructuredAgentSessionHost,
  type StructuredAgentSessionHostRequest
} from './structured-agent-session-runtime'
import {
  createStructuredAttentionMobileDelivery,
  readStructuredAttentionWorkspaceLabels
} from '../lifecycle/structured-agent-session-mobile-attention'
import { createStructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { botOwnerOf, indexWorkspaceBots } from '../../../bots/workspaces/bot-workspace-place'
import { maybeAutoRenameWorkspaceOnFirstStructuredTurn } from '../../../agent-hooks/first-work/first-work-structured-session-rename'
import { firstWorkRenameDeps } from '../../../agent-hooks/first-work/first-work-rename-runtime'
import { createStructuredChatNamingHandler } from '../../../native-chat/structured-chat-naming'
import { structuredChatNamingDeps } from '../naming/structured-chat-naming-runtime'
import { createStructuredPromptSuggestionFallback } from '../prompt-suggestion/prompt-suggestion-fallback-runtime'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { chatWorkerTurnStopReporter } from '../../orchestration/workers/turn-stops/chat-worker-turn-stops'
import {
  isStructuredWorkerChat,
  structuredChatHasActiveDispatch,
  structuredWorkerOpenTaskTitle,
  structuredWorkerOwesWork
} from '../../orchestration/terminal-authority/structured-sessions/structured-worker-custody'
import { resolveStructuredWorkerIdentityForRoot } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { structuredAgentSettingGates } from '../launch/structured-agent-setting-gates'
import { structuredChatWorkspaceTrustDecision } from '../../../agent-launch/trust/agent-workspace-trust-spawn'
import { keepOpenClaudeConversations } from '../../../claude/transcripts/claude-open-chat-retention'
import { nativeChatIdleStopMs } from '../../../../shared/native-chat/settings/native-chat-idle-stop'
import type { prWatchWorkspaceSources } from '../lifecycle/pr-watch-workspace-sources'
import { workerDockFailureSink } from '../../orchestration/dock/worker-dock-provider-failures'
import { botStructuredSessionWiring } from '../../../bots/chats/bot-structured-session-wiring'
import { workerDockSourceOfSession } from '../../orchestration/dock/worker-dock-source'
import type { WorkerAutoReleaseActivity } from '../../orchestration/terminal-authority/release/worker-auto-release-activity'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import { isPhoneFinishSnoozed } from '../../push/notifications/thread-notification-snoozes'
import { hostAntigravityChatCanSwitchAccount } from '../../../antigravity/chat/antigravity-chat-can-switch-account'
import { acpAutoVersionFallbackAllowed } from '../../../agent-acp/acp-launch-registry'
import type { StructuredAgentSessionStatusSink } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-status-ownership'
import { wslMovedChatFolder } from '../../../persistence/moving-wsl-projects/desktop-state/wsl-moved-chat-drive-refresh'
import { workspaceRecordGone } from '../../workspaces/catalog/workspace-record-gone'
import { reportKeptWorkerExit } from '../../orchestration/workers/turn-stops/restart-worker-stop-report'
import type { StructuredAgentSessionLaunchContinuation } from '../lifecycle/structured-agent-session-launch-continuation'

type StructuredHostDeps = Exclude<
  Parameters<typeof installStructuredAgentSessionHost>[0],
  () => unknown
>
type StructuredAttentionDeps = Parameters<typeof createStructuredAttentionMobileDelivery>[0]
type TurnStopReporterDeps = Parameters<typeof chatWorkerTurnStopReporter>[0]
type FirstWorkRenameStore = Parameters<typeof firstWorkRenameDeps>[0]
type FirstWorkRenameRuntime = Parameters<typeof firstWorkRenameDeps>[1]
type NamingStore = ReturnType<Parameters<typeof structuredChatNamingDeps>[0]>
type NamingRuntime = Parameters<typeof structuredChatNamingDeps>[1]
type PrWatchSourcesRuntime = Parameters<typeof prWatchWorkspaceSources>[0]

type HostDep<K extends keyof StructuredHostDeps> = NonNullable<StructuredHostDeps[K]>
type SessionStatusSummary = Parameters<HostDep<'onSessionStatusChanged'>>[0]

export type RuntimeStructuredAgentSessionHostBootstrapContext = {
  getLocalProvider?: OrcaRuntimeService['getLocalProvider']
  listTerminals?: OrcaRuntimeService['listTerminals']
  legacySessionTabIds: StructuredHostDeps['legacySessionTabIds']
  teammateHomeBots: StructuredHostDeps['teammateHomeBots']
  claimKeyId: StructuredHostDeps['claimKeyId']
  requireStore: () => RuntimeStore & FirstWorkRenameStore & NamingStore
  resolveRuntimeFileTarget: PrWatchSourcesRuntime['resolveRuntimeFileTarget']
  getCommitMessageAgentEnvironmentResolvers: NamingRuntime['getAgentEnvResolvers']
  openedDb: () => OrchestrationDb | null
  getExistingOrchestrationDb: () => OrchestrationDb | null
  withOrchestrationDb: (write: (db: OrchestrationDb) => void) => void
  readWorkerDockSource: (source: string) => ReturnType<HostDep<'readWorkerDockPresence'>>
  refreshStructuredConversationTabTitle: NonNullable<NamingRuntime['retitleOpenTab']>
  structuredAgentCatalogDependencies: () => ReturnType<typeof agentModelCatalogDeps>
  botStructuredSessionHostDeps: (
    requireStore: () => RuntimeStore,
    wire: typeof botStructuredSessionWiring
  ) => ReturnType<typeof botChatHostDeps>
  usageLimitAutoContinueHostDeps: () => StructuredHostDeps['usageLimitAutoContinue']
  resolveStructuredAgentLaunchAccountHome: HostDep<'launchAccountHome'>
  resolveStructuredAgentSwitchAccountHome: HostDep<'resolveSwitchAccountHome'>
  awaitHostAccount: HostDep<'awaitHostAccount'>
  prepareLaunchAccountHome: HostDep<'prepareLaunchAccountHome'>
  prepareSelectedCodexHomeForChat: HostDep<'prepareSelectedCodexHomeForChat'>
  codexSystemDefaultHomeSelected: HostDep<'codexSystemDefaultHomeSelected'>
  onStructuredRequestFailureForErrorMail: HostDep<'onRequestFailure'>
  chatLaunch: () => Promise<StructuredAgentSessionLaunchContinuation>
  onStructuredIdleProviderDeathForMail: HostDep<'onIdleProviderDeath'>
  onStructuredUserClosedProviderForMail: HostDep<'onUserClosedProvider'>
  notifyCrewChanges: (change: ReturnType<typeof crewChatStatusChange>) => void
  onStructuredSessionStatusForMail: (
    summary: Parameters<NonNullable<StructuredHostDeps['onSessionStatusChanged']>>[0]
  ) => void
  workerAutoReleaseActivity: Pick<WorkerAutoReleaseActivity, 'observeChat' | 'observeChatRest'>
  firstWorkRenameRuntime: FirstWorkRenameRuntime
  structuredAgentStatusSinkFn: StructuredAgentSessionStatusSink | null
  onSessionTabsChanged?: () => void
  onStructuredSessionTabHidden: NonNullable<StructuredHostDeps['onSessionTabHidden']>
  structuredChatMessageOwed: NonNullable<StructuredHostDeps['queuedAgentMessageOwed']>
  assertStructuredChatAcquireAdmissible: NonNullable<StructuredHostDeps['assertNoTerminalWriter']>
  botAttentionDeliveryDeps: () => ReturnType<RuntimeBots['botAttentionDeliveryDeps']>
  readOrchestrationForPaneKey: NonNullable<StructuredAttentionDeps['readOrchestration']>
  dispatchMobileNotification: StructuredAttentionDeps['dispatch']
  settleStructuredPrompts: StructuredAttentionDeps['reconcile']
  workerTurnStopReportDeps: Omit<TurnStopReporterDeps, 'openExistingDb'>
  backfillBotBackgroundChats: () => Promise<void>
  /** One bounded pass at host start to close finished task and quiet side chats, then the
   *  detached wake of bot chats a restart held. */
  closeFinishedBotChatsOnStart?: () => void
  /** Piggybacked on the existing idle-sweep tick; runs at most once per day. */
  onIdleSweepTick?: (now: number) => Promise<void> | void
  /** Mail restored before chats could be resolved; run once per install. */
  redriveRestoredStructuredMail: () => void
}

export async function ensureRuntimeStructuredAgentSessionHost(
  context: RuntimeStructuredAgentSessionHostBootstrapContext,
  request?: StructuredAgentSessionHostRequest
): Promise<void> {
  let installs = false
  // Built only when this call installs: deps run install-time work such as each bot's tool-secret sweep.
  await installStructuredAgentSessionHost(() => {
    installs = true
    const logger = createStructuredAgentSessionLogger()
    const resolveWorkspace = async (workspaceId: string) => {
      const target = await context.resolveRuntimeFileTarget(`id:${workspaceId}`)
      return { path: target.worktree.path, executionHostId: target.executionHostId }
    }
    const hostDeps = context.botStructuredSessionHostDeps(
      () => context.requireStore(),
      botStructuredSessionWiring
    )
    const promptSuggestionFallback = createStructuredPromptSuggestionFallback(
      () => context.requireStore(),
      {
        resolveWorkspace,
        getAgentEnvResolvers: () => context.getCommitMessageAgentEnvironmentResolvers(),
        isBotHome: hostDeps.isBotHome
      },
      logger
    )
    const nameChat = createStructuredChatNamingHandler(
      structuredChatNamingDeps(
        () => context.requireStore(),
        {
          resolveWorkspace: async (workspaceId) => {
            const target = await context.resolveRuntimeFileTarget(`id:${workspaceId}`)
            const moved =
              target.executionHostId === LOCAL_EXECUTION_HOST_ID
                ? wslMovedChatFolder(context.requireStore(), workspaceId)
                : null
            return { path: moved ?? target.worktree.path, executionHostId: target.executionHostId }
          },
          getAgentEnvResolvers: () => context.getCommitMessageAgentEnvironmentResolvers(),
          resolveNamingEnvironment: (agent) =>
            resolveHostStructuredAgentLaunchEnvironment(
              agent,
              context.requireStore().getSettings()
            ),
          workerTaskTitle: (record) => structuredWorkerOpenTaskTitle(context.openedDb(), record),
          isWorkerChat: (record) => isStructuredWorkerChat(context.openedDb(), record),
          retitleOpenTab: (workspaceId, sessionId) =>
            context.refreshStructuredConversationTabTitle(workspaceId, sessionId)
        },
        logger
      )
    )
    return {
      legacySessionTabIds: context.legacySessionTabIds,
      teammateHomeBots: context.teammateHomeBots,
      hostId: LOCAL_EXECUTION_HOST_ID,
      claimKeyId: context.claimKeyId,
      logger,
      ...context.structuredAgentCatalogDependencies(),
<<<<<<< 51990a89ac9273de53dd3d316558e6ba296b743e
      ...context.botStructuredSessionHostDeps(
        () => context.requireStore(),
        botStructuredSessionWiring
      ),
=======
      ...hostDeps,
      claudeCliFlags: claudeCliFlagSupport,
>>>>>>> c903261c6a34902891a4e0a999fc4170d1633d17
      usageLimitAutoContinue: context.usageLimitAutoContinueHostDeps(),
      isWorkspaceGone: (workspaceId, hostId) =>
        workspaceRecordGone(context.requireStore(), workspaceId, hostId),
      idleSweep: {
        idleMs: () => nativeChatIdleStopMs(context.requireStore().getSettings()),
        onTick: context.onIdleSweepTick
      },
      idleCompaction: {
        enabled: () => context.requireStore().getSettings().nativeChatIdleCompaction !== false
      },
      nativeChatVisuals: {
        protectedTemporaryPaths: () => listedWorkspacePaths(context.requireStore()),
        temporaryDependencyRoots: () =>
          context
            .requireStore()
            .getRepos()
            .flatMap((repo) => [
              repo.path,
              ...(repo.worktreeBasePath ? [repo.worktreeBasePath] : [])
            ])
            .filter((path) => !parseWslUncPath(path)),
        temporaryGitExpiry: () =>
          nativeChatTemporaryGitExpiry(context.requireStore().getSettings()),
        isEnabled: () => context.requireStore().getSettings().nativeChatInlineVisuals !== false,
        canRemoveTemporarySession: async (key, currentPath) => {
          const { createWorkspaceCleanupTemporarySessionGate } =
            await import('../../../workspaces/cleanup/workspace-cleanup-temporary-storage')
          return createWorkspaceCleanupTemporarySessionGate(
            {
              getLocalProvider: () => context.getLocalProvider?.() ?? null,
              listTerminals: (...args) =>
                context.listTerminals
                  ? context.listTerminals(...args)
                  : Promise.reject(new Error('Terminal inventory unavailable'))
            },
            getProfileUserDataPath()
          )(key, currentPath)
        }
      },
      ...structuredAgentSettingGates(() => context.requireStore().getSettings(), {
        onSettingsChanged: (listener) =>
          context.requireStore().onSettingsChanged?.(() => listener()),
        getAgentEnvResolvers: () => context.getCommitMessageAgentEnvironmentResolvers()
      }),
      workspaceTrust: {
        workspaceTrustSettings: () => context.requireStore().getSettings(),
        workspaceTrustRepoDecision: (location) =>
          structuredChatWorkspaceTrustDecision(location, context.requireStore())
      },
      launchAccountHome: (record, purpose) =>
        context.resolveStructuredAgentLaunchAccountHome(record, purpose),
      openCodeProfileStatus,
      resolveSwitchAccountHome: async (agent, record, permissionMode, model) =>
        agent === record.provider
          ? replacementOpenCodeHome(context.requireStore().getSettings(), model, record.accountHome)
          : context.resolveStructuredAgentSwitchAccountHome(agent, record, permissionMode),
      canSwitchAntigravityAccount: (record) =>
        hostAntigravityChatCanSwitchAccount(
          record,
          context.requireStore().getSettings().antigravityChatAuth
        ),
      awaitHostAccount: () => context.awaitHostAccount(),
      prepareLaunchAccountHome: (...args) => context.prepareLaunchAccountHome(...args),
      prepareSelectedCodexHomeForChat: () => context.prepareSelectedCodexHomeForChat(),
      codexSystemDefaultHomeSelected: () => context.codexSystemDefaultHomeSelected(),
      onRequestFailure: (failure) => context.onStructuredRequestFailureForErrorMail(failure),
      onKeptAgentGone: (id, fence, journal) => {
        void reportKeptWorkerExit(
          context.workerTurnStopReportDeps,
          context.chatLaunch(),
          id,
          fence,
          journal
        ).catch((error: unknown) =>
          console.warn('[orchestration] reporting a kept worker exit failed', id, error)
        )
      },
      onIdleProviderDeath: (death) => context.onStructuredIdleProviderDeathForMail(death),
      onUserClosedProvider: (closed) => context.onStructuredUserClosedProviderForMail(closed),
      bindWorkerRuntime: (sessionId) =>
        bindWorkerRuntime(sessionId, context.getExistingOrchestrationDb),
      readWorkerDockPresence: (sessionId) =>
        context.readWorkerDockSource(workerDockSourceOfSession(sessionId)),
      // Structured chat has no CLI hooks; this projection drives first-work renaming.
      onSessionStatusChanged: (summary, options) => {
        context.notifyCrewChanges(crewChatStatusChange(summary.sessionId))
        context.onStructuredSessionStatusForMail(summary)
        context.workerAutoReleaseActivity.observeChat(summary)
        nameChat(summary, options)
        if (!options.replay) {
          void promptSuggestionFallback.observeStatus(summary)
        }
        void maybeAutoRenameWorkspaceOnFirstStructuredTurn(
          summary,
          options,
          firstWorkRenameDeps(context.requireStore(), context.firstWorkRenameRuntime)
        )
      },
      onSessionAtRest: (sessionId) => context.workerAutoReleaseActivity.observeChatRest(sessionId),
      onPromptSuggestionInterest: (sessionId, wanted) =>
        promptSuggestionFallback.interestChanged(sessionId, wanted),
      statusSink: workerDockFailureSink(context.structuredAgentStatusSinkFn, {
        withOrchestrationDb: context.withOrchestrationDb
      }),
      conversationNaming: nameChat,
      onSessionTabsChanged: context.onSessionTabsChanged,
      botWorkspaceCheck: () => {
        const store = context.requireStore()
        const botIndex = indexWorkspaceBots(store)
        return (location) =>
          botOwnerOf(store, location, { botIndex, localAncestorsOnly: true }) !== null
      },
      onSessionTabHidden: (sessionId) => context.onStructuredSessionTabHidden(sessionId),
      queuedAgentMessageOwed: (sessionId, from) =>
        context.structuredChatMessageOwed(sessionId, from),
      assertNoTerminalWriter: (record) => context.assertStructuredChatAcquireAdmissible(record),
      attentionDelivery: createStructuredAttentionMobileDelivery({
        isFinishSnoozed: (paneKey, news) =>
          isPhoneFinishSnoozed(context.requireStore(), paneKey, news),
        readNotificationSettings: () => context.requireStore().getSettings().notifications,
        readWorkspaceLabels: (scope) =>
          readStructuredAttentionWorkspaceLabels(context.requireStore(), scope),
        ...context.botAttentionDeliveryDeps(),
        // The same contexts the session's chat row carries.
        readOrchestration: (paneKey) => context.readOrchestrationForPaneKey(paneKey),
        dispatch: context.dispatchMobileNotification.bind(context),
        reconcile: (state) => context.settleStructuredPrompts(state)
      }),
      createTurnAttention: () =>
        chatWorkerTurnStopReporter({
          ...context.workerTurnStopReportDeps,
          openExistingDb: () => context.getExistingOrchestrationDb()
        }),
      // Re-read dispatch ownership each sweep; absence of a database cannot keep the worker alive.
      hasOpenDispatch: (record, settlement, pastDecidedRests) => {
        const db = context.openedDb()
        if (!db || !structuredWorkerOwesWork(db, record, pastDecidedRests)) {
          return false
        }
        if (settlement) {
          const revision = db.workerStatusRevision
          settlement.dispatchBlocked = () =>
            context.openedDb() === db && db.workerStatusRevision === revision
        }
        return true
      },
      hasActiveWorkerDispatch: (sessionId) =>
        structuredChatHasActiveDispatch(context.getExistingOrchestrationDb(), sessionId),
      externalPermissionReviewer: createStructuredExternalPermissionReviewer({
        getSettings: () => context.requireStore().getSettings(),
        getAgentEnvResolvers: () => context.getCommitMessageAgentEnvironmentResolvers(),
        logger
      }),
      // Workers fall back to Ask when a CLI meets its launch floor and only predates Auto; regular chats keep the upgrade prompt.
      autoVersionFallback: (agent, installed, minimum, sessionId) =>
        resolveStructuredWorkerIdentityForRoot(sessionId, context.getExistingOrchestrationDb()) !==
          null && acpAutoVersionFallbackAllowed(agent, installed, minimum)
    }
  }, request).then(async (host) => {
    await context.backfillBotBackgroundChats()
    if (installs) {
      // Claude can clean up within seconds of a wake, before the first scheduled sweep.
      void keepOpenClaudeConversations(host.deps.store).catch(() => {})
      context.redriveRestoredStructuredMail()
      context.closeFinishedBotChatsOnStart?.()
    }
  })
}
