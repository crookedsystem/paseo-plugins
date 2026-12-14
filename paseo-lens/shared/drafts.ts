import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const draftAnchor = z.object({
  path: z.string().min(1),
  revision: z.string().min(1),
  side: z.enum(["old", "new"]),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  localOnly: z.boolean(),
  source: z.boolean(),
  head: z.string().min(1).optional(),
}).refine(({ startLine, endLine }) => startLine <= endLine);

export const reviewDraft = draftAnchor.safeExtend({
  id: z.string().min(1),
  body: z.string().max(65000).refine((value) => !!value.trim()),
}).transform(({ head, ...draft }) => ({
  ...draft,
  ...(head !== undefined && { head }),
}));

export const draftSettings = defineSettings({
  id: "review-drafts",
  scope: "device",
  version: 1,
  schema: z.object({ reviews: z.record(z.string(), z.array(reviewDraft)).default({}) }),
});

export type DraftAnchor = z.infer<typeof draftAnchor>;
export type ReviewDraft = z.infer<typeof reviewDraft>;
