import { LIST_ROW_PADDING } from '../../../../components/list/ListGroup'
import { radii, spacing, type } from '../../../../theme/mobile-theme'
import { themedStyleSheet } from '../../../../theme/themed-styles'

import { ASK_CARD_PADDING, PROMPT_CARD_TEXT_INSET } from './MobileNativeChatAsk.styles'
export const stylesSheet = themedStyleSheet((colors) => ({
  // A full edge and its own surface, so the card reads apart from the chat behind it.
  card: {
    backgroundColor: colors.answerCardSurface,
    borderWidth: 1,
    borderColor: colors.answerCardBorder
  },
  content: { gap: spacing.xsm, marginTop: spacing.xxs },
  // Words sit on the title's text edge; the command and a plan take the card's width.
  line: {
    ...type.rowSubtitle,
    color: colors.answerCardTextSecondary,
    paddingLeft: PROMPT_CARD_TEXT_INSET,
    paddingRight: LIST_ROW_PADDING
  },
  lineLabel: { color: colors.textPrimary, fontWeight: '600' },
  plan: { paddingHorizontal: LIST_ROW_PADDING },
  note: { paddingLeft: PROMPT_CARD_TEXT_INSET, paddingRight: LIST_ROW_PADDING },
  codeBox: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    backgroundColor: colors.answerCardInset
  },
  code: { ...type.codeDense, color: colors.textPrimary },
  otherArguments: { ...type.codeDense, color: colors.textMuted },
  planFile: {
    ...type.codeDense,
    marginTop: spacing.sm,
    color: colors.textSecondary
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    alignSelf: 'flex-start',
    marginLeft: PROMPT_CARD_TEXT_INSET
  },
  detailsText: { ...type.buttonCompact, color: colors.textSecondary },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  openWorker: { ...type.buttonCompact, color: colors.textPrimary },
  answersScroll: { flexGrow: 0, flexShrink: 1 },
  answers: { paddingHorizontal: ASK_CARD_PADDING },
  // Separate filled rows: gaps, not hairlines, keep the choices apart.
  options: { marginTop: spacing.sm, gap: spacing.xsm },
  option: { borderRadius: radii.control, backgroundColor: colors.answerCardRow },
  optionPrimary: { backgroundColor: colors.surfaceBright },
  optionTitle: { textAlign: 'center' },
  optionTitlePrimary: { color: colors.bgBase, fontWeight: '600' },
  optionTitleDestructive: { color: colors.answerCardDestructiveText },
  // The bar's own gap above the rows' group is the answers' scroll edge.
  footer: { marginTop: spacing.sm },
  bottomPad: { height: ASK_CARD_PADDING }
}))
