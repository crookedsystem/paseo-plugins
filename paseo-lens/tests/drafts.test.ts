import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { draftSettings } from "../shared/drafts";

test("local drafts are valid device-settings JSON and PR drafts keep their pinned head", () => {
  const draft = {
    id: "draft", body: "Inspect this range", path: "file.ts", revision: "snapshot",
    side: "new", startLine: 3, endLine: 8, localOnly: true, source: false, head: undefined,
  };
  const values = draftSettings.schema.parse({
    reviews: { local: [draft], pull: [{ ...draft, head: "pull-head", localOnly: false }] },
  });
  assert.equal(Object.hasOwn(values.reviews.local[0], "head"), false);
  assert.equal(values.reviews.pull[0].head, "pull-head");
  assert.deepEqual(z.json().parse(values), values);
});
