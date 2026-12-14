# Paseo Lens

Start a read-only review from a Git workspace in Paseo 0.21.1 or later. Open the Command Center and choose **Review workspace changes** to see the workspace and its current Git commit, or **Review GitHub PR** to enter a full pull request URL and see its title. On Android, open the sidebar and tap Search to reach the same commands.

The host needs Git and a checkout with a commit. For PRs, sign in to GitHub CLI on the host with access to the repository. The host sends the requested PR lookup to GitHub. The plugin does not change branches or files.

## Language server

Paseo Lens can index the exact pinned Git source with a TypeScript language server
installed on the workspace host. Set `PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER` to
the absolute executable path in the daemon environment. Optionally set
`PASEO_LENS_TSSERVER` to the absolute path to the host's `tsserver.js` if it
is not installed alongside the language server. Review snapshots use private
temporary roots and never run workspace checkout filters. The app reports
missing servers, stale revisions, indexing, and unsupported features.

Related tests and Test subject use TypeScript's compiler to resolve symbols in
explicit `node:test`, Vitest and `@jest/globals` imports. Results depend on
the supported callback forms and imports present in the pinned files.
