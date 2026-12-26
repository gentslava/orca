import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
export const SidebarBotsSection = lazyWithRetry(() =>
  import('@/components/bots/sidebar/SidebarBotsSection').then((module) => ({
    default: module.SidebarBotsSection
  }))
)

export const AgentDashboardSidebarHost = lazyWithRetry(
  () => import('../dashboard/sidebar/AgentDashboardSidebarHost')
)
