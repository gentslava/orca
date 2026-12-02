import { ActivityIndicator } from 'react-native'
import { HostRouteNoticeBanner } from '../components/host-connection/HostRouteNoticeBanner'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { conversationCopy } from './conversation-copy'
import { conversationStylesSheet } from './conversation-styles'
import { useThemedStyles } from '../theme/themed-styles'

export function ConversationHistoryLoadStatus({
  loading,
  failed,
  connected,
  onRefresh
}: {
  loading: boolean
  failed: boolean
  connected: boolean
  onRefresh: () => void
}) {
  const styles = useThemedStyles(conversationStylesSheet)
  const colors = useMobileColors()
  const copy = conversationCopy()
  return (
    <>
      {failed ? (
        <HostRouteNoticeBanner
          message={copy.failed}
          action={connected ? { label: copy.refresh, onPress: onRefresh } : undefined}
        />
      ) : null}
      {loading ? (
        <ActivityIndicator
          style={styles.spinner}
          color={colors.textMuted}
          accessibilityLabel={copy.loading}
        />
      ) : null}
    </>
  )
}
