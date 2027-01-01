import { createElement, type ReactElement } from 'react'
import { QueryClientProvider, notifyManager, type QueryClient } from '@tanstack/react-query'
import { createOrcaQueryClient } from '../query/orca-query-client'

// One query client per mounted document: `leave` keeps its cache for a return, `unmount` ends the document.
export function documentQueryClient() {
  let queryClient: QueryClient | undefined
  return {
    wrap(element: ReactElement): ReactElement {
      queryClient ??= createOrcaQueryClient()
      return createElement(QueryClientProvider, { client: queryClient }, element)
    },
    async end(): Promise<void> {
      const ended = queryClient
      queryClient = undefined
      await ended?.cancelQueries()
      ended?.clear()
    }
  }
}

// TanStack tells observers on a zero-delay timer; a microtask lets act() and fake-timer tests see replies.
notifyManager.setScheduler(queueMicrotask)
