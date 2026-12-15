Wrap tree is a client-only [sidebar view](https://paseo.sh/docs/plugins/sidebar-views) for Paseo 0.21.1 or later.

Tap a project to fold or expand it. Its host name stays visible under the project title, even when folded. Hosts with the same display name also show their server IDs. Each host has its own **No project** group for unassigned workspaces.

Tap a workspace to open it. The selected row is highlighted. The icon shows its status, and screen readers announce the status along with the title and labels. Each row grows to fit its contents. Labels wrap onto new lines, and long labels wrap inside their badges.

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

- The view shows all `workspace.labels`. The [plugin API](https://paseo.sh/docs/plugins/reference#workspace-row-badge-items) lets other plugins add badges to the default sidebar, but custom views cannot read or render those contributions.
- The tree lists projects with workspaces. Folded groups reset when the view remounts.
- Use the default view for workspace management actions such as editing labels.
