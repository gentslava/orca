import { memo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View, type LayoutChangeEvent } from 'react-native'
import { ShieldQuestion } from 'lucide-react-native'

import { MobilePendingButton } from '../../../../components/controls/MobilePendingButton'
import { useMobilePendingControl } from '../../../../components/controls/use-mobile-pending-control'

import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import {
  isNewerApprovalSubject,
  isUrlApprovalSubject,
  URL_APPROVAL_DECLINE_OPTION_ID,
  URL_APPROVAL_OPEN_OPTION_ID
} from '../../../../../../src/shared/agent-session/requests/prompts/agent-session-approval-subject'
import type { MobileChatPermission } from './mobile-native-chat-permission'
import { canOpenUrlRequestPage, openUrlRequestPage } from './MobileNativeChatUrlRequest'
import { structuredApprovalOptionId } from './mobile-structured-agent-prompts'
import { mobileNativeChatAskStylesSheet, TITLE_GLYPH_SIZE } from './MobileNativeChatAsk.styles'
import { useMobileNativeChatPermissionDeclineWords } from './MobileNativeChatPermissionDeclineWords'
import {
  MobileNativeChatPromptCardNotNow,
  MobileNativeChatPromptCardTitle
} from './MobileNativeChatPromptCardTitle'
import { stylesSheet } from './MobileNativeChatPermission.styles'
import { MobileNativeChatPermissionContext } from './MobileNativeChatPermissionContext'
// Option sends are keyed by their payload; the footer's cancel by a key no payload can take.
const CANCEL = '\0cancel'

/** Every approval on the phone (the agent's own, a worker's, a paired server's): the ask card's
 *  anatomy, the request in an inset code box, and the answers as filled rows apart. */
function MobileNativeChatPermissionImpl({
  permission,
  onRespond,
  onCancel,
  onCollapse,
  hideCollapseFooter = false,
  onAnswerInTerminal,
  note,
  onOpenWorker,
  notice
}: {
  permission: MobileChatPermission
  onRespond: (send: string, words?: string) => Promise<boolean>
  /** Shown when the card has no options: only the terminal can answer it. */
  onAnswerInTerminal?: () => void
  onCancel?: (prompt?: NonNullable<MobileChatPermission['prompt']>) => Promise<boolean>
  // Collapse writes nothing to the agent.
  onCollapse?: () => void
  /** Omit the footer's "Not now" fold link when the choices already include one; the header chevron still folds. */
  hideCollapseFooter?: boolean
  /** Under the request: what the card's owner adds, e.g. a worker prompt's countdown. */
  note?: ReactNode
  /** Opens the worker that asked, from the card's details. */
  onOpenWorker?: () => void
  /** Why the last answer didn't go. */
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
  // Unknown newer-host subjects allow only cancellation; preserve their detail for the reader.
  const newerSubject = isNewerApprovalSubject(permission.subject)
  // A page to open: its option opens it, and the back-out stays quiet.
  const url = isUrlApprovalSubject(permission.subject) ? permission.subject.url : null
  const title = url === null ? permission.title : t('chat.urlRequest.title', 'Sign-in requested')
  const optionLabel = (option: MobileChatPermission['options'][number]): string =>
    url === null
      ? option.label
      : structuredApprovalOptionId(option.send) === URL_APPROVAL_OPEN_OPTION_ID
        ? t('chat.urlRequest.open', 'Open sign-in page')
        : structuredApprovalOptionId(option.send) === URL_APPROVAL_DECLINE_OPTION_ID
          ? t('chat.urlRequest.decline', 'Decline')
          : option.label
  const respond = (option: MobileChatPermission['options'][number], opensUrl: boolean) =>
    void run(option.send, () => {
      // Opened only by the press the send admits, still inside the tap.
      if (opensUrl) {
        openUrlRequestPage(url!)
      }
      return onRespond(option.send)
    })
  const cancel = onCancel && (() => void run(CANCEL, () => onCancel(permission.prompt)))
  const decline = useMobileNativeChatPermissionDeclineWords(permission, pending, run, onRespond)
  const footerFold = hideCollapseFooter ? undefined : onCollapse
  const showFooterAction = !decline.typed && Boolean(footerFold || cancel)
  return (
    <View
      testID="native-chat-approval-card"
      style={[askStyles.card, styles.card]}
      onLayout={answersFloor.onCardLayout}
    >
      <ScrollView style={askStyles.scroll} nestedScrollEnabled>
        <MobileNativeChatPromptCardTitle
          icon={
            <ShieldQuestion size={TITLE_GLYPH_SIZE} color={colors.textPrimary} strokeWidth={2} />
          }
          onFold={decline.typed ? undefined : onCollapse}
          foldDisabled={submitting}
        >
          {/* Plain text: a tool or server name is never markup. */}
          <Text style={askStyles.title}>{title}</Text>
        </MobileNativeChatPromptCardTitle>
        <MobileNativeChatPermissionContext
          permission={permission}
          newerSubject={newerSubject}
          onOpenWorker={onOpenWorker}
          note={note}
        />
      </ScrollView>
      {/* Its own scroll, so a request with many choices still reaches the last. */}
      <ScrollView
        testID="native-chat-approval-actions"
        style={[styles.answersScroll, answersFloor.answersStyle]}
        contentContainerStyle={styles.answers}
        onContentSizeChange={answersFloor.onAnswersSize}
        nestedScrollEnabled
      >
        {decline.hint}
        {!decline.typed && (permission.options.length > 0 || onAnswerInTerminal) ? (
          <View style={styles.options}>
            {permission.options.map((option, index) => {
              const opensUrl =
                url !== null &&
                structuredApprovalOptionId(option.send) === URL_APPROVAL_OPEN_OPTION_ID
              // The first choice is the filled primary unless the agent shows its choices as equals.
              const primary = index === 0 && !permission.neutralOptions && !option.declines
              return (
                <MobilePendingButton
                  key={`${option.send}:${option.label}`}
                  label={optionLabel(option)}
                  style={[askStyles.row, styles.option, primary && styles.optionPrimary]}
                  contentStyle={askStyles.rowBody}
                  spinnerColor={primary ? colors.bgBase : colors.textPrimary}
                  pending={pending === option.send}
                  disabled={submitting || newerSubject || (opensUrl && !canOpenUrlRequestPage(url))}
                  onPress={() => respond(option, opensUrl)}
                >
                  <Text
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
            })}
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
      {showFooterAction || notice ? (
        <View style={[askStyles.footer, styles.footer]}>
          {showFooterAction ? (
            <MobileNativeChatPromptCardNotNow
              // Folding writes nothing; a card that can't fold offers its cancel, which stops the turn.
              onFold={footerFold}
              onCancel={cancel}
              cancelStops
              pending={pending === CANCEL}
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
    </View>
  )
}

export const MobileNativeChatPermission = memo(MobileNativeChatPermissionImpl)

/** Flex shrinks both scrolls in proportion, so a long plan would squeeze the answers; they keep
 *  half the card, or all of themselves if shorter. */
function useAnswersHalfCardFloor() {
  const [cardHeight, setCardHeight] = useState(0)
  const [answersHeight, setAnswersHeight] = useState(0)
  return {
    answersStyle: { minHeight: Math.min(answersHeight, cardHeight / 2) },
    onCardLayout: (event: LayoutChangeEvent) => setCardHeight(event.nativeEvent.layout.height),
    onAnswersSize: (_width: number, height: number) => setAnswersHeight(height)
  }
}
