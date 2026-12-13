import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

// Paseo keeps its workspace records in <paseo home>/projects/workspaces.json and writes an archived
// record to it before it runs the workspace.archive.after hook. Paseo also rewrites a record's branch
// from the checkout it observes. This is internal daemon storage, not a plugin API, so a Paseo update
// can change it. A record that no longer parses is left out, and the cleanup skips its workspace.
const nullableString = z
  .string()
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const paseoWorkspaceRecordSchema = z.object({
  workspaceId: z.string(),
  cwd: z.string(),
  kind: z.string(),
  archivedAt: nullableString,
  branch: nullableString,
  worktreeRoot: nullableString,
  mainRepoRoot: nullableString,
  isPaseoOwnedWorktree: z
    .boolean()
    .optional()
    .transform((value) => value ?? false),
});

export type PaseoWorkspaceRecord = z.infer<typeof paseoWorkspaceRecordSchema>;

// The daemon resolves its home the same way, and the plugin process inherits the daemon's environment.
export function resolvePaseoHome(env: NodeJS.ProcessEnv = process.env) {
  const configuredHome = env.PASEO_HOME ?? "~/.paseo";
  return resolve(configuredHome.replace(/^~(?=$|\/)/, homedir()));
}

export function resolvePaseoWorkspacesFile(paseoHome: string) {
  return join(paseoHome, "projects", "workspaces.json");
}

export async function readPaseoWorkspaceRecords(workspacesFile: string): Promise<PaseoWorkspaceRecord[]> {
  const storedRecords: unknown = JSON.parse(await readFile(workspacesFile, "utf8"));
  if (!Array.isArray(storedRecords)) {
    throw new Error(`unexpected workspace registry format in ${workspacesFile}`);
  }
  return storedRecords.flatMap((storedRecord) => {
    const parsedRecord = paseoWorkspaceRecordSchema.safeParse(storedRecord);
    return parsedRecord.success ? [parsedRecord.data] : [];
  });
}
