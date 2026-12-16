import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import { RepoMark, type RepoMarkRepo } from '@/components/repo/RepoMark'
import { useTranslate } from '@/i18n/use-translate'
import type { RepoIcon } from '../../../../shared/repository/appearance/repo-icon'
import { getProjectGroupHeaderPaddingLeft } from './worktree-list/rows/indentation'
import { ProjectHeaderActions } from './worktree-list/rows/ProjectHeaderActions'
import { SectionHeaderCollapseAffordance } from './worktree-list/rows/SectionHeaderCollapseAffordance'

export function ProjectConversationSection({
  label,
  repo,
  icon,
  collapsed,
  attention,
  onToggle,
  newChat,
  children,
  more,
  onMore,
  menu
}: {
  label: string
  repo?: RepoMarkRepo | null
  icon?: RepoIcon | null
  collapsed: boolean
  attention?: ReactNode
  onToggle: () => void
  newChat?: ReactNode
  children: ReactNode
  more: boolean
  onMore: () => void
  menu?: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="mb-2" aria-label={label}>
      <div
        className="group relative flex h-7 w-full items-center gap-1.5 pr-2 text-left"
        style={{ paddingLeft: getProjectGroupHeaderPaddingLeft(0) }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground">
            {repo ? (
              <RepoMark repo={repo} size="md" />
            ) : (
              <RepoIconGlyph repoIcon={icon} className="size-4" iconClassName="size-3.5" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <div className="min-w-0 truncate text-[13px] leading-4 font-semibold">{label}</div>
              {collapsed ? attention : null}
            </div>
          </div>
        </button>
        <ProjectHeaderActions className="group-focus-within:pointer-events-auto group-focus-within:opacity-100">
          <SectionHeaderCollapseAffordance
            collapsed={collapsed}
            onToggle={(event) => {
              event.preventDefault()
              onToggle()
            }}
          />
          {menu}
          {newChat}
        </ProjectHeaderActions>
      </div>
      {!collapsed ? (
        <div className="pl-1">
          {children}
          {more ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="xs-notice"
              onClick={onMore}
              className="ml-10 justify-start"
            >
              {t('projectConversations.showMore', 'Show more')}
              {attention}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
