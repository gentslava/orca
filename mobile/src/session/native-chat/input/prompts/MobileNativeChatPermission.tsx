import { approvalDecisionReason } from '../../../../../../src/shared/agent-session/requests/prompts/approval-auto-review'
import { memo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View, type LayoutChangeEvent } from 'react-native'
import { ChevronDown, ShieldQuestion } from 'lucide-react-native'
import { approvalDetailPreview } from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-detail-preview'
import { approvalBlockedPathToShow } from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-blocked-path'
import { readShellApprovalDetail } from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-shell-detail'
import { MobilePendingButton } from '../../../../components/controls/MobilePendingButton'
import { useMobilePendingControl } from '../../../../components/controls/use-mobile-pending-control'
import { PullDownMenu } from '../../../../components/nav-bar/PullDownMenu'
import type { ActionSheetAction } from '../../../../components/sheets/ActionSheetModal'
import { feedback, pressedStyle, radii, spacing, type } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import {
  isNewerApprovalSubject,
  isPlanApprovalSubject,
  isUrlApprovalSubject,
  URL_APPROVAL_DECLINE_OPTION_ID,
  URL_APPROVAL_OPEN_OPTION_ID
} from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-subject'
import {
  isApprovalStopOption,
  splitTwoButtonApproval,
  type MobileChatPermission,
  type PermissionOption
} from './mobile-native-chat-permission'
import { canOpenUrlRequestPage, openUrlRequestPage } from './MobileNativeChatUrlRequest'
import { structuredApprovalOptionId } from './mobile-structured-agent-prompts'
import { mobileNativeChatAskStylesSheet } from './MobileNativeChatAsk.styles'
import { MobileNativeChatPermissionContext } from './MobileNativeChatPermissionContext'
import { useMobileNativeChatPermissionDeclineWords } from './MobileNativeChatPermissionDeclineWords'
import {
  MobileNativeChatPromptCardNotNow,
  MobileNativeChatPromptCardTitle
} from './MobileNativeChatPromptCardTitle'

// Option sends are keyed by their payload; the cancel action by a key no payload can take.
const CANCEL = '\0cancel'
const CARD_PADDING = spacing.lg
const BUTTON_MIN_HEIGHT = 46
const MIN_TOUCH_TARGET = 44
const MORE_ICON_SIZE = 18

