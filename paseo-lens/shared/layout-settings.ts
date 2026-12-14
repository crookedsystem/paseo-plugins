import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const layoutSettings = defineSettings({
  id: "review-layout",
  scope: "device",
  version: 1,
  schema: z.object({
    showFiles: z.boolean().default(true),
    showReview: z.boolean().default(true),
  }),
});
