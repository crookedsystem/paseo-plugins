import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const layoutSettings = defineSettings({
  id: "review-layout",
  scope: "device",
  version: 1,
  schema: z.object({
    diffMode: z.enum(["Unified", "Split"]).default("Unified"),
    appearance: z.enum(["System", "Light", "Dark"]).default("System"),
    vim: z.boolean().default(false),
    viewedMode: z.enum(["browser", "github"]).default("browser"),
    showFiles: z.boolean().default(true),
    showReview: z.boolean().default(true),
  }),
});
