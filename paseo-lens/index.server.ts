import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { disposeGitHubReviews } from "./server/github-review";
import { readGitHubPatch } from "./server/read-patch";
import { disposeLocalSources, readGitHubSource, readLocalSource, readRevisionSource } from "./server/source-text";
import { readCommitReview, readReviewHistory } from "./server/history";
import { withPinnedReview } from "./server/pinned-review";
import { readLocalBlame, readRevisionBlame } from "./server/blame";
import { reviewBlame } from "./shared/blame-rpc";
import { reviewCommit, reviewHistory } from "./shared/history-rpc";
import { GitHubApiError } from "./server/github-api";

import { publishGitHubReview, readGitHubPublishAccess } from "./server/github-publish";
import { readGitHubViewed, setGitHubViewed } from "./server/github-viewed";
import { readViewed, writeViewed } from "./shared/viewed-rpc";
import { newPublishAttempt, publishAccess, publishReview } from "./shared/publish-rpc";
import { readGitHubThreads } from "./server/github-threads";
import { reviewFeedback } from "./shared/feedback-rpc";
import { ReviewLanguage } from "./server/review-language";
import { languageCommand } from "./shared/language-rpc";
import { reviewSource } from "./shared/source-rpc";
import { filePatch } from "./shared/file-patch";
import { readReview } from "./server/read-review";
import { openReview } from "./shared/review";

