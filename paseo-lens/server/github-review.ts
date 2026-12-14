import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  githubCommitSha,
  githubPullRequestPattern,
  githubRepositoryPattern,
  githubReviewTarget,
  type GitHubReviewDetails,
  type GitHubReviewFile,
} from "../shared/github-review";
import { getChangedFiles } from "./github-review-files";

const apiPullRequest = z.object({
  number: z.number().int().positive(),
  title: z.string().min(1),
  user: z.object({ login: z.string() }).nullable(),
  state: z.enum(["open", "closed"]),
  merged: z.boolean(),
  draft: z.boolean(),
  base: z.object({
    ref: z.string().min(1),
    sha: githubCommitSha,
    repo: z.object({ full_name: z.string().regex(githubRepositoryPattern) }),
  }),
  head: z.object({ sha: githubCommitSha }),
});

type PullRequest = z.infer<typeof apiPullRequest>;
const snapshots = new Map<string, Promise<GitHubReviewDetails>>();
const pinnedWorktrees = new Map<string, { pending: Promise<GitHubReviewDetails>; worktree: string }>();
const reviewedTargets = new Map<string, string>();
const ownedSnapshots = new Map<string, {
  directory: string;
  key: string;
  details: GitHubReviewDetails;
  run: typeof execCommand;
  usedAt: number;
  removing?: boolean;
}>();
const MAX_REVIEW_WORKTREES = 32;
const IDLE_REVIEW_WORKTREE_MS = 60 * 60 * 1000;
let creatingWorktrees = 0;

export class GitHubReviewError extends Error {}

export async function disposeGitHubReviews(): Promise<void> {
  await Promise.allSettled([...snapshots.values()]);
  await Promise.allSettled([...ownedSnapshots.keys()].map((worktree) => removeCleanWorktree(worktree)));
  snapshots.clear();
  pinnedWorktrees.clear();
  reviewedTargets.clear();
}

export async function resolvePinnedGitHubReview(
  workspaceDirectory: string,
  target: string,
  headSha: string,
  comparisonBaseSha: string,
  run = execCommand,
): Promise<GitHubReviewDetails | undefined> {
  const key = reviewedTargets.get(targetKey(workspaceDirectory, target));
  if (!key) return;
  const owned = [...ownedSnapshots.values()].find(({ key: owner, details, removing }) =>
    !removing && owner === key && details.headSha === headSha && details.comparisonBaseSha === comparisonBaseSha);
  if (!owned || !(await hasPinnedCheckout(owned.details, run)) || owned.removing) return;
  owned.usedAt = Date.now();
  return owned.details;
}

export async function readGitHubReview(
  workspaceDirectory: string,
  target: string,
  refresh = false,
  run = execCommand,
): Promise<GitHubReviewDetails> {
  const input = githubReviewTarget.safeParse(target);
  if (!input.success) throw new GitHubReviewError("Enter a GitHub pull request URL or number.");
  const match = githubPullRequestPattern.exec(input.data);
  const repository = match?.[1] ?? await resolveWorkspaceRepository(workspaceDirectory, run);
  const number = Number(match?.[2] ?? input.data);
  const pullRequest = await fetchPullRequest(repository, number, workspaceDirectory, run);
  const key = JSON.stringify([workspaceDirectory, pullRequest.base.repo.full_name.toLowerCase(), number]);
  const alias = targetKey(workspaceDirectory, input.data);
  const canonicalAlias = targetKey(workspaceDirectory, `https://github.com/${pullRequest.base.repo.full_name}/pull/${number}`);
  const existing = snapshots.get(key);

  if (existing) {
    const pinned = await existing;
    const changedHead = pinned.headSha !== pullRequest.head.sha ? pullRequest.head.sha : undefined;
    const changedBase = pinned.baseSha !== pullRequest.base.sha ? pullRequest.base.sha : undefined;
    const owned = ownedSnapshots.get(pinned.worktree);
    const available = await hasPinnedCheckout(pinned, run) && !owned?.removing;
    if (available && (!refresh || (!changedHead && !changedBase))) {
      if (owned) owned.usedAt = Date.now();
      reviewedTargets.set(alias, key);
      reviewedTargets.set(canonicalAlias, key);
      return { ...pinned, ...reviewStatus(pullRequest), changedHead, changedBase };
    }
    if (!available && !refresh && (changedHead || changedBase)) {
      throw new GitHubReviewError("The pinned review worktree is unavailable and the pull request has changed. Refresh the revision to continue.");
    }
    if (!available) await removeCleanWorktree(pinned.worktree).catch(() => {});
    if (snapshots.get(key) !== existing) {
      return readGitHubReview(workspaceDirectory, target, refresh, run);
    }
  }

  const pending = createReviewWorktree(key, pullRequest, run);
  snapshots.set(key, pending);
  try {
    const result = await pending;
    if (snapshots.get(key) === pending) pinnedWorktrees.set(key, { pending, worktree: result.worktree });
    reviewedTargets.set(alias, key);
    reviewedTargets.set(canonicalAlias, key);
    return result;
  } catch (error) {
    if (snapshots.get(key) === pending) {
      if (existing) snapshots.set(key, existing);
      else snapshots.delete(key);
    }
    throw error;
  }
}

