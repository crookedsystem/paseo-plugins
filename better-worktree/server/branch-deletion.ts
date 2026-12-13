import { execCommand } from "@getpaseo/plugin/server";

const MAX_LISTED_UNPUSHED_COMMITS = 30;

export type BranchDeletionDecision =
  | { kind: "deleted"; branch: string }
  | { kind: "kept"; reason: string }
  | { kind: "needs-confirmation"; branch: string; unpushedCommits: string[]; unpushedCommitCount: number };

interface BranchDeletionTarget {
  mainCheckout: string;
  savedBranch: string | null;
  checkedOutBranch: string | null;
}

// Deletes the archived worktree's branch only when it is the branch Paseo recorded for the workspace and
// git had it checked out. A branch with commits that no remote and no other local branch has is not
// deleted here; the caller asks the user first.
export async function decideBranchDeletion(
  { mainCheckout, savedBranch, checkedOutBranch }: BranchDeletionTarget,
  signal: AbortSignal,
): Promise<BranchDeletionDecision> {
  if (!checkedOutBranch) {
    return { kind: "kept", reason: "the worktree was not on a branch when it was archived" };
  }
  if (checkedOutBranch !== savedBranch) {
    return {
      kind: "kept",
      reason: `git had ${checkedOutBranch} checked out but Paseo recorded ${savedBranch ?? "no branch"}`,
    };
  }
  const branch = checkedOutBranch;
  if (!(await isLocalBranch(mainCheckout, branch, signal))) {
    return { kind: "kept", reason: `branch ${branch} no longer exists` };
  }
  if (await isCheckedOutInAnyWorktree(mainCheckout, branch, signal)) {
    return { kind: "kept", reason: `branch ${branch} is checked out in another worktree` };
  }
  const unpushedCommitCount = await countUnpushedCommits(mainCheckout, branch, signal);
  if (unpushedCommitCount > 0) {
    const unpushedCommits = await listUnpushedCommits(mainCheckout, branch, signal);
    return { kind: "needs-confirmation", branch, unpushedCommits, unpushedCommitCount };
  }
  await deleteBranch(mainCheckout, branch, signal);
  return { kind: "deleted", branch };
}

// -D because git's own -d check compares with the upstream or HEAD, which refuses branches that are
// already on the remote; the callers decide what is safe to delete.
export async function deleteBranch(mainCheckout: string, branch: string, signal: AbortSignal) {
  await execCommand("git", ["branch", "-D", branch], { cwd: mainCheckout, signal });
}

export async function isLocalBranch(mainCheckout: string, branch: string, signal: AbortSignal) {
  return execCommand("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
    cwd: mainCheckout,
    signal,
  }).then(
    () => true,
    () => false,
  );
}

async function isCheckedOutInAnyWorktree(mainCheckout: string, branch: string, signal: AbortSignal) {
  const { stdout } = await execCommand("git", ["worktree", "list", "--porcelain"], { cwd: mainCheckout, signal });
  return stdout.split("\n").some((line) => line.trim() === `branch refs/heads/${branch}`);
}

// Commits reachable from the branch but from no remote-tracking branch and no other local branch, that
// is, the commits deleting the branch would leave unreferenced.
function unpushedCommitRange(branch: string) {
  return [branch, "--not", "--remotes", `--exclude=${branch}`, "--branches"];
}

async function countUnpushedCommits(mainCheckout: string, branch: string, signal: AbortSignal) {
  const { stdout } = await execCommand("git", ["rev-list", "--count", ...unpushedCommitRange(branch)], {
    cwd: mainCheckout,
    signal,
  });
  return Number.parseInt(stdout.trim(), 10);
}

async function listUnpushedCommits(mainCheckout: string, branch: string, signal: AbortSignal) {
  const { stdout } = await execCommand(
    "git",
    ["log", `--max-count=${MAX_LISTED_UNPUSHED_COMMITS}`, "--format=%h %s", ...unpushedCommitRange(branch)],
    { cwd: mainCheckout, signal },
  );
  return stdout.split("\n").filter((line) => line.length > 0);
}
