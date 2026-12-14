import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readReview } from "../server/read-review";
import { openReview } from "../shared/review";

const workspace = {
  id: "sample",
  name: "workspace",
  title: "Sample",
  projectKind: "git",
  workspaceDirectory: "/host/checkout",
};
const local = { workspaceId: workspace.id };
const github = { ...local, pullRequest: "https://github.com/owner/repo/pull/23" };

test("the RPC accepts only a workspace ID and an optional GitHub PR URL", () => {
  assert.deepEqual(openReview.input.parse(local), local);
  assert.deepEqual(openReview.input.parse(github), github);
  for (const input of [
    {},
    { workspaceId: " " },
    { ...local, cwd: "/another/checkout" },
    { ...github, token: "secret" },
    { ...local, pullRequest: "--help" },
    { ...local, pullRequest: "https://github.com.evil.test/owner/repo/pull/23" },
    { ...local, pullRequest: "https://github.com/owner/../pull/23" },
    { ...local, pullRequest: "https://github.com/owner/repo/issues/23" },
    { ...local, pullRequest: "https://github.com/owner/repo/pull/0" },
    { ...local, pullRequest: github.pullRequest + "?token=secret" },
  ]) {
    assert.equal(openReview.input.safeParse(input).success, false);
  }
});

test("missing, mismatched, archiving and non-Git workspaces cannot run commands", async () => {
  let calls = 0;
  for (const context of [
    null,
    { ...workspace, id: "another" },
    { ...workspace, workspaceDirectory: undefined },
    { ...workspace, archivingAt: "2026-12-14" },
    { ...workspace, projectKind: "directory" },
  ]) {
    const result = await readReview(github, context, async () => {
      calls++;
      throw new Error("unexpected command");
    });
    assert.equal(result.kind, "unavailable");
  }
  assert.equal(calls, 0);
});

test("local review reads the selected detached worktree and preserves its edits", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  const checkout = join(root, "review");
  const context = { ...workspace, workspaceDirectory: root };
  assert.equal((await readReview(local, context)).kind, "unavailable");
  const commit = (message: string) =>
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", message);
  commit("Initial revision");
  const head = git("rev-parse", "--short", "HEAD");
  git("worktree", "add", "-q", "--detach", checkout);
  commit("Different main checkout");
  writeFileSync(join(checkout, "notes.txt"), "unfinished");
  const result = await readReview(local, { ...context, workspaceDirectory: checkout });
  assert.deepEqual(result, { kind: "local", workspace: "Sample", head });
  assert.equal(git("-C", checkout, "status", "--porcelain"), "?? notes.txt");
});

test("the host looks up only the submitted PR and returns its title", async () => {
  const calls: string[] = [];
  const result = await readReview(github, workspace, async (command, args, options) => {
    calls.push(command);
    assert.equal(options?.cwd, workspace.workspaceDirectory);
    if (command === "git") return { stdout: "abc1234\n", stderr: "" };
    assert.deepEqual(args, ["pr", "view", github.pullRequest, "--json", "title", "--jq", ".title"]);
    assert.equal(options?.env?.GH_PROMPT_DISABLED, "1");
    return { stdout: "Make reviews easier\n", stderr: "" };
  });
  assert.deepEqual(calls, ["git", "gh"]);
  assert.deepEqual(result, { kind: "github", workspace: "Sample", title: "Make reviews easier" });
});

test("failed Git and GitHub commands never expose host errors", async () => {
  for (const failure of ["git", "gh"]) {
    const calls: string[] = [];
    const result = await readReview(github, workspace, async (command) => {
      calls.push(command);
      if (command === failure) throw new Error("private-token");
      return { stdout: "abc1234\n", stderr: "" };
    });
    assert.deepEqual(calls, failure === "git" ? ["git"] : ["git", "gh"]);
    assert.equal(result.kind, "unavailable");
    assert.doesNotMatch(result.message, /private-token/);
  }
});
