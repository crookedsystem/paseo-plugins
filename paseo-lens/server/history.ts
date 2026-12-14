import type { CommitReview, HistoryCommit, HistoryPage } from "../shared/history";
import { readReviewDiff } from "./review-diff";
import { isGitObjectId, isRepositoryPath, reviewGit } from "./review-git";

const PAGE_SIZE = 40;
const LOG_OPTIONS = [
  "--encoding=UTF-8", "--no-notes", "--no-show-signature", "--no-decorate", "-z",
  "--format=tformat:%H%x00%an%x00%aI%x00%s%x00%B%x00%P",
];

export async function readReviewHistory(
  workspaceDirectory: string, revision: string, { path, offset = 0 }: { path?: string; offset?: number } = {},
): Promise<HistoryPage> {
  if (!isGitObjectId(revision) || (path !== undefined && !isRepositoryPath(path))) {
    throw new Error("Invalid review history position.");
  }
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid review history offset.");

  const git = reviewGit(workspaceDirectory);
  const log = await git([
    "--literal-pathspecs", "log", ...LOG_OPTIONS, `--max-count=${PAGE_SIZE + 1}`, `--skip=${offset}`,
    ...(path ? ["--follow"] : []),
    revision, "--", ...(path ? [path] : []),
  ]);
  const commits = parseHistory(log);
  const nextOffset = commits.length > PAGE_SIZE ? offset + PAGE_SIZE : null;
  return { commits: commits.slice(0, PAGE_SIZE), nextOffset };
}

export async function readCommitReview(
  workspaceDirectory: string, revision: string, sha: string,
): Promise<CommitReview> {
  if (!isGitObjectId(revision) || !isGitObjectId(sha)) throw new Error("Invalid review commit.");
  const git = reviewGit(workspaceDirectory);
  await git(["merge-base", "--is-ancestor", sha, revision]);
  const log = await git(["log", ...LOG_OPTIONS, "--max-count=1", sha, "--"]);
  const [commit] = parseHistory(log);
  if (!commit) throw new Error("The review commit is unavailable.");
  const files = commit.parent
    ? await readReviewDiff(git, "diff", [commit.parent, sha])
    : await readReviewDiff(git, "diff-tree", ["--root", "--no-commit-id", "-r", sha]);
  return { commit, files };
}

function parseHistory(output: string): HistoryCommit[] {
  if (!output) return [];
  const fields = output.split("\0");
  if (fields.pop() !== "" || fields.length % 6 !== 0) throw new Error("Git returned incomplete history.");
  const commits = [];
  for (let offset = 0; offset < fields.length; offset += 6) {
    const [sha, author, date, subject, message, parents] = fields.slice(offset, offset + 6);
    commits.push({
      sha, author, date, subject,
      message: message.replace(/\n$/, ""),
      parent: parents.split(" ", 1)[0] || null,
    });
  }
  return commits;
}
