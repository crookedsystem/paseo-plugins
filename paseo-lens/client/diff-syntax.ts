import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { parser } from "@lezer/javascript";

export type SyntaxKind = "keyword" | "type" | "string" | "comment" | "literal";
export interface SyntaxSpan {
  from: number;
  to: number;
  kind: SyntaxKind;
}
export interface SyntaxLine {
  text: string;
  spans: SyntaxSpan[];
}

const typescript = parser.configure({ dialect: "ts" });
const tsx = parser.configure({ dialect: "ts jsx" });
const highlighter = tagHighlighter([
  { tag: tags.keyword, class: "keyword" },
  { tag: [tags.typeName, tags.className], class: "type" },
  { tag: tags.string, class: "string" },
  { tag: tags.comment, class: "comment" },
  { tag: [tags.number, tags.bool, tags.null], class: "literal" },
]);

export function supportsDiffSyntax(path: string): boolean {
  return /\.(?:[cm]?ts|tsx)$/iu.test(path);
}

export function diffSyntaxLines(path: string, source: string): Map<number, SyntaxLine> {
  const highlighted = new Map<number, SyntaxLine>();
  const lines = source.split("\n");
  let row = 0;
  let lineStart = 0;

  // Parse the complete revision so tokens that begin outside a diff hunk keep their classification.
  const grammar = /\.tsx$/iu.test(path) ? tsx : typescript;
  highlightTree(grammar.parse(source), highlighter, (from, to, style) => {
    while (from < to) {
      const rawLine = lines[row];
      if (rawLine === undefined) break;
      const nextLine = lineStart + rawLine.length + 1;
      if (from < nextLine) {
        const text = rawLine.replace(/\r$/u, "");
        const end = Math.min(to - lineStart, text.length);
        if (from - lineStart < end) {
          const line = highlighted.get(row + 1) ?? { text, spans: [] };
          line.spans.push({ from: from - lineStart, to: end, kind: style as SyntaxKind });
          highlighted.set(row + 1, line);
        }
        from = Math.min(to, nextLine);
      }
      if (from >= nextLine) {
        row++;
        lineStart = nextLine;
      }
    }
  });
  return highlighted;
}
