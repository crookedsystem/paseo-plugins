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
    /* Override the inline zero minimum so two full-width glyphs fit before badges wrap. */
    ${row} ${title} {
      min-width: 2em !important;
    }
    /* The main row's only sibling is the 18px shortcut overlay, even when badges wrap below. */
    ${row} :has(+ div) > div > div > ${title} {
      max-width: calc(100% - 18px);
    }
    ${row} ${title} + div {
      margin-inline-start: auto;
      justify-content: flex-end;
      max-width: 100%;
    }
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
    ${row} :has(> ${title}), ${row} ${title} + div, ${meta}, ${chips} {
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
