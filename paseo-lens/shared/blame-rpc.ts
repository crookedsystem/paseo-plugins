import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { blameResult } from "./blame";
import { gitObjectId } from "./history-rpc";
import { reviewTarget } from "./source-rpc";

export const reviewBlame = defineRpc({
  name: "review.blame",
  input: z.strictObject({
    workspaceId: z.string().min(1), target: reviewTarget, commit: gitObjectId.optional(),
    path: z.string().min(1), side: z.enum(["old", "new"]),
  }),
  output: blameResult,
});
