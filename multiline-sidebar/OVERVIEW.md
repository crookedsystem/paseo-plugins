# Multiline Sidebar

Multiline Sidebar lets long titles and metadata use more lines in Paseo's **Default view** on desktop and web. Keep the same sidebar, shortcuts, context menus, status indicators, label colors, drag ordering and display preferences.

Use **Display preferences → Show** to choose the items on the row. Multiline Sidebar keeps that choice and allows the visible items to flow across lines. A long machine name, branch, label or plugin badge can wrap within its own item. A host icon configured without a name stays an icon.

## Install

Enable plugins on a trusted host under **Settings → Plugins** and install the plugin from Git.

```sh
paseo plugin add git:crookedsystem/paseo-plugins:multiline-sidebar
paseo plugin ls
```

For a local checkout, use these commands from the repository root instead.

```sh
cd multiline-sidebar
npm ci
npm run typecheck
paseo plugin install "$PWD"
```

Allow the plugin in the app and use **Settings → Sidebar → Sidebar view → Default view**. If you installed the previous version under a different plugin ID, disable that copy before enabling Multiline Sidebar. The new plugin uses the default sidebar preferences and leaves your view selection unchanged.

Disable the plugin to restore single-line rows. When several hosts supply this plugin, disable each active copy.

## Compatibility

The plugin adds a stylesheet scoped to default workspace rows. It relies on the desktop and web markup in Paseo 0.21.4, including its test IDs and the position of the metadata line. A future markup change can require a selector update. The plugin does not change which metadata Paseo supplies or recover text shortened before rendering.

### Android and iOS

The native apps do not render HTML. Installing this plugin alone has no effect there. The [optional source patch](./native/paseo-0.21.4.patch) changes the built-in React Native rows for a custom build of [Paseo v0.21.4](https://github.com/getpaseo/paseo/tree/v0.21.4). It is separate from the plugin runtime. It opts the workspace list into multiline titles and metadata and keeps shared components single-line elsewhere.

From a clean Paseo v0.21.4 source checkout, point `PATCH` at the file in this repository.

```sh
PATCH=/path/to/paseo-plugins/multiline-sidebar/native/paseo-0.21.4.patch
git apply --check "$PATCH"
git apply "$PATCH"
```

Rebuild the client for the change to take effect. The patch contains modified excerpts from Paseo, copyright 2025-present Mohamed Boudra, under the [Apache License 2.0](./native/LICENSE).

## Verify after a Paseo update

1. In Default view, show a long branch, a machine name, several labels and a plugin badge. Narrow the sidebar. Check that each item fits, with its full text readable.
2. Right-click a label and check that Paseo's workspace menu opens. Cancel a rename and switch grouping. Toggle Branch in Show, reload and check the selection persists.
3. Disable Multiline Sidebar. Check that the same rows return to one-line text and that the sidebar preferences stay unchanged.
