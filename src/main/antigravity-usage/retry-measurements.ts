import {
  bind,
  compatibleMessages,
  identity,
  supplement,
  type observe,
  type Measurement
} from './response-measurement'

function retryKeys(value: Measurement) {
  const keys: string[] = []
  if (value.responseId) {
    keys.push(`response:${value.responseId}`)
  }
  if (value.providerMessageId) {
    keys.push(`provider:${value.providerMessageId}`)
  }
  if (value.messageId) {
    keys.push(`message:${value.messageId}`)
  }
  return keys
}

function weakId(value: Measurement) {
  return !value.responseId && !!identity(value)
}

// A retry in one table can be a primary in the other. Only explicit links establish aliases.
export function resolveLinkedIds(items: ReturnType<typeof observe>[]) {
  if (
    !items.some(({ primary, attempts }) => (primary && weakId(primary)) || attempts.some(weakId))
  ) {
    return false
  }
  return resolveIds(
    items.map(({ row, primary, attempts }) => ({
      list: primary ? [primary, ...attempts] : attempts,
      indices:
        row.kind === 'step' && row.index !== undefined ? [row.index] : (row.stepIndices ?? [])
    }))
  )
}

// Validate every connected copy before promoting any weak ID, regardless of list order.
function resolveIds(lists: { list: Measurement[]; indices?: number[] }[]) {
  type Copy = { retry: Measurement; list: Measurement[]; keys: string[] }
  const aliases = new Map<string, Copy[]>()
  const weak: Copy[] = []
  for (const { list, indices } of lists) {
    for (const retry of list) {
      const ids = retryKeys(retry)
      const keys = indices ? indices.flatMap((i) => ids.map((id) => `${i}/${id}`)) : ids
      const copy = { retry, list, keys }
      if (weakId(retry)) {
        weak.push(copy)
      }
      for (const key of keys) {
        const copies = aliases.get(key) ?? []
        copies.push(copy)
        aliases.set(key, copies)
      }
    }
  }
  let conflict = false
  for (const first of weak) {
    if (!first.keys.some((key) => aliases.has(key))) {
      continue
    }
    const group = new Set([first])
    const merged = { ...first.retry }
    const seen = new Map<Measurement[], string>()
    let valid = true
    for (const { retry, list, keys } of group) {
      for (const key of keys) {
        for (const peer of aliases.get(key) ?? []) {
          group.add(peer)
        }
        aliases.delete(key)
      }
      const id = identity(retry)!
      valid &&=
        (!seen.has(list) || seen.get(list) === id) &&
        compatibleMessages(merged, retry) &&
        bind(merged, retry)
      seen.set(list, id)
    }
    if (seen.size < 2) {
      continue
    }
    if (!valid) {
      conflict = true
      continue
    }
    for (const { retry } of group) {
      retry.responseId ??= merged.responseId
      retry.providerMessageId ??= merged.providerMessageId
      retry.messageId ??= merged.messageId
    }
  }
  return conflict
}

function meterKey(value: Measurement) {
  return `${value.inputTokens}:${value.cachedInputTokens}:${value.outputTokens}`
}

// Equal meters are a multiset. Reserve exact reasoning matches before using unknown slots.
function mergeAnonymous(target: Measurement[], copy: Measurement[]) {
  if (target.length !== copy.length) {
    return false
  }
  const byMeter = Map.groupBy(copy, meterKey)
  for (const [key, rows] of Map.groupBy(target, meterKey)) {
    const peers = byMeter.get(key)
    if (peers?.length !== rows.length) {
      return false
    }
    const slots = Map.groupBy(rows, (row) => row.reasoningOutputTokens)
    const unknown: Measurement[] = []
    for (const peer of peers) {
      const reasoning = peer.reasoningOutputTokens
      if (reasoning === null) {
        unknown.push(peer)
        continue
      }
      const slot = slots.get(reasoning)?.pop() ?? slots.get(null)?.pop()
      if (!slot || !supplement(slot, peer)) {
        return false
      }
    }
    for (const remaining of slots.values()) {
      for (const row of remaining) {
        if (!supplement(row, unknown.pop()!)) {
          return false
        }
      }
    }
  }
  return true
}

export type RetryGroup = { lists: Measurement[][]; partial: Measurement[][] }

// A partial summary can identify a retry, but says nothing about the anonymous list.
export function selectRetries({ lists, partial }: RetryGroup) {
  const all = partial.length ? lists.concat(partial) : lists
  if (all.length === 1) {
    return { readings: all[0]!, conflict: false }
  }
  const conflict =
    all.some((list) => list.some(weakId)) && resolveIds(all.map((list) => ({ list })))
  const identified = partial.flat()
  if (!lists.length) {
    return { readings: identified, conflict }
  }
  const ids = new Set<string>()
  const copies = lists.map((list) => {
    const local = new Set<string>()
    const anonymous: Measurement[] = []
    for (const retry of list) {
      const id = identity(retry)
      if (id) {
        ids.add(id)
        local.add(id)
        identified.push(retry)
      } else {
        anonymous.push(retry)
      }
    }
    return { count: local.size, anonymous }
  })
  const complete = copies.find((copy) => copy.count === ids.size)
  const reference = (complete ?? copies[0]!).anonymous
  // Stage the whole group so a contradictory copy cannot leave partial metadata behind.
  const staged = reference.map((value) => ({ ...value }))
  const agrees = copies.every(
    ({ anonymous }) => anonymous === reference || mergeAnonymous(staged, anonymous)
  )
  const verified = agrees ? staged : complete ? reference : []
  return { readings: identified.concat(verified), conflict: conflict || !agrees }
}
