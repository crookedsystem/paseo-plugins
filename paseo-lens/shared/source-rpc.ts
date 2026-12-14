import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { githubCommitSha, githubReviewTarget } from "./github-review";
import { sourceLocation, sourceText } from "./source-text";

export const reviewTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("local"), snapshot: z.string().min(1) }),
  z.object({
    kind: z.literal("github"), pullRequest: githubReviewTarget, head: githubCommitSha, base: githubCommitSha,
  }),
]);

export const reviewSource = defineRpc({
  name: "review.source",
  input: z.strictObject({
    workspaceId: z.string().min(1),
    target: reviewTarget,
    location: sourceLocation,
    commit: z.string().regex(/^(?:[a-f\d]{40}|[a-f\d]{64})$/).optional(),
  }),
  output: sourceText,
});
