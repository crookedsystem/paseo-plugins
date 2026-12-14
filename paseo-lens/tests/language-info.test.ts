import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHoverText, parseSignatureHelp } from "../shared/language-info";

test("quick information retains inferred types and documentation as copyable text", () => {
  assert.deepEqual(parseHoverText({ contents: [
    { language: "typescript", value: "const reference: string" },
    { kind: "markdown", value: "```ts\nstring | null\n```\n\nReturns a name." },
  ] }), ["const reference: string", "string | null\n\nReturns a name."]);
});

test("selects the active overload and highlights the provider's UTF-16 parameter offsets", () => {
  const label = "pick(name: '🌿', mode: number): string";
  const start = label.indexOf("mode");
  const end = start + "mode: number".length;
  const result = parseSignatureHelp({
    activeSignature: 1,
    activeParameter: 0,
    signatures: [
      { label: "pick(name: string): string", parameters: [{ label: "name: string" }] },
      { label, activeParameter: 1, documentation: "Pick one.", parameters: [
        { label: "name: '🌿'" },
        { label: [start, end], documentation: { kind: "plaintext", value: "Selection mode." } },
      ] },
    ],
  });
  assert.equal(result?.activeSignature, 1);
  assert.equal(result.signatures[0].activeParameter, undefined);
  assert.deepEqual(result.signatures[1].activeParameter, { start, end, label: "mode: number" });
  assert.equal(result.signatures[1].parameterDocumentation, "Selection mode.");
});

test("duplicate string labels target the stated parameter and malformed offsets stay unhighlighted", () => {
  const labels = { label: "example(value, value)", parameters: [{ label: "value" }, { label: "value" }] };
  const valid = parseSignatureHelp({ activeParameter: 1, signatures: [labels] });
  assert.equal(valid?.signatures[0].activeParameter?.start, labels.label.lastIndexOf("value"));
  const invalid = parseSignatureHelp({
    activeParameter: 0, signatures: [{ label: labels.label, parameters: [{ label: [99, 150] }] }],
  });
  assert.equal(invalid?.signatures[0].activeParameter, undefined);
});
