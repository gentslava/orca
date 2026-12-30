import type { HostWorkspaceListProps } from './host-workspace-list-props'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Platform, SectionList, View } from 'react-native'
import { RefreshControl } from '../../components/list/RefreshControl'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { resolveProjectPreferenceKey } from '../../../../src/shared/project-preference-identity'
import { getRepoExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { useMobileBotsListParts } from '../../bots/use-mobile-bots-list-parts'
import { useOptionalHostProtocolGates } from '../../components/host-connection/host-protocol-gates-context'
import { isComputerOff, isConnectionOutage } from '../../transport/connection/connection-health'
import { WorktreeListRow } from '../../worktree/row-presentation/WorktreeListRow'
import { worktreeListRowStylesSheet as rowStylesSheet } from '../../worktree/row-presentation/worktree-list-row-styles'
import { spacing } from '../../theme/mobile-theme'
import { useMobileColorScheme, useMobileColors } from '../../theme/use-mobile-color-scheme'
import { getWorktreeRowIdentity } from '../../worktree/row-presentation/worktree-host-row-identity'
import * as listStates from '../../worktree/execution-hosts/host-workspace-list-states'
import * as ordering from '../../worktree/workspace-list/workspace-list-ordering'
import type {
  Section,
  WorkspaceListItem,
  Worktree
} from '../../worktree/workspace-list/workspace-list-types'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../../src/shared/repository/appearance/repo-badge-color'
import { getWorktreeCardDetails } from '../../../../src/shared/worktree/row-display/card-properties'
import { hostScreenStylesSheet as stylesSheet } from '../host-screen-styles'
import { useRepoLookById } from '../catalog/host-repo-looks'
import { HostListHeader } from './host-list-header'
import { useSlowPendingKeys } from './use-slow-pending-keys'
import { FoldFooter, FoldRow } from '../../components/list/section-fold'
import { useHostListFolds } from './host-list-fold'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { useHostMutationDrafts } from '../../query/host-mutation-drafts'
import { isWorktreePinned } from '../../worktree/workspace-list/workspace-list-sections'
import { swipeable, unsavedRename } from './host-workspace-row-edits'
import { useThemedStyles } from '../../theme/themed-styles'
import { SimpleSectionBlock } from '../../home/list-style/SimpleSectionHeading'
import { SimpleWorkspaceRow } from '../../home/list-style/SimpleWorkspaceRow'
import { isLastLineageChild } from '../../home/list-style/simple-workspace-fold'
import * as simpleParts from '../../home/list-style/use-simple-workspace-parts'
import { useLineageFolds } from '../../home/list-style/use-lineage-folds'
import { useActiveWorktreeScroll } from '../../hooks/use-active-worktree-scroll'

export function HostWorkspaceList({
  controller,
  botGroupEditor,
  bottomBarHeight
}: HostWorkspaceListProps) {
  const styles = useThemedStyles(stylesSheet)
  const rowStyles = useThemedStyles(rowStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const colorScheme = useMobileColorScheme()
  const {
    actions,
    catalog,
    connState,
    contentMaxWidth,
    displayWorktrees,
    embedded,
    forceReconnectHost,
    hostId,
    insets,
    isReadOnly,
    isWideLayout,
    router,
    sectionsResult,
    settings,
    state
  } = controller
  const { sections, repoById } = sectionsResult
  const chatsHidden = useOptionalHostProtocolGates()?.agentSessionsHidden === true
  const bots = useMobileBotsListParts(controller, botGroupEditor)
  const { pending } = settings.pendingViewChanges
  // A collapse the desktop has not answered within SLOW_PENDING_MS spins on its header.
  const pendingCollapseKeys = useSlowPendingKeys(
    useMemo(
      () => new Set(pending.flatMap((change) => (change.kind === 'collapse' ? [change.key] : []))),
      [pending]
    )
  )
  const refused = controller.connectionVerdict.kind === 'auth-failed'
  const hasRows = sections.length > 0 && !refused
  // Offline, the rows stay readable from the last read, quieter than live ones.
  const { connectionVerdict } = controller
  const offline = isConnectionOutage(connectionVerdict)
  const renameDrafts = useHostMutationDrafts()
  const repoLookById = useRepoLookById(repoById)
  const { worktreeCardProperties, compactWorktreeCards, newCardStyle } = state.view
  const cardDetails = useMemo(
    () => getWorktreeCardDetails(worktreeCardProperties, { compactWorktreeCards, newCardStyle }),
    [worktreeCardProperties, compactWorktreeCards, newCardStyle]
  )
  const { collapsedGroups } = controller
  const isSearching = state.search.trim().length > 0
  const { groupBy, agentActivityDisplayMode } = state.view
  const { toggleCollapsed: saveCollapsed, toggleWorktreeLineage } = settings
  const reduced = useReduceMotion()
  const childrenNeedingYou = simpleParts.useChildrenNeedingYou(
    displayWorktrees,
    getWorktreeRowIdentity
  )
  const holdsAttention = useCallback(
    ({ row }: WorkspaceListItem) => (childrenNeedingYou.get(getWorktreeRowIdentity(row)) ?? 0) > 0,
    [childrenNeedingYou]
  )
  const inactive = simpleParts.useInactiveFolds(sections, !isSearching, holdsAttention, reduced)
  const folds = useHostListFolds({
    sections: inactive.sections,
    collapsedGroups,
    toggleCollapsed: saveCollapsed,
    reduced
  })
  const toggleCollapsed = folds.toggle
  const lineage = useLineageFolds({
    sections: folds.sections,
    onToggle: toggleWorktreeLineage,
    keyOf: rowKeyOf,
    reduced
  })
  const { phaseOf: lineagePhaseOf, toggle: toggleLineage } = lineage
  // Indices come from the rows on screen, after Simple's folds have moved them.
  const activeWorktreeScroll = useActiveWorktreeScroll(
    lineage.sections,
    collapsedGroups,
    !controller.hidden
  )
  const { cancelScrollRetry } = activeWorktreeScroll
  // React Native Web never fires onScrollBeginDrag; its types omit onWheel.
  const userScrollHandlers =
    Platform.OS === 'web'
      ? { onTouchMove: cancelScrollRetry, onWheel: cancelScrollRetry }
      : { onScrollBeginDrag: cancelScrollRetry }
  const simplePhase = simpleParts.useCombinedFoldPhase(lineagePhaseOf, inactive.phaseOf)
  const { setActionTarget } = state
  const { openWorktreeSession, setWorktreeUnread, togglePin } = actions
  const canCreate = connState === 'connected' && !isReadOnly
  const { pinnedIds } = state
  // The writes change identity with every catalog read; rows keep one callback so a poll that
  // leaves a row alone doesn't re-render it.
  const rowWrites = useRef({ setWorktreeUnread, togglePin })
  useEffect(() => {
    rowWrites.current = { setWorktreeUnread, togglePin }
  }, [setWorktreeUnread, togglePin])
  const toggleRead = useCallback(
    (row: Worktree) => rowWrites.current.setWorktreeUnread(row, !row.unread),
    []
  )
  const toggleRowPin = useCallback((row: Worktree) => rowWrites.current.togglePin(row), [])
  // Opening a workspace reads its flag, as arriving at it on the desktop does.
  const openRow = useCallback(
    (row: Worktree, paneKey?: string) =>
      openWorktreeSession(
        row,
        paneKey,
        row.unread && !isReadOnly
          ? () => rowWrites.current.setWorktreeUnread(row, false, 'arrival')
          : undefined
      ),
    [isReadOnly, openWorktreeSession]
  )
  const statusLive = connState === 'connected'

  const renderSectionHeader = useCallback(
    ({ section }: { section: Section }) => {
      const collapseKey = section.collapseKey ?? section.key
      const { repo } = section
      const projectKey =
        repo && controller.projectCatalog
          ? resolveProjectPreferenceKey(
              repo.id,
              controller.projectCatalog.setups,
              getRepoExecutionHostId(repo)
            )
          : null
      const pinned = Boolean(
        projectKey && state.view.personalProjectOrder?.projects[projectKey]?.pinned
      )
      return (
        bots.header(section, collapsedGroups, pendingCollapseKeys, toggleCollapsed) ?? (
          <SimpleSectionBlock
            section={section}
            first={section.key === folds.sections[0]?.key}
            collapsed={isSearching ? false : collapsedGroups.has(collapseKey)}
            pending={pendingCollapseKeys.has(collapseKey)}
            onToggle={isSearching ? undefined : () => toggleCollapsed(collapseKey)}
            pinRepo={projectKey && settings.supportsPersonalProjectOrder ? section.repo : undefined}
            pinLabel={
              pinned
                ? t('hostScreen.project.unpin', 'Unpin project')
                : t('hostScreen.project.pin', 'Pin project')
            }
            projectPinned={pinned}
            onToggleProjectPin={settings.toggleProjectPin}
          />
        )
      )
    },
    [
      collapsedGroups,
      isSearching,
      pendingCollapseKeys,
      toggleCollapsed,
      controller.projectCatalog,
      state.view.personalProjectOrder,
      settings.supportsPersonalProjectOrder,
      settings.toggleProjectPin,
      t,
      bots,
      folds.sections
    ]
  )

  const renderSectionFooter = useCallback(
    ({ section }: { section: Section }) =>
      bots.footer(section, collapsedGroups) ?? (
        <FoldFooter phase={folds.phaseOf(section, 0)} reduced={reduced}>
          {inactive.renderFooter(section)}
        </FoldFooter>
      ),
    [bots, collapsedGroups, inactive, folds, reduced]
  )

  const renderItem = useCallback(
    ({
      item: { row: item, view },
      index,
      section
    }: {
      item: WorkspaceListItem
      index: number
      section: Section
    }) => (
      <FoldRow phase={folds.phaseOf(section, index)} reduced={reduced}>
        <View style={offline && rowStyles.worktreeRowDimmed}>
          {bots.groupRow(item, view, isReadOnly) ??
            (!view.botFacts && !view.botChatLine && !view.botWorkspace ? (
              <FoldRow phase={simplePhase(section, index)} reduced={reduced}>
                <SimpleWorkspaceRow
                  item={item}
                  view={view}
                  status={
                    ordering.hasWorktreeAgentState(item)
                      ? ordering.getWorktreeDotStatus(item)
                      : null
                  }
                  computer={null}
                  hideProject={groupBy === 'repo' && !view.showProjectName}
                  onBase
                  showChat
                  childrenNeedingYou={childrenNeedingYou.get(getWorktreeRowIdentity(item)) ?? 0}
                  lastChild={isLastLineageChild(section.data, index)}
                  isReadOnly={isReadOnly}
                  unsavedName={unsavedRename(renameDrafts, hostId, item)}
                  onPress={openRow}
                  onLongPress={item.botHome === true ? undefined : setActionTarget}
                  onToggleLineage={isSearching ? undefined : toggleLineage}
                  swipe={
                    swipeable(item, view)
                      ? {
                          onToggleRead: toggleRead,
                          onTogglePin: toggleRowPin,
                          pinned: isWorktreePinned(item, pinnedIds)
                        }
                      : undefined
                  }
                />
              </FoldRow>
            ) : null) ?? (
              <WorktreeListRow
                item={item}
                view={view}
                isReadOnly={isReadOnly}
                status={
                  ordering.hasWorktreeAgentState(item) ? ordering.getWorktreeDotStatus(item) : null
                }
                repoColor={repoLookById.get(item.repoId)?.color ?? DEFAULT_REPO_BADGE_COLOR}
                repoIcon={repoLookById.get(item.repoId)?.icon ?? null}
                hideRepo={groupBy === 'repo' && !view.showProjectName}
                cardDetails={cardDetails}
                agentActivityDisplayMode={agentActivityDisplayMode}
                onPress={openRow}
                onAgentPress={openRow}
                statusLive={statusLive && !view.hostContextHealthLabel}
                // A bot's home goes through the bot's own delete, not the workspace menu.
                onLongPress={item.botHome === true || view.botFacts ? undefined : setActionTarget}
                onToggleLineage={
                  view.botFacts
                    ? // A search lists every bot's matches open.
                      isSearching
                      ? undefined
                      : bots.toggleBot
                    : isSearching
                      ? ignoreSearchToggle
                      : toggleWorktreeLineage
                }
                unsavedName={unsavedRename(renameDrafts, hostId, item)}
                pairedHostId={hostId ?? null}
                // worktree.set resolves git worktrees only, so a folder workspace offers no swipe.
                {...(swipeable(item, view)
                  ? {
                      onToggleRead: toggleRead,
                      onTogglePin: toggleRowPin,
                      pinned: isWorktreePinned(item, pinnedIds)
                    }
                  : {})}
              />
            )}
        </View>
      </FoldRow>
    ),
    [
      folds,
      reduced,
      bots,
      renameDrafts,
      hostId,
      isReadOnly,
      cardDetails,
      toggleRead,
      toggleRowPin,
      pinnedIds,
      repoLookById,
      groupBy,
      agentActivityDisplayMode,
      openRow,
      statusLive,
      setActionTarget,
      isSearching,
      toggleWorktreeLineage,
      offline,
      childrenNeedingYou,
      simplePhase,
      toggleLineage
    ]
  )

  const offlineHelp =
    offline && isComputerOff(connectionVerdict) ? connectionVerdict.detail : undefined
  const displayCount = controller.feed ? sections.length : displayWorktrees.length
  const onRepair = () => router.push('/pair-scan')
  // Group headers can exist before any row loads; the state then sits under them, not above the title.
  const listState =
    controller.feed?.kind === 'reopen' ? null : (
      <listStates.HostWorkspaceListStates
        {...{ connState, canCreate, onRepair, sectionCount: sections.length }}
        {...{ catalogError: state.catalogError, search: state.search }}
        connectionVerdict={connectionVerdict}
        worktreesLoaded={controller.feed ? controller.feed.kind === 'ready' : state.worktreesLoaded}
        displayCount={displayCount}
        activeFilterCount={controller.activeFilterCount}
        pausedBotMatches={sectionsResult.pausedBotMatches}
        onShowPausedBots={sectionsResult.showPausedBots}
        bottomInset={hasRows ? 0 : Math.max(bottomBarHeight, insets.bottom)}
        onClearSearch={() => state.setSearch('')}
        onReconnect={controller.reconnect}
        onRetryPairing={hostId && forceReconnectHost ? () => void forceReconnectHost(hostId) : null}
        onClearFilters={settings.clearFilters}
        onRetryLoad={() => void catalog.onRefresh()}
      />
    )

  const listHeader = (
    <HostListHeader
      {...{ connState, onRepair, linkBanner: chatsHidden, hostName: state.hostName }}
      offlineHelp={displayCount > 0 || controller.feed?.kind === 'reopen' ? offlineHelp : undefined}
      serverHosts={state.serverWorkspaces.hosts}
      serverRows={state.serverWorkspaces.worktrees}
    />
  )

  return (
    <>
      {hasRows ? null : listHeader}

      {controller.feed?.kind === 'reopen' ? (
        <listStates.HostWorkspaceListReopen aboveRows={sections.length > 0} />
      ) : hasRows ? null : (
        listState
      )}

      {hasRows && (
        <SectionList
          ref={activeWorktreeScroll.sectionListRef}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listState ?? undefined}
          sections={lineage.sections}
          extraData={colorScheme}
          initialNumToRender={16}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android' && !embedded}
          keyExtractor={rowKeyOf}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
          onScrollToIndexFailed={activeWorktreeScroll.onScrollToIndexFailed}
          {...userScrollHandlers}
          contentContainerStyle={[
            styles.list,
            { paddingBottom: Math.max(bottomBarHeight, insets.bottom) + spacing.sm },
            isWideLayout &&
              !embedded && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
          ]}
          renderSectionHeader={renderSectionHeader}
          renderSectionFooter={renderSectionFooter}
          refreshControl={
            <RefreshControl
              refreshing={catalog.refreshing}
              onRefresh={catalog.onRefresh}
              tintColor={colors.textSecondary}
              colors={[colors.textSecondary]}
            />
          }
          renderItem={renderItem}
        />
      )}
    </>
  )
}

const ignoreSearchToggle = (): void => {}

const rowKeyOf = ({ row, view }: WorkspaceListItem): string =>
  view.sectionListKey ?? getWorktreeRowIdentity(row)
