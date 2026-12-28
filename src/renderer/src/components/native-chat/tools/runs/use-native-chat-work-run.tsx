import { createContext, useContext, useMemo } from 'react'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import {
  nativeChatPauses,
  nativeChatWorkRunEditKey,
  nativeChatWorkRunEntries
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-work-run'
import {
  NativeChatShownPausesContext,
  nativeChatSharesPause
} from '../../conversation/turns/NativeChatLiveClock'
import { NativeChatReasoningRow } from '../../messages/reasoning/NativeChatReasoningRow'
import { ProviderFrameRow } from '../../messages/diagnostics/NativeChatProviderDetails'
import { useTranslate } from '@/i18n/use-translate'
import { stageBesideStreamedText } from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import { positionsRevisedFrom } from '../../../../../../shared/agent-session/view/revised-in-place-lists'
import type { NativeChatToolRunAsides } from './NativeChatToolRun'
import type { NativeChatDiffReveal } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'

export type NativeChatWorkRun = {
  /** Every member's tool blocks, in order: the run's one block list. */
  blocks: NativeChatBlock[]
  /** The thoughts, among the calls they came between. */
  asides: NativeChatToolRunAsides
  /** The diff reveal aimed at a member, in the run's own edit numbering. */
  revealedDiff: NativeChatDiffReveal | undefined
}

/** A run's members whose text streamed since its calls were laid out, by id. */
export const NativeChatWorkRunStreamedContext = createContext<ReadonlyMap<
  string,
  NativeChatMessage
> | null>(null)

/** The thoughts of one pause among a run's calls, drawn with their newest streamed text. */
function NativeChatWorkRunThoughts({
  thoughts,
  turnIsWorking
}: {
  thoughts: readonly NativeChatMessage[]
  turnIsWorking: boolean | undefined
}): React.JSX.Element | null {
  const streamed = useContext(NativeChatWorkRunStreamedContext)
  return (
    <NativeChatReasoningRow
      thoughts={streamed ? thoughts.map((row) => streamed.get(row.id) ?? row) : thoughts}
      turnIsWorking={turnIsWorking}
    />
  )
}

/** Members that differ from the run as laid out; null when none do. */
export function useNativeChatWorkRunStreamed(
  members: readonly NativeChatMessage[] | undefined
): ReadonlyMap<string, NativeChatMessage> | null {
  return useMemo(() => {
    if (!members) {
      return null
    }
    const laidOut = stageBesideStreamedText(members)
    if (laidOut === members) {
      return null
    }
    const streamed = new Map<string, NativeChatMessage>()
    // A revision patched in place names its changed members, so a long run isn't walked each frame.
    const at = positionsRevisedFrom(members, laidOut)
    if (at) {
      for (const index of at) {
        const member = members[index]
        if (member && member !== laidOut[index]) {
          streamed.set(member.id, member)
        }
      }
      return streamed
    }
    members.forEach((member, index) => {
      if (member !== laidOut[index]) {
        streamed.set(member.id, member)
      }
    })
    return streamed
  }, [members])
}

export function useNativeChatWorkRun(
  streamedMembers: readonly NativeChatMessage[] | undefined,
  {
    revealedDiff,
    activeTurnIsWorking
  }: {
    revealedDiff: NativeChatDiffReveal | undefined
    activeTurnIsWorking: boolean | undefined
  }
): NativeChatWorkRun | undefined {
  const shownPauses = useContext(NativeChatShownPausesContext)
  const t = useTranslate()
  // Laid out from the run before its thoughts streamed: their text reaches them by context, so a
  // streaming thought leaves the calls, header and asides as they were.
  const members = streamedMembers && stageBesideStreamedText(streamedMembers)
  const entries = useMemo(() => {
    if (!members) {
      return undefined
    }
    const { blocks, asidesBefore, asidesAfter } = nativeChatWorkRunEntries(members)
    const renderNotice = (message: NativeChatMessage): React.JSX.Element => {
      const occurrences = new Map<string, number>()
      return (
        <div key={`notice:${message.id}`} data-native-chat-activity-message-id={message.id}>
          {message.blocks.map((block) => {
            if (block.type !== 'text') {
              return null
            }
            const identity = JSON.stringify(block)
            const occurrence = (occurrences.get(identity) ?? 0) + 1
            occurrences.set(identity, occurrence)
            return (
              <div
                key={`${identity}:${occurrence}`}
                className="space-y-1 py-1 text-sm text-chat-foreground-faint"
              >
                <p className="whitespace-pre-wrap break-words">{block.text}</p>
                <ProviderFrameRow
                  block={block}
                  summary={t('components.native-chat.notices.details', 'Details')}
                />
              </div>
            )
          })}
        </div>
      )
    }
    const renderThoughts = (thoughts: readonly NativeChatMessage[]): React.JSX.Element[] =>
      nativeChatPauses(thoughts, (above, below) =>
        nativeChatSharesPause(shownPauses, above.id, below.id)
      ).map((pause) => (
        // Keyed by the first thought, so it stays mounted as calls arrive after it.
        <NativeChatWorkRunThoughts
          key={`thought:${pause[0]!.id}`}
          thoughts={pause}
          turnIsWorking={activeTurnIsWorking}
        />
      ))
    const renderAsides = (all: readonly NativeChatMessage[]): React.JSX.Element[] => {
      const rendered: React.JSX.Element[] = []
      let thoughts: NativeChatMessage[] = []
      const flushThoughts = (): void => {
        if (thoughts.length > 0) {
          rendered.push(...renderThoughts(thoughts))
          thoughts = []
        }
      }
      for (const message of all) {
        if (message.role === 'system') {
          flushThoughts()
          rendered.push(renderNotice(message))
        } else {
          thoughts.push(message)
        }
      }
      flushThoughts()
      return rendered
    }
    const before = new Map<NativeChatBlock, React.JSX.Element[]>()
    for (const [block, asides] of asidesBefore) {
      before.set(block, renderAsides(asides))
    }
    return {
      blocks,
      asides: { before, after: renderAsides(asidesAfter) }
    }
  }, [members, shownPauses, activeTurnIsWorking, t])
  const runReveal = useMemo(() => {
    const editKey =
      entries && revealedDiff
        ? nativeChatWorkRunEditKey(members ?? [], entries.blocks, revealedDiff)
        : null
    return revealedDiff && editKey ? { ...revealedDiff, editKey } : undefined
  }, [entries, members, revealedDiff])
  return useMemo(() => entries && { ...entries, revealedDiff: runReveal }, [entries, runReveal])
}
