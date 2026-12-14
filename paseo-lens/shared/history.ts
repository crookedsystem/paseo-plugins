import { z } from "zod";
import { localReviewFile } from "./local-review";

export const historyCommit = z.object({
  sha: z.string(),
  author: z.string(),
  date: z.string(),
  subject: z.string(),
  message: z.string(),
  parent: z.string().nullable(),
});

export const historyPage = z.object({
  commits: z.array(historyCommit),
  nextOffset: z.number().int().nonnegative().nullable(),
});

export const commitReview = z.object({
  commit: historyCommit,
  files: z.array(localReviewFile),
});

export type HistoryCommit = z.infer<typeof historyCommit>;
export type HistoryPage = z.infer<typeof historyPage>;
export type CommitReview = z.infer<typeof commitReview>;
