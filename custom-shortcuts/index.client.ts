import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  type CommandCenterTab,
  mergeShortcutOverrides,
  openCommandCenterTab,
  type ShortcutOverrides,
} from "./client/web";

// The default Cmd+Shift+Arrow pane focus bindings are disabled while a text
// field has focus. Bindings the user sets drop that condition, so writing them
// as user overrides makes pane focus work from the composer too. Option is
// spelled Alt in the app's key combo format. Pin chat gives up Cmd+Shift+P on
// macOS and Ctrl+Shift+P elsewhere to the Actions tab shortcut below; null
// unbinds it.
const shortcutOverrides: ShortcutOverrides = {
  "workspace-pane-focus-left-cmd-shift-left": "Cmd+Alt+ArrowLeft",
  "workspace-pane-focus-right-cmd-shift-right": "Cmd+Alt+ArrowRight",
  "workspace-pane-focus-up-cmd-shift-up": "Cmd+Alt+ArrowUp",
  "workspace-pane-focus-down-cmd-shift-down": "Cmd+Alt+ArrowDown",
  "workspace-pin-cmd-shift-p-mac": null,
  "workspace-pin-ctrl-shift-p-non-mac": null,
};

interface CommandCenterTabAction {
  id: string;
  title: string;
  // Mod is Cmd on macOS and Ctrl elsewhere. Users can rebind it in Settings → Shortcuts.
  defaultCombo: string;
  tab: CommandCenterTab;
}

const commandCenterTabActions: CommandCenterTabAction[] = [
  { id: "open-workspaces-tab", title: "Open Workspaces tab", defaultCombo: "Mod+Shift+O", tab: "workspaces" },
  { id: "open-actions-tab", title: "Open Actions tab", defaultCombo: "Mod+Shift+P", tab: "actions" },
];

export default function contribute(client: PluginClientContext) {
  mergeShortcutOverrides(shortcutOverrides);
  const removeContributions = commandCenterTabActions.flatMap(({ id, title, defaultCombo, tab }) => [
    client.addAction({ id, title, context: "global", run: () => openCommandCenterTab(tab) }),
    client.addKeybinding({ action: id, combo: defaultCombo }),
  ]);
  return () => {
    for (const removeContribution of removeContributions) removeContribution();
  };
}
