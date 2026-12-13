import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

// What the archive hook cleans up after a worktree's folder is gone. Both are on unless turned off.
export const archiveCleanupSettings = defineSettings({
  id: "archive-cleanup",
  scope: "host",
  version: 1,
  schema: z.object({
    shouldRemoveEmptyParentDirectory: z.boolean().default(true),
    shouldDeleteBranch: z.boolean().default(true),
  }),
});

export const BRANCH_DELETION_SCREEN_ID = "branch-deletion";

const branchDeletionConfirmationSchema = z.object({
  workspaceId: z.string(),
  workspaceName: z.string().nullable(),
  branch: z.string(),
  mainCheckout: z.string(),
  // "<short hash> <subject>" lines, newest first, of the commits only this branch has.
  unpushedCommits: z.array(z.string()),
  unpushedCommitCount: z.number(),
});

export type BranchDeletionConfirmation = z.infer<typeof branchDeletionConfirmationSchema>;

// Tells the app that a branch with commits on no remote and no other branch is waiting for a decision.
export const branchDeletionRequestsSubscription = defineSubscription({
  name: "branch-deletion.requests",
  input: z.object({}),
  event: z.object({ workspaceId: z.string() }),
});

export const listBranchDeletionConfirmationsRpc = defineRpc({
  name: "branch-deletion.list",
  input: z.object({}),
  output: z.object({ confirmations: z.array(branchDeletionConfirmationSchema) }),
});

export const resolveBranchDeletionRpc = defineRpc({
  name: "branch-deletion.resolve",
  input: z.object({ workspaceId: z.string(), shouldDelete: z.boolean() }),
  output: z.object({ outcome: z.enum(["deleted", "kept", "not-found"]) }),
});
