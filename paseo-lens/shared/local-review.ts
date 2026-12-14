import { z } from "zod";

export const localReviewFile = z.object({
  path: z.string().min(1),
  previousPath: z.string().min(1).optional(),
  status: z.enum(["added", "modified", "deleted", "renamed", "type-changed"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
  beforeOid: z.string().nullable(),
  afterOid: z.string().nullable(),
  fingerprint: z.string().min(1),
  patch: z.string(),
});

export const localReviewSnapshot = z.object({
  head: z.string().min(1),
  fingerprint: z.string().min(1),
  files: z.array(localReviewFile),
});

export type LocalReviewFile = z.infer<typeof localReviewFile>;
export type LocalReviewSnapshot = z.infer<typeof localReviewSnapshot>;
