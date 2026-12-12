import { approvalDecisionReason } from '../../../../../../src/shared/agent-session/requests/prompts/approval-auto-review'
import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronDown } from 'lucide-react-native'
import { approvalDetailPreview } from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-detail-preview'
import { approvalBlockedPathToShow } from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-blocked-path'
import { readShellApprovalDetail } from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-shell-detail'

import { MobileNativeChatMarkdown } from '../../transcript/message-content/MobileNativeChatMarkdown'

import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import {
  isPlanApprovalSubject,
  isUrlApprovalSubject
} from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-subject'
import type { MobileChatPermission } from './mobile-native-chat-permission'
import { MobileNativeChatUrlTarget } from './MobileNativeChatUrlRequest'
import { stylesSheet } from './MobileNativeChatPermission.styles'
export function MobileNativeChatPermissionContext({
  permission,
  newerSubject,
  onOpenWorker,
  note
}: {
  permission: MobileChatPermission
  newerSubject: boolean
  onOpenWorker?: () => void
  note?: ReactNode
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const reasonText = approvalDecisionReason(permission, t)
  const neededPath = approvalBlockedPathToShow(permission)
  if (
    !permission.description &&
    !reasonText &&
    !neededPath &&
    !permission.subject &&
    !permission.detail &&
    !onOpenWorker &&
    !note
  ) {
    return null
  }
  return (
    <View testID="native-chat-approval-content" style={styles.content}>
      {permission.description ? <Text style={styles.line}>{permission.description}</Text> : null}
      {reasonText ? (
        <Text style={styles.line}>
          <Text style={styles.lineLabel}>{t('chat.permission.reason', 'Reason: ')}</Text>
          {reasonText}
        </Text>
      ) : null}
      {neededPath ? (
        <Text style={styles.line}>
          <Text style={styles.lineLabel}>
            {t('chat.permission.needsAccessTo', 'Needs access to: ')}
          </Text>
          {neededPath}
        </Text>
      ) : null}
      {isPlanApprovalSubject(permission.subject) ? (
        <View style={styles.plan}>
          <MobileNativeChatMarkdown content={permission.subject.text} />
          {permission.subject.filePath ? (
            <Text style={styles.planFile}>
              {t('chat.permission.planFile', 'Plan file: {{filePath}}', {
                filePath: permission.subject.filePath
              })}
            </Text>
          ) : null}
        </View>
      ) : isUrlApprovalSubject(permission.subject) ? (
        <MobileNativeChatUrlTarget url={permission.subject.url} />
      ) : permission.detail || onOpenWorker ? (
        <MobileNativeChatPermissionDetail
          detail={permission.detail}
          toolName={permission.toolName}
          description={permission.description}
          onOpenWorker={onOpenWorker}
          note={note}
        />
      ) : note ? (
        <View style={styles.note}>{note}</View>
      ) : null}
      {newerSubject ? (
        <Text testID="native-chat-approval-needs-newer-orca" style={styles.line}>
          {t('chat.permission.newerVersionRequired', 'This request needs a newer version of Orca.')}
        </Text>
      ) : null}
    </View>
  )
}

/** The request as the chat shows code; the rest of its input and the worker link wait behind Details. */
function MobileNativeChatPermissionDetail({
  detail,
  toolName,
  description,
  onOpenWorker,
  note
}: {
  detail: string | undefined
  toolName: string | undefined
  description: string | undefined
  onOpenWorker?: () => void
  note?: ReactNode
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [expanded, setExpanded] = useState(false)
  const shell = detail ? readShellApprovalDetail(detail, toolName, description) : null
  const text = shell?.command ?? detail
  const preview = text ? approvalDetailPreview(text) : undefined
  // Allow grants the sandbox opt-out too, so it never waits behind Details (the reader writes it first).
  const unsandboxed =
    shell?.otherArguments?.startsWith('{"dangerouslyDisableSandbox":true') === true
  const otherArguments = expanded || unsandboxed ? shell?.otherArguments : null
  const hasMore =
    preview !== text || (Boolean(shell?.otherArguments) && !unsandboxed) || Boolean(onOpenWorker)
  return (
    <>
      {text ? (
        <View style={styles.codeBox}>
          <Text selectable style={styles.code}>
            {expanded ? text : preview}
          </Text>
        </View>
      ) : null}
      {otherArguments ? (
        <Text selectable style={styles.otherArguments}>
          {otherArguments}
        </Text>
      ) : null}
      {note ? <View style={styles.note}>{note}</View> : null}
      {hasMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((open) => !open)}
          hitSlop={8}
          style={({ pressed }) => [styles.detailsRow, pressed && pressedStyle]}
        >
          <Text style={styles.detailsText}>
            {expanded ? t('common.hideDetails', 'Hide details') : t('common.details', 'Details')}
          </Text>
          <ChevronDown
            size={14}
            color={colors.textSecondary}
            style={expanded ? styles.chevronOpen : undefined}
          />
        </Pressable>
      ) : null}
      {expanded && onOpenWorker ? (
        <Pressable
          accessibilityRole="button"
          onPress={onOpenWorker}
          hitSlop={8}
          style={({ pressed }) => [styles.detailsRow, pressed && pressedStyle]}
        >
          <Text style={styles.openWorker}>
            {t('chat.workerApproval.openWorker', 'Open worker')}
          </Text>
        </Pressable>
      ) : null}
    </>
  )
}
