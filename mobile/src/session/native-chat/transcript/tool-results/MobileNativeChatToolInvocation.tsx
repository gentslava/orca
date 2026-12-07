import { useMemo, useState } from 'react'
import { mcpToolIdentity } from '../../../../../../src/shared/native-chat/tools/native-chat-tool-identity'
import { Pressable, Text, View } from 'react-native'
import type { NativeChatToolCallBlock } from '../../../../../../src/shared/native-chat/native-chat-types'
import {
  formatToolInput,
  MAX_TOOL_DETAIL_LENGTH,
  truncateToolDetail
} from '../../../../../../src/shared/native-chat/tools/native-chat-tool-summary'
import { MobileSourceCopyButton } from '../../../../components/code-presentation/MobileSourceCopyButton'
import { INLINE_TEXT_SELECTION } from '../../../../platform/text-selection/inline-text-selection'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { MobileNativeChatOwnedScrollView } from '../viewport/MobileNativeChatOwnedScrollView'
import { toolStylesSheet, toolType } from './mobile-native-chat-tool-styles'

export function MobileNativeChatToolInvocation({
  call,
  showsInput,
  fontScale,
  rootIdentity,
  positionKey
}: {
  call: NativeChatToolCallBlock
  /** False when the row draws the input itself, as a diff or a command. */
  showsInput: boolean
  fontScale: number
  rootIdentity: string
  positionKey: string
}): React.JSX.Element {
  const styles = useThemedStyles(toolStylesSheet)
  const t = useMobileTranslation()
  const type = toolType(fontScale)
  const input = useMemo(() => formatToolInput(call.input), [call.input])
  const [expanded, setExpanded] = useState(false)
  const available = call.input !== null && call.input !== undefined
  const identity = call.mcpIdentity ?? mcpToolIdentity(call.name)
  return (
    <View style={styles.searchResults}>
      <Text selectable={INLINE_TEXT_SELECTION} style={[styles.codeText, type.meta]}>
        {call.name}
      </Text>
      {identity ? (
        <Text selectable={INLINE_TEXT_SELECTION} style={[styles.codeText, type.meta]}>
          {`${identity.server} / ${identity.tool}`}
        </Text>
      ) : null}
      {!showsInput ? null : available ? (
        <>
          <View style={styles.line}>
            <Text style={[styles.lineWord, type.meta]}>
              {t('chat.nativeChatToolLine.input', 'Input')}
            </Text>
            <MobileSourceCopyButton
              text={input}
              accessibilityLabel={t('chat.nativeChatToolLine.copyInput', 'Copy input')}
            />
          </View>
          <MobileNativeChatOwnedScrollView
            rootIdentity={rootIdentity}
            positionKey={positionKey}
            style={[styles.codeBox, styles.codeScroll]}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            <Text selectable={INLINE_TEXT_SELECTION} style={[styles.codeText, type.code]}>
              {expanded ? input : truncateToolDetail(input)}
            </Text>
          </MobileNativeChatOwnedScrollView>
          {!expanded && input.length > MAX_TOOL_DETAIL_LENGTH ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setExpanded(true)}
              style={styles.taskDisclosure}
            >
              <Text style={[styles.lineWord, type.meta]}>
                {t('chat.nativeChatToolLine.showFullInput', 'Show full input')}
              </Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <Text style={[styles.lineWord, type.meta]}>
          {t(
            'chat.nativeChatToolLine.inputUnavailable',
            'Input is not available in this transcript.'
          )}
        </Text>
      )}
    </View>
  )
}
