import { defineRpc, type RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";

import { localReviewSnapshot } from "./local-review";
import { githubReviewDetails, githubReviewTarget } from "./github-review";

export const openReview = defineRpc({
  name: "review.open",
  input: z.strictObject({
    workspaceId: z.string().trim().min(1),
    pullRequest: githubReviewTarget.optional(),
    refreshPullRequest: z.boolean().optional(),
  }),
  output: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("local"), workspace: z.string(), snapshot: localReviewSnapshot }),
    z.object({ kind: z.literal("github"), workspace: z.string(), pullRequest: githubReviewDetails }),
    z.object({ kind: z.literal("unavailable"), message: z.string() }),
  ]),
});

export type Review = RpcOutput<typeof openReview>;
