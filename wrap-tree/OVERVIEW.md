Wrap tree is a client-only [sidebar view](https://paseo.sh/docs/plugins/sidebar-views) for Paseo 0.21.1 or later.

The view starts with the status groups from Paseo's Workspaces list. Tap a heading to fold or expand its group. To group by project instead, open **Display preferences** beside **Workspaces** and select **Project**. Workspaces without a project appear under **No project** on each host.

Tap a workspace to open it. The selected row is highlighted. The host and all labels sit under the title. Long titles, host names and individual labels wrap onto as many lines as they need. If two hosts share a name, their server IDs distinguish them.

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
- Custom views cannot embed the built-in row or its menus. The display menu switches grouping. The row menu opens the workspace or copies its path or branch name. Switch to **Default view** for other actions and filters.
- Grouping and folds reset when the view remounts. The tree only includes projects with workspaces. Waiting rows read their count once and listen for host updates.
