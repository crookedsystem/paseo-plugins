# Paseo Lens review entry points on Paseo 0.21.1

Tested on December 14, 2026 with the released Linux desktop app, the daemon's bundled web app and the released Android APK. The CLI, daemon and installed `@getpaseo/plugin` SDK were all **0.21.1**. All three clients used the same loopback-only test daemon with a separate Paseo home.

The [original smoke run](https://github.com/crookedsystem/paseo-plugins/pull/43#issuecomment-7693290378) used the pre-release name PR Review. The integration, commands and RPC contract are the same.

## What the test proves

The two [Command Center items](https://paseo.sh/docs/plugins/reference.md#command-center-items) use workspace context. Each calls `openScreen` for a registered `addScreen` with the workspace ID and review mode. The screen observes its own host through `useHosts` and uses `useRpc` with a shared `defineRpc` contract. The `server.handle` callback calls `paseo.workspaces.ref(id).refresh()` and takes the checkout directory from that descriptor. It never accepts a path from the screen.

The host runs Git and, for an explicit GitHub request, GitHub CLI. The adapter returns the workspace name and a short commit ID or a PR title. Only a fixed message crosses the RPC boundary on command failure. No credentials, raw command errors or repository contents are needed by the screen. Future language servers belong on the workspace host.

No upstream change is needed for these entry points or this request and response. This check does not establish support for diff rendering, large file transfer, isolated PR worktrees or language servers.

## Reproduce

1. Install the plugin on a test daemon with plugins enabled. Allow it in each client. Open a Git workspace with a commit and run `git rev-parse --short HEAD` there for comparison.
2. Open the Command Center with Ctrl+K on Linux or sidebar Search on Android. Search for `Review` and choose **Review workspace changes**. Compare the workspace name and HEAD with the host. Select **Refresh** to repeat the lookup.
3. Return to the workspace and choose **Review GitHub PR**. Enter a full URL such as `https://github.com/crookedsystem/paseo-plugins/pull/11` and select **Open PR**. Compare the result with `gh pr view <url> --json title --jq .title` on the host.
4. Check that the original branch, HEAD and working tree are unchanged.

| Client | Local review | GitHub review |
| --- | --- | --- |
| Linux x64 desktop, Electron | Passed. Sample and the host's short HEAD matched. | Passed. Retry returned the title of PR #11 after host authentication. |
| Self-hosted web, Chromium | Passed. The screen received the selected workspace ID. | Passed. A non-GitHub URL disabled submission and PR #11 returned its title. |
| Android 15, API 35 x86_64 emulator, native app via ADB reverse | Passed. Sidebar Search opened the screen and showed the same HEAD. | Passed. Touch input and Open PR returned the same title. |

On web, removing the ID from the screen URL showed the start instructions. An unknown ID showed a Git workspace warning. Closing the browser's daemon socket while offline hid the result and showed a disconnected state. Reconnecting restored the result. Desktop and web both showed a retryable error without GitHub access. The fixture stayed on `smoke-review` at `d371afc` with a clean working tree.

The Android test used an emulator. iOS, physical mobile devices, macOS and Windows were not tested.
