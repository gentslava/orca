import { useState } from 'react'
import { useWorkerRoleHost } from './use-worker-role-host'
import {
  useHostSetting,
  getHostSettingUnsupportedNote,
  getHostSettingUpdateFailedMessage
} from './host-scope/use-host-setting'
import { usePickedSettingsHostName } from './host-scope/setting-scope-label'
import { getLocalExecutionHostLabel } from '../../../../shared/execution-host/execution-host'
import { errorMessage } from '../../../../shared/errors/error-message'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { isTuiAgentEnabled } from '../../../../shared/agent-launch/catalog/tui-agent-selection'
import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  INITIAL_WORKER_ROLE_NAMES,
  WorkerRoleName,
  parseWorkerRoleProfiles,
  type WorkerRoleProfile
} from '../../../../shared/orchestration-worker-roles'
import { Label } from '../ui/label'
import { Input } from '../ui/input'
import { Button } from '../ui/button'
import { WorkerRoleProfileEditor } from './WorkerRoleProfileEditor'
import { nativeChatPreferenceFor } from '../../../../shared/agent-launch/choices/structured-native-chat-launch-route'

export function WorkerRoleSettings({
  hostScope,
  settings,
  updateSettings
}: {
  hostScope: SettingsHostScope
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const hostLabel = usePickedSettingsHostName() ?? getLocalExecutionHostLabel()
  const { setting, readOnly, update } = useHostSetting({
    owner: hostScope.target,
    available: hostScope.available,
    localSettings: settings,
    updateLocalSettings: updateSettings,
    updateFailedMessage: getHostSettingUpdateFailedMessage(hostLabel, t),
    settingKey: 'orchestrationWorkerRoles'
  })
  const { probe, extra, remote, refresh } = useWorkerRoleHost(hostScope)
  const local = hostScope.target.kind === 'local'
  const disabledAgents = (local ? settings.disabledTuiAgents : remote?.disabledTuiAgents) ?? []
  const detectedIds = getAgentCatalog()
    .map((agent) => agent.id)
    .filter(
      (id) =>
        isTuiAgentEnabled(id, disabledAgents) &&
        (probe.detectedIds?.includes(id) || extra.split(' ').includes(id))
    )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newRole, setNewRole] = useState('')
  const [draftRoles, setDraftRoles] = useState<string[]>([])
  const profiles = 'value' in setting ? setting.value : {}
  const unsupported = readOnly || setting.state === 'unsupported' || probe.needsServerUpdate
  const failed =
    !hostScope.available ||
    setting.state === 'error' ||
    (!local && remote === null) ||
    (probe.detectionFailed && !detectedIds.length)
  const loading =
    setting.state !== 'ready' || (!local && !remote) || (probe.isLoading && !detectedIds.length)
  const roles = [
    ...new Set([...INITIAL_WORKER_ROLE_NAMES, ...Object.keys(profiles), ...draftRoles])
  ]
  const save = async (role: string, profile: WorkerRoleProfile | undefined) => {
    setPending(true)
    setError(null)
    try {
      const next = { ...profiles }
      if (profile) {
        next[role] = profile
      } else {
        delete next[role]
      }
      await update(parseWorkerRoleProfiles(next))
    } catch (failure) {
      setError(errorMessage(failure))
    }
    setPending(false)
  }

  return (
    <section
      className="space-y-4"
      aria-label={t('settings.orchestration.roles.title', 'Worker roles')}
    >
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          {t('settings.orchestration.roles.title', 'Worker roles')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.orchestration.roles.description',
            'Choose which agent handles each role, with a model and reasoning level for each. These profiles are saved on this Orca host.'
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.orchestration.roles.catalog',
            'Agents keep their configured commands and permissions. Fast availability depends on the provider, account and workspace.'
          )}
        </p>
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {hostLabel} ·{' '}
        {unsupported
          ? getHostSettingUnsupportedNote(hostLabel, t)
          : failed
            ? t(
                'components.settings.hostScope.loadFailed',
                'Could not load settings for this host.'
              )
            : loading
              ? t('settings.orchestration.roles.checking', 'Checking…')
              : !detectedIds.length
                ? t(
                    'settings.orchestration.roles.emptyHost',
                    'No enabled agents found. Check Agents on this host.'
                  )
                : t(
                    'settings.orchestration.roles.startHere',
                    'Select an agent first, then a model. Fast requires a verified model in an existing workspace.'
                  )}
      </p>
      {unsupported || failed || loading || !detectedIds.length ? (
        <Button
          size="xs"
          variant="outline"
          disabled={probe.isRefreshing || unsupported}
          onClick={refresh}
        >
          {t('settings.orchestration.roles.retryHost', 'Refresh agents')}
        </Button>
      ) : (
        <>
          {roles.map((role) => (
            <div key={role} className="space-y-3 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">
                  {role === 'research'
                    ? t('settings.orchestration.roles.research', 'Research')
                    : role === 'implementation'
                      ? t('settings.orchestration.roles.implementation', 'Implementation')
                      : role === 'review'
                        ? t('settings.orchestration.roles.review', 'Review')
                        : role}
                </span>
                {profiles[role] ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={pending}
                    onClick={() => void save(role, undefined)}
                  >
                    {t('settings.orchestration.roles.clear', 'Clear profile')}
                  </Button>
                ) : null}
              </div>
              <WorkerRoleProfileEditor
                roleId={role}
                profile={profiles[role]}
                disabled={pending}
                target={hostScope.target}
                disabledAgents={disabledAgents}
                detectedIds={detectedIds}
                structuredFast={
                  (profiles[role]?.agent === 'claude' || profiles[role]?.agent === 'codex') &&
                  nativeChatPreferenceFor(
                    local ? settings : remote?.workerChatDefaults,
                    profiles[role].agent
                  )
                }
                onChange={(profile) => void save(role, profile)}
              />
            </div>
          ))}
          <div className="space-y-2">
            <Label htmlFor="new-worker-role">
              {t('settings.orchestration.roles.new', 'Add a role')}
            </Label>
            <div className="flex gap-2">
              <Input
                id="new-worker-role"
                value={newRole}
                disabled={pending || roles.length >= 24}
                onChange={(event) => setNewRole(event.target.value)}
                aria-invalid={Boolean(newRole && !WorkerRoleName.safeParse(newRole).success)}
              />
              <Button
                variant="outline"
                disabled={
                  pending ||
                  roles.length >= 24 ||
                  !WorkerRoleName.safeParse(newRole).success ||
                  roles.includes(newRole)
                }
                onClick={() => {
                  setDraftRoles((current) => [...current, newRole])
                  setNewRole('')
                }}
              >
                {t('settings.orchestration.roles.add', 'Add')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.orchestration.roles.nameHint',
                'Use lowercase letters, digits and hyphens. Select an agent to save the role.'
              )}
            </p>
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
