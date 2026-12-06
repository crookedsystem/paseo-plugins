import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  type PluginScreenParams,
  type PluginScreenProps,
  usePaseo,
  useSettings,
} from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import {
  type NativeSyntheticEvent,
  Pressable,
  type TextInput as NativeTextInput,
  Text,
  type TextInputKeyPressEventData,
  View,
} from "react-native";
import {
  DEFAULT_WORKTREE_PATH_TEMPLATE,
  WORKTREE_PATH_METADATA_KEY,
  worktreePathSettings,
} from "../shared/worktree-path";
import { BaseBranchPicker } from "./base-branch-picker";
import { useBaseBranches } from "./use-base-branches";
import { useWorktreePathPreviews } from "./use-worktree-path-previews";
import { normalizeBranchName } from "./worktree-path-candidates";
import { type WorktreeOptions, WorktreeOptionsModal } from "./worktree-options-modal";

export const NEW_WORKTREE_SCREEN_ID = "new-worktree";

type NewWorktreeStyles = ReturnType<typeof createNewWorktreeStyles>;

// Screen params travel in the URL, so the workspace the screen was opened from is passed as strings.
export function toNewWorktreeScreenParams(workspace: PluginWorkspaceSnapshot): PluginScreenParams {
  return {
    workspaceId: workspace.id,
    projectId: workspace.projectId,
    projectRootPath: workspace.projectRootPath,
    projectName: workspace.projectDisplayName,
    currentBranch: workspace.branch ?? "",
  };
}

// Creates a worktree from a chosen base branch and a typed branch name without the New workspace screen.
// The path follows the saved default unless the user opens the existing path dialog from the path row.
export function NewWorktreeScreen({ theme, layout, params, navigation }: PluginScreenProps) {
  const { workspaceId, projectId, projectRootPath, projectName, currentBranch } = params;
  const paseo = usePaseo();
  const settings = useSettings(worktreePathSettings);
  const baseBranches = useBaseBranches(projectId);
  const branchNameInput = useRef<NativeTextInput>(null);
  const [chosenBaseBranchName, setChosenBaseBranchName] = useState<string | null>(null);
  const [typedBranchName, setTypedBranchName] = useState("");
  const [chosenPathTemplate, setChosenPathTemplate] = useState<string | null>(null);
  const [isPathDialogOpen, setIsPathDialogOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [creationError, setCreationError] = useState<string | null>(null);
  const styles = createNewWorktreeStyles(theme, layout.compact);

  const branches = baseBranches.status === "ready" ? baseBranches.branches : [];
  const baseBranchName = chosenBaseBranchName ?? findDefaultBaseBranchName(branches, currentBranch);
  const branchName = normalizeBranchName(typedBranchName);
  const defaultTemplate =
    settings.status === "ready" ? settings.values.worktreePathTemplate : DEFAULT_WORKTREE_PATH_TEMPLATE;
  const pathTemplate = chosenPathTemplate ?? defaultTemplate;
  const pathPreview = useWorktreePathPreviews(projectId, branchName, [pathTemplate])[pathTemplate];
  const isExistingLocalBranch = branches.some((branch) => branch.kind === "local" && branch.name === branchName);
  const blockingReason = findBlockingReason(baseBranchName, branchName, isExistingLocalBranch);

  function returnToWorkspace() {
    navigation?.openWorkspace({ workspaceId });
  }

  async function createWorktree() {
    if (blockingReason !== null || isCreating || !baseBranchName || !branchName) return;
    setIsCreating(true);
    setCreationError(null);
    try {
      const workspace = await paseo.workspaces.create({
        source: { kind: "worktree", cwd: projectRootPath, action: "branch-off", refName: baseBranchName, branchName },
        metadata: chosenPathTemplate === null ? undefined : { [WORKTREE_PATH_METADATA_KEY]: chosenPathTemplate },
      });
      navigation?.openWorkspace({ workspaceId: workspace.id });
    } catch (error) {
      setCreationError(error instanceof Error ? error.message : String(error));
      setIsCreating(false);
    }
  }

  function handleBranchNameKeyPress({ nativeEvent }: NativeSyntheticEvent<TextInputKeyPressEventData>) {
    if (nativeEvent.key === "Escape") returnToWorkspace();
  }

  async function applyPathDialogOptions(options: WorktreeOptions) {
    setTypedBranchName(options.branchName ?? "");
    setChosenPathTemplate(options.worktreePathTemplate);
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.label}>Project</Text>
      <Text style={styles.readOnlyValue}>{projectName}</Text>

      <Text style={styles.label}>{baseBranchName ? `Base branch · ${baseBranchName}` : "Base branch"}</Text>
      {baseBranches.status === "loading" ? <Text style={styles.hint}>Loading branches…</Text> : null}
      {baseBranches.status === "failed" ? <Text style={styles.error}>{baseBranches.error}</Text> : null}
      {baseBranches.status === "ready" ? (
        <BaseBranchPicker
          theme={theme}
          branches={branches}
          selectedBranchName={baseBranchName}
          selectBranch={setChosenBaseBranchName}
          confirmSelection={() => branchNameInput.current?.focus()}
          cancel={returnToWorkspace}
        />
      ) : null}

      <Text style={styles.label}>Branch name</Text>
      <TextInput
        ref={branchNameInput}
        value={typedBranchName}
        onChangeText={setTypedBranchName}
        onKeyPress={handleBranchNameKeyPress}
        onSubmitEditing={() => void createWorktree()}
        placeholder="feat/my-change"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        blurOnSubmit={false}
        style={styles.input}
      />
      {isExistingLocalBranch ? <Text style={styles.error}>{blockingReason}</Text> : null}

      <Text style={styles.label}>Path</Text>
      <PathRow
        pathTemplate={pathTemplate}
        pathPreview={pathPreview}
        openPathDialog={() => setIsPathDialogOpen(true)}
        styles={styles}
      />

      <CreateRow
        blockingReason={blockingReason}
        isCreating={isCreating}
        creationError={creationError}
        createWorktree={() => void createWorktree()}
        styles={styles}
      />

      {isPathDialogOpen ? (
        <WorktreeOptionsModal
          theme={theme}
          projectId={projectId}
          initialOptions={{ branchName, worktreePathTemplate: chosenPathTemplate }}
          shouldFocusPath
          applyOptions={applyPathDialogOptions}
          close={() => {
            setIsPathDialogOpen(false);
            branchNameInput.current?.focus();
          }}
        />
      ) : null}
    </View>
  );
}

