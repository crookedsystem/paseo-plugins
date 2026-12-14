import { z } from "zod";
import { githubReviewState } from "./github-feedback";
import { githubCommitSha, githubPullRequestPattern } from "./github-review";

export const githubPublishAccess = z.object({
  author: z.string(),
  url: z.string().regex(githubPullRequestPattern),
  canComment: z.boolean(),
  canApprove: z.boolean(),
  canRequestChanges: z.boolean(),
  message: z.string().optional(),
});

const githubPublishComment = z.strictObject({
  id: z.string().min(1),
  path: z.string().min(1).refine((path) => !path.includes("\0")),
  revision: githubCommitSha,
  side: z.enum(["old", "new"]),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  body: z.string().max(65536).refine((body) => !!body.trim()),
}).refine((comment) => comment.startLine <= comment.endLine);

export const githubPublishRequest = z.strictObject({
  requestId: z.uuid(),
  account: z.string().min(1),
  headSha: githubCommitSha,
  decision: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
  body: z.string().max(65000),
  comments: z.array(githubPublishComment).max(100),
}).superRefine((value, context) => {
  if (value.decision === "REQUEST_CHANGES" && !value.body.trim()) {
    context.addIssue({ code: "custom", path: ["body"], message: "Enter a reason for requesting changes." });
  }
  if (value.decision === "COMMENT" && !value.body.trim() && value.comments.length === 0) {
    context.addIssue({ code: "custom", path: ["body"], message: "Enter a summary or select an inline draft." });
  }
  if (new Set(value.comments.map((comment) => comment.id)).size !== value.comments.length) {
    context.addIssue({ code: "custom", path: ["comments"], message: "Each draft can be selected only once." });
  }
});

export const githubPublishReceipt = z.object({
  id: z.string(),
  url: z.string(),
  author: z.string().nullable(),
  state: githubReviewState,
  submittedAt: z.string(),
  commentIds: z.array(z.string()),
});

export type GitHubPublishAccess = z.infer<typeof githubPublishAccess>;
export type GitHubPublishInput = z.infer<typeof githubPublishRequest>;
export type GitHubPublishReceipt = z.infer<typeof githubPublishReceipt>;
export type GitHubPublishComment = z.infer<typeof githubPublishComment>;
