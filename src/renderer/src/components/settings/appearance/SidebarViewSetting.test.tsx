// @vitest-environment happy-dom
import userEvent from '@testing-library/user-event'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { TooltipProvider } from '@/components/ui/tooltip'
import SidebarHeader from '@/components/sidebar/chrome/SidebarHeader'
import { getDefaultSettings, getDefaultUIState } from '#shared/orca-profiles/constants'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import type { PersistedUIState } from '#shared/orca-profiles/persisted-ui-state-types'
import { SidebarViewSetting } from './SidebarViewSetting'

const initial = useAppStore.getState()
const setUI = vi.fn((_updates: Partial<PersistedUIState>) => Promise.resolve())

function startWith(ui: Partial<PersistedUIState>, settings?: Partial<GlobalSettings>): void {
  act(() => {
    if (settings) {
      useAppStore.setState({ settings: { ...getDefaultSettings('/home/test'), ...settings } })
    }
    useAppStore.getState().hydratePersistedUI({ ...getDefaultUIState(), ...ui }, 'startup')
  })
  // Hydration's own one-shot migration writes are not the user's picks.
  setUI.mockClear()
}

function renderSettingsAndSidebar(options?: { activityInbox?: boolean }): void {
  render(
    <TooltipProvider>
      <SidebarViewSetting />
      <SidebarHeader
        activityInbox={options?.activityInbox}
        onWorkspaceBoardMenuOpenChange={() => undefined}
      />
    </TooltipProvider>
  )
}

function checkedView(): string | undefined {
  const group = screen.getByRole('radiogroup', { name: 'Sidebar view' })
  return group.querySelector('[aria-checked="true"]')?.textContent ?? undefined
}

function shownView(): string | null {
  return (
    document
      .querySelector('[data-sidebar-section-title]')
      ?.getAttribute('data-sidebar-section-title') ?? null
  )
}

beforeEach(() => {
  vi.stubGlobal('api', { ...window.api, ui: { ...window.api?.ui, set: setUI } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

it('shows and remembers Sessions when it is picked in Appearance', async () => {
  startWith({})
  renderSettingsAndSidebar()

  await userEvent.click(screen.getByRole('radio', { name: 'Sessions' }))

  expect(shownView()).toBe('sessions')
  expect(setUI).toHaveBeenCalledWith({ sidebarView: 'conversations' })
})

it('moves the Appearance choice when the sidebar title menu picks a view', async () => {
  startWith({ sidebarView: 'conversations' })
  renderSettingsAndSidebar()
  expect(checkedView()).toBe('Sessions')

  await userEvent.click(screen.getByRole('button', { name: 'Sessions' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Projects' }))

  expect(checkedView()).toBe('Projects')
  expect(shownView()).toBe('projects')
  expect(setUI).toHaveBeenLastCalledWith({ sidebarView: 'workspaces' })
})

it('keeps the chosen view while Activity is on and returns to it afterwards', async () => {
  startWith({ sidebarView: 'conversations' })
  renderSettingsAndSidebar()

  await userEvent.click(screen.getByRole('button', { name: 'View activity' }))
  expect(shownView()).toBe('activity')
  expect(checkedView()).toBe('Sessions')

  await userEvent.click(screen.getByRole('button', { name: 'Turn off activity view' }))
  expect(shownView()).toBe('sessions')
  expect(setUI).not.toHaveBeenCalled()
})

it('shows Threads, keeps the Activity bell, and switches to Activity when Unified sidebar is on without Activity Center', async () => {
  startWith(
    { sidebarView: 'workspaces' },
    {
      experimentalUnifiedSidebar: true,
      unifiedSidebarView: { workspaces: false },
      experimentalActivityCenter: false,
      experimentalAppRail: false
    }
  )
  renderSettingsAndSidebar()

  expect(checkedView()).toBe('Threads')
  expect(screen.getByRole('button', { name: 'View activity' })).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'Threads' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Activity' }))
  expect(shownView()).toBe('activity')
  expect(screen.getByRole('button', { name: 'Activity' })).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'Turn off activity view' }))
  expect(screen.getByRole('button', { name: 'Threads' })).toBeTruthy()
})

it('shows Projects and keeps the Activity bell in Unified sidebar Workspaces mode', async () => {
  startWith(
    { sidebarView: 'workspaces' },
    {
      experimentalUnifiedSidebar: true,
      unifiedSidebarView: { workspaces: true },
      experimentalActivityCenter: false,
      experimentalAppRail: false
    }
  )
  renderSettingsAndSidebar()

  expect(screen.getByRole('button', { name: 'Projects' })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'View activity' }))
  expect(shownView()).toBe('activity')
  expect(screen.getByRole('button', { name: 'Activity' })).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'Turn off activity view' }))
  expect(screen.getByRole('button', { name: 'Projects' })).toBeTruthy()
})

it('hides the Activity bell when Activity Center is active on the app rail', () => {
  startWith(
    { sidebarView: 'workspaces' },
    {
      experimentalUnifiedSidebar: true,
      unifiedSidebarView: { workspaces: false },
      experimentalActivityCenter: true,
      experimentalAppRail: true
    }
  )
  renderSettingsAndSidebar({ activityInbox: true })

  expect(screen.queryByRole('button', { name: 'View activity' })).toBeNull()
})
