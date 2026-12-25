import {
  omitPairingLocalUiFields,
  type PairedUiState
} from '../../../../../shared/remote-runtime/pairing/pairing-local-ui-fields'
import type { PersistedUIState } from '../../../../../shared/orca-profiles/persisted-ui-state-types'
import type { RpcContext } from '../../core'
import { isHostOwnPhone } from '../../callers/host-own-phone'
import { isPersonCaller } from '../orchestration/access/worker-approval-access'
import { omitChatNamingForNonDesktopCaller } from '../../../client/settings/runtime-client-settings-shape'

export function uiForCaller(
  state: PersistedUIState,
  context: Pick<RpcContext, 'clientKind' | 'pairedDeviceParentId' | 'runtime'>
): PairedUiState & Pick<PersistedUIState, 'hideWorkspacesFromOtherDevices'> {
  const committedState: PersistedUIState = {
    ...state,
    trustedOrcaHooks:
      context.runtime.getCommittedTrustedOrcaHooks?.() ?? state.trustedOrcaHooks ?? {}
  }
  const ui = omitPairingLocalUiFields(committedState)
  // Presence tells the phone this host shares the filter; older hosts omit it, preserving the phone's local value.
  return isHostOwnPhone(context)
    ? { ...ui, hideWorkspacesFromOtherDevices: state.hideWorkspacesFromOtherDevices === true }
    : ui
}

export const isPairedDesktopPerson = (ctx: RpcContext): boolean =>
  ctx.callerScope?.kind === 'runtime-paired' &&
  !ctx.callerScope.browser &&
  ctx.caller?.kind === 'paired-device' &&
  isPersonCaller(ctx)

export const projectSettingsForCaller = <T extends { chatNaming?: unknown }>(
  settings: T,
  ctx: RpcContext
): T => (isPairedDesktopPerson(ctx) ? settings : omitChatNamingForNonDesktopCaller(settings))
