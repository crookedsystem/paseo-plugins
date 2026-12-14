import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { githubViewedChange, githubViewedSnapshot } from "./github-viewed";
import { reviewTarget } from "./source-rpc";

const input = z.object({ workspaceId: z.string().min(1), target: reviewTarget });
const output = z.discriminatedUnion("kind", [
  githubViewedSnapshot.extend({ kind: z.literal("viewed") }),
  z.object({ kind: z.literal("unavailable"), message: z.string() }),
]);
export const readViewed = defineRpc({ name: "review.viewed.read", input: input.strict(), output });
export const writeViewed = defineRpc({
  name: "review.viewed.write",
  input: input.extend({ change: githubViewedChange }).strict(),
  output,
});
