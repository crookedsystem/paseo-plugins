Wrap tree is a client-only [sidebar view](https://paseo.sh/docs/plugins/sidebar-views) for Paseo 0.21.1 or later.

Tap a workspace to open it. The selected row is highlighted. Titles, host names and labels wrap across lines. If two hosts share a name, their server IDs distinguish them.

## Workspace actions

Right-click a row, press and hold it, or choose **⋮**. The same menu opens for all three gestures. Changes apply to the workspace on its own host.

- Pin or unpin a workspace. Pinned workspaces appear above the list.
- Rename a workspace. Save an empty title to restore the default.
- Add a label by name or toggle labels already in use on that host.
- Open the workspace, copy its path or copy its branch name when available.
- Archive a workspace after checking its host and path in the confirmation dialog. Archiving can remove managed worktrees.

## Display preferences

Open **Display preferences** beside **Workspaces**. Wrap tree saves these settings on this device separately from the default sidebar.

- Group by **Status** (the default), **Project** or **None**. Tap a heading to fold the group. Workspaces without a project appear under **No project** on each host.
- Status groups have a fixed order. In project and ungrouped views, sort by creation time or last prompt. Ungrouped lists also offer status and status change.
- Choose the workspace title or branch as the main text. Show or hide hosts, projects, labels, branches, diff stats, waiting counts and background workspaces.
- Filter by host, project or label. Selections within one filter match any selected value. Different filters apply together. **Clear filters** restores the full list, including when a selected host is offline.

## Install from a local checkout

Enable plugins under **Settings → Plugins** on a host you trust. From the repository root, run the following commands on that host.

```bash
cd wrap-tree
npm ci
npm run typecheck
paseo plugin install "$PWD"
paseo plugin ls
```

Once `wrap-tree` is running, allow the plugin on the client and select **Settings → Sidebar → Sidebar view → Wrap tree**. Installation leaves your current view selected. Choose **Default view** to switch back.

Paseo loads local plugins in place. To adjust spacing or typography, edit `styles` in `index.client.tsx`, run `npm run typecheck`, then run `paseo plugin reload wrap-tree`. The npm dependencies are only needed for development.

## Limits

- Paseo supplies project icons, status names and theme sizes. The SDK exposes label names without their assigned colors, so the view uses Paseo's sky tint for every label. It cannot display [badges contributed by other plugins](https://paseo.sh/docs/plugins/reference#workspace-row-badge-items).
- Custom views cannot embed the built-in menus. Use **Default view** for unread state, bulk selection, manual ordering and metadata such as pull requests and checks.
- Fold state resets when the view remounts. Only projects with workspaces appear. Waiting rows read their count once and listen for host updates when counts are visible.