/** Every approval on the phone: single-edge alignment, command before reason, and Deny/Allow side by side. */
function MobileNativeChatPermissionImpl({
  permission,
  onRespond,
  onCancel,
  onCollapse,
  hideCollapseFooter = false,
  preserveTitle = false,
  onAnswerInTerminal,
  note,
  onOpenWorker,
  notice
}: {
  permission: MobileChatPermission
  onRespond: (send: string, words?: string) => Promise<boolean>
  onAnswerInTerminal?: () => void
  onCancel?: (prompt?: NonNullable<MobileChatPermission['prompt']>) => Promise<boolean>
  onCollapse?: () => void
  hideCollapseFooter?: boolean
  preserveTitle?: boolean
  note?: ReactNode
  onOpenWorker?: () => void
  notice?: string | null
}): React.JSX.Element {
  const askStyles = useThemedStyles(mobileNativeChatAskStylesSheet)
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  // An accepted answer keeps the card locked until the host retires it (the card remounts).
  const { pending, run } = useMobilePendingControl<string>({ holdAccepted: true })
  const submitting = pending !== null
  const answersFloor = useAnswersHalfCardFloor()
  const [menuOpen, setMenuOpen] = useState(false)
  const moreAnchorRef = useRef<HostInstance | null>(null)
  const newerSubject = isNewerApprovalSubject(permission.subject)
  const url = isUrlApprovalSubject(permission.subject) ? permission.subject.url : null
  const isShell =
    !preserveTitle &&
    url === null &&
    !isPlanApprovalSubject(permission.subject) &&
    !newerSubject &&
    ((permission.toolName !== undefined && isCommandToolName(permission.toolName)) ||
      permission.title === 'Run a command?')
  const title =
    url !== null
      ? t('chat.urlRequest.title', 'Sign-in requested')
      : isShell
        ? t('chat.permission.runCommandTitle', 'Run this command?')
        : permission.title
  const optionLabel = (option: PermissionOption): string =>
    url === null
      ? option.label
      : structuredApprovalOptionId(option.send) === URL_APPROVAL_OPEN_OPTION_ID
        ? t('chat.urlRequest.open', 'Open sign-in page')
        : structuredApprovalOptionId(option.send) === URL_APPROVAL_DECLINE_OPTION_ID
          ? t('chat.urlRequest.decline', 'Decline')
          : option.label
  const respond = (option: PermissionOption, opensUrl: boolean) =>
    void run(option.send, () => {
      if (opensUrl) {
        openUrlRequestPage(url!)
      }
      return onRespond(option.send)
    })
  const cancel = onCancel && (() => void run(CANCEL, () => onCancel(permission.prompt)))
  const decline = useMobileNativeChatPermissionDeclineWords(permission, pending, run, onRespond)
  const footerFold = hideCollapseFooter ? undefined : onCollapse
  const twoButton = splitTwoButtonApproval(permission)
  const stackedStop = twoButton ? undefined : permission.options.find(isApprovalStopOption)
  const stackedOptions = stackedStop
    ? permission.options.filter((option) => option !== stackedStop)
    : permission.options
  const stopOption = twoButton?.stopOption ?? stackedStop
  const menuActions: ActionSheetAction[] = []
  if (twoButton) {
    menuActions.push({
      id: 'allowForSession',
      label:
        twoButton.session.label === 'Allow for this session'
          ? t('chat.permission.allowForSession', 'Allow for session')
          : twoButton.session.label,
      disabled: submitting || newerSubject,
      onPress: () => respond(twoButton.session, false)
    })
  }
  if (stopOption) {
    menuActions.push({
      id: 'denyAndStop',
      label: t('chat.permission.denyAndStop', 'Deny and stop'),
      destructive: true,
      disabled: submitting || newerSubject,
      onPress: () => respond(stopOption, false)
    })
  } else if (cancel && !footerFold) {
    if (!permission.cancelDismissesOnly) {
      menuActions.push({
        id: 'denyAndStop',
        label: t('chat.permission.denyAndStop', 'Deny and stop'),
        destructive: true,
        disabled: submitting,
        onPress: cancel
      })
    } else if (!twoButton || newerSubject) {
      // Non-two-button dismiss-only cards (e.g. Claude plans) and newer-host cards whose
      // buttons are disabled need a distinct dismissal path without claiming to stop the turn.
      menuActions.push({
        id: 'dismiss',
        label: t('chat.sendError.dismiss', 'Dismiss'),
        disabled: submitting,
        onPress: cancel
      })
    }
  }
  const hasMenu = !decline.typed && menuActions.length > 0
  const menuVisible = menuOpen && hasMenu && !submitting
  const menuPending =
    pending === CANCEL ||
    (twoButton !== null && pending === twoButton.session.send) ||
    (stopOption !== undefined && pending === stopOption.send)
  const showFold = !decline.typed && Boolean(onCollapse)
  const showFooterAction = !decline.typed && Boolean(footerFold)
  const showFooter = showFooterAction || Boolean(notice)
  const moreButton = hasMenu ? (
    <View ref={moreAnchorRef} collapsable={false}>
      <Pressable
        testID="approval-card-more"
        accessibilityRole="button"
        accessibilityLabel={t('chat.message.moreActions', 'More actions')}
        accessibilityState={{ expanded: menuVisible, disabled: submitting }}
        aria-expanded={menuVisible}
        aria-haspopup="menu"
        disabled={submitting}
        onPress={() => setMenuOpen((open) => !open)}
        style={({ pressed }) => [
          styles.moreButton,
          !showFold && styles.moreButtonFlushEnd,
          submitting && { opacity: feedback.disabledOpacity },
          pressed && pressedStyle
        ]}
      >
        {menuPending ? (
          <ActivityIndicator size="small" color={colors.textMuted} />
        ) : (
          <Ellipsis size={MORE_ICON_SIZE} color={colors.textMuted} strokeWidth={2} />
        )}
      </Pressable>
    </View>
  ) : null

  const renderChoice = (
    option: PermissionOption,
    { primary, opensUrl, split }: { primary: boolean; opensUrl: boolean; split?: boolean }
  ) => (
    <MobilePendingButton
      key={`${option.send}:${option.label}`}
      label={optionLabel(option)}
      style={[
        askStyles.row,
        styles.option,
        split && styles.twoButton,
        primary && styles.optionPrimary
      ]}
      contentStyle={askStyles.rowBody}
      spinnerColor={
        primary
          ? colors.bgBase
          : option.declines
            ? colors.answerCardDestructiveText
            : colors.textPrimary
      }
      pending={pending === option.send}
      disabled={submitting || newerSubject || (opensUrl && !canOpenUrlRequestPage(url!))}
      onPress={() => respond(option, opensUrl)}
    >
      <Text
        numberOfLines={split ? 2 : undefined}
        style={[
          askStyles.rowTitle,
          styles.optionTitle,
          primary && styles.optionTitlePrimary,
          option.declines && styles.optionTitleDestructive
        ]}
      >
        {optionLabel(option)}
      </Text>
    </MobilePendingButton>
  )

  return (
    <View
      testID="native-chat-approval-card"
      style={[askStyles.card, styles.card]}
      onLayout={twoButton ? undefined : answersFloor.onCardLayout}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        nestedScrollEnabled
      >
        <MobileNativeChatPromptCardTitle
          flush
          trailing={moreButton}
          onFold={decline.typed ? undefined : onCollapse}
          foldDisabled={submitting}
        >
          <Text style={askStyles.title}>{title}</Text>
        </MobileNativeChatPromptCardTitle>
        <MobileNativeChatPermissionContext
          permission={permission}
          newerSubject={newerSubject}
          onOpenWorker={onOpenWorker}
          note={note}
        />
      </ScrollView>
      {twoButton ? (
        <View testID="native-chat-approval-actions" style={styles.answers}>
          {decline.hint}
          {!decline.typed ? (
            <View style={styles.twoButtonRow}>
              {renderChoice(twoButton.deny, { primary: false, opensUrl: false, split: true })}
              {renderChoice(twoButton.allow, { primary: true, opensUrl: false, split: true })}
            </View>
          ) : null}
        </View>
      ) : (
        <ScrollView
          testID="native-chat-approval-actions"
          style={[styles.answersScroll, answersFloor.answersStyle]}
          contentContainerStyle={styles.answers}
          onContentSizeChange={answersFloor.onAnswersSize}
          nestedScrollEnabled
        >
          {decline.hint}
          {!decline.typed &&
          (stackedOptions.length > 0 || (permission.options.length === 0 && onAnswerInTerminal)) ? (
            <View style={styles.options}>
              {stackedOptions.map((option, index) =>
                renderChoice(option, {
                  opensUrl:
                    url !== null &&
                    structuredApprovalOptionId(option.send) === URL_APPROVAL_OPEN_OPTION_ID,
                  primary: index === 0 && !permission.neutralOptions && !option.declines
                })
              )}
              {permission.options.length === 0 && onAnswerInTerminal ? (
                <Pressable
                  key="terminal"
                  accessibilityRole="button"
                  style={({ pressed }) => [askStyles.row, styles.option, pressed && pressedStyle]}
                  onPress={onAnswerInTerminal}
                >
                  <Text style={[askStyles.rowTitle, styles.optionTitle]}>
                    {t('chat.promptCard.answerInTerminal', 'Answer in terminal')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      )}
      {showFooter ? (
        <View
          style={[askStyles.footer, styles.footer, decline.line ? styles.footerAboveReply : null]}
        >
          {showFooterAction ? (
            <MobileNativeChatPromptCardNotNow
              onFold={footerFold}
              cancelStops={false}
              pending={false}
              disabled={submitting}
            />
          ) : null}
          {notice ? (
            <Text style={askStyles.notice} accessibilityRole="alert">
              {notice}
            </Text>
          ) : null}
        </View>
      ) : decline.line ? null : (
        <View style={styles.bottomPad} />
      )}
      {decline.line}
      {hasMenu ? (
        <PullDownMenu
          visible={menuVisible}
          anchorRef={moreAnchorRef}
          align="end"
          groups={[menuActions]}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}
    </View>
  )
}

export const MobileNativeChatPermission = memo(MobileNativeChatPermissionImpl)

function useAnswersHalfCardFloor() {
  const [cardHeight, setCardHeight] = useState(0)
  const [answersHeight, setAnswersHeight] = useState(0)
  return {
    answersStyle: { minHeight: Math.min(answersHeight, cardHeight / 2) },
    onCardLayout: (event: LayoutChangeEvent) => setCardHeight(event.nativeEvent.layout.height),
    onAnswersSize: (_width: number, height: number) => setAnswersHeight(height)
  }
}

function MobileNativeChatPermissionContext({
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

const stylesSheet = themedStyleSheet((colors) => ({
  card: {
    backgroundColor: colors.answerCardSurface,
    borderWidth: 1,
    borderColor: colors.answerCardBorder
  },
  scroll: { paddingHorizontal: CARD_PADDING, paddingTop: CARD_PADDING },
  scrollContent: { gap: spacing.sm },
  moreButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: (type.rowTitle.lineHeight - MIN_TOUCH_TARGET) / 2
  },
  moreButtonFlushEnd: { marginEnd: -(MIN_TOUCH_TARGET - MORE_ICON_SIZE) / 2 },
  answersScroll: { flexGrow: 0, flexShrink: 1 },
  answers: { paddingHorizontal: CARD_PADDING },
  twoButtonRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  twoButton: { flex: 1, minWidth: 0 },
  options: { marginTop: spacing.sm, gap: spacing.sm },
  option: {
    minHeight: BUTTON_MIN_HEIGHT,
    borderRadius: radii.control,
    backgroundColor: colors.answerCardRow
  },
  optionPrimary: { backgroundColor: colors.surfaceBright },
  optionTitle: { textAlign: 'center' },
  optionTitlePrimary: { color: colors.bgBase, fontWeight: '600' },
  optionTitleDestructive: { color: colors.answerCardDestructiveText },
  footer: {
    marginTop: spacing.sm,
    paddingLeft: CARD_PADDING,
    paddingRight: CARD_PADDING,
    paddingBottom: CARD_PADDING
  },
  footerAboveReply: { paddingBottom: 0 },
  bottomPad: { height: CARD_PADDING }
}))