function targetKey(directory: string, target: string): string {
  return JSON.stringify([directory, target.trim().replace(/\/$/, "").toLowerCase()]);
}

async function hasPinnedCheckout(
  review: Pick<GitHubReviewDetails, "worktree" | "headSha">,
  run: typeof execCommand,
): Promise<boolean> {
  try {
    const { stdout } = await run("git", ["rev-parse", "HEAD"], {
      cwd: review.worktree,
      timeout: 5000,
      env: isolatedGitEnvironment(),
    });
    return stdout.trim() === review.headSha;
  } catch {
    return false;
  }
}

async function removeCleanWorktree(worktree: string, idleAt?: number): Promise<void> {
  const owned = ownedSnapshots.get(worktree);
  if (!owned || owned.removing) return;
  let exists = true;
  try {
    await access(worktree);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") return;
    exists = false;
  }
  if (exists) {
    const { stdout } = await owned.run("git", ["-c", "core.fsmonitor=false", "status", "--porcelain"], {
      cwd: worktree,
      timeout: 5000,
      env: isolatedGitEnvironment(),
    });
    if (stdout || !(await hasPinnedCheckout(owned.details, owned.run))) return;
  }
  if (owned.removing || (idleAt !== undefined && owned.usedAt > idleAt)) return;
  owned.removing = true;
  const pinned = pinnedWorktrees.get(owned.key);
  if (pinned?.worktree === worktree) {
    if (snapshots.get(owned.key) === pinned.pending) snapshots.delete(owned.key);
    pinnedWorktrees.delete(owned.key);
  }
  try {
    await rm(owned.directory, { recursive: true, force: true });
    ownedSnapshots.delete(worktree);
    if (![...ownedSnapshots.values()].some((entry) => entry.key === owned.key)) {
      for (const [alias, key] of reviewedTargets) {
        if (key === owned.key) reviewedTargets.delete(alias);
      }
    }
  } finally {
    owned.removing = false;
  }
}

async function reserveWorktreeSlot(): Promise<void> {
  const now = Date.now();
  const idle = [...ownedSnapshots].filter(([, owned]) => now - owned.usedAt >= IDLE_REVIEW_WORKTREE_MS);
  await Promise.allSettled(idle.map(([worktree]) => removeCleanWorktree(worktree, now - IDLE_REVIEW_WORKTREE_MS)));
  if (ownedSnapshots.size + creatingWorktrees >= MAX_REVIEW_WORKTREES) {
    throw new GitHubReviewError("The workspace host has reached its review worktree limit. Try again after another review becomes idle.");
  }
  creatingWorktrees++;
}

async function resolveWorkspaceRepository(workspaceDirectory: string, run: typeof execCommand): Promise<string> {
  const { stdout } = await run("git", ["remote", "-v"], { cwd: workspaceDirectory, timeout: 5000 })
    .catch(() => { throw new GitHubReviewError("Cannot read the Git workspace's remotes."); });
  const repositories = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const fetchUrl = /^[^\t]+\t(.+) \(fetch\)\r?$/.exec(line)?.[1];
    if (!fetchUrl) continue;
    const repository = parseGitHubRemote(fetchUrl);
    if (repository) repositories.set(repository.toLowerCase(), repository);
  }
  if (repositories.size !== 1) {
    throw new GitHubReviewError("Enter a full GitHub PR URL. This workspace does not have exactly one GitHub repository.");
  }
  return [...repositories.values()][0];
}

