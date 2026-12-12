import type { MobileBotGroupEditor } from '../../bots/use-mobile-bot-group-editor'
import type { ReactElement } from 'react'
import type { CollapsingTitle } from '../../components/nav-bar/PageTitle'
import type { HostScreenController } from '../use-host-screen-controller'
export type HostWorkspaceListProps = {
  botGroupEditor: MobileBotGroupEditor
  controller: HostScreenController
  /** The bottom bar floats over the list's end; rows pad by it so the last one stays reachable. */
  bottomBarHeight: number
  /** The host name at the top of the list, folding into the bar as it scrolls. */
  pageTitle?: { element: ReactElement; collapsing: CollapsingTitle }
}
