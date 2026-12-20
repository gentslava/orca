import { useId, useMemo, useRef, useState } from 'react'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { getLocalExecutionHostLabel } from '../../../../../../shared/execution-host/execution-host'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import {
  getCommitMessageAgentSpec,
  isNamingOnlyTextAgent
} from '../../../../../../shared/source-control/ai/generation/commit-message-agent-spec'
import {
  DEFAULT_EXTERNAL_PERMISSION_REVIEWER_SETTINGS,
  EXTERNAL_PERMISSION_REVIEWER_MODEL_MAX_CHARS,
  EXTERNAL_PERMISSION_REVIEWER_POLICY_MAX_CHARS,
  type ExternalPermissionReviewerScope,
  type ExternalPermissionReviewerSettings
} from '../../../../../../shared/settings/external-permission-reviewer-settings'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import { usePickedSettingsHostName } from '../../host-scope/setting-scope-label'
import type { SettingsHostScope } from '../../host-scope/settings-host-scope'
import {
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage,
  useHostSetting
} from '../../host-scope/use-host-setting'
import { SettingsGroup } from '../../section-layout/SettingsGroup'

export function ExternalPermissionReviewerSetting({
  hostScope,
  settings
}: {
  hostScope: SettingsHostScope
  settings: GlobalSettings
}): React.JSX.Element {
  const hostKey =
    hostScope.target.kind === 'local' ? 'local' : `env:${hostScope.target.environmentId}`
  return (
    <ExternalPermissionReviewerSettingContent
      key={hostKey}
      hostScope={hostScope}
      settings={settings}
    />
  )
}

