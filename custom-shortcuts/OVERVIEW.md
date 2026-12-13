A small set of keyboard shortcuts for the Paseo desktop and web apps.

| Shortcut | What it does |
|---|---|
| Cmd+Option+Left, Right, Up, Down | Moves focus to the neighbouring split pane, even while the cursor is in the message composer (macOS) |
| Cmd+Shift+O (Ctrl+Shift+O on Linux and Windows) | Opens the command center on the Workspaces tab |
| Cmd+Shift+P (Ctrl+Shift+P on Linux and Windows) | Opens the command center on the Actions tab |

## How it works

Paseo's default Focus pane shortcuts (Cmd+Shift+Arrow) do nothing while a text field has focus. Shortcuts you rebind yourself do not have that restriction, so the plugin writes the four pane focus bindings into the app's shortcut settings each time the app loads it. Your other custom shortcuts stay as they are. The first time, the app may read its settings before the plugin writes them, so reload the window once or twice until the new keys appear under Keyboard shortcuts.

The two command center shortcuts are plugin actions, **Open Workspaces tab** and **Open Actions tab**, so they are listed under Settings → Shortcuts and you can change their keys there. Paseo has no way to open the command center on a specific tab, so each action sends the app the same keys you would press yourself: Cmd+K (Ctrl+K on Linux and Windows) to open the command center, then Tab for Workspaces or Shift+Tab for Actions.

Cmd+Shift+P (Ctrl+Shift+P on Linux and Windows) is Paseo's default shortcut for Pin chat. The plugin unbinds it there, so Pin chat no longer has a shortcut.

## Known limits

- The pane focus and Pin chat bindings are fixed. While the plugin is enabled, changing them in the Keyboard shortcuts screen lasts only until the next reload. Disable or remove the plugin to keep your own keys. The written bindings stay after removal and can be reset from the same screen.
- It relies on app internals, not plugin APIs: an internal storage key for shortcut settings, and the command center opening on the All tab with Tab and Shift+Tab switching tabs. A Paseo update that changes either can make it stop working without an error.
- On Linux and Windows the command center shortcuts do nothing while a terminal has focus, because the app ignores Ctrl+K there.
- The iOS and Android apps are not changed.
- Requires Paseo 0.20.0 or later. Checked against Paseo 0.21.1.
