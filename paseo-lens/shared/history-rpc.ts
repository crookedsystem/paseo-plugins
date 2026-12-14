import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { commitReview, historyPage } from "./history";
import { reviewTarget } from "./source-rpc";

const input = z.object({ workspaceId: z.string().min(1), target: reviewTarget });
const unavailable = z.object({ kind: z.literal("unavailable"), message: z.string() });
export const gitObjectId = z.string().regex(/^(?:[a-f\d]{40}|[a-f\d]{64})$/);

export const reviewHistory = defineRpc({
  name: "review.history",
  input: input.extend({ path: z.string().min(1).optional(), offset: z.number().int().nonnegative().optional() }).strict(),
  output: z.discriminatedUnion("kind", [historyPage.extend({ kind: z.literal("history") }), unavailable]),
});

export const reviewCommit = defineRpc({
  name: "review.commit",
  input: input.extend({ sha: gitObjectId }).strict(),
  output: z.discriminatedUnion("kind", [commitReview.extend({ kind: z.literal("commit") }), unavailable]),
});