function ExternalPermissionReviewerSettingContent({
  hostScope,
  settings
}: {
  hostScope: SettingsHostScope
  settings: GlobalSettings
}): React.JSX.Element {
  const t = useTranslate()
  const agentLabelId = useId()
  const scopeLabelId = useId()
  const modelId = useId()
  const policyId = useId()
  const hostLabel = usePickedSettingsHostName() ?? getLocalExecutionHostLabel()
  const reviewer = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    localSettings: settings,
    updateLocalSettings: appStoreActions.updateSettingsOrThrow,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t),
    settingKey: 'externalPermissionReviewer'
  })
  const catalog = useMemo(
    () =>
      getAgentCatalog().filter(
        (agent) =>
          agent.id !== 'copilot' &&
          Boolean(getCommitMessageAgentSpec(agent.id)) &&
          !isNamingOnlyTextAgent(agent.id)
      ),
    []
  )
  const persisted: ExternalPermissionReviewerSettings =
    'value' in reviewer.setting
      ? reviewer.setting.value
      : DEFAULT_EXTERNAL_PERMISSION_REVIEWER_SETTINGS
  const [pending, setPending] = useState<ExternalPermissionReviewerSettings | null>(null)
  const pendingRef = useRef<ExternalPermissionReviewerSettings | null>(null)
  const saveSeqRef = useRef(0)
  const [modelDraft, setModelDraft] = useState<string | null>(null)
  const [policyDraft, setPolicyDraft] = useState<string | null>(null)

  const current = pending ?? persisted
  const state = reviewer.readOnly ? 'read-only' : reviewer.setting.state
  const disabled = state !== 'ready' || !hostScope.available
  const statusNote =
    state === 'error' || !hostScope.available
      ? t('components.settings.hostScope.loadFailed', 'Could not load settings for this host.')
      : state === 'unsupported' || state === 'read-only'
        ? getHostSettingUnsupportedNote(hostLabel, t)
        : undefined

  const save = (patch: Partial<ExternalPermissionReviewerSettings>): void => {
    const base = pendingRef.current ?? persisted
    const nextAgentId = (patch.agentId ?? base.agentId).trim()
    const nextModel = (patch.model !== undefined ? patch.model : (base.model ?? '')).trim()
    const nextPolicy = (patch.policy !== undefined ? patch.policy : (base.policy ?? '')).trim()
    const next: ExternalPermissionReviewerSettings = {
      enabled: patch.enabled ?? base.enabled,
      scope: patch.scope ?? base.scope,
      agentId: nextAgentId,
      ...(nextModel ? { model: nextModel } : {}),
      ...(nextPolicy ? { policy: nextPolicy } : {})
    }
    const seq = ++saveSeqRef.current
    pendingRef.current = next
    setPending(next)
    void Promise.resolve(reviewer.update(next)).finally(() => {
      if (saveSeqRef.current === seq) {
        pendingRef.current = null
        setPending(null)
      }
    })
  }

  const defaultAgentId = catalog[0]?.id ?? 'codex'
  const selectedAgentId = current.agentId || defaultAgentId
  const displayedModel = modelDraft ?? current.model ?? ''
  const displayedPolicy = policyDraft ?? current.policy ?? ''

  return (
    <SettingsGroup
      title={t('settings.agents.permissionReviewer.title', 'External permission reviewer')}
      description={
        statusNote ??
        t(
          'settings.agents.permissionReviewer.description',
          'Use another tool-free Orca agent to review permission prompts silently before alerting you.'
        )
      }
    >
      <div data-settings-row="" className="py-3">
        <SettingsSwitchRow
          label={t(
            'settings.agents.permissionReviewer.enableLabel',
            'Review permissions with an external agent'
          )}
          description={t(
            'settings.agents.permissionReviewer.enableDescription',
            'Security warnings, questions, plan mode, and unreadable reviewer replies always escalate to you.'
          )}
          checked={current.enabled}
          ariaLabel={t(
            'settings.agents.permissionReviewer.enableLabel',
            'Review permissions with an external agent'
          )}
          disabled={disabled}
          onChange={() => {
            save({
              enabled: !current.enabled,
              agentId: current.agentId || defaultAgentId
            })
          }}
        />
      </div>
      {current.enabled ? (
        <>
          <div data-settings-row="" className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <h3 id={agentLabelId} className="text-sm font-semibold">
                  {t('settings.agents.permissionReviewer.agentLabel', 'Reviewer agent')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'settings.agents.permissionReviewer.agentDescription',
                    'Runs strictly tool-free on this host to approve, deny, or escalate prompts.'
                  )}
                </p>
              </div>
              <Select
                value={selectedAgentId}
                disabled={disabled}
                onValueChange={(agentId) => save({ agentId })}
              >
                <SelectTrigger size="sm" aria-labelledby={agentLabelId} className="w-52 max-w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  {catalog.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span className="inline-flex size-4 shrink-0 items-center justify-center">
                          <AgentVariantIcon agent={agent.id} size={14} />
                        </span>
                        <span className="truncate">{agent.label}</span>
                      </span>
                    </SelectItem>
                  ))}
                  {!catalog.some((entry) => entry.id === selectedAgentId) &&
                  isTuiAgent(selectedAgentId) ? (
                    <SelectItem value={selectedAgentId}>{selectedAgentId}</SelectItem>
                  ) : null}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div data-settings-row="" className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <h3 id={scopeLabelId} className="text-sm font-semibold">
                  {t('settings.agents.permissionReviewer.scopeLabel', 'When to review')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'settings.agents.permissionReviewer.scopeDescription',
                    'Cover agents without native Auto mode, or also review Auto default-fallback escalations.'
                  )}
                </p>
              </div>
              <Select
                value={current.scope}
                disabled={disabled}
                onValueChange={(next) => {
                  if (next === 'missing-auto' || next === 'auto-and-fallback') {
                    const scope: ExternalPermissionReviewerScope = next
                    save({ scope })
                  }
                }}
              >
                <SelectTrigger size="sm" aria-labelledby={scopeLabelId} className="w-60 max-w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  <SelectItem value="missing-auto">
                    {t(
                      'settings.agents.permissionReviewer.scopeMissingAuto',
                      'Agents without native Auto'
                    )}
                  </SelectItem>
                  <SelectItem value="auto-and-fallback">
                    {t(
                      'settings.agents.permissionReviewer.scopeAutoAndFallback',
                      'Missing Auto + Auto fallbacks'
                    )}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div data-settings-row="" className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0">
                <label htmlFor={modelId} className="text-sm font-semibold">
                  {t('settings.agents.permissionReviewer.modelLabel', 'Reviewer model (optional)')}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'settings.agents.permissionReviewer.modelDescription',
                    'Leave empty to use the reviewer agent default model.'
                  )}
                </p>
              </div>
              <Input
                id={modelId}
                value={displayedModel}
                maxLength={EXTERNAL_PERMISSION_REVIEWER_MODEL_MAX_CHARS}
                disabled={disabled}
                placeholder={t('settings.agents.permissionReviewer.modelPlaceholder', 'Default')}
                className="h-8 w-52 max-w-full"
                onChange={(event) => setModelDraft(event.target.value)}
                onBlur={() => {
                  if (modelDraft !== null) {
                    const value = modelDraft
                    setModelDraft(null)
                    save({ model: value })
                  }
                }}
              />
            </div>
          </div>
          <div data-settings-row="" className="space-y-2 py-3">
            <div>
              <label htmlFor={policyId} className="text-sm font-semibold">
                {t('settings.agents.permissionReviewer.policyLabel', 'Review policy (optional)')}
              </label>
              <p className="text-xs text-muted-foreground">
                {t(
                  'settings.agents.permissionReviewer.policyDescription',
                  'Short guidance passed to the reviewer (e.g. tools to allow or destructive commands to deny).'
                )}
              </p>
            </div>
            <Textarea
              id={policyId}
              value={displayedPolicy}
              maxLength={EXTERNAL_PERMISSION_REVIEWER_POLICY_MAX_CHARS}
              disabled={disabled}
              rows={3}
              placeholder={t(
                'settings.agents.permissionReviewer.policyPlaceholder',
                'Allow routine git/gh reads, tests, and safe MCP tools; deny force pushes and destructive deletes.'
              )}
              onChange={(event) => setPolicyDraft(event.target.value)}
              onBlur={() => {
                if (policyDraft !== null) {
                  const value = policyDraft
                  setPolicyDraft(null)
                  save({ policy: value })
                }
              }}
            />
          </div>
        </>
      ) : null}
    </SettingsGroup>
  )
}
