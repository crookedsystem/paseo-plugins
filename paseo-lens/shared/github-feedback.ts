import { z } from "zod";
import { githubCommitSha } from "./github-review";

export const githubReviewState = z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"]);

export const githubFeedback = z.object({
  threads: z.array(z.object({
    id: z.string(),
    path: z.string(),
    anchor: z.object({
      path: z.string(),
      revision: githubCommitSha,
      side: z.enum(["old", "new"]),
      startLine: z.number().int().positive(),
      endLine: z.number().int().positive(),
    }).nullable(),
    outdated: z.boolean(),
    comments: z.array(z.object({
      id: z.string(),
      body: z.string(),
      author: z.string().nullable(),
      createdAt: z.string(),
      url: z.string(),
    })),
  })),
  reviews: z.array(z.object({
    id: z.string(),
    body: z.string(),
    author: z.string().nullable(),
    submittedAt: z.string(),
    state: githubReviewState,
    revision: githubCommitSha.nullable(),
    url: z.string(),
  })),
});

export type GitHubFeedback = z.infer<typeof githubFeedback>;
