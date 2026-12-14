export const REVIEW_KEY_SCOPE = "lens-code-editor";

export const REVIEW_KEYMAP = {
  nextLine: { action: "editor.line-next", label: "Move selection down", combo: "J" },
  previousLine: { action: "editor.line-previous", label: "Move selection up", combo: "K" },
  nextHunk: { action: "editor.hunk-next", label: "Next change", combo: "] C" },
  previousHunk: { action: "editor.hunk-previous", label: "Previous change", combo: "[ C" },
  nextFile: { action: "editor.file-next", label: "Next file", combo: "] F" },
  previousFile: { action: "editor.file-previous", label: "Previous file", combo: "[ F" },
  openSource: { action: "editor.source-open", label: "Open source at selected line", combo: "Enter" },
  toggleViewed: { action: "editor.viewed-toggle", label: "Toggle Viewed", combo: "Space V" },
  startRange: { action: "editor.range-start", label: "Select the current line", combo: "Shift+V" },
  extendRangeDown: { action: "editor.range-extend-down", label: "Extend selection down", combo: "Shift+J" },
  extendRangeUp: { action: "editor.range-extend-up", label: "Extend selection up", combo: "Shift+K" },
  addComment: { action: "editor.comment-add", label: "Comment on selected lines", combo: "Space C" },
  definition: { action: "editor.symbol-definition", label: "Go to definition", combo: "G D" },
  references: { action: "editor.symbol-references", label: "Find references", combo: "G R" },
  implementation: { action: "editor.symbol-implementation", label: "Go to implementation", combo: "G I" },
  typeDefinition: { action: "editor.symbol-type", label: "Go to type definition", combo: "G T" },
  quickInfo: { action: "editor.symbol-info", label: "Quick info", combo: "G H" },
  navigateBack: { action: "editor.location-back", label: "Back to previous location", combo: "G B" },
  navigateForward: { action: "editor.location-forward", label: "Forward to next location", combo: "G F" },
  expandSyntax: { action: "editor.syntax-expand", label: "Expand syntax selection", combo: "Shift+Alt+ArrowRight" },
  toggleFolding: { action: "editor.folding-toggle", label: "Toggle code folding controls", combo: "Z A" },
  shortcuts: { action: "editor.shortcuts-open", label: "Keyboard shortcuts", combo: "Shift+/" },
} as const;

export type ReviewKeyAction = keyof typeof REVIEW_KEYMAP;
export type ReviewKeyHandlers = Partial<Record<ReviewKeyAction, () => void | Promise<void>>>;
export const REVIEW_KEY_ACTIONS = Object.keys(REVIEW_KEYMAP) as ReviewKeyAction[];
