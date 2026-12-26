import { Pressable, Text, View } from 'react-native'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import type { MobileNewTabAgentOption } from '../session/agent-launch/mobile-new-tab-agent-options'
import { conversationCopy } from './conversation-copy'
import { conversationStylesSheet } from './conversation-styles'
import { useThemedStyles } from '../theme/themed-styles'

export function ConversationAgentSheet({
  visible,
  agents,
  onClose,
  onLaunch
}: {
  visible: boolean
  agents: readonly MobileNewTabAgentOption[]
  onClose: () => void
  onLaunch: (option: MobileNewTabAgentOption) => void
}) {
  const styles = useThemedStyles(conversationStylesSheet)
  return (
    <BottomDrawer visible={visible} onClose={onClose}>
      <View style={styles.drawer}>
        <Text style={styles.title}>{conversationCopy().agent}</Text>
        {agents.map((option) => (
          <Pressable
            key={option.agent}
            onPress={() => onLaunch(option)}
            style={({ pressed }) => [styles.agentButton, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <MobileAgentIcon agentId={option.agent} size={20} />
            <Text style={styles.actionText}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    </BottomDrawer>
  )
}
