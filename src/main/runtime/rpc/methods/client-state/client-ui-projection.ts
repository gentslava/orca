import type { HostUiReply } from '#shared/rpc-contract/client-ui/client-ui-rpc-results'
import {
  omitPairingLocalUiFields,
  type PairingLocalUiField
} from '#shared/remote-runtime/pairing/pairing-local-ui-fields'
import type { PersistedUIState } from '#shared/orca-profiles/persisted-ui-state-types'
import type { RpcContext } from '../../core'
import { isHostOwnPhone } from '../../callers/host-own-phone'
import { isPersonCaller } from '../orchestration/access/worker-approval-access'
import { omitChatNamingForNonDesktopCaller } from '../../../client/settings/runtime-client-settings-shape'

type NeverSent = Partial<
  Record<Exclude<PairingLocalUiField, 'hideWorkspacesFromOtherDevices'>, never>
>

export function uiForCaller(
  state: PersistedUIState,
  context: Pick<RpcContext, 'clientKind' | 'pairedDeviceParentId' | 'runtime'>
): HostUiReply['ui'] & NeverSent {
  const committedState: PersistedUIState = {
    ...state,
    trustedOrcaHooks: context.runtime.parts.commands.getCommittedTrustedOrcaHooks()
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
