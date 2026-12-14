import { execCommand } from "@getpaseo/plugin/server";
import { z } from "zod";
import { githubReviewState, type GitHubFeedback } from "../shared/github-feedback";
import { githubCommitSha, type GitHubReviewDetails } from "../shared/github-review";
import { GitHubApiError, readGitHubJson } from "./github-api";

const githubAuthor = z.object({ login: z.string() }).nullable();
const positiveLine = z.number().int().positive().nullish();
const inlineComment = z.object({
  id: z.number(),
  in_reply_to_id: z.number().optional(),
  path: z.string(),
  body: z.string(),
  user: githubAuthor,
  html_url: z.string(),
  created_at: z.string(),
  commit_id: githubCommitSha.nullish(),
  line: positiveLine,
  start_line: positiveLine,
  side: z.enum(["LEFT", "RIGHT"]).nullish(),
  start_side: z.enum(["LEFT", "RIGHT"]).nullish(),
  subject_type: z.enum(["line", "file"]).optional(),
});
const reviewEvent = z.object({
  id: z.number(),
  body: z.string().nullish(),
  user: githubAuthor,
  submitted_at: z.string().nullish(),
  state: githubReviewState,
  html_url: z.string(),
  commit_id: githubCommitSha.nullish(),
});
const pullRequestRefs = z.object({
  base: z.object({ sha: githubCommitSha }),
  head: z.object({ sha: githubCommitSha }),
});

type InlineComment = z.infer<typeof inlineComment>;

export async function readGitHubThreads(
  review: GitHubReviewDetails,
  run = execCommand,
): Promise<GitHubFeedback> {
  const endpoint = `repos/${review.repository}/pulls/${review.number}`;
  const paged = (path: string) => readGitHubJson(review.worktree, [
    "--paginate", "--slurp", `${endpoint}/${path}?per_page=100`,
  ], run);
  const [comments, reviews, refs] = await Promise.all([
    paged("comments"),
    paged("reviews"),
    readGitHubJson(review.worktree, [endpoint], run),
  ]);
  const commentsResult = z.array(z.array(inlineComment)).safeParse(comments);
  const reviewsResult = z.array(z.array(reviewEvent)).safeParse(reviews);
  const refsResult = pullRequestRefs.safeParse(refs);
  if (!commentsResult.success || !reviewsResult.success || !refsResult.success) {
    throw new GitHubApiError("GitHub returned incomplete review feedback. Try again.");
  }
  const { base, head } = refsResult.data;
  const revisionMatches = base.sha === review.baseSha && head.sha === review.headSha;
  return {
    threads: groupThreads(commentsResult.data.flat(), review, revisionMatches),
    reviews: reviewsResult.data.flat()
      .filter((item) => item.state !== "PENDING" && item.submitted_at != null)
      .map((item) => ({
        id: String(item.id),
        body: visibleMarkdown(item.body ?? ""),
        author: item.user?.login ?? null,
        submittedAt: item.submitted_at!,
        state: item.state,
        revision: item.commit_id ?? null,
        url: item.html_url,
      })),
  };
}

function groupThreads(
  comments: InlineComment[],
  review: GitHubReviewDetails,
  revisionMatches: boolean,
): GitHubFeedback["threads"] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const groups = new Map<number, InlineComment[]>();
  for (const comment of comments) {
    const id = comment.in_reply_to_id ?? comment.id;
    const group = groups.get(id) ?? [];
    group.push(comment);
    groups.set(id, group);
  }
  return [...groups].map(([id, group]) => {
    const root = byId.get(id);
    const anchor = root && revisionMatches ? resolveAnchor(root, review) : null;
    return {
      id: String(id),
      path: root?.path ?? group[0].path,
      anchor,
      outdated: !anchor && root?.subject_type !== "file",
      comments: group.sort((a, b) => a.id - b.id).map((comment) => ({
        id: String(comment.id),
        body: visibleMarkdown(comment.body),
        author: comment.user?.login ?? null,
        createdAt: comment.created_at,
        url: comment.html_url,
      })),
    };
  });
}

function resolveAnchor(
  comment: InlineComment,
  review: GitHubReviewDetails,
): GitHubFeedback["threads"][number]["anchor"] {
  if (comment.subject_type === "file" || !comment.line || !comment.side || comment.commit_id !== review.headSha) return null;
  if (comment.start_side && comment.start_side !== comment.side) return null;
  if (comment.start_line && comment.start_line > comment.line) return null;
  const file = review.files.find((entry) => entry.path === comment.path);
  if (!file || file.binary) return null;
  const old = comment.side === "LEFT";
  return {
    path: old ? file.previousPath ?? file.path : file.path,
    revision: old ? review.comparisonBaseSha : review.headSha,
    side: old ? "old" : "new",
    startLine: comment.start_line ?? comment.line,
    endLine: comment.line,
  };
}

function visibleMarkdown(source: string): string {
  return source.replace(/<!--[^]*?-->/g, "").trim();
}
