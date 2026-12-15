import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { z } from "zod";
import { githubReviewState } from "../shared/github-feedback";
import {
  githubPublishRequest,
  type GitHubPublishAccess,
  type GitHubPublishInput,
  type GitHubPublishReceipt,
} from "../shared/github-publish";
import { githubCommitSha, type GitHubReviewDetails } from "../shared/github-review";
import { describeGitHubError, GitHubApiError, githubApiOptions, readGitHubJson } from "./github-api";
import { bindGitHubCredentials } from "./github-credentials";
import { reviewCommentPayload } from "./github-publish-anchors";

const remotePullRequest = z.object({
  state: z.enum(["open", "closed"]),
  draft: z.boolean(),
  user: z.object({ login: z.string() }).nullable(),
  base: z.object({ sha: githubCommitSha }),
  head: z.object({ sha: githubCommitSha }),
});
const remoteReview = z.object({
  id: z.number(),
  html_url: z.string(),
  user: z.object({ login: z.string() }).nullable(),
  state: githubReviewState,
  body: z.string().nullish(),
  submitted_at: z.string().nullish(),
});
const viewer = z.object({ login: z.string().min(1) });
const safeRejections = new Set([400, 401, 403, 404, 422]);

type RemoteReview = z.infer<typeof remoteReview>;

export async function readGitHubPublishAccess(
  review: GitHubReviewDetails,
  run = execCommand,
): Promise<GitHubPublishAccess> {
  const [account, pullRequest] = await Promise.all([
    readGitHubJson(review.worktree, ["user"], run),
    readGitHubJson(review.worktree, [pullRequestEndpoint(review)], run),
  ]);
  const author = viewer.safeParse(account);
  const remote = remotePullRequest.safeParse(pullRequest);
  if (!author.success || !remote.success) throw new GitHubApiError("GitHub returned incomplete publishing permissions.");

  const isAuthor = sameAccount(remote.data.user?.login, author.data.login);
  const current = remote.data.head.sha === review.headSha && remote.data.base.sha === review.baseSha;
  const canComment = remote.data.state === "open" && current;
  let message: string | undefined;
  if (!current) message = "The pull request revision changed. Refresh the review before publishing.";
  else if (!canComment) message = "This pull request is closed.";
  else if (isAuthor) message = "GitHub does not allow reviewers to approve or request changes on their own pull requests.";
  else if (remote.data.draft) message = "Only comments are available while this pull request is a draft.";
  const canDecide = canComment && !isAuthor && !remote.data.draft;
  return {
    author: author.data.login,
    url: review.url,
    canComment,
    canApprove: canDecide,
    canRequestChanges: canDecide,
    message,
  };
}

