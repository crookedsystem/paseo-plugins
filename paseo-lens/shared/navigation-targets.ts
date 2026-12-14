import { z } from "zod";

const point = z.object({ line: z.number().int().nonnegative(), character: z.number().int().nonnegative() });
const range = z.object({ start: point, end: point });
const relativePath = z.string().min(1).refine((path) =>
  !/[\\:\0]/.test(path) && !path.split("/").some((segment) => !segment || segment === "." || segment === ".."));
const item = z.object({
  uri: relativePath.optional(),
  targetUri: relativePath.optional(),
  path: relativePath.optional(),
  range: range.optional(),
  targetSelectionRange: range.optional(),
  selectionRange: range.optional(),
  line: z.number().int().nonnegative().optional(),
  character: z.number().int().nonnegative().optional(),
  label: z.string().optional(),
  name: z.string().optional(),
  preview: z.string().optional(),
  location: z.object({ uri: relativePath, range }).optional(),
});

export interface NavigationTarget {
  path: string;
  line: number;
  column: number;
  label: string;
  preview?: string;
  access?: "Read" | "Write";
}

export function navigationTargets(value: unknown): NavigationTarget[] {
  const items = Array.isArray(value) ? value : [value];
  const targets = new Map<string, NavigationTarget>();
  for (const candidate of items) {
    const parsed = item.safeParse(candidate);
    if (!parsed.success) continue;
    const { data } = parsed;
    const path = data.targetUri ?? data.uri ?? data.path ?? data.location?.uri;
    const position = data.targetSelectionRange?.start ?? data.selectionRange?.start ?? data.range?.start ?? data.location?.range.start
      ?? (data.line === undefined ? undefined : { line: data.line, character: data.character ?? 0 });
    if (!path || !position) continue;
    const target = {
      path, line: position.line + 1, column: position.character + 1,
      label: data.label ?? data.name ?? path, preview: data.preview,
    };
    targets.set(JSON.stringify([path, target.line, target.column]), target);
  }
  return [...targets.values()];
}
