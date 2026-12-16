import { Platform } from "react-native";

interface StyleElement {
  textContent: string;
  remove(): void;
}
declare const document: {
  createElement(tag: "style"): StyleElement;
  head: { appendChild(style: StyleElement): void };
};

// Paseo 0.21.4 places the metadata wrapper immediately after the title line.
// Scope to real workspace rows so previews, menus and other badges stay untouched.
const row = '[data-testid^="sidebar-workspace-row-"]';
const title = '[data-testid^="sidebar-workspace-title-"]';
const rename = '[data-testid^="sidebar-workspace-rename-input-"]';
const meta = `${row} :has(> ${title}, > div > div > ${rename}) + div > div`;
const chips = `${meta} > :has(> [data-testid^="workspace-label-chip-"])`;

export function wrapWorkspaceRows() {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};

  const style = document.createElement("style");
  style.textContent = `
    ${row} ${title}, ${meta} [dir="auto"] {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      text-overflow: clip;
    }
    ${meta} [dir="auto"] {
      flex-shrink: 1;
      min-width: 0;
    }
    ${meta} svg {
      flex-shrink: 0;
    }
    ${meta}, ${chips} {
      flex-wrap: wrap;
      row-gap: 2px;
    }
    ${meta} > *, ${meta} > * > * {
      max-width: 100%;
    }
  `;
  document.head.appendChild(style);
  return () => style.remove();
}
