import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { type NativeSyntheticEvent, Pressable, Text, type TextInputKeyPressEventData, View } from "react-native";
import type { BaseBranch } from "../shared/base-branches";

const MAX_VISIBLE_BRANCHES = 6;

// A search field over the project's branches. Keyboard focus never leaves the field: arrow keys move the
// highlight, Enter picks the highlighted branch and hands focus on, and Tab skips the rows. A pointer can
// still pick any row. The list stays visible so a click on a row is not lost to the input's blur.
export function BaseBranchPicker({
  theme,
  branches,
  selectedBranchName,
  selectBranch,
  confirmSelection,
  cancel,
}: {
  theme: PluginTheme;
  branches: readonly BaseBranch[];
  selectedBranchName: string | null;
  selectBranch(branchName: string): void;
  confirmSelection(): void;
  cancel(): void;
}) {
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const styles = createBaseBranchPickerStyles(theme);
  const matchingBranches = branches
    .filter((branch) => branch.name.toLowerCase().includes(query.trim().toLowerCase()))
    .slice(0, MAX_VISIBLE_BRANCHES);

  function changeQuery(text: string) {
    setQuery(text);
    setHighlightedIndex(0);
  }

  function pickBranch(branchName: string) {
    selectBranch(branchName);
    setQuery("");
    setHighlightedIndex(0);
    confirmSelection();
  }

  function handleKeyPress(event: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    const { key } = event.nativeEvent;
    if (key === "Escape") {
      cancel();
      return;
    }
    const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    if (step === 0 || matchingBranches.length === 0) {
      return;
    }
    // Keeps the caret where it is instead of jumping to the start or end of the query.
    event.preventDefault();
    setHighlightedIndex((index) => (index + step + matchingBranches.length) % matchingBranches.length);
  }

  return (
    <View style={styles.picker}>
      <TextInput
        value={query}
        onChangeText={changeQuery}
        onKeyPress={handleKeyPress}
        onSubmitEditing={() => {
          const highlightedBranch = matchingBranches[highlightedIndex];
          if (highlightedBranch) pickBranch(highlightedBranch.name);
        }}
        placeholder={selectedBranchName ? `${selectedBranchName} · type to search` : "Search branches"}
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        blurOnSubmit={false}
        style={styles.input}
      />
      <View style={styles.list}>
        {matchingBranches.length === 0 ? <Text style={styles.empty}>No matching branch</Text> : null}
        {matchingBranches.map((branch, index) => (
          <Pressable
            key={`${branch.kind}:${branch.name}`}
            focusable={false}
            tabIndex={-1}
            accessibilityRole="button"
            accessibilityLabel={`Start from ${branch.name}`}
            onPress={() => pickBranch(branch.name)}
            style={index === highlightedIndex ? styles.highlightedRow : styles.row}
          >
            <Text style={styles.branchName}>
              {branch.name === selectedBranchName ? `✓ ${branch.name}` : branch.name}
            </Text>
            <Text style={styles.branchKind}>{branch.kind}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function createBaseBranchPickerStyles(theme: PluginTheme) {
  const { colors } = theme;
  // Every row keeps a 1px border so the highlight's accent border does not shift the text.
  const row = {
    flexDirection: "row" as const,
    justifyContent: "space-between" as const,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "transparent",
  };
  return {
    picker: { gap: 6 },
    input: {
      color: colors.foreground,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingVertical: 8,
      paddingHorizontal: 10,
    },
    list: { gap: 2 },
    row,
    highlightedRow: { ...row, backgroundColor: colors.surface2, borderColor: colors.accent },
    branchName: { color: colors.foreground },
    branchKind: { color: colors.foregroundMuted, fontSize: 12 },
    empty: { color: colors.foregroundMuted, fontSize: 12, paddingHorizontal: 10 },
  };
}
