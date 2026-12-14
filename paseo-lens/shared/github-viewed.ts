import { z } from "zod";
import { githubCommitSha } from "./github-review";

export const githubViewedState = z.enum(["VIEWED", "UNVIEWED", "DISMISSED"]);
export const githubViewedSnapshot = z.object({
  account: z.string().min(1),
  accountId: z.string().min(1),
  headSha: githubCommitSha,
  files: z.array(z.object({ path: z.string(), state: githubViewedState })),
});

export const githubViewedChange = z.strictObject({
  accountId: z.string().min(1),
  headSha: githubCommitSha,
  path: z.string().min(1).refine((path) => !path.includes("\0")),
  viewed: z.boolean(),
});

export type GitHubViewedSnapshot = z.infer<typeof githubViewedSnapshot>;
export type GitHubViewedChange = z.infer<typeof githubViewedChange>;
