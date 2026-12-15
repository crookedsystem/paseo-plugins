import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ReviewLanguage } from "../server/review-language";
import { captureLocalSource, disposeLocalSources } from "../server/source-text";
import { navigationTargets } from "../shared/navigation-targets";

test("live references keep added-line coordinates and pinned snippets in a workspace with many non-code files", {
  skip: !process.env.PASEO_LENS_TYPESCRIPT_LANGUAGE_SERVER,
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-reference-test-"));
  const language = new ReviewLanguage();
  t.after(async () => {
    await language.close();
    await disposeLocalSources();
    await rm(directory, { force: true, recursive: true });
  });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: directory });
  git("init", "-q");
  await writeFile(join(directory, "tsconfig.json"), "{\"compilerOptions\":{\"strict\":true}}");
  await writeFile(join(directory, "math.ts"), "export function double(n: number) { return n * 2; }\n");
  await writeFile(join(directory, "use.ts"), "import { double } from './math';\n");
  const docs = join(directory, "docs");
  await mkdir(docs);
  for (let start = 0; start < 2_100; start += 100) {
    await Promise.all(Array.from({ length: 100 }, (_, index) =>
      writeFile(join(docs, `${start + index}.md`), "# Documentation\n")));
  }
  git("add", ".");
  git("-c", "user.name=Paseo Lens QA", "-c", "user.email=paseo-lens@example.test", "commit", "-qm", "Create TypeScript reference fixture");
  await writeFile(join(directory, "use.ts"), "import { double } from './math';\nexport const result = double(2);\n");
  const workspaceId = "reference-fixture";
  const snapshot = await captureLocalSource(workspaceId, directory);
  await writeFile(join(directory, "math.ts"), "export const unrelated = 42;\n");
  await writeFile(join(directory, "use.ts"), "export const changedAfterCapture = true;\n");
  const result = await language.query({
    workspaceId,
    target: { kind: "local", snapshot: snapshot.fingerprint },
    location: { path: "use.ts", side: "new", line: 2, column: 23 },
    method: "references",
  }, { kind: "local", directory, revision: snapshot.head, snapshot: snapshot.fingerprint });
  assert.equal(result.status, "ready");
  assert(navigationTargets(result.value).some((target) =>
    target.path === "math.ts" && target.line === 1 && target.column > 1 && target.preview?.includes("function double")));
});
