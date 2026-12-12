import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const baseBranchSchema = z.object({
  // Local branches are bare names such as "main"; remote branches keep their remote, such as "origin/main".
  name: z.string(),
  kind: z.enum(["local", "remote"]),
});

export type BaseBranch = z.infer<typeof baseBranchSchema>;

// Lists the branches a new worktree can start from, most recently committed first.
export const listBaseBranchesRpc = defineRpc({
  name: "base-branches.list",
  input: z.object({ projectId: z.string() }),
  output: z.object({ branches: z.array(baseBranchSchema) }),
});
