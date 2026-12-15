# Paseo Lens

Start a code review from a Git workspace in Paseo 0.21.1 or later. Choose **Review workspace changes** to compare a captured worktree with HEAD. Choose **Review GitHub PR** to open an isolated comparison by URL or, when the checkout identifies one GitHub repository, by PR number. On Android, open the sidebar and tap Search to reach the same commands.

On desktop, press **Cmd+Option+R** on macOS or **Ctrl+Alt+R** on Linux and Windows to open **Review workspace changes**. Change the binding in **Settings → Shortcuts**.

The host needs Git and a checkout with a commit. For PRs, sign in to GitHub CLI on the host with access to the repository. The review keeps the active branch, Git index and working files intact. **Publish to PR** submits selected drafts and the chosen review decision. **Share with GitHub** syncs file checkmarks for the authenticated account. Local drafts and Browser only checkmarks stay on the device.

## Language server

Unified and Split highlight TypeScript and TSX using the pinned source, even
when the workspace host has no language server.

Paseo Lens can index the exact pinned Git source with a TypeScript language server
installed on the workspace host. Set `PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER` to
the absolute executable path in the daemon environment. Optionally set
`PASEO_LENS_TSSERVER` to the absolute path to the host's `tsserver.js` if it
is not installed alongside the language server. Review snapshots use private
temporary roots and never run workspace checkout filters. The app reports
missing servers, stale revisions, indexing, and unsupported features.
When an older revision is unavailable, choose **Current** in **History** and
refresh to capture the latest changes before looking up references.

Related tests and Test subject use TypeScript's compiler to resolve symbols in
explicit `node:test`, Vitest and `@jest/globals` imports. Results depend on
the supported callback forms and imports present in the pinned files.

Value flow reports direct TypeScript assignments, argument-to-parameter links
and return-value links that the compiler can resolve in the pinned project.
These links are distinct from the caller and callee hierarchy. Dynamic
dispatch, external runtime values and indirect flows may have no result.
