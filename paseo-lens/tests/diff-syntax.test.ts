import assert from "node:assert/strict";
import { test } from "node:test";
import { diffSyntaxLines, supportsDiffSyntax } from "../client/diff-syntax";

test("classifies TypeScript diff text at its original UTF-16 offsets", () => {
  const line = 'export const greeting: Greeting = "🚢 hello";';
  const result = diffSyntaxLines("greeting.ts", line).get(1);
  assert.equal(result?.text, line);
  assert.deepEqual(result?.spans.map(({ from, to, kind }) => [line.slice(from, to), kind]), [
    ["export", "keyword"], ["const", "keyword"], ["Greeting", "type"], ['"🚢 hello"', "string"],
  ]);
});

test("reads multiline syntax outside the displayed hunk and preserves CRLF row text", () => {
  const before = '/* Comment starts earlier\r\nexport const example = "still a comment";\r\n*/';
  const after = '/* Comment ends here */\r\nexport const example = "new code";';
  const oldLine = diffSyntaxLines("example.ts", before).get(2);
  const newLine = diffSyntaxLines("example.ts", after).get(2);
  assert.deepEqual(oldLine?.spans, [{ from: 0, to: oldLine?.text.length, kind: "comment" }]);
  assert.equal(oldLine?.text.endsWith("\r"), false);
  assert.equal(newLine?.spans[0]?.kind, "keyword");
  assert.equal(newLine?.spans.at(-1)?.kind, "string");
  assert.equal(supportsDiffSyntax("component.tsx"), true);
  assert.equal(supportsDiffSyntax("example.ts.md"), false);
});
