import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { gitObjectId } from "./history-rpc";
import { reviewTarget } from "./source-rpc";
import { sourceLocation } from "./source-text";

export const languageMethod = z.enum([
  "definition", "declaration", "implementation", "typeDefinition", "references", "hover", "signatureHelp",
  "prepareCallHierarchy", "incomingCalls", "outgoingCalls", "prepareTypeHierarchy", "supertypes", "subtypes",
  "documentSymbols", "workspaceSymbols", "foldingRanges", "selectionRanges", "highlights", "inlayHints",
  "semanticTokens", "codeLenses", "diagnostics", "relatedTests", "testSubject", "valueToHere", "valueFromHere",
]);
export const languagePosition = z.object({ line: z.number().int().nonnegative(), character: z.number().int().nonnegative() });

export const languageCommand = defineRpc({
  name: "review.language",
  input: z.strictObject({
    workspaceId: z.string().min(1), target: reviewTarget, commit: gitObjectId.optional(), location: sourceLocation,
    method: languageMethod.optional(), itemId: z.string().max(200).optional(),
    query: z.string().max(200).optional(),
    range: z.object({ start: languagePosition, end: languagePosition }).optional(),
  }),
  output: z.discriminatedUnion("status", [
    z.object({
      status: z.literal("ready"), features: z.array(languageMethod),
      tokenLegend: z.object({ tokenTypes: z.array(z.string()), tokenModifiers: z.array(z.string()) }).optional(),
      value: z.json().optional(),
    }),
    z.object({ status: z.enum(["missing-server", "indexing", "unsupported", "stale", "unavailable"]), message: z.string() }),
  ]),
});
export type LanguageMethod = z.infer<typeof languageMethod>;
