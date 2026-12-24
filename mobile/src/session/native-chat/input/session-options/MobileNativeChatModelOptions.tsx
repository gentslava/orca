import { View } from 'react-native'
import { ListGroup, SectionHeader } from '../../../../components/list/ListGroup'
import type { Translate } from '../../../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import {
  isReadOnlySessionOptionValue,
  sessionOptionDispatchUnconfirmed,
  type SessionOptionDescriptor,
  type SessionOptionValue
} from '../../../../../../src/shared/native-chat/input/native-chat-session-options'
import {
  nativeChatModelPillLabel,
  nativeChatSessionOptionLabel
} from '../../../../../../src/shared/native-chat/input/session-options/native-chat-session-option-labels'
import { mobileNativeChatSessionOptionSay } from './native-chat-session-option-copy'
import {
  mobileDeferredPermissionSummary,
  mobileSessionOptionSummaryValue
} from './mobile-native-chat-session-option-labels'
import {
  descriptorRowElements,
  SessionOptionSummaryRow,
  showsSessionOptionAsSwitch
} from './MobileNativeChatSessionOptionRows'
import {
  SessionOptionSlider,
  showsSessionOptionAsSlider
} from './MobileNativeChatSessionOptionSlider'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { sessionOptionPickerStylesSheet } from './mobile-native-chat-session-option-picker-styles'
import { useResponsiveLayout } from '../../../../layout/responsive-layout'

export function MobileNativeChatModelOptions(props: {
  options: readonly SessionOptionDescriptor[]
  permission: SessionOptionDescriptor | undefined
  permissionColor: string | undefined
  locked: (descriptor: SessionOptionDescriptor) => boolean
  onNavigate: (page: string) => void
  onSetOption: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  onInvokeAction: (descriptor: SessionOptionDescriptor) => void
}): React.JSX.Element {
  const styles = useThemedStyles(sessionOptionPickerStylesSheet)
  const { options, onSetOption, locked } = props
  const { isLandscapePhone } = useResponsiveLayout()
  const sliders = options.filter(showsSessionOptionAsSlider)
  return (
    <View style={[styles.modelOptions, isLandscapePhone && styles.modelOptionsLandscape]}>
      {sliders.length > 0 ? (
        <View style={isLandscapePhone && styles.modelOptionColumn}>
          {sliders.map((descriptor) => (
            <SessionOptionSlider
              key={descriptor.id}
              descriptor={descriptor}
              disabled={locked(descriptor)}
              onSetOption={(value) => onSetOption(descriptor, value)}
            />
          ))}
        </View>
      ) : null}
      <View style={isLandscapePhone && styles.modelOptionColumn}>
        <OptionRows
          {...props}
          hideHeading={isLandscapePhone}
          descriptors={[
            ...options.filter((descriptor) => !showsSessionOptionAsSlider(descriptor)),
            ...(props.permission ? [props.permission] : [])
          ]}
        />
      </View>
    </View>
  )
}

function OptionRows({
  descriptors,
  permission,
  permissionColor,
  locked,
  onNavigate,
  onSetOption,
  onInvokeAction,
  hideHeading
}: {
  descriptors: readonly SessionOptionDescriptor[]
  permission: SessionOptionDescriptor | undefined
  permissionColor: string | undefined
  locked: (descriptor: SessionOptionDescriptor) => boolean
  onNavigate: (page: string) => void
  onSetOption: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  onInvokeAction: (descriptor: SessionOptionDescriptor) => void
  hideHeading?: boolean
}): React.JSX.Element | null {
  const t = useMobileTranslation()
  if (descriptors.length === 0) {
    return null
  }
  return (
    <>
      {hideHeading ? null : (
        <SectionHeader title={t('chat.sessionOptionPickers.optionsSection', 'Options')} />
      )}
      <ListGroup>
        {descriptors.flatMap((descriptor) => {
          const isPermission = descriptor === permission
          const deferred = isPermission ? mobileDeferredPermissionSummary(descriptor, t) : null
          const disabled = locked(descriptor) || !descriptor.settable
          if (!isPermission) {
            return mobileSessionOptionSummaryRow(
              descriptor,
              locked,
              onSetOption,
              onNavigate,
              t,
              onInvokeAction
            )
          }
          return [
            <SessionOptionSummaryRow
              key={descriptor.id}
              label={t('chat.sessionOptionPickers.permissions', 'Permissions')}
              value={deferred?.saved ?? mobileSessionOptionSummaryValue(descriptor, t)}
              subtitle={deferred?.timing}
              accessibleValue={deferred?.full}
              valueColor={permissionColor}
              disabled={disabled}
              onPress={
                isReadOnlySessionOptionValue(descriptor)
                  ? undefined
                  : () =>
                      descriptor.action ? onInvokeAction(descriptor) : onNavigate(descriptor.id)
              }
            />
          ]
        })}
      </ListGroup>
    </>
  )
}

/** A home row: a switch in place, or the current value with a chevron to its own list. */
export function mobileSessionOptionSummaryRow(
  descriptor: SessionOptionDescriptor,
  locked: (descriptor: SessionOptionDescriptor) => boolean,
  onSetOption: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void,
  onNavigate: (page: string) => void,
  t: Translate,
  onInvokeAction: (descriptor: SessionOptionDescriptor) => void
): React.JSX.Element[] {
  const say = mobileNativeChatSessionOptionSay(t)
  const disabled = locked(descriptor) || !descriptor.settable
  if (showsSessionOptionAsSwitch(descriptor)) {
    return descriptorRowElements(
      {
        descriptor,
        disabled,
        onSetOption: (value) => onSetOption(descriptor, value),
        onInvokeAction: () => onInvokeAction(descriptor)
      },
      t
    )
  }
  return [
    <SessionOptionSummaryRow
      key={descriptor.id}
      label={nativeChatSessionOptionLabel(descriptor, say)}
      value={
        descriptor.category === 'model'
          ? nativeChatModelPillLabel(descriptor, say)
          : mobileSessionOptionSummaryValue(descriptor, t)
      }
      subtitle={
        sessionOptionDispatchUnconfirmed(descriptor)
          ? t('chat.sessionOptionPickers.dispatchUnconfirmed', 'Sent to the agent — not confirmed')
          : undefined
      }
      disabled={disabled}
      onPress={
        isReadOnlySessionOptionValue(descriptor)
          ? undefined
          : () => (descriptor.action ? onInvokeAction(descriptor) : onNavigate(descriptor.id))
      }
    />
  ]
}
