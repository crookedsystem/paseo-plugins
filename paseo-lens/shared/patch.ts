export interface DiffLine {
  kind: "context" | "add" | "delete";
  oldLine?: number;
  newLine?: number;
  text: string;
  noNewline?: boolean;
}

export interface DiffHunk {
  heading: string;
  lines: DiffLine[];
}

export interface DiffRow {
  old?: DiffLine;
  new?: DiffLine;
}

export function parsePatch(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let hunk: DiffHunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  for (const line of patch.split("\n")) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      hunk = { heading: line, lines: [] };
      hunks.push(hunk);
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      continue;
    }
    if (!hunk) continue;
    const text = line.slice(1).replace(/\r$/, "");
    switch (line[0]) {
      case " ": hunk.lines.push({ kind: "context", oldLine: oldLine++, newLine: newLine++, text }); break;
      case "+": hunk.lines.push({ kind: "add", newLine: newLine++, text }); break;
      case "-": hunk.lines.push({ kind: "delete", oldLine: oldLine++, text }); break;
      case "\\": {
        const previous = hunk.lines.at(-1);
        if (previous && line === "\\ No newline at end of file") previous.noNewline = true;
        break;
      }
    }
  }
  return hunks;
}

export function alignSplitLines(lines: DiffLine[]): DiffRow[] {
  const rows: DiffRow[] = [];
  let deleted: DiffLine[] = [];
  let added: DiffLine[] = [];
  function flush() {
    const length = Math.max(deleted.length, added.length);
    for (let index = 0; index < length; index++) rows.push({ old: deleted[index], new: added[index] });
    deleted = [];
    added = [];
  }
  for (const line of lines) {
    if (line.kind === "context") {
      flush();
      rows.push({ old: line, new: line });
    } else if (line.kind === "delete") {
      if (added.length) flush();
      deleted.push(line);
    } else {
      added.push(line);
    }
  }
  flush();
  return rows;
}