function parseGitHubRemote(remote: string): string | undefined {
  const scpPath = /^git@github\.com:(.+)$/i.exec(remote)?.[1];
  let path = scpPath;
  if (!path) {
    try {
      const url = new URL(remote);
      const github = url.hostname === "github.com" || (url.hostname === "ssh.github.com" && url.protocol === "ssh:");
      if (!github || !["https:", "ssh:", "git:"].includes(url.protocol) || url.search || url.hash) return;
      path = url.pathname;
    } catch {
      return;
    }
  }
  const repository = path.replace(/^\//, "").replace(/\/$/, "").replace(/\.git$/i, "");
  return githubRepositoryPattern.test(repository) ? repository : undefined;
}

function commandEnvironment(): NodeJS.ProcessEnv {
  return { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1" };
}

function isolatedGitEnvironment(): NodeJS.ProcessEnv {
  const env = commandEnvironment();
  for (const name of [
    "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_QUARANTINE_PATH", "GIT_SHALLOW_FILE",
  ]) {
    delete env[name];
  }
  return env;
}

async function fetchPullRequest(
  repository: string,
  number: number,
  cwd: string,
  run: typeof execCommand,
): Promise<PullRequest> {
  let stdout: string;
  try {
    ({ stdout } = await run("gh", ["api", "--hostname", "github.com", `repos/${repository}/pulls/${number}`], {
      cwd,
      timeout: 15000,
      env: commandEnvironment(),
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/HTTP 401|gh auth login|ENOENT/i.test(message)) {
      throw new GitHubReviewError("GitHub CLI authentication is unavailable on the workspace host. Install GitHub CLI and sign in on the host.");
    }
    throw new GitHubReviewError("Cannot access this pull request. Check the URL and the host GitHub account's repository permissions.");
  }
  try {
    const pullRequest = apiPullRequest.parse(JSON.parse(stdout));
    if (pullRequest.number !== number) throw new Error("Mismatched pull request number");
    return pullRequest;
  } catch {
    throw new GitHubReviewError("GitHub returned incomplete details for this pull request.");
  }
}

function reviewStatus(pullRequest: PullRequest) {
  const state = pullRequest.merged ? "MERGED" : pullRequest.state === "open" ? "OPEN" : "CLOSED";
  return { state, draft: pullRequest.draft, title: pullRequest.title, author: pullRequest.user?.login ?? null } as const;
}

async function createReviewWorktree(key: string, pullRequest: PullRequest, run: typeof execCommand): Promise<GitHubReviewDetails> {
  await reserveWorktreeSlot();
  try {
    return await checkoutPullRequest(key, pullRequest, run);
  } finally {
    creatingWorktrees--;
  }
}

async function checkoutPullRequest(key: string, pullRequest: PullRequest, run: typeof execCommand): Promise<GitHubReviewDetails> {
  const directory = await mkdtemp(join(tmpdir(), "paseo-lens-pr-"))
    .catch(() => { throw new GitHubReviewError("Cannot create a review worktree on the workspace host."); });
  const gitDirectory = join(directory, "repository.git");
  const worktree = join(directory, "worktree");
  const repository = pullRequest.base.repo.full_name;
  const baseSha = pullRequest.base.sha;
  const headSha = pullRequest.head.sha;
  const git = async (args: string[], timeout = 15000) => {
    const hooks = join(directory, "disabled-hooks");
    const { stdout } = await run("git", ["--git-dir", gitDirectory, "-c", `core.hooksPath=${hooks}`, ...args], {
      cwd: directory,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      env: isolatedGitEnvironment(),
    });
    return stdout;
  };

  try {
    await git(["init", "--bare", "--object-format=sha1", "--template="]);
    await git([
      "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
      "fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head",
      `https://github.com/${repository}.git`, `${baseSha}:refs/heads/base`,
      `refs/pull/${pullRequest.number}/head:refs/heads/pull-request`,
    ], 90000);
    const fetchedHead = (await git(["rev-parse", "refs/heads/pull-request"])).trim();
    if (fetchedHead !== headSha) {
      throw new GitHubReviewError("The pull request head changed while opening the review. Try again to load its current revision.");
    }
    const comparisonBaseSha = githubCommitSha.parse((await git(["merge-base", baseSha, headSha])).trim());
    const files: GitHubReviewFile[] = await getChangedFiles(git, comparisonBaseSha, headSha);
    await git(["worktree", "add", "--detach", "--", worktree, headSha], 60000);
    const details = {
      number: pullRequest.number,
      repository,
      url: `https://github.com/${repository}/pull/${pullRequest.number}`,
      ...reviewStatus(pullRequest),
      baseRef: pullRequest.base.ref,
      baseSha,
      comparisonBaseSha,
      headSha,
      worktree,
      files,
    };
    ownedSnapshots.set(worktree, { directory, key, details, run, usedAt: Date.now() });
    return details;
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    if (error instanceof GitHubReviewError) throw error;
    throw new GitHubReviewError("Cannot prepare the isolated review worktree. Check Git and GitHub access on the workspace host.");
  }
}