export default function contribute(server: PluginServerContext) {
  const language = new ReviewLanguage();
  server.handle(openReview, async (input, { paseo }) => {
    // Resolve the directory on this host. Screen parameters can be edited in the URL.
    const workspace = await paseo.workspaces.ref(input.workspaceId).refresh();
    return readReview(input, workspace);
  });
  server.handle(filePatch, async ({ workspaceId, pullRequest, path, head, base }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    const review = await readReview({ workspaceId, pullRequest }, workspace);
    if (review.kind !== "github" || review.pullRequest.headSha !== head || review.pullRequest.comparisonBaseSha !== base) {
      return { kind: "unavailable", message: "The pinned pull request revision is unavailable." } as const;
    }
    try {
      return { kind: "patch", text: await readGitHubPatch(review.pullRequest, path) } as const;
    } catch {
      return { kind: "unavailable", message: "Could not read the diff for this file." } as const;
    }
  });
  server.handle(reviewSource, async ({ workspaceId, target, location, commit }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const source = await withPinnedReview(workspaceId, workspace, target, async (review) => {
        if (commit) {
          const history = await readCommitReview(review.directory, review.revision, commit);
          const revision = location.side === "old" ? history.commit.parent : history.commit.sha;
          const previous = history.files.find((file) => file.path === location.path)?.previousPath;
          const path = location.side === "old" && previous ? previous : location.path;
          if (!revision) return { kind: "unavailable", message: "This commit has no parent." } as const;
          return readRevisionSource(review.directory, revision, { ...location, path });
        }
        if (review.kind === "local") return readLocalSource(workspaceId, review.snapshot, location);
        const previous = review.pullRequest.files.find((file) => file.path === location.path)?.previousPath;
        return readGitHubSource(review.pullRequest, { ...location, path: location.side === "old" && previous ? previous : location.path });
      });
      if (source) return source;
    } catch {
      return { kind: "unavailable", message: "Source could not be read at the pinned revision." } as const;
    }
    return { kind: "unavailable", message: "The pinned review revision is unavailable." } as const;
  });
  server.handle(reviewHistory, async ({ workspaceId, target, path, offset }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const page = await withPinnedReview(workspaceId, workspace, target, (review) =>
        readReviewHistory(review.directory, review.revision, { path, offset }));
      if (page) return { kind: "history", ...page } as const;
    } catch { /* Return a message without exposing the host's Git errors. */ }
    return { kind: "unavailable", message: "History is unavailable for this review." } as const;
  });
  server.handle(reviewCommit, async ({ workspaceId, target, sha }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const result = await withPinnedReview(workspaceId, workspace, target, (review) =>
        readCommitReview(review.directory, review.revision, sha));
      if (result) return { kind: "commit", ...result } as const;
    } catch { /* Return a message without exposing the host's Git errors. */ }
    return { kind: "unavailable", message: "This commit is unavailable in the pinned history." } as const;
  });
  server.handle(reviewBlame, async ({ workspaceId, target, commit, path, side }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const blame = await withPinnedReview(workspaceId, workspace, target, async (review) => {
        if (commit) {
          const history = await readCommitReview(review.directory, review.revision, commit);
          const revision = side === "old" ? history.commit.parent : history.commit.sha;
          if (!revision) return { kind: "unavailable", message: "This commit has no parent." } as const;
          const previous = history.files.find((file) => file.path === path)?.previousPath;
          return readRevisionBlame(review.directory, revision, side === "old" && previous ? previous : path);
        }
        if (review.kind === "local") return readLocalBlame(workspaceId, review.snapshot, { path, side });
        const previous = review.pullRequest.files.find((file) => file.path === path)?.previousPath;
        const revision = side === "old" ? review.pullRequest.comparisonBaseSha : review.revision;
        return readRevisionBlame(review.directory, revision, side === "old" && previous ? previous : path);
      });
      if (blame) return blame;
    } catch { /* Keep Git errors on the workspace host. */ }
    return { kind: "unavailable", message: "Blame is unavailable for this revision." } as const;
  });
  server.handle(reviewFeedback, async ({ workspaceId, target }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const feedback = await withPinnedReview(workspaceId, workspace, target, (review) =>
        review.kind === "github" ? readGitHubThreads(review.pullRequest) : Promise.resolve(undefined));
      if (feedback) return { kind: "feedback", ...feedback } as const;
    } catch (error) {
      return { kind: "unavailable", message: error instanceof GitHubApiError ? error.message : "GitHub review activity is unavailable." } as const;
    }
    return { kind: "unavailable", message: "The pinned GitHub review is unavailable." } as const;
  });
  server.handle(newPublishAttempt, () => ({ id: randomUUID() }));
  server.handle(publishAccess, async ({ workspaceId, target }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const access = await withPinnedReview(workspaceId, workspace, target, (review) =>
        review.kind === "github" ? readGitHubPublishAccess(review.pullRequest) : Promise.resolve(undefined));
      if (access) return { kind: "access", ...access } as const;
    } catch (error) {
      return { kind: "unavailable", message: error instanceof GitHubApiError ? error.message : "Could not check GitHub review permissions." } as const;
    }
    return { kind: "unavailable", message: "The pinned GitHub review is unavailable." } as const;
  });
  server.handle(publishReview, async ({ workspaceId, target, submission }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const receipt = await withPinnedReview(workspaceId, workspace, target, (review) =>
        review.kind === "github" ? publishGitHubReview(review.pullRequest, submission) : Promise.resolve(undefined));
      if (receipt) return { kind: "published", ...receipt } as const;
    } catch (error) {
      return { kind: "unavailable", message: error instanceof GitHubApiError ? error.message : "GitHub did not confirm submission. Check submission before retrying." } as const;
    }
    return { kind: "unavailable", message: "The pinned GitHub review is unavailable." } as const;
  });
  server.handle(readViewed, async ({ workspaceId, target }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const viewed = await withPinnedReview(workspaceId, workspace, target, (review) =>
        review.kind === "github" ? readGitHubViewed(review.pullRequest) : Promise.resolve(undefined));
      if (viewed) return { kind: "viewed", ...viewed } as const;
    } catch (error) {
      return { kind: "unavailable", message: error instanceof GitHubApiError ? error.message : "Could not read GitHub Viewed state." } as const;
    }
    return { kind: "unavailable", message: "The pinned GitHub review is unavailable." } as const;
  });
  server.handle(writeViewed, async ({ workspaceId, target, change }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    try {
      const viewed = await withPinnedReview(workspaceId, workspace, target, (review) =>
        review.kind === "github" ? setGitHubViewed(review.pullRequest, change) : Promise.resolve(undefined));
      if (viewed) return { kind: "viewed", ...viewed } as const;
    } catch (error) {
      return { kind: "unavailable", message: error instanceof GitHubApiError ? error.message : "Could not update GitHub Viewed state." } as const;
    }
    return { kind: "unavailable", message: "The pinned GitHub review is unavailable." } as const;
  });
  server.handle(languageCommand, async (input, { paseo }) => {
    const workspace = await paseo.workspaces.ref(input.workspaceId).refresh();
    try {
      const result = await withPinnedReview(input.workspaceId, workspace, input.target, (review) => language.query(input, review));
      if (result) return result;
    } catch {
      return { status: "unavailable", message: "The host could not complete language analysis." } as const;
    }
    return { status: "stale", message: "The pinned source revision is no longer available. Choose Current in History and refresh the review." } as const;
  });
  return async () => {
    await language.close();
    await Promise.all([disposeGitHubReviews(), disposeLocalSources()]);
  };
}
