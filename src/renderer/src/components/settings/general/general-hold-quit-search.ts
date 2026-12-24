import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

export function getHoldQuitEntries(
  options: { showHoldQuit?: boolean } = {}
): SettingsSearchEntry[] {
  if (!(
    options.showHoldQuit ??
    (getRendererAppPlatform() === 'darwin' && !isWebClientLocation())
  )) {
    return []
  }
  return [
    {
      title: translate('settings.appearance.holdQuit.title', 'Hold ⌘Q while agents are working'),
      description: translate(
        'settings.appearance.holdQuit.description',
        'Hold for about a second to quit during active work. When agents finish, a quick press quits normally.'
      ),
      keywords: searchKeywords([
        [
          'settings.appearance.holdQuit.keyword.quit',
          'quit',
          { aliases: ['Cmd+Q', 'Cmd Q', 'Command Q', '⌘Q', 'exit', 'выход', 'выйти'] }
        ],
        [
          'auto.components.settings.general.search.afa37a34e1',
          'close',
          { aliases: ['закрытие', 'закрыть'] }
        ],
        [
          'auto.components.settings.voice.pane.search.064a9bd94a',
          'hold',
          { aliases: ['удержание', 'удерживать'] }
        ],
        ['auto.components.settings.general.search.baa263d6d8', 'agents']
      ])
    }
  ]
}