export async function publishGitHubReview(
  review: GitHubReviewDetails,
  request: GitHubPublishInput,
  run = execCommand,
  journal = join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "paseo-lens", "review-publications"),
): Promise<GitHubPublishReceipt> {
  const input = githubPublishRequest.safeParse(request);
  if (!input.success) throw new GitHubApiError(input.error.issues[0].message);
  run = await bindGitHubCredentials(review.worktree, run);
  const data = input.data;
  const endpoint = `${pullRequestEndpoint(review)}/reviews`;
  const digest = hash(JSON.stringify(data));
  const markerPrefix = `<!-- paseo-lens-review:${data.requestId}:`;
  const marker = `${markerPrefix}${digest} -->`;
  const access = await readGitHubPublishAccess(review, run);
  if (!sameAccount(access.author, data.account)) {
    throw new GitHubApiError("The GitHub account on the host changed. Review the destination and account before publishing.");
  }

  const priorReview = await findPublishedReview(review, endpoint, access.author, markerPrefix, marker, run);
  if (priorReview) return receipt(priorReview, data);
  assertPublishable(review, data, access);
  const comments = await reviewCommentPayload(review, data.comments, run);

  const record = join(journal, hash(JSON.stringify([
    review.repository.toLowerCase(), review.number, access.author.toLowerCase(), data.requestId,
  ])));
  try {
    await mkdir(journal, { recursive: true, mode: 0o700 });
    await writeFile(record, digest, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") {
      throw new GitHubApiError("Cannot record the submission on the workspace host. Nothing was sent to GitHub.");
    }
    const previousDigest = await readFile(record, "utf8").catch(() => "");
    if (previousDigest && previousDigest !== digest) {
      throw new GitHubApiError("This submission ID belongs to different review content.");
    }
    const published = await findPublishedReview(review, endpoint, access.author, markerPrefix, marker, run);
    if (published) return receipt(published, data);
    throw new GitHubApiError("The previous attempt is unconfirmed. Check GitHub Reviews, then retry this same submission to check again.");
  }

  try {
    const currentAccess = await readGitHubPublishAccess(review, run);
    if (!sameAccount(currentAccess.author, access.author)) {
      throw new GitHubApiError("The GitHub account on the host changed. Nothing was sent to GitHub.");
    }
    assertPublishable(review, data, currentAccess);
  } catch (error) {
    await rm(record, { force: true }).catch(() => {});
    throw error;
  }

  let posted: unknown;
  try {
    posted = await submitReview(review, endpoint, {
      body: data.body.trim() ? `${data.body}\n\n${marker}` : marker,
      event: data.decision,
      commit_id: review.headSha,
      comments,
    }, run);
  } catch (error) {
    const failure = error instanceof GitHubApiError ? error : describeGitHubError(error);
    if (failure.status && safeRejections.has(failure.status)) {
      await rm(record, { force: true }).catch(() => {});
      throw failure;
    }
    const published = await findPublishedReview(review, endpoint, access.author, markerPrefix, marker, run).catch(() => undefined);
    if (published) return receipt(published, data);
    throw new GitHubApiError("GitHub did not confirm submission. Retry this same submission to check its result without sending it again.");
  }
  const confirmed = remoteReview.safeParse(posted);
  if (!confirmed.success || !confirmed.data.submitted_at || !sameAccount(confirmed.data.user?.login, access.author)) {
    throw new GitHubApiError("GitHub returned an unconfirmed submission. Retry this same submission to check its result.");
  }
  return receipt(confirmed.data, data);
}

function assertPublishable(review: GitHubReviewDetails, request: GitHubPublishInput, access: GitHubPublishAccess) {
  if (request.headSha !== review.headSha) throw new GitHubApiError("This submission belongs to an older review revision.");
  const allowed = request.decision === "APPROVE" ? access.canApprove
    : request.decision === "REQUEST_CHANGES" ? access.canRequestChanges : access.canComment;
  if (!allowed) throw new GitHubApiError(access.message ?? "The host GitHub account cannot publish this review.");
}

async function findPublishedReview(
  review: GitHubReviewDetails,
  endpoint: string,
  account: string,
  markerPrefix: string,
  marker: string,
  run: typeof execCommand,
): Promise<RemoteReview | undefined> {
  const response = await readGitHubJson(review.worktree, ["--paginate", "--slurp", `${endpoint}?per_page=100`], run);
  const parsed = z.array(z.array(remoteReview)).safeParse(response);
  if (!parsed.success) throw new GitHubApiError("Cannot verify previous pull request submissions.");
  const prior = parsed.data.flat().find((item) => sameAccount(item.user?.login, account) && item.body?.includes(markerPrefix));
  if (!prior) return;
  if (!prior.body?.includes(marker)) throw new GitHubApiError("This submission ID belongs to different review content.");
  if (!prior.submitted_at || prior.state === "PENDING") throw new GitHubApiError("GitHub has a pending review for this submission.");
  return prior;
}

async function submitReview(
  review: GitHubReviewDetails,
  endpoint: string,
  payload: object,
  run: typeof execCommand,
): Promise<unknown> {
  const directory = await mkdtemp(join(tmpdir(), "paseo-lens-publish-"));
  try {
    const file = join(directory, "request.json");
    await writeFile(file, JSON.stringify(payload), { mode: 0o600 });
    const { stdout } = await run("gh", ["api", "--hostname", "github.com", "--method", "POST", endpoint, "--input", file],
      githubApiOptions(review.worktree));
    return JSON.parse(stdout) as unknown;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

function receipt(review: RemoteReview, request: GitHubPublishInput): GitHubPublishReceipt {
  return {
    id: String(review.id),
    url: review.html_url,
    author: review.user?.login ?? null,
    submittedAt: review.submitted_at!,
    state: review.state,
    commentIds: request.comments.map((comment) => comment.id),
  };
}

function sameAccount(left: string | undefined | null, right: string): boolean {
  return left?.toLowerCase() === right.toLowerCase();
}

function pullRequestEndpoint(review: GitHubReviewDetails) {
  return `repos/${review.repository}/pulls/${review.number}`;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
