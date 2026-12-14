import { defineRpc, type RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";

export const pullRequestUrl = z.string().trim().regex(
  /^https:\/\/github\.com\/[a-z\d-]+\/(?!\.{1,2}\/)[a-z\d_.-]+\/pull\/[1-9]\d*\/?$/i,
);

export const openReview = defineRpc({
  name: "review.open",
  input: z.strictObject({
    workspaceId: z.string().trim().min(1),
    pullRequest: pullRequestUrl.optional(),
  }),
  output: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("local"), workspace: z.string(), head: z.string().min(1) }),
    z.object({ kind: z.literal("github"), workspace: z.string(), title: z.string().min(1) }),
    z.object({ kind: z.literal("unavailable"), message: z.string() }),
  ]),
});

export type Review = RpcOutput<typeof openReview>;
