import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { githubPublishAccess, githubPublishReceipt, githubPublishRequest } from "./github-publish";
import { reviewTarget } from "./source-rpc";

const input = z.object({ workspaceId: z.string().min(1), target: reviewTarget });
const unavailable = z.object({ kind: z.literal("unavailable"), message: z.string() });
export const publishAccess = defineRpc({
  name: "review.publish.access",
  input: input.strict(),
  output: z.discriminatedUnion("kind", [githubPublishAccess.extend({ kind: z.literal("access") }), unavailable]),
});
export const publishReview = defineRpc({
  name: "review.publish",
  input: input.extend({ submission: githubPublishRequest }).strict(),
  output: z.discriminatedUnion("kind", [githubPublishReceipt.extend({ kind: z.literal("published") }), unavailable]),
});
export const newPublishAttempt = defineRpc({
  name: "review.publish.attempt",
  input: z.strictObject({}),
  output: z.object({ id: z.uuid() }),
});
