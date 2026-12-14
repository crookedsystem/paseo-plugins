import { z } from "zod";

export const sourceLocation = z.object({
  path: z.string().min(1),
  side: z.enum(["old", "new"]),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
});

export const sourceText = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    path: z.string(),
    revision: z.string(),
    line: z.number().int().positive(),
    column: z.number().int().positive(),
    text: z.string(),
  }),
  z.object({ kind: z.literal("unavailable"), message: z.string() }),
]);

export type SourceLocation = z.infer<typeof sourceLocation>;
export type SourceText = z.infer<typeof sourceText>;
