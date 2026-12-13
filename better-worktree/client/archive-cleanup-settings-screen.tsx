import { useSettings } from "@getpaseo/plugin/client";
import { Loading, SettingsAction, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { archiveCleanupSettings } from "../shared/archive-cleanup";

export function ArchiveCleanupSettingsScreen() {
  const settings = useSettings(archiveCleanupSettings);

  if (settings.status === "loading") {
    return <Loading />;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Archive cleanup">
        <SettingsAction
          label="The saved settings cannot be read"
          error={settings.error}
          actionLabel="Reset"
          onPress={() => void settings.reset()}
        />
      </SettingsSection>
    );
  }

  const { values, revision } = settings;
  return (
    <SettingsSection title="Archive cleanup">
      <SettingsSwitch
        label="Remove the empty worktree folder"
        hint="After an archived worktree is removed, removes its parent folder when nothing else is left in it."
        value={values.shouldRemoveEmptyParentDirectory}
        onValueChange={(isOn) => void settings.save({ ...values, shouldRemoveEmptyParentDirectory: isOn }, revision)}
        disabled={settings.saving}
      />
      <SettingsSwitch
        label="Delete the worktree's branch"
        hint="Only the branch Paseo recorded for the workspace. A branch with commits that no remote or other branch has is deleted only after you confirm."
        value={values.shouldDeleteBranch}
        onValueChange={(isOn) => void settings.save({ ...values, shouldDeleteBranch: isOn }, revision)}
        disabled={settings.saving}
      />
    </SettingsSection>
  );
}
