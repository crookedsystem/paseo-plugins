import { z } from "zod";

const repositorySegment = "(?!\\.{1,2}(?:/|$))[a-z\\d_.-]+";
export const githubRepositoryPattern = new RegExp(`^[a-z\\d-]+/${repositorySegment}$`, "i");
export const githubPullRequestPattern = new RegExp(
  `^https://github\\.com/([a-z\\d-]+/${repositorySegment})/pull/([1-9]\\d*)/?$`,
  "i",
);
export const githubReviewTarget = z.string().trim().refine((value) => {
  const number = githubPullRequestPattern.exec(value)?.[2] ?? value;
  return /^[1-9]\d*$/.test(number) && Number.isSafeInteger(Number(number));
});

export const githubCommitSha = z.string().regex(/^[a-f\d]{40}$/i);
export const githubReviewFile = z.object({
  path: z.string().min(1),
  previousPath: z.string().min(1).optional(),
  status: z.enum(["added", "removed", "modified", "renamed", "copied", "type-changed"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
});

export const githubReviewDetails = z.object({
  number: z.number().int().positive(),
  repository: z.string().regex(githubRepositoryPattern),
  url: z.string().regex(githubPullRequestPattern),
  title: z.string().min(1),
  author: z.string().nullable(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  draft: z.boolean(),
  baseRef: z.string().min(1),
  baseSha: githubCommitSha,
  comparisonBaseSha: githubCommitSha,
  headSha: githubCommitSha,
  worktree: z.string().min(1),
  files: z.array(githubReviewFile),
  changedHead: githubCommitSha.optional(),
  changedBase: githubCommitSha.optional(),
});

export type GitHubReviewFile = z.infer<typeof githubReviewFile>;
export type GitHubReviewDetails = z.infer<typeof githubReviewDetails>;
