import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { githubCommitSha, githubReviewTarget } from "./github-review";

export const filePatch = defineRpc({
  name: "review.file.patch",
  input: z.strictObject({
    workspaceId: z.string().min(1),
    pullRequest: githubReviewTarget,
    head: githubCommitSha,
    base: githubCommitSha,
    path: z.string().min(1),
  }),
  output: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("patch"), text: z.string() }),
    z.object({ kind: z.literal("unavailable"), message: z.string() }),
  ]),
});
