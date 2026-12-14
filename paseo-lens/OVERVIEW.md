# Paseo Lens

Start a read-only review from a Git workspace in Paseo 0.21.1 or later. Open the Command Center and choose **Review workspace changes** to see the workspace and its current Git commit, or **Review GitHub PR** to enter a full pull request URL and see its title. On Android, open the sidebar and tap Search to reach the same commands.

The host needs Git and a checkout with a commit. For PRs, sign in to GitHub CLI on the host with access to the repository. The host sends the requested PR lookup to GitHub. The plugin does not change branches or files.

This first version checks the review target. It does not display diffs or submit reviews.
