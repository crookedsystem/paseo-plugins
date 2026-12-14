import { execCommand } from "@getpaseo/plugin/server";
import { z } from "zod";
import { githubCommitSha, type GitHubReviewDetails } from "../shared/github-review";
import {
  githubViewedChange,
  githubViewedState,
  type GitHubViewedChange,
  type GitHubViewedSnapshot,
} from "../shared/github-viewed";
import { GitHubApiError, readGitHubJson } from "./github-api";
import { bindGitHubCredentials } from "./github-credentials";

const viewedQuery = `query PaseoLensViewed($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  viewer { id login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id headRefOid baseRefOid
      files(first: 100, after: $cursor) {
        nodes { path viewerViewedState }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;

const refs = z.object({
  id: z.string().min(1),
  headRefOid: githubCommitSha,
  baseRefOid: githubCommitSha,
});
const viewedPage = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1), login: z.string().min(1) }),
    repository: z.object({
      pullRequest: refs.extend({
        files: z.object({
          nodes: z.array(z.object({ path: z.string(), viewerViewedState: githubViewedState })),
          pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        }),
      }),
    }),
  }),
});

export async function readGitHubViewed(review: GitHubReviewDetails, run = execCommand): Promise<GitHubViewedSnapshot> {
  const { snapshot } = await readViewed(review, run);
  return snapshot;
}

export async function setGitHubViewed(
  review: GitHubReviewDetails,
  input: GitHubViewedChange,
  run = execCommand,
): Promise<GitHubViewedSnapshot> {
  const change = githubViewedChange.safeParse(input);
  if (!change.success) throw new GitHubApiError("This Viewed request is incomplete.");
  const { accountId, headSha, path, viewed } = change.data;
  if (headSha !== review.headSha) throw new GitHubApiError("The pinned pull request revision changed. Reload the review before syncing Viewed.");
  run = await bindGitHubCredentials(review.worktree, run);
  const { snapshot, pullRequestId } = await readViewed(review, run);
  assertViewer(accountId, snapshot.accountId);
  const file = snapshot.files.find((entry) => entry.path === path);
  if (!file || !review.files.some((entry) => entry.path === path)) {
    throw new GitHubApiError("GitHub no longer lists this file in the pinned pull request.");
  }
  const alreadySynced = viewed ? file.state === "VIEWED" : file.state === "UNVIEWED";
  if (alreadySynced) return snapshot;

  const operation = viewed ? "markFileAsViewed" : "unmarkFileAsViewed";
  const mutation = `mutation PaseoLensSetViewed($id: ID!, $path: String!) {
    result: ${operation}(input: { pullRequestId: $id, path: $path }) {
      pullRequest { id headRefOid baseRefOid }
    }
  }`;
  const response = await readGitHubJson(review.worktree, [
    "graphql", "-f", `query=${mutation}`, "-f", `id=${pullRequestId}`, "-f", `path=${path}`,
  ], run);
  const confirmed = z.object({ data: z.object({ result: z.object({ pullRequest: refs }) }) }).safeParse(response);
  if (!confirmed.success || confirmed.data.data.result.pullRequest.id !== pullRequestId) {
    throw new GitHubApiError("GitHub did not confirm the Viewed change. Refresh Viewed before trying again.");
  }

  assertRevision(review, confirmed.data.data.result.pullRequest);
  const current = await readViewed(review, run);
  assertViewer(accountId, current.snapshot.accountId);
  const confirmedFile = current.snapshot.files.find((entry) => entry.path === path);
  if (current.pullRequestId !== pullRequestId || confirmedFile?.state !== (viewed ? "VIEWED" : "UNVIEWED")) {
    throw new GitHubApiError("GitHub did not retain the requested Viewed state. Refresh Viewed before trying again.");
  }
  return current.snapshot;
}

async function readViewed(review: GitHubReviewDetails, run: typeof execCommand) {
  const [owner, name] = review.repository.split("/");
  const query = [
    "graphql", "-f", `query=${viewedQuery}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${review.number}`,
  ];
  let cursor: string | null = null;
  let account: { id: string; login: string } | undefined;
  let pullRequestId: string | undefined;
  const cursors = new Set<string>();
  const files = new Map<string, GitHubViewedSnapshot["files"][number]>();

  do {
    const args: string[] = cursor ? [...query, "-f", `cursor=${cursor}`] : query;
    const response = viewedPage.safeParse(await readGitHubJson(review.worktree, args, run));
    if (!response.success) throw new GitHubApiError("GitHub did not return Viewed information for this pull request.");
    const { viewer, repository: { pullRequest } } = response.data.data;
    assertRevision(review, pullRequest);
    if (account) assertViewer(account.id, viewer.id);
    if (pullRequestId && pullRequestId !== pullRequest.id) throw new GitHubApiError("The GitHub pull request changed while syncing Viewed.");
    account = viewer;
    pullRequestId = pullRequest.id;

    for (const file of pullRequest.files.nodes) files.set(file.path, { path: file.path, state: file.viewerViewedState });
    const { hasNextPage, endCursor }: { hasNextPage: boolean; endCursor: string | null } = pullRequest.files.pageInfo;
    if (hasNextPage && (!endCursor || cursors.has(endCursor))) throw new GitHubApiError("GitHub returned an incomplete Viewed file list.");
    if (endCursor) cursors.add(endCursor);
    cursor = hasNextPage ? endCursor : null;
  } while (cursor);

  return { snapshot: { account: account.login, accountId: account.id, headSha: review.headSha, files: [...files.values()] }, pullRequestId };
}

function assertViewer(expected: string, verified: string) {
  if (expected !== verified) throw new GitHubApiError("The host GitHub account changed. Reload its Viewed state before syncing.");
}

function assertRevision(review: GitHubReviewDetails, remote: z.infer<typeof refs>) {
  if (review.headSha !== remote.headRefOid || review.baseSha !== remote.baseRefOid) {
    throw new GitHubApiError("The pull request revision changed. Refresh the review before syncing Viewed.");
  }
}
