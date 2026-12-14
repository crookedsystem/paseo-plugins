import type { BlameGroup, BlameResult } from "../shared/blame";
import type { SourceLocation } from "../shared/source-text";
import { isGitObjectId, isRepositoryPath, reviewGit, type ReviewGit } from "./review-git";
import { withLocalSourceCapture } from "./source-text";

const UNAVAILABLE = "Git blame is unavailable at the selected revision.";

export async function readRevisionBlame(
  workspaceDirectory: string, revision: string, path: string,
): Promise<BlameResult> {
  if (!isGitObjectId(revision) || !isRepositoryPath(path)) return unavailable();
  try {
    const groups = await blame(reviewGit(workspaceDirectory), revision, path);
    return { kind: "blame", path, revision, groups };
  } catch {
    return unavailable();
  }
}

export async function readLocalBlame(
  workspaceId: string, fingerprint: string, location: Pick<SourceLocation, "path" | "side">,
): Promise<BlameResult> {
  try {
    const result = await withLocalSourceCapture(workspaceId, fingerprint, async ({ snapshot, git }) => {
      const file = snapshot.files.find(({ path }) => path === location.path);
      if (!file || file.binary) return unavailable();
      if (location.side === "old") {
        if (!file.beforeOid) return unavailable();
        const path = file.previousPath ?? file.path;
        const groups = await blame(git, snapshot.head, path);
        return { kind: "blame" as const, path, revision: snapshot.head, groups };
      }
      if (!file.afterOid) return unavailable();

      // A temporary child commit lets Git follow renames and attribute only changed lines to Current.
      const tree = (await git(["-c", "core.splitIndex=false", "write-tree"])).trim();
      const localCommit = (await git([
        "-c", "user.name=Paseo Lens", "-c", "user.email=lens@example.invalid",
        "commit-tree", tree, "-p", snapshot.head, "--no-gpg-sign", "-m", "Current worktree snapshot",
      ])).trim();
      const groups = await blame(git, localCommit, file.path, localCommit);
      return { kind: "blame" as const, path: file.path, revision: fingerprint, groups };
    });
    return result ?? unavailable("This worktree snapshot is no longer available. Refresh the review to inspect blame.");
  } catch {
    return unavailable();
  }
}

async function blame(git: ReviewGit, revision: string, path: string, localCommit?: string): Promise<BlameGroup[]> {
  const output = await git(["blame", "--porcelain", "--no-progress", "--ignore-revs-file", "", revision, "--", path]);
  if (output.includes("\0")) throw new Error("Git blame does not support this file.");
  const commits = new Map<string, { author: string; subject: string }>();
  const groups: BlameGroup[] = [];
  let active: { sha: string; line: number } | undefined;
  for (const row of output.split("\n")) {
    const header = /^(\w+) \d+ (\d+)(?: \d+)?$/.exec(row);
    if (header && isGitObjectId(header[1])) {
      active = { sha: header[1], line: Number(header[2]) };
      continue;
    }
    if (!active) continue;
    const details = commits.get(active.sha) ?? { author: "", subject: "" };
    if (row.startsWith("author ")) {
      details.author = row.slice("author ".length);
      commits.set(active.sha, details);
    } else if (row.startsWith("summary ")) {
      details.subject = row.slice("summary ".length);
      commits.set(active.sha, details);
    } else if (row.startsWith("\t")) {
      appendGroup(groups, active, details, localCommit);
      active = undefined;
    }
  }
  if (active || (output && groups.length === 0)) throw new Error("Git returned incomplete blame.");
  return groups;
}

function appendGroup(
  groups: BlameGroup[], line: { sha: string; line: number }, details: { author: string; subject: string },
  localCommit?: string,
): void {
  const sha = line.sha === localCommit ? null : line.sha;
  const previous = groups.at(-1);
  if (previous?.sha === sha && previous.endLine + 1 === line.line) {
    previous.endLine = line.line;
    return;
  }
  groups.push({
    startLine: line.line, endLine: line.line, sha,
    author: sha ? details.author : "Uncommitted",
    subject: sha ? details.subject : "Worktree changes",
  });
}

function unavailable(message = UNAVAILABLE): BlameResult {
  return { kind: "unavailable", message };
}
