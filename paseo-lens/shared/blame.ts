import { z } from "zod";

export const blameGroup = z.object({
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  sha: z.string().nullable(),
  author: z.string(),
  subject: z.string(),
});

export const blameResult = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("blame"),
    path: z.string(),
    revision: z.string(),
    groups: z.array(blameGroup),
  }),
  z.object({ kind: z.literal("unavailable"), message: z.string() }),
]);

export type BlameGroup = z.infer<typeof blameGroup>;
export type BlameResult = z.infer<typeof blameResult>;
