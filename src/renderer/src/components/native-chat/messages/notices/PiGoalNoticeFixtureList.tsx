import type { NativeChatTextBlock } from '../../../../../../shared/native-chat/native-chat-types'
import {
  PI_GOAL_EVENT_FRAME_KIND,
  PI_GOAL_EVENT_FRAME_PROVIDER,
  PI_GOAL_EVENT_PRESENTATION,
  piGoalEventSummaryText,
  type PiGoalEventDetails
} from '../../../../../../shared/native-chat/transcript/notices/pi-goal-event'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'

function piGoalBlock(event: PiGoalEventDetails): NativeChatTextBlock {
  const head = JSON.stringify(event)
  return {
    type: 'text',
    text: piGoalEventSummaryText(event),
    presentation: PI_GOAL_EVENT_PRESENTATION,
    providerFrame: {
      provider: PI_GOAL_EVENT_FRAME_PROVIDER,
      kind: PI_GOAL_EVENT_FRAME_KIND,
      payload: { head, byteLength: head.length, digest: 'synthetic', truncated: false }
    }
  }
}

const PI_GOAL_FIXTURE_EVENTS: PiGoalEventDetails[] = [
  {
    kind: 'continuation',
    objective:
      'Refactor the SSH auth retry loop so transient disconnects recover cleanly, verified by unit tests and a live smoke check.',
    usage: { tokensUsed: 12_400, tokenBudget: 50_000 }
  },
  {
    kind: 'complete',
    objective: 'Ship the Pi custom message decoder with desktop and mobile parity.',
    usage: { timeUsedSeconds: 185 }
  },
  {
    kind: 'budget_limited',
    objective: 'Audit remaining legacy transcript parsers for untrusted <tags> and **markdown**.',
    usage: { tokensUsed: 50_000, tokenBudget: 50_000 }
  },
  { kind: 'paused' }
]

export function PiGoalEventList(): React.JSX.Element {
  const at = Date.parse('2026-11-20T15:14:00Z')
  return (
    <div className="native-chat-appearance flex flex-col gap-1 bg-chat-pane p-4">
      {PI_GOAL_FIXTURE_EVENTS.map((event, index) => (
        <NativeChatNoticeRow
          key={event.kind}
          messageId={`pi-goal-${event.kind}`}
          timestamp={at + index * 60_000}
          block={piGoalBlock(event)}
        />
      ))}
    </div>
  )
}
