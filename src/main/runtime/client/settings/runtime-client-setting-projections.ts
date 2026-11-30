import { getHostDisplayLabelOverrides } from '../../../../shared/execution-host/host-setting-overrides'
import { getDefaultNotificationSettings } from '../../../../shared/notifications/notification-settings-defaults'
import type { NotificationSettings } from '../../../../shared/notifications/notification-settings-types'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type {
  RuntimeClientSettings,
  RuntimeHostDisplayLabelOverrides
} from './runtime-client-settings-shape'

export function projectHostNotificationSettings(
  settings: NotificationSettings = getDefaultNotificationSettings()
): RuntimeClientSettings['hostNotifications'] {
  const { enabled, agentTaskComplete, agentNeedsInput, terminalBell } = settings
  return { enabled, agentTaskComplete, agentNeedsInput, terminalBell }
}

export function projectHostDisplayLabels(
  settings: Pick<GlobalSettings, 'hostSettingOverrides'>
): RuntimeHostDisplayLabelOverrides {
  const projected: RuntimeHostDisplayLabelOverrides = {}
  for (const [hostId, displayLabel] of getHostDisplayLabelOverrides(settings)) {
    projected[hostId] = { displayLabel }
  }
  return projected
}

export function projectVoiceSettings(
  voice: Partial<GlobalSettings['voice']> | undefined
): RuntimeClientSettings['voice'] {
  return { enabled: voice?.enabled === true, sttModel: voice?.sttModel ?? '' }
}
