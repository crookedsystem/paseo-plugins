import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { githubFeedback } from "./github-feedback";
import { reviewTarget } from "./source-rpc";

export const reviewFeedback = defineRpc({
  name: "review.github.feedback",
  input: z.strictObject({ workspaceId: z.string().min(1), target: reviewTarget }),
  output: z.discriminatedUnion("kind", [
    githubFeedback.extend({ kind: z.literal("feedback") }),
    z.object({ kind: z.literal("unavailable"), message: z.string() }),
  ]),
});
