import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { MobileBotAvatar } from '../bots/avatars/MobileBotAvatar'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { hostBotsKey } from '../bots/core/host-bots-read'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { MobileForkMarkedName } from '../session/fork/MobileForkMarkedName'
import { spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { AgentListSection } from './agent-list-model'
import { rowNeedsYou, type AgentListRow } from './agent-list-rows'
import { useAgentAge } from './presentation/AgentRelativeTime'
import { simpleSessionLines } from './simple-session-lines'

export { simpleSessionLines, type SimpleSessionLines } from './simple-session-lines'

/** A Simple session row's text: the name with the agent's mark, then where and when, then its workers. */
export function MobileAgentSimpleRowContent(props: {
  row: AgentListRow
  footer: AgentListSection['footer']
  /** Undefined when the row has no workers to show. */
  workersOpen?: boolean
  onToggleWorkers: () => void
  /** The row's computer when the list names computers; a bot with no request shows it. */
  computer: string | null
  feedPlace?: boolean
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { row } = props
  const count = row.workers.length
  const workers =
    props.workersOpen === undefined
      ? null
      : {
          label:
            count === 1
              ? t('agents.list.workers_one', '{{count}} worker', { count })
              : t('agents.list.workers_other', '{{count}} workers', { count }),
          open: props.workersOpen,
          onToggle: props.onToggleWorkers
        }
  const { agent } = row.entry
  const age = useAgentAge(row.timeAt)
  // The age sits under the mark, so the right edge scans for recency.
  const lines = simpleSessionLines(row, props.footer, props.computer, props.feedPlace)
  const where = lines.detail || lines.place
  const mark = row.entry.bot ? (
    <MobileBotAvatar
      avatar={mobileBotAvatarSource(
        row.entry.bot,
        hostBotsKey(row.hostId, row.entry.executionHost?.id)
      )}
      size={16}
    />
  ) : agent.agentType ? (
    <View style={styles.toned}>
      <MobileAgentIcon agentId={agent.agentType} size={14} />
    </View>
  ) : null
  const needYouCount = workers ? row.workers.filter(rowNeedsYou).length : 0
  const needYou =
    needYouCount === 0
      ? null
      : needYouCount === 1
        ? t('agents.sections.needYouCount_one', '{{count}} needs you', { count: 1 })
        : t('agents.sections.needYouCount_other', '{{count}} need you', { count: needYouCount })
  const title = (
    <Text
      // Unread and needs-you rows stand a little heavier than settled ones.
      style={[styles.title, (row.unread === true || rowNeedsYou(row)) && styles.titleUnread]}
      numberOfLines={1}
    >
      {row.forked && lines.chatTitle ? <MobileForkMarkedName name={row.title} /> : lines.title}
    </Text>
  )
  // Nothing to say under the name: it sits in the middle, the mark and age stacked beside it.
  if (!where && !workers) {
    return (
      <View style={[styles.text, styles.lone, row.stale && styles.stale]}>
        {title}
        <View style={styles.side}>
          {mark}
          {age ? <Text style={styles.age}>{age}</Text> : null}
        </View>
      </View>
    )
  }
  return (
    <View style={[styles.text, row.stale && styles.stale]}>
      <View style={styles.titleLine}>
        {title}
        {mark}
      </View>
      {where || age ? (
        <View style={styles.whereLine}>
          {lines.detail ? (
            <Text style={[styles.where, styles.whereCapped]} numberOfLines={1}>
              {lines.detail}
            </Text>
          ) : null}
          {lines.place ? (
            <Text style={styles.where} numberOfLines={1}>
              {lines.detail ? ` · ${lines.place}` : lines.place}
            </Text>
          ) : null}
          {age ? <Text style={styles.age}>{age}</Text> : null}
        </View>
      ) : null}
      {workers ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: workers.open }}
          hitSlop={WORKERS_HIT_SLOP}
          onPress={(event) => {
            event.stopPropagation()
            workers.onToggle()
          }}
          style={({ pressed }) => [styles.workers, pressed && styles.workersPressed]}
        >
          <Text style={styles.workersText} numberOfLines={1}>
            {workers.label}
            {needYou ? (
              <>
                {' · '}
                <Text style={styles.needYou}>{needYou}</Text>
              </>
            ) : null}
          </Text>
          {workers.open ? (
            <ChevronDown size={13} color={colors.textMuted} />
          ) : (
            <ChevronRight size={13} color={colors.textMuted} />
          )}
        </Pressable>
      ) : null}
    </View>
  )
}

const WORKERS_HIT_SLOP = { top: 6, bottom: 8, left: 0, right: 24 } as const

const stylesSheet = themedStyleSheet((colors) => ({
  text: {
    flex: 1,
    minWidth: 0,
    paddingTop: 9,
    paddingBottom: 11,
    paddingRight: spacing.lg,
    gap: 1
  },
  stale: { opacity: 0.45 },
  toned: { opacity: 0.55 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 21 },
  title: {
    ...type.rowTitle,
    flex: 1,
    minWidth: 0,
    fontWeight: '400',
    color: colors.textPrimary
  },
  titleUnread: { fontWeight: '500' },
  lone: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  side: { alignItems: 'flex-end', gap: 1 },
  whereLine: { flexDirection: 'row', alignItems: 'baseline', minWidth: 0 },
  where: { ...type.rowSubtitle, flexShrink: 1, minWidth: 0, color: colors.textMuted },
  // A chat or request stops well short of the age, so long ones don't run the width of the row.
  whereCapped: { maxWidth: '80%' },
  age: {
    ...type.meta,
    marginLeft: 'auto',
    paddingLeft: spacing.sm,
    flexShrink: 0,
    color: colors.textMuted
  },
  workers: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: 2
  },
  workersPressed: { opacity: 0.6 },
  workersText: { ...type.rowSubtitle, flexShrink: 1, color: colors.textMuted },
  needYou: { color: colors.agentQuestionText }
}))
