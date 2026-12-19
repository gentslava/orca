import { NativeChatForegroundTaskAction } from '../../../NativeChatForegroundTaskAction'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { AgentSessionCommandDetailTuple } from '../../../../../../../shared/agent-session/background-tasks/agent-session-command-details'
import {
  workerDockKindLabel,
  workerDockSpokenTitle,
  workerDockStateLabel
} from './worker-dock-labels'
import { memo, useId, useState } from 'react'
import { cn } from '@/lib/class-names'
import { WorkerDockRowAction } from './WorkerDockRowAction'
import { WorkerDockRowDetail } from './WorkerDockRowDetail'
import type { WorkerDockExpandedDetail } from './worker-dock-open'
import { WorkerDockGlyph } from './WorkerDockGlyph'
import { workerDockGlyph } from './worker-dock-card-order'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useProgressNoteAge } from '@/lib/orchestration-progress-note-label'
import {
  NativeChatEventIcon,
  type NativeChatEventBadge
} from '../../../messages/events/NativeChatEventRow'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { ActivityRowButton } from '@/components/bots/ActivityRowButton'
import type { WorkerDockEntry } from '../../../../../../../shared/orchestration/dock/worker-dock'
import type { AgentType } from '../../../../../../../shared/agent-status/contracts/agent-status-types'
import { formatAgentTypeLabel } from '../../../../../../../shared/agent-status/presentation/agent-type-label'
import {
  workerActivityBadgeLabel,
  workerDockActivityBadge
} from '../../../../../../../shared/orchestration/workers/worker-activity-badge'

export type WorkerDockRowView = WorkerDockEntry & {
  retired?: boolean
  providerId?: string
  /** A modern command row's exact child invocation, pinned when its dialog opens. */
  commandDetail?: AgentSessionCommandDetailTuple
  /** The open question a needs-you worker asked: the row's title while it waits. */
  question?: string
}

/** What a row and the pill call the worker: its question while it waits on you, else its title. */
export function workerDockRowTitle(row: WorkerDockRowView): string {
  return (row.state === 'needs-you' && row.question) || row.title || row.name
}

function workerDockBadge(row: WorkerDockRowView | undefined): NativeChatEventBadge | null {
  switch (row && workerDockGlyph(row)) {
    case 'ask':
      return 'needs-input'
    case 'running':
      return 'running'
    case 'failed':
      return 'failed'
    case 'queued':
      return 'queued'
    case 'done':
      return 'done'
    case undefined:
      return null
  }
}

function workerDockAgentLabel(agent: AgentType | null | undefined, t: Translate): string {
  return formatAgentTypeLabel(agent, t('components.native-chat.workerDock.unknownAgent', 'Agent'))
}

function Age({ at, visible }: { at: number | null; visible: boolean }) {
  const locale = useIntlLocale()
  const label = useNowSnapshot(
    30_000,
    (now) => (at === null ? '' : formatUiShortTimeAgo(at, locale, now)),
    visible && at !== null
  )
  return at === null ? null : (
    <span className="tabular-nums" title={new Date(at).toLocaleString(locale)}>
      {label}
    </span>
  )
}

/** One panel row: status mark, title and age, over a state other than plain running or its note
 *  when it has one; on hover or focus Stop or Clear cover the age. A row whose details have not
 *  arrived yet keeps the same button, so focus on it survives their arrival. */
export const WorkerDockRow = memo(function WorkerDockRow({
  id,
  row,
  mixed,
  visible,
  pending,
  expandedDetail,
  onOpen,
  onAction
}: {
  /** The identity's id, for a row whose details are still loading. */
  id?: string
  row: WorkerDockRowView | undefined
  mixed: boolean
  visible: boolean
  pending: boolean
  expandedDetail?: WorkerDockExpandedDetail | null
  onOpen: (row: WorkerDockRowView, opener: HTMLElement) => void
  onAction: (row: WorkerDockRowView, action: 'stop' | 'clear') => void
}) {
  const t = useTranslate()
  const detailId = useId()
  const [wasExpanded, setWasExpanded] = useState(false)
  if (expandedDetail && !wasExpanded) {
    setWasExpanded(true)
  }
  const rowId = row?.id ?? id ?? ''
  const loading = t('components.native-chat.workerDock.loadingWorker', 'Loading worker…')
  const title = row ? workerDockRowTitle(row) : loading
  const activity = row ? workerDockActivityBadge(row) : null
  const state = activity
    ? workerActivityBadgeLabel(activity, t)
    : row
      ? workerDockStateLabel(t, row.state)
      : ''
  // A remote chat's worker is shown, not driven, here: its label says where to act instead.
  const remote =
    row?.kind === 'worker' && row.ownerActionsAvailable === false
      ? t(
          'components.native-chat.workerDock.remoteOwner',
          'Stop or clear this from the computer it runs on'
        )
      : ''
  const progressNote =
    row &&
    !row.retired &&
    row.state !== 'failed' &&
    row.state !== 'unexpected' &&
    row.state !== 'stopping' &&
    row.progressNote
      ? row.progressNote
      : ''
  const progressAge = useProgressNoteAge(row?.progressUpdatedAt)
  const progress = progressNote ? `${progressNote} ${progressAge}` : ''
  const label = [
    mixed && row ? workerDockKindLabel(t, row.kind) : '',
    row ? workerDockSpokenTitle(row.kind, title) : title,
    row?.kind === 'worker' ? workerDockAgentLabel(row.agent, t) : '',
    state,
    progress,
    remote
  ]
    .filter(Boolean)
    .join(' · ')
  // Line 2 only when it says something the icon and title do not: a state other than plain running,
  // else its note (the label above also says when the note was written).
  const detail = row && row.state !== 'running' ? state : progressNote
  return (
    <div
      data-worker-dock-row={rowId}
      data-worker-dock-state={row?.state ?? 'loading'}
      data-worker-dock-expanded={expandedDetail ? 'true' : undefined}
      className={cn('min-w-0 rounded-md text-foreground', expandedDetail && 'bg-accent/40')}
    >
      <div
        // `isolate` keeps the status mark's z-index (below) inside this row header.
        className="group/worker relative isolate flex min-w-0 rounded-md hover:bg-accent has-focus-visible:bg-accent"
      >
        {row?.providerId && row.kind !== 'worker' ? (
          <NativeChatForegroundTaskAction taskId={row.providerId} />
        ) : null}
        {row ? <WorkerDockRowAction row={row} pending={pending} onAction={onAction} /> : null}
      </div>
      {expandedDetail && row ? (
        <WorkerDockRowDetail
          id={detailId}
          row={row}
          detail={expandedDetail}
          pending={pending}
          onAction={onAction}
        />
      ) : null}
    </div>
  )
})
