import type { GitHubReviewFile } from "../shared/github-review";

const fileStatuses: Record<string, GitHubReviewFile["status"]> = {
  A: "added",
  D: "removed",
  M: "modified",
  R: "renamed",
  C: "copied",
  T: "type-changed",
};

export async function getChangedFiles(
  git: (args: string[]) => Promise<string>,
  base: string,
  head: string,
): Promise<GitHubReviewFile[]> {
  const diff = ["diff", "--find-renames", "--no-ext-diff", "--no-textconv", "-z"];
  const [names, stats] = await Promise.all([
    git([...diff, "--name-status", base, head, "--"]),
    git([...diff, "--numstat", base, head, "--"]),
  ]);
  const counts = readCounts(stats);
  const fields = names ? names.slice(0, -1).split("\0") : [];
  const files: GitHubReviewFile[] = [];
  for (let i = 0; i < fields.length;) {
    const status = fileStatuses[fields[i++][0]];
    let path = fields[i++];
    let previousPath: string | undefined;
    if (status === "renamed" || status === "copied") {
      previousPath = path;
      path = fields[i++];
    }
    const count = counts.get(path);
    if (!status || !count) throw new Error("Could not associate the changed path with its line counts");
    files.push({ status, path, previousPath, ...count });
  }
  return files;
}

function readCounts(output: string) {
  const fields = output ? output.slice(0, -1).split("\0") : [];
  const counts = new Map<string, Pick<GitHubReviewFile, "additions" | "deletions" | "binary">>();
  for (let i = 0; i < fields.length;) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i++]);
    if (!match) throw new Error("Could not read change counts");
    const [, additions, deletions, original] = match;
    // In rename and copy records, the old and new paths follow the empty path field.
    const path = original || fields[(i += 2) - 1];
    counts.set(path, {
      additions: additions === "-" ? 0 : Number(additions),
      deletions: deletions === "-" ? 0 : Number(deletions),
      binary: additions === "-" || deletions === "-",
    });
  }
  return counts;
}