// The workspace's own branch is the natural starting point; otherwise the most recently committed branch.
function findDefaultBaseBranchName(branches: readonly { name: string }[], currentBranch: string) {
  const currentBranchEntry = branches.find((branch) => branch.name === currentBranch);
  return currentBranchEntry?.name ?? branches[0]?.name ?? null;
}

// Paseo branches off an existing local branch instead of the base, so an existing name is refused here.
function findBlockingReason(baseBranchName: string | null, branchName: string | null, isExistingLocalBranch: boolean) {
  if (!baseBranchName) return "Choose a base branch";
  if (!branchName) return "Enter a branch name";
  if (isExistingLocalBranch) return `A local branch named ${branchName} already exists`;
  return null;
}

// Pressing the row, or Enter while it has keyboard focus, opens the existing path dialog.
// The border shows keyboard focus, since Tab is how the row is reached from Branch name.
function PathRow({
  pathTemplate,
  pathPreview,
  openPathDialog,
  styles,
}: {
  pathTemplate: string;
  pathPreview: string | undefined;
  openPathDialog(): void;
  styles: NewWorktreeStyles;
}) {
  const [isFocused, setIsFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Change the worktree path"
      onPress={openPathDialog}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      style={isFocused ? styles.focusedPathRow : styles.pathRow}
    >
      <View style={styles.pathText}>
        <Text style={styles.pathTemplate}>{pathTemplate}</Text>
        <Text style={styles.hint}>{pathPreview ?? "…"}</Text>
      </View>
      <Text style={styles.hint}>Change…</Text>
    </Pressable>
  );
}

function CreateRow({
  blockingReason,
  isCreating,
  creationError,
  createWorktree,
  styles,
}: {
  blockingReason: string | null;
  isCreating: boolean;
  creationError: string | null;
  createWorktree(): void;
  styles: NewWorktreeStyles;
}) {
  const isDisabled = blockingReason !== null || isCreating;
  return (
    <View style={styles.createRow}>
      <Text style={creationError ? styles.error : styles.hint}>
        {creationError ?? "Tab moves between fields · Enter in Branch name creates · Esc goes back"}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={isDisabled}
        onPress={createWorktree}
        style={isDisabled ? styles.disabledButton : styles.primaryButton}
      >
        <Text style={styles.primaryButtonText}>{isCreating ? "Creating…" : "Create"}</Text>
      </Pressable>
    </View>
  );
}

function createNewWorktreeStyles(theme: PluginTheme, isCompact: boolean) {
  const { colors } = theme;
  const pathRow = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  };
  const button = { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 8 };
  return {
    screen: {
      flex: 1,
      gap: 8,
      padding: isCompact ? 16 : 24,
      maxWidth: 680,
      width: "100%" as const,
      backgroundColor: colors.surface0,
    },
    label: { color: colors.foreground, fontWeight: "600" as const, marginTop: 8 },
    readOnlyValue: { color: colors.foregroundMuted },
    hint: { color: colors.foregroundMuted, fontSize: 12 },
    error: { color: colors.statusDanger, fontSize: 12 },
    input: {
      color: colors.foreground,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingVertical: 8,
      paddingHorizontal: 10,
    },
    pathRow,
    focusedPathRow: { ...pathRow, borderColor: colors.accent },
    pathText: { flex: 1, gap: 2 },
    pathTemplate: { color: colors.foreground },
    createRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 12,
      marginTop: 12,
    },
    primaryButton: { ...button, backgroundColor: colors.accent },
    disabledButton: { ...button, backgroundColor: colors.accent, opacity: 0.4 },
    primaryButtonText: { color: colors.accentForeground },
  };
}
