# Paseo PR Review design reference

Open `paseo-pr-review.html` in a current desktop or mobile browser. The file contains the full interactive preview, including its styles, fonts, icons, fixtures, and local navigation data. It can run offline. The original editable HTML, CSS, JavaScript, font files, and licenses live in `source/`. To run the modular version, enter `source/`, run `python3 -m http.server 8000`, and open the local URL on port 8000.

This is a reference for layout, wording, and behavior. The sample repository and PRs are fixtures. GitHub submission and Viewed state are simulated in this design reference. The plugin implementation will connect real Git, GitHub, and language-server providers as described in the issue stack. The History Current row in the sample returns to the active PR diff. For the production local review path, Current means the active worktree changes.

## Screen map

| Screen | Reference |
| --- | --- |
| Compact header, change list, unified diff, Threads | [Desktop unified](screenshots/desktop-unified.png) |
| Wrapped split diff with aligned sides | [Desktop split](screenshots/desktop-split.png) |
| Source navigation and References inspector | [Desktop source and references](screenshots/desktop-source-references.png) |
| Line attribution | [Desktop Blame](screenshots/desktop-blame.png) |
| Current and commit selection | [Desktop History](screenshots/desktop-history.png) |
| Review preferences | [Desktop settings](screenshots/desktop-settings.png) |
| Explicit PR publication and review decisions | [Desktop publish](screenshots/desktop-publish.png) |
| Responsive Files, Code, and Review navigation | [Mobile diff](screenshots/mobile-diff.png) |
| Range selection before the composer opens | [Mobile range selection](screenshots/mobile-range-selection.png) |
| Range composer with editable Start line and End line | [Mobile range comment](screenshots/mobile-range-comment.png) |

## Parity checks

- Compare the implementation to the reference at 1440 × 900 and at 375 × 812. Check 320 px for fit. Preserve typography, spacing, colors, selection states, focus, and the order and grouping of actions. Canonical tokens and breakpoints are in `source/styles.css`.
- Independently collapse both side panels. On mobile, reopen via Files or Review. One symbol tap opens References, and long press exposes symbol actions.
- Hold the right-side plus and drag. While dragging, the inclusive same-side range is highlighted. Click or tap selects one line. The composer opens on Add comment and shows the chosen line range.
- The file-level Viewed preference lives in settings. Publish to PR opens the review composer. Local comments stay as drafts until explicitly included in a PR publication.

Desktop and mobile references were rendered from the standalone file using Chromium. These references are visual baselines rather than native-device verification.

Check the frozen HTML and modular source with `sha256sum -c SHA256SUMS`.
