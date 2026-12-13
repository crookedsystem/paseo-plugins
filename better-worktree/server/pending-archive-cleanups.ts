import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

const pendingArchiveCleanupSchema = z.object({
  workspaceId: z.string(),
  workspaceName: z.string().nullable(),
  worktreeRoot: z.string(),
  mainCheckout: z.string(),
  // The branch in Paseo's workspace record, and the branch git had checked out when the hook ran.
  savedBranch: z.string().nullable(),
  checkedOutBranch: z.string().nullable(),
  isCreatedByPaseo: z.boolean(),
  dueAt: z.string(),
  state: z.enum(["waiting", "awaitingConfirmation"]),
  unpushedCommits: z.array(z.string()).default([]),
  unpushedCommitCount: z.number().default(0),
});

export type PendingArchiveCleanup = z.infer<typeof pendingArchiveCleanupSchema>;
export type PendingArchiveCleanupStore = ReturnType<typeof createPendingArchiveCleanupStore>;

// Each archived worktree is written here before its cleanup waits, so a daemon that stops during the
// wait or while a branch deletion awaits the user picks the cleanup up again on its next start.
export function createPendingArchiveCleanupStore(storeFile: string) {
  // Writes run one at a time so concurrent archives do not overwrite each other's entries.
  let lastWrite: Promise<unknown> = Promise.resolve();

  async function readAll(): Promise<PendingArchiveCleanup[]> {
    const storedText = await readFile(storeFile, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "[]";
      throw error;
    });
    const storedEntries = z.array(pendingArchiveCleanupSchema).safeParse(JSON.parse(storedText));
    if (!storedEntries.success) {
      console.log(`pending archive cleanups ignored, unreadable file ${storeFile}`);
      return [];
    }
    return storedEntries.data;
  }

  function update(change: (entries: PendingArchiveCleanup[]) => PendingArchiveCleanup[]) {
    const write = lastWrite.then(async () => {
      const changedEntries = change(await readAll());
      await mkdir(dirname(storeFile), { recursive: true });
      const temporaryFile = `${storeFile}.tmp`;
      await writeFile(temporaryFile, `${JSON.stringify(changedEntries, null, 2)}\n`);
      await rename(temporaryFile, storeFile);
    });
    lastWrite = write.catch(() => undefined);
    return write;
  }

  return {
    readAll: () => lastWrite.then(readAll),
    save: (entry: PendingArchiveCleanup) =>
      update((entries) => [...entries.filter((stored) => stored.workspaceId !== entry.workspaceId), entry]),
    remove: (workspaceId: string) =>
      update((entries) => entries.filter((stored) => stored.workspaceId !== workspaceId)),
  };
}
