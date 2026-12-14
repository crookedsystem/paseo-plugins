import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const viewedSettings = defineSettings({
  id: "review-viewed",
  scope: "device",
  version: 1,
  schema: z.object({ reviews: z.record(z.string(), z.record(z.string(), z.string())).default({}) }),
});

export function viewedProgress(files: ReadonlyMap<string, string>, saved: Readonly<Record<string, string>>) {
  const viewed = new Set<string>();
  const updated = new Set<string>();
  for (const [path, revision] of files) {
    if (saved[path] === revision) viewed.add(path);
    else if (Object.hasOwn(saved, path)) updated.add(path);
  }
  return { viewed, updated };
}
