# paseo-plugins

Personal [Paseo](https://paseo.sh) plugins. Each plugin lives in its own folder.

| Plugin | What it does |
|---|---|
| [`better-worktree`](./better-worktree) | Lets you name a new worktree's branch and choose its path, adds a keyboard-driven **New worktree** screen in the command center, names the branch from the first prompt otherwise, creates the worktree at a configurable path relative to the source repository (default `../<repo>__worktrees/<branch>`), and, after a workspace is archived, removes a clean hand-made worktree, the empty worktree folder, and the worktree's branch |
| [`custom-shortcuts`](./custom-shortcuts) | Adds shortcuts: pane focus that works from the composer (macOS), and command center Workspaces/Actions tabs |
| [Paseo Lens](./paseo-lens) | Reviews worktree changes and pinned GitHub pull requests in Paseo |

## Paseo Lens

With plugins enabled on the workspace host, run `npm --prefix paseo-lens ci` and `paseo plugin install "$PWD/paseo-lens"` from the repository root. Allow **Paseo Lens** in the app. From a Git workspace, search the Command Center for **Review workspace changes** or **Review GitHub PR**. On Android, use Search in the sidebar.

Browse unified and split diffs, pinned source, blame and history. Keep inline drafts on the device and choose which ones to send with **Publish to PR**. GitHub Viewed sync is optional. With a TypeScript language server configured on the host, explore symbols, references, tests and value flow. See the [requirements](./paseo-lens/OVERVIEW.md) and [entry point smoke tests](./paseo-lens/SMOKE.md).

To run the checks, use `cd paseo-lens && npm ci && npm run typecheck && npm test`.

## custom-shortcuts

A client plugin for the desktop app and the web app. See [`OVERVIEW.md`](./custom-shortcuts/OVERVIEW.md) for the user-facing description.

| Shortcut | What it does | How |
|---|---|---|
| `Cmd+Option+Arrow` | Focus pane left/right/up/down, also from the composer (macOS) | Writes user overrides into the app's shortcut settings. Default `Cmd+Shift+Arrow` bindings are ignored in text fields; user overrides drop that condition |
| `Mod+Shift+O` | Opens the command center on the Workspaces tab | A global plugin action, **Open Workspaces tab**, bound with `addKeybinding`. It sends the app the command center toggle (`Cmd+K` on macOS, `Ctrl+K` elsewhere), then `Tab` |
| `Mod+Shift+P` | Opens the command center on the Actions tab | Same, action **Open Actions tab**, with `Shift+Tab`. Pin chat's default `Cmd+Shift+P` (macOS) and `Ctrl+Shift+P` (elsewhere) are unbound (`null` overrides) |

- `Mod` is `Cmd` on macOS and `Ctrl` elsewhere. The two tab actions appear under Settings → Shortcuts, where they can be rebound.
- The plugin API cannot open the command center on a given tab, so the actions rely on app internals: the command center opening on the All tab with `Tab`/`Shift+Tab` rotating `all → workspaces → actions`. Unbinding Pin chat relies on the storage key `@paseo:keyboard-shortcut-overrides` (localStorage). A Paseo update can break them silently. These were checked against the Paseo 0.21.1 app bundle.
- On Linux and Windows the app ignores `Ctrl+K` while a terminal has focus, so the tab shortcuts do nothing there.
- Other custom shortcuts are kept. The plugin's overrides are rewritten on every load, so changing them in the Keyboard shortcuts screen does not last while the plugin is enabled.
- The app may read its settings before the plugin writes them. After installing, reload the app window (`Cmd+R`) once or twice until the new keys appear under Help and support → Keyboard shortcuts.
- Removing the plugin keeps the overrides it already wrote. Use Reset to default in the Keyboard shortcuts screen to undo them.
- Requires Paseo `>=0.20.0`, the first version with `addKeybinding` (`requirements.paseo` in `paseo-plugin.json`).

Install it the same way as below, from the `custom-shortcuts` folder.

## better-worktree

### Worktree placement

By default Paseo creates worktrees at `~/.paseo/worktrees/<hash>/<random slug>/`. The `worktree.create.before` hook moves them to a path template resolved relative to the source repository. The built-in default, `../{repo}__worktrees/{branch}`, puts them in a `__worktrees` folder next to the source repository, named after the branch. `{repo}` is the repository folder name, and `{branch}` is the branch name with `/` replaced by `-`.

```
~/Documents/github/fan-maum/
  fanplus-api/                         ← source repository
  fanplus-api__worktrees/
    feat-cms-star-many-to-many/        ← branch feat/cms-star-many-to-many
    feat-cms-person-api/               ← branch feat/cms-person-api
```

- Applies to every way Paseo creates a worktree: the app, the CLI, MCP, and agent creation. Every project registered on this daemon is affected.
- Change the default under **Settings → Plugins → Better worktree → Worktree path**. The default must contain `{branch}`, or every worktree would get the same folder. **Restore** goes back to the built-in default. The setting is stored on the daemon and applies to every project.
- If the path already exists, worktree creation fails. Paseo does not add a suffix to a path a plugin chose. To recreate a worktree for the same branch, clean up the old one first.

### Worktree field

The New workspace screen gets a **Worktree** field. Its label shows the current branch name and path, such as `feat/login · .worktrees/{branch}`. Pressing it opens a dialog that edits both.

- **Branch name**: the new worktree is created on this branch, and its folder gets the same name. Leave it empty to have it named from the first prompt or by Paseo. Whitespace becomes `-`, because git rejects branch names with spaces. A name you type is used as is: if a local branch with that name already exists, Paseo branches off that branch instead of the base, and if its folder already exists, creation fails.
- **Path**: a one-off path template relative to the source repository. The dialog lists the saved default and common relative paths (`../{repo}__worktrees/{branch}`, `.worktrees/{branch}`, `../{repo}-{branch}`). A typed path without `{branch}` is also offered as a parent folder, so typing `../wt` offers `../wt/{branch}`. Each option shows the absolute path it creates on its own line, and **Creates** shows the path for the current input.
- **Apply**, or Enter in either input, applies both. A path that differs from the default then asks whether to make it the default too. A path without `{branch}` can be used once but not as the default.
- The field is disabled when the workspace is not a worktree or when a PR is the base, because Paseo ignores the branch name in those cases. Paseo clears the choices when you change the host or the project.
- The one-off path applies only when the branch name is known before the worktree is created: you typed it, or it was named from the first prompt. When Paseo picks a random name instead, the default path is used and `worktree path override skipped` is logged.

### New worktree screen

The command center gets a **New worktree** action (`Cmd+K`, or `Cmd+Shift+P` with `custom-shortcuts`, then type "new worktree"). It appears while a workspace is open, and opens a screen that creates a worktree for that workspace's project without going through the New workspace screen.

- **Base branch**: the cursor starts here. Type to filter the project's local and remote branches, most recently committed first; ↑/↓ move the highlight and Enter picks it and moves to Branch name. The default is the open workspace's branch.
- **Branch name**: Enter creates the worktree. A name that matches an existing local branch is refused, because Paseo would check out that branch instead of branching off the base.
- **Path**: shows the template and the absolute path it creates. It uses the saved default unless you open the row (Tab to it and press Enter, or click it), which opens the same dialog as the Worktree field, with ↑/↓ stepping through the path candidates.
- Esc in Base branch or Branch name returns to the workspace. After creation the new workspace opens.
- The worktree is created with `paseo.workspaces.create` (`branch-off` from the chosen base). A non-default path travels in the same workspace metadata key as the Worktree field, so both go through the placement hook.
- Typing arguments into the command center search box is not possible: command center items take no input, which is why the action opens a screen.

### Branch name from the first prompt

When a worktree is created with a first prompt but no branch name, the plugin asks `claude -p --model haiku` for a branch name (e.g. `fix-worktree-auto-branch-name`) before the worktree exists, and uses it for both the branch and the folder. If a local branch or folder with that name already exists, it appends `-2`, `-3`, and so on.

- Paseo also names branches with AI, but it first creates the worktree under a random name (e.g. `tranquil-newt`) and then renames only the branch. Without this plugin, the folder keeps the random name.
- If the daemon cannot find the `claude` CLI, the call takes longer than 20 seconds, or the reply is not a usable name, the folder gets Paseo's random branch name. The reason is logged as a `branch name from first prompt skipped: …` line in `paseo plugin logs better-worktree`.
- No name is generated when there is no first prompt, when you typed a branch name, or when an existing branch or PR is checked out.

### Cleanup on archive

Paseo removes a worktree's folder on archive only when Paseo created the worktree, including one this plugin placed. A worktree made with `git worktree add` (by hand or by an agent) and then opened as a workspace stays on disk. In both cases Paseo keeps the worktree's branch, and the folder that held the worktree stays behind empty when it was the last one (for example `../{repo}__worktrees/`).

The `workspace.archive.after` hook cleans these up once the undo window has passed:

1. When the workspace is archived, the hook reads the workspace's record in Paseo's workspace registry (`~/.paseo/projects/workspaces.json`) and the branch git has checked out in the worktree, and writes a pending cleanup to `~/.paseo/plugin-data/better-worktree/pending-archive-cleanups.json`.
2. It waits 10 seconds. The app offers **Undo** for 6 seconds after an archive.
3. If the registry record is no longer archived (Undo, or Restore in the meantime), nothing is removed.
4. A worktree Paseo did not create is removed with `git worktree remove <path>`, run from the main checkout. A worktree Paseo created is left for Paseo to remove.
5. If the worktree's folder is gone, its parent folder is removed when it is empty, and its branch is deleted (see below).

When the hook runs:

- Paseo runs the hook when it marks the workspace record archived, before its own teardown and removal of a worktree it created. Paseo does not wait for the hook, and a failed cleanup shows up only in the plugin log. This order is why worktrees Paseo created are skipped in step 4: removing one at that point could delete the folder before Paseo's `worktree.teardown` commands run in it.
- If the daemon stops during the wait, the pending cleanup is finished when the plugin starts again.

What is removed and what is kept:

- Without `--force`, git refuses a worktree with modified or untracked files, a locked worktree, or one with submodules. Ignored files such as `node_modules` are removed with the folder.
- A hand-made worktree is kept while another active workspace, in any project, still has its directory inside it.
- Main checkouts and non-git directories are never touched. If a worktree Paseo created is still on disk after the wait (a failed teardown, uncommitted changes, a slow removal), the folder and the branch are left alone.
- The parent folder is removed only when it is empty, never recursively, and never when it is the main checkout or a folder above it.
- The branch is deleted only when it is the branch Paseo recorded for the workspace and git had it checked out when the workspace was archived, and no other worktree has it checked out. Paseo updates the recorded branch from the checkout it observes, at the latest every 5 minutes, so a branch switched just before the archive is kept.
- A branch with commits that no remote-tracking branch and no other local branch has is not deleted right away. The app opens a **Delete branches** screen that lists those commits, with **Delete branch** and **Keep**. If no app is connected, the question waits until one connects.
- **Restore** on an archived workspace recreates the worktree at the same path. With the local branch deleted, Paseo fetches the branch with the same name from `origin` (or the one remote that has it), so restoring works for a pushed branch.
- Turn either cleanup off under **Settings → Plugins → Better worktree → Archive cleanup** (**Remove the empty worktree folder**, **Delete the worktree's branch**). Both are on by default.
- Each decision is logged in `paseo plugin logs better-worktree`, such as `worktree removed on archive: <path>`, `empty worktree folder removed on archive: <path>`, `branch deleted on archive: <branch>` or `branch kept on archive: <reason>`.
- The registry file is Paseo's internal storage, not a plugin API, so a Paseo update can change it. A record that cannot be read is skipped. This was checked against Paseo 0.21.1.

### Notes

- To show workspaces by branch name in the sidebar, choose Title → Branch name in the sidebar display preferences. Paseo shows the branch name for every workspace, including existing ones.
- Besides the disk path and the cleanup on archive, the plugin changes only the branch name and a `betterWorktree.worktreePathTemplate` entry in the workspace metadata when a one-off path is chosen.
- Requires Paseo `>=0.17.4` (`requirements.paseo` in `paseo-plugin.json`).

### Layout

```
better-worktree/
  paseo-plugin.json
  index.client.tsx                ← registers the Worktree field, the New worktree screen and action, the settings screens, and the branch deletion screen (app)
  client/archive-cleanup-settings-screen.tsx
  client/branch-deletion-screen.tsx
  client/worktree-field.tsx
  client/new-worktree-screen.tsx
  client/base-branch-picker.tsx
  client/use-base-branches.ts
  client/worktree-options-modal.tsx
  client/worktree-path-candidates.ts
  client/use-worktree-path-previews.ts
  client/worktree-path-settings-screen.tsx
  index.server.ts                 ← registers the settings, the RPCs and subscription, and the hooks (daemon)
  server/base-branches.ts
  server/branch-deletion.ts
  server/branch-name-from-prompt.ts
  server/paseo-workspace-registry.ts
  server/pending-archive-cleanups.ts
  server/source-checkout.ts
  server/worktree-path.ts
  server/worktree-path-overrides.ts
  server/worktree-removal-on-archive.ts
  server/worktree-removal-on-archive.test.ts
  shared/worktree-path.ts         ← path template, settings definition, and RPC contract
  shared/base-branches.ts         ← branch list RPC contract
  shared/archive-cleanup.ts       ← archive cleanup settings, branch deletion RPC and subscription contracts
```

## Install on this machine

Plugins are installed per daemon, and plugin support must be turned on once per daemon. Plugin code runs unsandboxed with access to the daemon machine's files, processes, and credentials, so only install code you have reviewed.

```bash
# Turn on plugins. Same as Settings → Plugins → Enable plugins in the app
#   set "pluginsEnabled": true at the top level of ~/.paseo/config.json, then
paseo reload --json          # applied when appliedPaths includes pluginsEnabled

# Install the plugin. Always pass an absolute path
cd ~/Documents/github/crookedbot/crookedsystem/paseo-plugins/better-worktree
npm install                  # development dependencies for type checking; not needed at runtime
npm run typecheck
paseo plugin install "$PWD"

paseo plugin ls              # STATUS should be running
```

When installed from a local path, Paseo runs the code in place instead of copying it (the DIRECTORY column of `paseo plugin ls` is this folder).

Register this repository as a Paseo project to edit it with agents from the app.

```bash
paseo project create ~/Documents/github/crookedbot/crookedsystem/paseo-plugins
```

### Migrating from worktree-sibling-placement

This plugin used to be called `worktree-sibling-placement`. The runtime ID changed, so remove the old installation and install the new folder. The old plugin has no settings, so nothing is lost.

```bash
paseo plugin remove worktree-sibling-placement
cd ~/Documents/github/crookedbot/crookedsystem/paseo-plugins/better-worktree
npm install && npm run typecheck
paseo plugin install "$PWD"
paseo plugin ls              # better-worktree should be running
```

Do the same on every other machine that installed the old plugin.

## Use on another machine

First check which daemon creates worktrees for that machine. The hooks run only on the daemon that creates the worktree, and the branch name field comes from that daemon too.

### The machine uses its own daemon

Install the plugin on that daemon as well. If you plan to edit the plugin, clone the repository and install from the local path.

```bash
git clone git@github.com:crookedsystem/paseo-plugins.git ~/Documents/github/crookedbot/crookedsystem/paseo-plugins
cd ~/Documents/github/crookedbot/crookedsystem/paseo-plugins/better-worktree
npm install && npm run typecheck
paseo plugin install "$PWD"
paseo project create ~/Documents/github/crookedbot/crookedsystem/paseo-plugins   # optional
```

That machine also needs the `pluginsEnabled` setting and `paseo reload` above. Apply later changes with `git pull`, then `paseo plugin reload better-worktree`.

If you will not edit it, you can install straight from git. Paseo downloads it into a folder it manages (under `~/.paseo/plugins/`). `update` and `remove` overwrite or delete that folder, so do not edit there.

```bash
paseo plugin add git:crookedsystem/paseo-plugins:better-worktree
paseo plugin update better-worktree   # apply later changes
```

For a private repository, that machine's daemon needs git access (an SSH key, for example).

The `owner/slug` form, as in `paseo plugin add roundreddot/better-paseo`, works only for plugins in the [Paseo plugin registry](https://paseo.sh/plugins). This plugin is not in the registry, so use the `git:` form above.

### The machine connects to this Mac's daemon remotely

Nothing to install. Worktrees are created by this Mac's daemon, and the hooks run here.

## Editing and applying changes

Do not restart the daemon. A restart disconnects running agents.

```bash
cd ~/Documents/github/crookedbot/crookedsystem/paseo-plugins/better-worktree
# edit the files
npm run typecheck
npm test                                           # archive cleanup tests (better-worktree)
paseo plugin reload better-worktree
paseo plugin ls                                    # check it is running
paseo plugin logs better-worktree                # check the "worktree path: <branch> → <path>" log
```

Edit the plugin in this repository's source folder (the local workspace). The installed plugin runs from that folder, so changes made in one of this repository's Paseo worktrees take effect only after they are merged into the source folder and the plugin is reloaded.

## Troubleshooting

If a hook throws, worktree creation stops. A broken plugin blocks worktree creation in every project, so turn the plugin off first and then look for the cause.

```bash
paseo plugin disable better-worktree    # Paseo falls back to its default location
paseo plugin logs better-worktree       # check the error output
paseo plugin ls                           # check the ERROR column
# after fixing it in the source folder
npm run typecheck
paseo plugin enable better-worktree
```

To remove it completely, run `paseo plugin remove better-worktree`. A plugin installed from a local path keeps its source folder.

## References

- [Plugin hooks](https://paseo.sh/docs/plugins/hooks.md)
- [Plugins](https://paseo.sh/docs/plugins.md)
- [Plugin reference](https://paseo.sh/docs/plugins/reference.md)
- [Publishing](https://paseo.sh/docs/plugins/publishing.md)
- [Worktrees](https://paseo.sh/docs/worktrees.md)
