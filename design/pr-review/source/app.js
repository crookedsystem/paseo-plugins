import { getDiff, pulls, seedNotes, seedThreads, symbolNames } from "./fixtures.js";
import { icon } from "./icons.js";
import { availableSymbolCommands, directions, fileIndex, findPoint, navigationTitles, pointAt, resultsFor, workspaceIndex } from "./navigation.js";

const root = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
const notification = document.querySelector("#toast");
const storageKey = "paseo-review-preview-v1";

const shortcuts = [
  ["next", "Move selection down", "j"], ["previous", "Move selection up", "k"],
  ["nextChange", "Next change", "] c"], ["previousChange", "Previous change", "[ c"],
  ["nextFile", "Next file", "] f"], ["previousFile", "Previous file", "[ f"],
  ["openSource", "Open source at selected line", "Enter"], ["viewed", "Toggle Viewed", "Space v"],
  ["comment", "Comment on selected line", "Space c"], ["definition", "Go to definition", "g d"],
  ["references", "Find references", "g r"], ["implementation", "Go to implementation", "g i"],
  ["typeDefinition", "Go to type definition", "g t"], ["quickInfo", "Quick info", "g h"],
  ["navigateBack", "Back to previous location", "g b"], ["navigateForward", "Forward to next location", "g f"],
  ["outline", "File outline", "Space o"], ["workspaceSymbols", "Search workspace symbols", "Space s"],
  ["problems", "Problems", "Space p"], ["expandSelection", "Expand code selection", "Space e"],
];
const defaultSettings = { mode: "local", layout: "unified", vim: true, theme: "dark", filesCollapsed: false, inspectorCollapsed: false, keys: {} };
const reviewDecisions = {
  comment: { title: "Comment", status: "Commented", detail: "Leave feedback on the pull request.", glyph: "message-square" },
  approve: { title: "Approve", status: "Approved", detail: "Signal that the changes are ready to merge.", glyph: "check" },
  changes: { title: "Request changes", status: "Changes requested", detail: "Ask the author to address feedback before merging.", glyph: "info" },
};
const reviewDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const initialReview = (pull) => ({
  localViewed: [...pull.firstSeen], githubViewed: [...pull.firstSeen],
  notes: pull.id === 142 ? structuredClone(seedNotes) : [],
  threads: pull.id === 142 ? structuredClone(seedThreads) : [],
});

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    return { settings: { ...defaultSettings, ...saved.settings }, reviews: saved.reviews || {} };
  } catch {
    return { settings: { ...defaultSettings }, reviews: {} };
  }
}

let data = loadData();
const session = {
  id: 142, route: "review", section: "review", path: "", view: "diff", inspector: "comments",
  line: 29, column: 19, side: "RIGHT", symbol: "withRequestContext", filter: "", commit: "",
  mobile: "code", collapsed: new Set(), expanded: false, layout: "",
  sourceSide: "RIGHT", folds: new Set(), showHints: false, locationsBack: [], locationsForward: [],
  codeNavigation: null, selectionStep: -1, inspectorScroll: 0, lineRange: null,
};

let notificationTimeout;
let chord = "";
let chordTimeout;
let dialogReturnFocus;
const prefersDark = matchMedia("(prefers-color-scheme: dark)");
const compactReview = matchMedia("(max-width: 760px), (max-width: 1000px) and (max-height: 600px)");
const currentPull = () => pulls[session.id];
const currentFile = () => currentPull().files.find((file) => file.path === session.path) || currentPull().files[0];
const codeIndex = (side = session.side, path = currentFile().path) => fileIndex(session.id, side, path);
const caretPoint = () => pointAt(codeIndex(), session.line, session.column);
const selectedPoint = () => caretPoint() ?? findPoint(codeIndex(), session.symbol)
  ?? workspaceIndex(session.id, session.side).map((file) => findPoint(file, session.symbol)).find(Boolean);
const review = () => data.reviews[session.id] ??= initialReview(currentPull());
const viewedMode = () => review().mode || data.settings.mode;
const viewed = () => viewedMode() === "github" ? review().githubViewed : review().localViewed;
const layout = () => session.layout || data.settings.layout;
const binding = (id) => data.settings.keys[id] ?? shortcuts.find(([name]) => name === id)?.[2];
const isTyping = (target) => target instanceof Element && !!target.closest("input,textarea,select,[contenteditable=true]");

function persist() {
  try { localStorage.setItem(storageKey, JSON.stringify(data)); }
  catch { toast("Browser storage is unavailable for this session."); }
}

function html(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function toast(message) {
  clearTimeout(notificationTimeout);
  notification.innerHTML = `${icon("check")}<span>${html(message)}</span>`;
  notification.hidden = false;
  notificationTimeout = setTimeout(() => { notification.hidden = true; }, 3200);
}

function syncTheme() {
  document.documentElement.dataset.theme = data.settings.theme === "system"
    ? (prefersDark.matches ? "dark" : "light") : data.settings.theme;
}

function navigate(route, detail = session.id) {
  const next = `#/${route}/${detail}`;
  if (location.hash !== next) location.hash = next;
  else readRoute();
}

function readRoute() {
  const [, page, detail] = location.hash.split("/");
  if ((page === "review" || page === "github") && pulls[detail]) {
    if (Number(detail) !== session.id) {
      session.id = Number(detail);
      session.locationsBack.length = 0;
      session.locationsForward.length = 0;
      session.codeNavigation = null;
      session.sourceSide = "RIGHT";
      selectFile(currentPull().initialPath);
    }
  }
  session.route = ["review", "settings", "github"].includes(page) ? page : "review";
  if (page === "settings") session.section = ["review", "github", "keyboard", "appearance"].includes(detail) ? detail : "review";
  if (!session.path) session.path = currentPull().initialPath;
  document.title = session.route === "settings" ? "Settings · Paseo PR Review" : `#${session.id} · Paseo PR Review`;
  render({ fresh: true });
  if (session.route === "review" && session.view === "diff") revealCurrentHunk();
}

function labelIcon(name, value, className = "") {
  return `<span class="labeled ${className}">${icon(name)}${html(value)}</span>`;
}

function action(name, text, { glyph, label, className = "", value, extra = "" } = {}) {
  return `<button type="button" class="${className}" data-action="${name}"${value === undefined ? "" : ` data-value="${html(value)}"`}${label ? ` aria-label="${html(label)}" title="${html(label)}"` : ""} ${extra}>${glyph ? icon(glyph) : ""}${text ? `<span>${html(text)}</span>` : ""}</button>`;
}

function keys(sequence) {
  return sequence ? sequence.split(" ").map((part) => `<kbd>${html(part)}</kbd>`).join("") : '<span class="dim">Unassigned</span>';
}

function avatar(initials, tone = "mint") {
  return `<span class="avatar ${tone}" aria-hidden="true">${html(initials)}</span>`;
}

function brand(markOnly = false) {
  const pull = currentPull();
  return `<a class="brand" href="#/review/${pull.id}" aria-label="Paseo PR Review"><img src="./assets/mark.svg" alt="">${markOnly ? "" : '<span>Paseo Review</span>'}</a>`;
}

function settingsButton() {
  return action("settings", "", {
    glyph: "settings-2", label: "Settings",
    className: `icon-button ${session.route === "settings" ? "is-active" : ""}`,
  });
}

function header() {
  return `<header class="topbar">${brand()}<div class="top-actions">${settingsButton()}</div></header>`;
}

function changesMarkup(diff) {
  return `<span class="line-totals"><span class="positive">+${diff.additions}</span><span class="negative">−${diff.deletions}</span></span>`;
}

function reviewHeader() {
  const pull = currentPull();
  const drafts = review().notes.filter((note) => note.inDiff !== false).length;
  return `<header class="review-header" aria-labelledby="pull-title">
    ${brand(true)}
    <div class="review-heading">
      <div class="review-title">
        <h1 id="pull-title">${html(pull.title)}</h1>
        <span class="pull-id" aria-label="Pull request ${pull.id}">#${pull.id}</span>
      </div>
      <div class="pull-details">
        <span class="pr-state">${icon("git-pull-request")} Open</span>
        <span class="repository-name">northstar/gateway</span>
        <span class="branch-range" aria-label="Merge ${html(pull.branch)} into ${html(pull.base)}">${icon("git-branch")}<span>${html(pull.branch)}</span>${icon("arrow-right")}<span>${html(pull.base)}</span></span>
        <span class="pr-author">${html(pull.author)}</span>
      </div>
    </div>
    <div class="review-actions">
      ${action("publish-review", drafts ? `Publish to PR · ${drafts}` : "Publish to PR", { glyph: "send", className: "button primary" })}
      <details class="review-menu">
        <summary class="icon-button" aria-label="Pull request actions" title="Pull request actions">${icon("ellipsis")}</summary>
        <div class="review-menu-list">
          ${action("open-pr", "Switch pull request", { glyph: "git-pull-request", className: "review-menu-item" })}
          ${action("worktree", "Worktree details", { glyph: "folder-git-2", className: "review-menu-item" })}
          ${action("github", "Open GitHub preview", { glyph: "arrow-up-right", className: "review-menu-item" })}
        </div>
      </details>
      ${settingsButton()}
    </div>
  </header>`;
}

function workspaceNav() {
  const pull = currentPull();
  const totals = pull.files.reduce((sum, file) => ({
    additions: sum.additions + file.diff.additions, deletions: sum.deletions + file.diff.deletions,
  }), { additions: 0, deletions: 0 });
  return `<div class="workspace-nav">
    <nav aria-label="Pull request views" class="workspace-tabs">
      ${action("workspace-tab", "Files changed", { glyph: "files", className: `workspace-tab ${session.view !== "history" ? "selected" : ""}`, value: "diff", extra: `aria-pressed="${session.view !== "history"}"` }).replace("</button>", `<span class="tab-count">${pull.files.length}</span></button>`)}
      ${action("workspace-tab", "Commits", { glyph: "history", className: `workspace-tab ${session.view === "history" ? "selected" : ""}`, value: "history", extra: `aria-pressed="${session.view === "history"}"` }).replace("</button>", `<span class="tab-count">${pull.commits.filter((commit) => pull.files.some((file) => file.commit === commit.sha)).length}</span></button>`)}
    </nav>
    <div class="workspace-meta">${changesMarkup(totals)}</div>
  </div>`;
}

function filePanelToggle(collapsed, compact = false) {
  return action(compact ? "close-mobile-files" : "toggle-file-panel", "", {
    glyph: collapsed ? "panel-left-open" : "panel-left-close",
    label: collapsed ? "Expand changed files" : "Collapse changed files",
    className: `icon-button ${compact ? "mobile-collapse" : "desktop-collapse"}`,
    extra: 'aria-controls="changed-files" aria-expanded="' + !collapsed + '"',
  });
}

function fileList() {
  const active = currentFile();
  const list = currentPull().files.filter((file) => file.path.toLowerCase().includes(session.filter.toLowerCase()));
  const groups = Object.groupBy(list, (file) => file.path.slice(0, file.path.lastIndexOf("/")));
  const count = viewed().length;
  return `<aside class="files-panel region" id="changed-files" data-region="files" aria-label="Changed files">
    <div class="region-heading"><h2>Changed files</h2><div class="region-actions">${action("filter", "", { glyph: "search", label: "Search changed files", className: "icon-button" })}${filePanelToggle(false)}${filePanelToggle(false, true)}</div></div>
    <div class="file-progress">
      <div><span>Review progress</span><strong>${count}<span> / ${currentPull().files.length} viewed</span></strong></div>
      <progress max="${currentPull().files.length}" value="${count}" aria-label="Review progress"></progress>
    </div>
    <div class="file-filter"><label for="file-filter" class="sr-only">Filter files</label>${icon("search")}<input id="file-filter" type="search" placeholder="Filter files…" value="${html(session.filter)}" autocomplete="off"><kbd>/</kbd></div>
    <div class="file-tree" data-scroll="files">
      ${Object.entries(groups).map(([folder, files]) => {
        const open = !session.collapsed.has(folder);
        return `<div class="file-group">
          ${action("folder", folder, { glyph: open ? "chevron-down" : "chevron-right", className: "folder-row", value: folder, extra: `aria-expanded="${open}"` }).replace("</button>", `<small>${files.length}</small></button>`)}
          ${open ? files.map((file) => {
            const seen = viewed().includes(file.path);
            return `<div class="file-row ${active.path === file.path ? "is-current" : ""}">
              ${action("file", file.name, { glyph: file.name.endsWith(".md") ? "file-text" : "file-code-2", className: "file-link", value: file.path, label: file.path, extra: `aria-current="${active.path === file.path ? "true" : "false"}"` }).replace("</button>", changesMarkup(file.diff) + "</button>")}
              ${action("toggle-file", "", { glyph: seen ? "check" : "circle", className: `file-viewed ${seen ? "checked" : ""}`, value: file.path, label: `${seen ? "Unmark" : "Mark"} ${file.name} ${seen ? "as unviewed" : "as viewed"}`, extra: `aria-pressed="${seen}"` })}
            </div>`;
          }).join("") : ""}
        </div>`;
      }).join("") || '<p class="empty">No matching files.</p>'}
    </div>
    <div class="file-panel-footer">${icon("folder-git-2")}<span>PR worktree</span><i class="status-dot"></i><span>Ready</span></div>
  </aside>`;
}

function editorTabs() {
  return `<div class="editor-tabs">
    <div class="segment" aria-label="File view">
      ${[["diff", "Diff", "git-compare"], ["source", "Source", "code-2"], ["blame", "Blame", "git-commit-horizontal"], ["history", "History", "history"]].map(([value, name, glyph]) =>
        action("editor-tab", name, { glyph, value, className: session.view === value ? "selected" : "", extra: `aria-pressed="${session.view === value}"` })).join("")}
    </div>
    <div class="editor-tools">${session.view === "diff" ? `
      <div class="segment compact" aria-label="Diff layout">
        ${action("layout", "", { glyph: "rows-3", label: "Unified diff", value: "unified", className: layout() === "unified" ? "selected" : "", extra: `aria-pressed="${layout() === "unified"}"` })}
        ${action("layout", "", { glyph: "columns-2", label: "Split diff", value: "split", className: layout() === "split" ? "selected" : "", extra: `aria-pressed="${layout() === "split"}"` })}
      </div>${action("expand-context", "", { glyph: "unfold-vertical", label: session.expanded ? "Collapse unchanged lines" : "Show all context", className: "icon-button", extra: `aria-pressed="${session.expanded}"` })}` : ""}
      ${session.view === "source" ? action("definition", "", { glyph: "arrow-up-right", label: "Go to definition", className: "icon-button" }) + action("references", "", { glyph: "waypoints", label: "Find references", className: "icon-button" }) : ""}
      ${session.view !== "history" ? action("symbol-menu", "", { glyph: "ellipsis", label: "Symbol actions", className: "icon-button" }) : ""}
    </div>
  </div>`;
}

function fileHeading(file) {
  const folders = file.path.split("/");
  const path = folders.slice(0, -1).join(" / ");
  const seen = viewed().includes(file.path);
  return `<div class="editor-path">
    <div class="file-path">${icon("file-code-2")}<span class="subpath">${html(path)} /</span> <strong>${html(file.name)}</strong>${session.view === "source" && session.sourceSide === "LEFT" ? '<span class="source-version">Base</span>' : ""}
      ${session.view === "source" && codeIndex()?.outline.length ? action("navigation", "", { glyph: "chevron-down", label: "Open file outline", value: "outline", className: "icon-button outline-breadcrumb" }) : ""}
    </div>
    ${session.view === "diff" ? changesMarkup(file.diff) : ""}
    <div class="path-actions">
      ${session.locationsBack.length ? action("navigate-back", "", { glyph: "arrow-left", label: "Back to previous location", className: "icon-button" }) : ""}
      ${session.locationsForward.length ? action("navigate-forward", "", { glyph: "arrow-right", label: "Forward to next location", className: "icon-button" }) : ""}
      ${action("open-source", "", { glyph: "square-arrow-out-up-right", label: "Open selected line in source", className: "icon-button" })}
      ${action("toggle-file", "Viewed", { glyph: seen ? "check-square" : "square", value: file.path, className: `button viewed-button ${seen ? "checked" : ""}`, extra: `aria-pressed="${seen}"` })}
    </div>
  </div>`;
}

const tokenPattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$|\b(?:export|import|from|async|await|const|let|type|return|throw|function|if|for|catch|try|new|interface|extends)\b|\b(?:\d[\d_]*|true|false|null|undefined)\b|\b[A-Za-z_$][\w$]*\b)/g;
const keywords = new Set("export import from async await const let type return throw function if for catch try new interface extends".split(" "));

function highlight(line, caretColumn, points = [], hints = [], active = "") {
  const atColumn = new Map(points.map((point) => [point.column, point]));
  const hintByColumn = new Map(hints.map((hint) => [hint.column, hint.text]));
  const hintMarkup = (start) => hintByColumn.has(start)
    ? `<span class="inlay-hint" aria-hidden="true" data-hint="${html(hintByColumn.get(start))}"></span>` : "";
  let caretPlaced = false;
  const caret = '<span class="code-caret" aria-hidden="true"></span>';
  function piece(text, start) {
    const index = caretColumn - start;
    if (caretPlaced || !Number.isFinite(index) || index < 0 || index > text.length) return html(text);
    caretPlaced = true;
    return html(text.slice(0, index)) + caret + html(text.slice(index));
  }

  let offset = 0;
  let output = "";
  for (const match of line.matchAll(tokenPattern)) {
    const word = match[0];
    output += piece(line.slice(offset, match.index), offset);
    const type = keywords.has(word) ? "keyword"
      : /^["']/.test(word) ? "string"
      : /^\/\//.test(word) ? "comment"
      : /^(\d|true$|false$|null$|undefined$)/.test(word) ? "number"
      : /^[A-Z]/.test(word) ? "type" : "";
    const point = atColumn.get(match.index);
    output += hintMarkup(match.index);
    if (point) {
      const kind = /^(class|interface|type|enum|type parameter)$/.test(point.kind) ? "type"
        : /^(function|method|constructor)$/.test(point.kind) || symbolNames.includes(word) ? "function-token" : "semantic-token";
      output += `<span class="token ${kind} ${point.identity === active ? "is-occurrence" : ""}" data-symbol="${html(word)}" data-column="${match.index}" title="${html(point.info)}">${piece(word, match.index)}</span>`;
    } else {
      const value = piece(word, match.index);
      output += type ? `<span class="token ${type}">${value}</span>` : value;
    }
    if (hintByColumn.has(match.index + word.length) && /^(?:[\s)=(]|$)/.test(line.slice(match.index + word.length))) {
      output += hintMarkup(match.index + word.length);
      hintByColumn.delete(match.index + word.length);
    }
    offset = match.index + word.length;
  }
  return output + piece(line.slice(offset), offset) + hintMarkup(line.length);
}

function lineSpan({ line, startLine }) {
  return startLine && startLine !== line ? `${startLine}–${line}` : String(line);
}

function isInRange(side, line, range = session.lineRange) {
  return Boolean(range && side === range.side && line >= Math.min(range.anchor, range.end) && line <= Math.max(range.anchor, range.end));
}

function lineNumberControl(side, line, old, selectable) {
  const className = `line-number${old ? " old-number" : ""}`;
  if (!selectable || line === null) return `<span class="${className}">${line ?? ""}</span>`;
  return action("select-line", String(line), {
    value: `${side}:${line}`, className: `${className} selectable-line`, label: `Select ${side === "LEFT" ? "old" : "new"} line ${line}`,
    extra: `tabindex="-1" aria-pressed="${isInRange(side, line)}"`,
  });
}

function lineSelectionBar() {
  const range = session.lineRange;
  if (!range || session.view === "history") return "";
  const multiple = range.anchor !== range.end;
  const selection = lineSpan({ startLine: Math.min(range.anchor, range.end), line: Math.max(range.anchor, range.end) });
  return `<div class="line-selection-bar" aria-label="Comment selection">
    <span role="status">${range.side === "LEFT" ? "Base" : "PR"} · ${multiple ? "Lines" : "Line"} ${selection}</span>
    <div>${action("comment", "Add comment", { glyph: "message-square-plus", className: "button secondary" })}
    ${action("clear-line-range", "", { glyph: "x", label: "Clear line selection", className: "icon-button" })}</div>
  </div>`;
}

function codeRow(row, { side = row.new ? "RIGHT" : "LEFT", variant = "unified", commentable = true, blame = "", fold, folded = false, historic = false } = {}) {
  if (!row) return '<div class="code-row filler" aria-hidden="true"></div>';
  const number = side === "LEFT" ? row.old : row.new;
  const selected = !historic && session.side === side && session.line === number;
  const index = historic ? null : codeIndex(side);
  const points = index?.points[number] ?? [];
  const hints = variant === "source" && session.showHints ? index?.hints[number] : undefined;
  const problem = index?.problems.find((entry) => entry.line === number);
  const active = caretPoint()?.identity;
  const lens = variant === "source" && session.showHints && points.find((point) => point.referenceCount);
  const foldButton = fold ? action("fold-code", "", {
    glyph: folded ? "chevron-right" : "chevron-down", label: `${folded ? "Expand" : "Fold"} lines ${fold.start}–${fold.end}`,
    className: "code-fold", value: fold.start, extra: `aria-expanded="${!folded}"`,
  }) : "";
  const hasThread = [...review().notes, ...review().threads].some((note) =>
    note.path === currentFile().path && note.line === number && note.side === side);
  const encoded = `${side}:${number}`;
  const selectable = !historic;
  const lineNumber = variant === "unified"
    ? lineNumberControl("LEFT", row.old, true, selectable && side === "LEFT") + lineNumberControl("RIGHT", row.new, false, selectable && side === "RIGHT")
    : lineNumberControl(side, number, false, selectable);
  const sign = row.kind === "add" ? "+" : row.kind === "del" ? "−" : " ";
  return `<div class="code-row ${row.kind} ${variant} ${selected ? "line-selected" : ""} ${selectable && isInRange(side, number) ? "line-in-range" : ""}" data-line="${encoded}">
    ${blame}${lineNumber}<span class="diff-sign">${foldButton || `<span aria-hidden="true">${sign}</span>`}</span>
    <code>${highlight(row.text, selected ? Math.min(session.column, row.text.length) : undefined, points, hints, active) || " "}${folded ? '<span class="fold-placeholder" aria-hidden="true"> …</span>' : ""}</code>
    ${problem ? action("show-problem", "", { glyph: "circle", label: problem.label, className: "code-problem", value: number }) : ""}
    ${lens ? action("line-references", `${lens.referenceCount} reference${lens.referenceCount === 1 ? "" : "s"}`, { className: "code-lens", value: `${number}:${lens.column}` }) : ""}
    ${commentable ? action("row-comment", "", { glyph: hasThread ? "message-square" : "plus", className: `line-comment ${hasThread ? "has-thread" : ""}`, value: encoded, label: `Select ${side === "LEFT" ? "old" : "new"} line ${number} for comment`, extra: `aria-pressed="${isInRange(side, number)}"` }) : ""}
  </div>`;
}

function chunkLabel(rows) {
  const oldRows = rows.filter((row) => row.old !== null);
  const newRows = rows.filter((row) => row.new !== null);
  return `@@ −${oldRows[0]?.old ?? 0},${oldRows.length} +${newRows[0]?.new ?? 0},${newRows.length} @@`;
}

function splitRows(rows, commentable, historic) {
  const renderPair = (left, right) => `<div class="split-pair">${codeRow(left, { side: "LEFT", variant: "split", commentable, historic })}${codeRow(right, { side: "RIGHT", variant: "split", commentable, historic })}</div>`;
  const output = [];
  let removed = [];
  let added = [];
  function flush() {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) output.push(renderPair(removed[i], added[i]));
    removed = [];
    added = [];
  }
  for (const row of rows) {
    if (row.kind === "del") removed.push(row);
    else if (row.kind === "add") added.push(row);
    else { flush(); output.push(renderPair(row, row)); }
  }
  flush();
  return output.join("");
}

function diffContent(diff, { commentable = true, historic = false } = {}) {
  const chunks = session.expanded && !historic ? [{ start: 0, end: diff.rows.length }] : diff.chunks;
  if (!chunks.length) return '<p class="empty pad">No changes in this revision.</p>';
  return `<div class="code-surface ${layout() === "split" ? "split-surface" : ""}">
    ${chunks.map(({ start, end }, index) => {
      const rows = diff.rows.slice(start, end);
      const firstChange = rows.find((row) => row.kind !== "context") || rows[0];
      const anchor = firstChange.new ? `RIGHT:${firstChange.new}` : `LEFT:${firstChange.old}`;
      return `<div class="diff-hunk" data-hunk="${anchor}">
        <div class="hunk-heading">${icon("chevrons-up-down")} <span>${chunkLabel(rows)}</span><small>Change ${index + 1} of ${chunks.length}</small></div>
        ${layout() === "split" ? splitRows(rows, commentable, historic) : rows.map((row) => codeRow(row, { commentable, historic })).join("")}
      </div>`;
    }).join("")}
  </div>`;
}

function blameFor(file, number) {
  const changed = file.diff.rows.find((row) => row.new === number)?.kind === "add";
  const index = changed ? file.commit : number < 12 ? "0f72bb6" : "9b37ec0";
  return currentPull().commits.find((commit) => commit.sha === index) || currentPull().commits[0];
}

function sourceContent(file, showBlame) {
  const side = showBlame ? "RIGHT" : session.sourceSide;
  const lines = side === "LEFT" ? file.before : file.after;
  const folds = showBlame ? [] : codeIndex(side)?.folds ?? [];
  const foldKey = (start) => `${session.id}:${side}:${file.path}:${start}`;
  let previous = "";
  let hiddenThrough = 0;
  return `<div class="code-surface source-surface ${showBlame ? "blame-surface" : ""}">
    ${lines.map((line, index) => {
      const number = index + 1;
      if (number <= hiddenThrough) return "";
      const fold = folds.find((entry) => entry.start === number);
      const folded = fold && session.folds.has(foldKey(number));
      if (folded) hiddenThrough = fold.end;
      const commit = blameFor(file, number);
      const isFirst = previous !== commit.sha;
      previous = commit.sha;
      const blame = showBlame ? `<span class="blame-cell ${commit.tone}">${isFirst ? action("blame-commit", commit.author, { glyph: "git-commit-horizontal", className: "blame-link", value: commit.sha, label: `Open commit ${commit.sha} by ${commit.author}` }).replace("</button>", `<code>${commit.sha}</code></button>`) : ""}</span>` : "";
      const row = {kind: "context", text: line, old: side === "LEFT" ? number : null, new: side === "RIGHT" ? number : null};
      return codeRow(row, { side, variant: "source", commentable: false, blame, fold, folded });
    }).join("")}
  </div>`;
}

function historyContent(file) {
  const pull = currentPull();
  const history = pull.commits.filter((entry) => entry.files.includes(file.path));
  const snapshot = !session.commit ? null : pull.commits.find((entry) => entry.sha === session.commit);
  if (!snapshot) return `<section class="history-content">
    <div class="history-title"><span class="feature-icon">${icon("history")}</span><div><h2>Commit history</h2><p>Commits associated with this pull request</p></div></div>
    <div class="commit-list">
    <div class="commit-row">
      <span class="avatar mint" aria-hidden="true">${icon("git-compare")}</span>
      ${action("history-current", "Current", { className: "commit-link" }).replace("</button>", "<small>Current review diff</small></button>")}
      ${icon("chevron-right")}
    </div>
    ${pull.commits.map((entry) => `<div class="commit-row">
      ${avatar(entry.initials, entry.tone)}
      ${action("commit", entry.title, { className: "commit-link", value: entry.sha }).replace("</button>", `<small>${html(entry.author)} · ${html(entry.date)}</small></button>`)}
      <span class="mono dim">${entry.sha}</span>${icon("chevron-right")}
    </div>`).join("")}</div>
    <h3>History for ${html(file.name)}</h3>
    <div class="filter-commits">${history.map((entry) => action("commit", entry.sha, { glyph: "git-commit-horizontal", className: "button secondary", value: entry.sha })).join("")}</div>
  </section>`;

  const paths = snapshot.files.map((path) => pull.files.find((entry) => entry.path === path)).filter(Boolean);
  const chosen = paths.find((entry) => entry.path === file.path) || paths[0];
  const snapshotDiff = chosen.commit === snapshot.sha ? chosen.diff
    : getDiff(snapshot.sha === "0f72bb6" ? [] : chosen.before.slice(0, Math.ceil(chosen.before.length / 2)), chosen.before);
  return `<section class="history-content commit-detail">
    <div class="history-navigation">
      ${action("commit-back", "All commits", { glyph: "arrow-left", className: "button secondary" })}
      ${action("history-current", "Current", { glyph: "git-compare", className: "button secondary" })}
    </div>
    <h2>${html(snapshot.title)}</h2><p class="dim">${snapshot.sha} · ${html(snapshot.author)} · ${html(snapshot.date)}</p>
    <div class="filter-commits">${paths.map((entry) => action("commit-file", entry.name, { glyph: "file-code-2", className: `button secondary ${entry.path === chosen.path ? "is-active" : ""}`, value: entry.path })).join("")}</div>
    ${diffContent(snapshotDiff, { commentable: false, historic: true })}
  </section>`;
}

function threadCard(note, { canPublish = true } = {}) {
  return `<article class="thread-card">
    <div class="thread-top">${avatar(note.initials, note.tone)}<div><strong>${html(note.author)}</strong><small>${html(note.date)}</small></div>
      <span class="thread-origin ${note.origin}">${icon(note.origin === "local" ? "lock-keyhole" : "github")}${note.origin === "local" ? "Local" : "GitHub"}</span></div>
    <p>${html(note.body)}</p>
    <div class="thread-bottom">
      ${action("thread-line", `${note.path.split("/").at(-1)}:${lineSpan(note)}`, { glyph: "corner-down-right", className: "thread-link", value: note.id })}
      ${note.origin === "local" && canPublish && note.inDiff !== false ? action("publish-note", "Publish", { className: "thread-publish", value: note.id, glyph: "arrow-up-right" }) : ""}
    </div>
  </article>`;
}

function reviewEntries({ githubOnly = false } = {}) {
  const entries = (review().submissions ?? []).filter((entry) => !githubOnly || entry.destination === "github");
  return entries.length ? entries.toReversed().map((entry) => {
    const { glyph, status } = reviewDecisions[entry.decision];
    const count = entry.noteIds.length;
    return `<article class="review-entry">
      <div class="review-entry-heading"><strong class="review-decision ${entry.decision}">${icon(glyph)}${status}</strong>
        ${githubOnly ? "" : `<span class="thread-origin ${entry.destination}">${icon(entry.destination === "local" ? "lock-keyhole" : "github")}${entry.destination === "local" ? "Local" : "GitHub preview"}</span>`}</div>
      <div class="review-entry-meta">You · <time datetime="${html(entry.date)}">${html(reviewDate.format(new Date(entry.date)))}</time></div>
      ${entry.body ? `<p>${html(entry.body)}</p>` : ""}
      ${count ? `<small>${count} inline ${count === 1 ? "comment" : "comments"}</small>` : ""}
    </article>`;
  }).join("") : '<p class="empty">No reviews submitted yet.</p>';
}

function inspectorToggle(collapsed, compact = false) {
  return action(compact ? "close-mobile-inspector" : "toggle-inspector", "", {
    glyph: collapsed ? "panel-left-open" : "panel-left-close",
    label: collapsed ? "Expand review panel" : "Collapse review panel",
    className: `icon-button inspector-toggle ${compact ? "mobile-collapse" : "desktop-collapse"}`,
    extra: `aria-controls="review-details" aria-expanded="${!collapsed}"`,
  });
}

function inspector() {
  const notes = [...review().threads, ...review().notes].filter((note) => note.path === currentFile().path);
  return `<aside class="inspector region" id="review-details" data-region="inspector" aria-label="Review details">
    <div class="region-heading"><h2>${session.inspector === "symbols" ? (navigationTitles[session.codeNavigation?.kind] ?? "Code navigation") : session.inspector === "reviews" ? "Review history" : "Review"}</h2>
      <div class="region-actions">${action("comment", "", { glyph: "message-square-plus", label: "Comment on selected line", className: "icon-button" })}${inspectorToggle(false)}${inspectorToggle(false, true)}</div>
    </div>
    <div class="inspector-tabs">
      ${action("inspector", "Threads", { value: "comments", className: session.inspector === "comments" ? "selected" : "", extra: `aria-pressed="${session.inspector === "comments"}"` }).replace("</button>", `<span class="tab-count">${notes.length}</span></button>`)}
      ${action("inspector", "Symbols", { value: "symbols", className: session.inspector === "symbols" ? "selected" : "", extra: `aria-pressed="${session.inspector === "symbols"}"` })}
      ${action("inspector", "Reviews", { value: "reviews", className: session.inspector === "reviews" ? "selected" : "", extra: `aria-pressed="${session.inspector === "reviews"}"` })}
    </div>
    <div class="inspector-body" data-scroll="inspector">
      ${session.inspector === "comments" ? `
        <div class="inspector-context"><span>On this file</span>${action("comment", "Add comment", { glyph: "plus", className: "text-button" })}</div>
        ${notes.map((note) => threadCard(note)).join("") || '<div class="empty-state"><span class="feature-icon">' + icon("message-square") + '</span><strong>No threads on this file</strong><span>Select a code line to leave a note.</span></div>'}
        <div class="inspector-info">${icon("lock-keyhole")}<p>Draft notes stay local until you publish them.</p></div>` : session.inspector === "reviews" ? reviewEntries() : `
        <div class="inspector-navigation" aria-label="Navigation tools">${navigationTools()}</div>
        ${session.codeNavigation ? navigationBody(session.codeNavigation) : '<p class="empty">Select a symbol or browse the file outline.</p>'}
      `}
    </div>
  </aside>`;
}

function reviewPage() {
  const file = currentFile();
  return `<main class="review-page" id="main">
    ${reviewHeader()}${workspaceNav()}
    <nav class="mobile-panels" aria-label="Review panes">
      ${[["files", "Files", "files"], ["code", "Code", "code-2"], ["inspector", "Review", "message-square"]].map(([value, name, glyph]) =>
        action("mobile", name, { glyph, value, className: session.mobile === value ? "selected" : "", extra: `aria-pressed="${session.mobile === value}"` })).join("")}
    </nav>
    <div class="workbench mobile-${session.mobile} ${data.settings.filesCollapsed ? "files-collapsed" : ""} ${data.settings.inspectorCollapsed ? "inspector-collapsed" : ""}">
      ${fileList()}
      ${data.settings.filesCollapsed ? `<div class="file-rail">${filePanelToggle(true)}</div>` : ""}
      <section class="editor region" data-region="editor" aria-label="Code review editor" tabindex="0">
        ${editorTabs()}${fileHeading(file)}${lineSelectionBar()}
        <div class="editor-scroll" data-scroll="code">
          ${session.view === "history" ? historyContent(file) : session.view === "diff" ? diffContent(file.diff) : sourceContent(file, session.view === "blame")}
        </div>
      </section>
      ${inspector()}
      ${data.settings.inspectorCollapsed ? `<div class="inspector-rail">${inspectorToggle(true)}</div>` : ""}
    </div>
    <footer class="statusbar">
      <div>${labelIcon("git-branch", currentPull().branch, "status-branch")}</div>
      <div><span class="status-position">${session.side === "LEFT" ? "Old" : "Ln"} ${session.line}, Col ${session.column + 1}</span><span class="status-separator"></span>${action("shortcuts", data.settings.vim ? "Vim · Normal" : "Shortcuts", { glyph: "keyboard", className: "status-shortcuts" })}</div>
    </footer>
  </main>`;
}

const settingSections = [
  ["review", "Review", "git-pull-request"], ["github", "GitHub", "github"],
  ["keyboard", "Keyboard shortcuts", "keyboard"], ["appearance", "Appearance", "palette"],
];

function choice(name, value, title, description, glyph, current) {
  return `<label class="choice ${value === current ? "selected" : ""}">
    <input type="radio" name="${name}" value="${value}" ${value === current ? "checked" : ""}>
    <span class="choice-icon">${icon(glyph)}</span><span class="choice-copy"><strong>${title}</strong><small>${description}</small></span>
  </label>`;
}

function settingRow(title, description, control, labelFor = "") {
  return `<div class="setting-row"><div>${labelFor ? `<label for="${labelFor}">${title}</label>` : `<strong>${title}</strong>`}<p>${description}</p></div>${control}</div>`;
}

function switchControl(name, value, label) {
  return `<input class="switch" id="setting-${name}" type="checkbox" role="switch" data-setting="${name}" aria-label="${html(label)}" ${value ? "checked" : ""}>`;
}

function settingsPage() {
  const settings = data.settings;
  const section = session.section;
  let body = "";
  if (section === "review") body = `
    <h2>Review defaults</h2><p>Choose how pull requests open in your workspace.</p>
    <fieldset class="settings-card"><legend>Default Viewed behavior</legend><div class="choice-grid">
      ${choice("mode", "local", "Browser only", "Keep Viewed checks in this browser.", "lock-keyhole", settings.mode)}
      ${choice("mode", "github", "Share with GitHub", "Share Viewed checks with the GitHub PR preview.", "refresh-cw", settings.mode)}
    </div></fieldset>
    <section class="settings-card"><h3>Editor</h3>
      ${settingRow("Default diff layout", "Applied when you open a pull request.", `<select id="default-layout" data-setting="layout"><option value="unified" ${settings.layout === "unified" ? "selected" : ""}>Unified</option><option value="split" ${settings.layout === "split" ? "selected" : ""}>Side by side</option></select>`, "default-layout")}
    </section>`;
  if (section === "github") body = `
    <h2>GitHub</h2><p>Control where review changes are saved and who can see them.</p>
    <section class="settings-card"><h3>Preview connection</h3>
      ${settingRow("GitHub preview", "Uses sample pull requests and a simulated GitHub account.", '<span class="pill mint">' + icon("flask-conical") + 'Demo connection</span>')}
      ${settingRow("Open the sample GitHub PR", "Try changing Viewed and review threads from the GitHub side.", action("github", "Open preview", { glyph: "arrow-up-right", className: "button secondary" }))}
    </section>
    <section class="settings-card"><h3>Publishing</h3>
      ${settingRow("Inline comments", "Draft here, then choose which comments to post.", '<span class="pill">' + icon("lock-keyhole") + 'Manual publish</span>')}
      ${settingRow("Viewed for this pull request", "Choose where this PR’s file checkmarks are saved.", `<select id="pr-viewed" data-pr-viewed><option value="local" ${viewedMode() === "local" ? "selected" : ""}>Browser only</option><option value="github" ${viewedMode() === "github" ? "selected" : ""}>Share with GitHub</option></select>`, "pr-viewed")}
    </section>`;
  if (section === "keyboard") body = `
    <h2>Keyboard shortcuts</h2><p>Navigate the review panel with a Vim-style keymap.</p>
    <section class="settings-card">
      ${settingRow("Vim navigation", "Use the review keymap while navigating files and code.", switchControl("vim", settings.vim, "Vim navigation"), "setting-vim")}
    </section>
    <section class="settings-card"><div class="settings-card-header"><h3>Review keymap</h3>${action("reset-keys", "Reset to defaults", { className: "text-button", glyph: "rotate-ccw" })}</div>
      <div class="key-list">${shortcuts.map(([id, title]) => `<div class="key-row">
        <span>${title}</span><span class="key-pair">${keys(binding(id))}</span>
        ${action("edit-key", "", { glyph: "pencil", label: `Edit shortcut for ${title}`, value: id, className: "icon-button" })}
      </div>`).join("")}</div>
    </section>`;
  if (section === "appearance") body = `
    <h2>Appearance</h2><p>Set the color theme for review and settings.</p>
    <fieldset class="settings-card"><legend>Color theme</legend><div class="choice-grid themes">
      ${choice("theme", "dark", "Dark", "Dark surfaces and muted syntax colors.", "moon", settings.theme)}
      ${choice("theme", "light", "Light", "Light surfaces and high-contrast text.", "sun", settings.theme)}
      ${choice("theme", "system", "System", "Follow this device’s appearance.", "monitor", settings.theme)}
    </div></fieldset>`;
  return `<main class="settings-page" id="main">
    <aside class="settings-sidebar" aria-label="Settings navigation">
      ${action("back-review", "Back to review", { glyph: "arrow-left", className: "button ghost-button back-review" })}
      <h1>Settings</h1>
      <nav>${settingSections.map(([id, label, glyph]) => `<a href="#/settings/${id}" class="${section === id ? "selected" : ""}" ${section === id ? 'aria-current="page"' : ""}>${icon(glyph)}<span>${label}</span></a>`).join("")}</nav>
    </aside>
    <div class="settings-main">${body}</div>
  </main>`;
}

function githubPage() {
  const pull = currentPull();
  const remote = review();
  return `<main class="github-page" id="main"><div class="github-inner">
    <div class="github-banner">${icon("flask-conical")}<div><strong>GitHub preview</strong><span>Sample PR · changes are simulated in this browser.</span></div>
      ${action("back-review", "Back to Paseo", { glyph: "arrow-left", className: "button secondary" })}
    </div>
    <div class="github-title"><span class="dim">northstar / gateway · Pull request #${pull.id}</span><h1>${html(pull.title)}</h1></div>
    <section class="settings-card"><div class="settings-card-header"><h2>Reviews</h2></div>
      ${reviewEntries({ githubOnly: true })}
    </section>
    <section class="settings-card"><div class="settings-card-header"><h2>Files changed</h2><span class="pill mint">${remote.githubViewed.length} / ${pull.files.length} viewed</span></div>
      ${pull.files.map((file) => `<div class="remote-file">
        ${labelIcon("file-code-2", file.path)}
        <label><input type="checkbox" data-remote-file="${html(file.path)}" ${remote.githubViewed.includes(file.path) ? "checked" : ""}> Viewed</label>
      </div>`).join("")}
    </section>
    <section class="settings-card"><div class="settings-card-header"><h2>Review threads</h2>
      ${action("remote-comment", "Add sample comment", { glyph: "message-square-plus", className: "button secondary" })}</div>
      <div class="remote-threads">${remote.threads.map((thread) => threadCard(thread, { canPublish: false })).join("") || '<p class="empty">No published comments.</p>'}</div>
    </section>
  </div></main>`;
}

function render({ fresh = false } = {}) {
  const scrollPositions = new Map(Array.from(root.querySelectorAll("[data-scroll]"), (element) =>
    [element.dataset.scroll, [element.scrollTop, element.scrollLeft]]));
  const focused = document.activeElement;
  const editorFocused = focused?.matches(".editor");
  const focusAction = root.contains(focused) && focused.dataset?.action ? { ...focused.dataset } : null;
  syncTheme();
  const body = session.route === "settings" ? settingsPage() : session.route === "github" ? githubPage() : reviewPage();
  root.innerHTML = `<a href="#main" class="skip-link">Skip to content</a>${session.route === "review" ? "" : header()}${body}`;
  if (!fresh) {
    root.querySelectorAll("[data-scroll]").forEach((element) => {
      const [top, left] = scrollPositions.get(element.dataset.scroll) || [0, 0];
      element.scrollTo(left, top);
    });
    if (editorFocused) focusEditor();
    else if (focusAction) Array.from(root.querySelectorAll("[data-action]")).find((element) => Object.entries(focusAction).every(([key, value]) => element.dataset[key] === value))?.focus({ preventScroll: true });
  }
}

function focusEditor() {
  root.querySelector(".editor")?.focus({ preventScroll: true });
}

function revealLine(block = "nearest") {
  const selected = root.querySelector(`[data-line="${session.side}:${session.line}"].line-selected`);
  (selected?.querySelector(".code-caret") || selected)?.scrollIntoView({ block, inline: "nearest" });
}

function revealCurrentHunk() {
  const editor = root.querySelector("[data-scroll=code]");
  const hunk = editor?.querySelector(".line-selected")?.closest(".diff-hunk");
  if (!hunk) return;
  editor.scrollTop += hunk.getBoundingClientRect().top - editor.getBoundingClientRect().top;
}

function selectFile(path, { keepView = false } = {}) {
  const file = currentPull().files.find((entry) => entry.path === path);
  if (!file) return;
  session.path = path;
  session.lineRange = null;
  session.selectionStep = -1;
  session.sourceSide = "RIGHT";
  session.collapsed.delete(path.slice(0, path.lastIndexOf("/")));
  if (!keepView && session.view === "history") { session.view = "diff"; session.commit = ""; }
  const first = file.diff.rows.find((row) => row.kind !== "context" && row.new) || file.diff.rows[0];
  session.side = first?.new ? "RIGHT" : "LEFT";
  session.line = first?.new ?? first?.old ?? 1;
  session.column = first?.text.search(/\S/);
  if (!(session.column >= 0)) session.column = 0;
  session.symbol = symbolNames.find((symbol) => file.after.some((text) => text.includes(symbol))) || "";
  session.mobile = "code";
}

function activateFile(path) {
  selectFile(path);
  render();
  root.querySelector("[data-scroll=code]")?.scrollTo(0, 0);
}

function changeView(view, { side = "RIGHT" } = {}) {
  session.view = view;
  session.lineRange = null;
  session.commit = "";
  session.mobile = "code";
  if (view === "source" || view === "blame") {
    session.sourceSide = side;
    if (session.side === "LEFT" && side === "RIGHT") {
      const rows = currentFile().diff.rows;
      const oldIndex = rows.findIndex((row) => row.old === session.line);
      const context = rows.slice(Math.max(oldIndex, 0)).find((row) => row.new);
      session.line = context?.new || currentFile().after.length || 1;
      session.column = 0;
    }
    session.side = side;
    const source = side === "LEFT" ? currentFile().before : currentFile().after;
    session.column = Math.min(session.column, source[session.line - 1]?.length ?? 0);
  }
  render();
  if (view !== "history") focusEditor();
  revealLine("center");
}

function setLine(encoded, symbol, column = session.column) {
  const [side, number] = encoded.split(":");
  session.side = side;
  session.line = Number(number);
  const file = currentFile();
  const text = (side === "RIGHT" ? file.after : file.before)[session.line - 1] || "";
  session.column = Math.min(Math.max(0, column), text.length);
  session.selectionStep = -1;
  session.lineRange = null;
  session.symbol = symbol ?? caretPoint()?.name ?? "";
}

function rangeAnchor(side, fallback) {
  if (session.lineRange?.side === side) return `${side}:${session.lineRange.anchor}`;
  return session.side === side ? `${side}:${session.line}` : fallback;
}

function selectLineRange(origin, target) {
  const [side, anchor] = origin.split(":");
  const [endSide, end] = target.split(":");
  if (side !== endSide) return;
  setLine(target, undefined, 0);
  session.lineRange = { side, anchor: Number(anchor), end: Number(end) };
}

function selectLineFromGutter(target, event) {
  const side = target.split(":")[0];
  const touchExtend = (event.pointerType === "touch" || compactReview.matches) && session.lineRange?.side === side &&
    session.lineRange.anchor === session.lineRange.end;
  const origin = event.shiftKey || touchExtend ? rangeAnchor(side, target) : target;
  selectLineRange(origin, target);
  render();
  focusEditor();
}

function clearLineRange() {
  session.lineRange = null;
  render();
  focusEditor();
}

function reviewLocation() {
  const { path, view, side, sourceSide, line, column, symbol, expanded, mobile, commit, lineRange } = session;
  const editor = root.querySelector("[data-scroll=code]");
  return { path, view, side, sourceSide, line, column, symbol, expanded, mobile, commit, lineRange,
    top: editor.scrollTop, left: editor.scrollLeft };
}

function revisitLocation(forward = false) {
  const from = forward ? session.locationsForward : session.locationsBack;
  const to = forward ? session.locationsBack : session.locationsForward;
  const target = from.pop();
  if (!target) return;
  to.push(reviewLocation());
  const { top, left, ...position } = target;
  Object.assign(session, position, { selectionStep: -1 });
  render();
  focusEditor();
  root.querySelector("[data-scroll=code]").scrollTo(left, top);
}

function openLocation({ path, line, column = 0, side = session.side }) {
  if (!currentPull().files.some((file) => file.path === path)) return;
  session.locationsBack.push(reviewLocation());
  session.locationsForward.length = 0;
  if (dialog.open) dialog.close();
  selectFile(path, { keepView: true });
  setLine(`${side}:${line}`, undefined, column);
  for (const fold of codeIndex(side)?.folds ?? []) {
    if (line > fold.start && line <= fold.end) session.folds.delete(`${session.id}:${side}:${path}:${fold.start}`);
  }
  changeView("source", { side });
}

function navigationTools() {
  return [["outline", "File outline", "file-text"], ["workspace", "Workspace symbols", "search"], ["problems", "Problems", "circle"]]
    .map(([kind, label, glyph]) => action("navigation", label, { value: kind, glyph, className: "button secondary" })).join("");
}

function navigationResult(location, index, kind) {
  const label = kind === "references" ? "Reference"
    : location.label || ({ definitions: "Definition", declarations: "Declaration", implementations: "Implementation",
      typeDefinitions: "Type definition", parents: "Supertype", children: "Subtype" })[kind] || "Location";
  const file = location.path.split("/").at(-1);
  const detail = location.severity ? `${location.severity} · TS${location.code}`
    : [location.kind, kind === "references" && location.label, location.sites ? `${location.sites.length} call sites` : ""].filter(Boolean).join(" · ");
  return `<div class="navigation-result-row" style="--depth:${location.depth || 0}">
    <button type="button" class="symbol-result" data-action="nav-open" data-value="${index}">
      ${icon(kind === "problems" ? "circle" : "corner-up-right")}
      <span><strong>${html(label)} · ${html(file)}:${location.line}</strong>
      <code>${html(location.severity ? location.label : location.text || location.path)}</code>
      ${detail ? `<small>${html(detail)}</small>` : ""}</span>
    </button>
    ${action("nav-peek", "", { glyph: "file-text", label: `Preview ${file} line ${location.line}`, className: "icon-button", value: index })}
  </div>`;
}

function previewLocation(state) {
  const location = state.results[state.preview];
  if (!location) return "";
  const file = currentPull().files.find(({ path }) => path === location.path);
  const lines = state.side === "LEFT" ? file?.before : file?.after;
  if (!lines) return "";
  const from = Math.max(1, location.line - 2);
  const snippet = lines.slice(from - 1, location.line + 2).map((line, offset) =>
    `<span class="${from + offset === location.line ? "peek-current" : ""}"><i>${from + offset}</i><code>${html(line || " ")}</code></span>`).join("");
  const graph = directions.some((options) => options.some(([kind]) => state.kind === kind)) || state.kind === "methods";
  const sites = location.sites?.map((site, index) =>
    action("nav-site", `${site.path.split("/").at(-1)}:${site.line}`, { value: index, className: "button secondary" })).join("") ?? "";
  return `<section class="navigation-peek" aria-label="Code preview">
    <div class="peek-path" title="${html(location.path)}">${html(location.path)}:${location.line}</div>
    <pre>${snippet}</pre>
    <div class="peek-actions">
      ${action("nav-open", "Open source", { value: state.preview, glyph: "arrow-up-right", className: "button secondary" })}
      ${graph ? action("nav-expand", "Explore from here", { value: state.preview, className: "button secondary" }) : ""}
    </div>
    ${sites ? `<div class="peek-actions" aria-label="Call sites">${sites}</div>` : ""}
  </section>`;
}

function navigationList(state) {
  const query = state.query?.trim().toLowerCase();
  const filtered = state.results.map((location, index) => ({ location, index })).filter(({ location }) =>
    (!state.access || state.access === location.label) &&
    (!query || `${location.label ?? ""} ${location.path} ${location.kind ?? ""}`.toLowerCase().includes(query)));
  return filtered.map(({location, index}) => navigationResult(location, index, state.kind)).join("") ||
    `<p class="empty">${state.kind === "problems" ? "No diagnostics in this version." : query ? "No matching symbols." : "No results in this version."}</p>`;
}

function navigationBody(state) {
  const { kind, point } = state;
  const choice = directions.find((options) => options.some(([value]) => value === kind));
  const details = kind === "quickInfo" || kind === "signature";
  const text = kind === "signature" && point?.signature.length ? point.signature.join("\n") : point?.info;
  return `<div class="code-navigation-content">
    ${point && !["outline", "workspace", "problems"].includes(kind) ?
      `<div class="navigation-subject"><code>${html(point.name)}</code><span>${state.side === "LEFT" ? "Base" : "Current"}</span></div>` : ""}
    ${choice ? `<div class="navigation-directions" aria-label="${html(navigationTitles[kind])}">${choice.map(([value, name]) =>
      action("nav-direction", name, { value, className: "button secondary", extra: `aria-pressed="${value === kind}"` })).join("")}</div>` : ""}
    ${kind === "references" && state.results.length ? `<div class="navigation-directions" aria-label="Reference access">${[["", "All"], ["Read", "Reads"], ["Write", "Writes"]].map(([value, name]) =>
      action("nav-access", name, { value, className: "button secondary", extra: `aria-pressed="${value === (state.access ?? "")}"` })).join("")}</div>` : ""}
    ${details ? `<pre class="quick-info">${html(text || "No type information at this position.")}</pre>
      ${point?.documentation ? `<p class="navigation-doc">${html(point.documentation)}</p>` : ""}` : `
      ${kind === "workspace" ? `<label class="symbol-filter"><span>Find by symbol or path</span><input type="search" data-nav-query value="${html(state.query ?? "")}" autocomplete="off"></label>` : ""}
      <div class="navigation-preview-slot">${previewLocation(state)}</div>
      <div class="symbol-results" data-navigation-results>${navigationList(state)}</div>`}
  </div>`;
}

function renderNavigation() {
  const state = session.codeNavigation;
  if (compactReview.matches || data.settings.inspectorCollapsed) {
    showDialog(navigationTitles[state.kind], navigationBody(state), {
      glyph: "code-2", className: "symbol-sheet",
      focus: state.kind === "workspace" ? "[data-nav-query]" : ".symbol-result",
    });
  } else {
    if (dialog.open) dialog.close();
    session.inspector = "symbols";
    render();
    if (state.kind === "workspace") root.querySelector("[data-nav-query]")?.focus({ preventScroll: true });
  }
}

function explore(kind, { point = selectedPoint(), path = currentFile().path, side = session.side, jump = false } = {}) {
  const file = codeIndex(side, path);
  const workspace = workspaceIndex(session.id, side);
  const results = resultsFor(kind, { point, file, workspace }) ?? [];
  if (jump && results.length === 1) {
    openLocation({ ...results[0], side });
    return;
  }
  session.codeNavigation = { kind, point, path, side, results, preview: kind === "peek" ? 0 : -1 };
  renderNavigation();
}

function showReferences() {
  explore("references");
}

function jumpToSymbol(kind) {
  explore(kind === "definition" ? "definitions" : "implementations", { jump: true });
}

function expandCodeSelection() {
  if (dialog.open) dialog.close();
  const point = caretPoint();
  if (!point?.ranges.length) return;
  if (session.view === "diff") changeView("source", { side: session.side });
  const step = Math.min(session.selectionStep + 1, point.ranges.length - 1);
  const bounds = point.ranges[step];
  const endpoint = (line, column) => {
    const code = root.querySelector(`[data-line="${session.side}:${line}"] > code`);
    if (!code) return null;
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (column <= node.length) return [node, column];
      column -= node.length;
    }
    return [code, code.childNodes.length];
  };
  for (const fold of codeIndex()?.folds ?? []) {
    if (fold.start < bounds.endLine && fold.end >= bounds.line) session.folds.delete(`${session.id}:${session.side}:${currentFile().path}:${fold.start}`);
  }
  render();
  const start = endpoint(bounds.line, bounds.column);
  const end = endpoint(bounds.endLine, bounds.endColumn);
  if (!start || !end) return;
  focusEditor();
  const range = document.createRange();
  range.setStart(...start);
  range.setEnd(...end);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  session.selectionStep = step;
}

function visitProblem(step) {
  const results = workspaceIndex(session.id, session.side).flatMap((file) => file.problems);
  if (!results.length) { explore("problems"); return; }
  const cursor = results.findIndex(({ path, line }) => path === currentFile().path && line === session.line);
  const index = cursor < 0 ? (step > 0 ? 0 : results.length - 1) : (cursor + step + results.length) % results.length;
  openLocation(results[index]);
}

function openSymbolMenu() {
  if (session.view === "history") return;
  const point = selectedPoint();
  showDialog("Symbol actions", `<div class="symbol-menu">
    ${availableSymbolCommands(point, codeIndex()).map(([value, label, glyph]) => action("symbol-command", label, { value, glyph, className: "symbol-command" })).join("")}
  </div><div class="symbol-menu-tools">
    ${navigationTools()}
    ${action("toggle-hints", "Inlay hints & CodeLens", { glyph: "code-2", className: "button secondary", extra: `aria-pressed="${session.showHints}"` })}
    ${action("expand-selection", "Expand code selection", { glyph: "unfold-vertical", className: "button secondary" })}
  </div>`, { description: point?.name, glyph: "code-2", className: "symbol-sheet", focus: ".symbol-command, .symbol-menu-tools button" });
}

function toggleViewed(path, remote = false) {
  const target = remote ? review().githubViewed : viewed();
  const index = target.indexOf(path);
  if (index < 0) target.push(path);
  else target.splice(index, 1);
  persist();
  render();
  toast(index < 0 ? "File marked Viewed." : "File marked unviewed.");
}

let pendingComment;
const unsavedComments = new Map();

function showDialog(title, content, { description = "", glyph = "git-pull-request", focus, className = "" } = {}) {
  dialog.className = className;
  if (!dialog.open) dialogReturnFocus = document.activeElement;
  dialog.innerHTML = `<div class="dialog-shell"><div class="dialog-head">
    <span class="feature-icon">${icon(glyph)}</span>
    ${action("close-dialog", "", { glyph: "x", label: "Close dialog", className: "icon-button" })}
    <h2 id="dialog-title">${html(title)}</h2>
    ${description ? `<p>${html(description)}</p>` : ""}
  </div>${content}</div>`;
  if (!dialog.open) dialog.showModal();
  (focus && dialog.querySelector(focus) || dialog.querySelector(".dialog-head button"))?.focus();
}

function openPullDialog() {
  showDialog("Open a pull request", `
    <form data-form="pull" class="dialog-form">
      <label for="pull-url">GitHub PR URL or number</label>
      <div class="input-row"><input id="pull-url" name="url" placeholder="northstar/gateway/pull/142" required>
        <button type="submit" class="button primary">Open</button></div>
      <p class="form-error" role="alert" hidden></p>
    </form>
    <div class="dialog-list"><h3>Sample pull requests</h3>${Object.values(pulls).map((pull) =>
      action("sample-pr", pull.title, { value: pull.id, glyph: "git-pull-request", className: "sample-pull" })
        .replace("</button>", `<span class="mono dim">#${pull.id}</span>${icon("arrow-right")}</button>`)
    ).join("")}</div>`, { description: "Check out a pull request in a dedicated review workspace. This preview includes two sample PRs.", focus: "#pull-url" });
}

function commentAnchor(file, side, from, to) {
  const startLine = Math.min(from, to);
  const line = Math.max(from, to);
  const field = side === "LEFT" ? "old" : "new";
  const first = file.diff.rows.findIndex((row) => row[field] === startLine);
  const last = file.diff.rows.findIndex((row) => row[field] === line);
  const inDiff = file.diff.chunks.some(({ start, end }) => first >= start && last < end && last >= first);
  return { startLine, line, inDiff };
}

function commentCaption(comment) {
  const version = comment.side === "LEFT" ? "Base version" : "PR version";
  return `${comment.path}:${lineSpan(comment)} · ${version}${comment.inDiff ? "" : " · Local only"}`;
}

function readCommentForm(form) {
  if (!pendingComment || pendingComment.remote) return pendingComment;
  const start = form.elements.startLine.valueAsNumber;
  const end = form.elements.endLine.valueAsNumber;
  if (!Number.isInteger(start) || !Number.isInteger(end) || !form.elements.startLine.validity.valid || !form.elements.endLine.validity.valid) return null;
  const file = currentPull().files.find((entry) => entry.path === pendingComment.path);
  if (!file) return null;
  return { ...pendingComment, ...commentAnchor(file, pendingComment.side, start, end) };
}

function openComment({ remote = false } = {}) {
  if (session.view === "history" && !remote) { toast("Open the current PR diff to add an inline comment."); return; }
  const file = currentFile();
  const range = remote ? null : session.lineRange;
  let side = range?.side ?? session.side;
  let anchor = commentAnchor(file, side, range?.anchor ?? session.line, range?.end ?? session.line);
  if (remote && !anchor.inDiff) {
    const changed = file.diff.rows.find((row) => row.kind === "add" || row.kind === "del");
    if (!changed) { toast("Choose a changed file for the sample comment."); return; }
    side = changed.new ? "RIGHT" : "LEFT";
    const number = changed.new ?? changed.old;
    anchor = commentAnchor(file, side, number, number);
  }
  const max = (side === "LEFT" ? file.before : file.after).length;
  if (!max) { toast("Choose a line in the file to comment."); return; }
  pendingComment = { path: file.path, side, remote, ...anchor };
  const draftKey = `${session.id}/${pendingComment.path}:${side}:${lineSpan(anchor)}:${remote}`;
  pendingComment.draftKey = draftKey;
  const draft = unsavedComments.get(draftKey);
  const initial = { ...pendingComment, ...(draft?.anchor ?? {}) };
  showDialog(remote ? "Add a GitHub comment" : initial.startLine === initial.line ? "Add a line comment" : "Add a range comment", `
    <form class="dialog-form comment-form" data-form="comment">
      ${remote ? "" : `<fieldset class="comment-line-fields"><legend>Lines</legend>
        <label for="comment-start-line">Start line<input id="comment-start-line" name="startLine" type="number" inputmode="numeric" min="1" max="${max}" value="${initial.startLine}" required></label>
        <label for="comment-end-line">End line<input id="comment-end-line" name="endLine" type="number" inputmode="numeric" min="1" max="${max}" value="${initial.line}" required></label>
      </fieldset>`}
      <label for="comment-body">Comment</label>
      <textarea id="comment-body" name="body" rows="5" placeholder="Leave a note about the selected code…" required>${html(draft?.body ?? "")}</textarea>
      <div class="dialog-footer">${action("close-dialog", "Cancel", { className: "button secondary" })}
        <button class="button primary" type="submit">${icon(remote ? "send" : "lock-keyhole")}${remote ? "Post to GitHub preview" : "Save local draft"}</button></div>
    </form>`, { description: commentCaption(initial), glyph: "message-square-plus", focus: compactReview.matches && !remote ? ".dialog-head button" : "#comment-body" });
}

function saveComment(body) {
  if (!pendingComment || !body.trim()) return;
  const { path, side, line, startLine, remote, inDiff, draftKey } = pendingComment;
  const note = {
    id: crypto.randomUUID(), path, side, line, ...(startLine !== line ? { startLine } : {}), inDiff, body: body.trim(),
    date: "Just now", origin: remote ? "github" : "local",
    author: remote ? "Alex Morgan" : "You", initials: remote ? "AM" : "Y", tone: remote ? "blue" : "mint",
  };
  const comments = remote ? review().threads : review().notes;
  comments.push(note);
  unsavedComments.delete(draftKey);
  pendingComment = undefined;
  session.lineRange = null;
  dialog.close();
  session.inspector = "comments";
  if (session.route === "review") session.mobile = "inspector";
  persist();
  render();
  toast(remote ? "Posted in GitHub preview." : "Local draft saved.");
}

function updateReviewForm(form) {
  const needsSummary = form.elements.decision.value === "changes";
  form.elements.summary.setAttribute("aria-required", String(needsSummary));
  form.querySelector("[data-summary-requirement]").textContent = needsSummary ? "Required" : "Optional";
}

function openReviewDialog(noteId) {
  const notes = review().notes.filter((note) => note.inDiff !== false && (!noteId || note.id === noteId));
  showDialog("Publish to PR", `
    <form class="dialog-form review-form" data-form="review">
      <div class="review-summary-field">
        <label for="review-summary">Review summary <small data-summary-requirement>Optional</small></label>
        <textarea id="review-summary" name="summary" rows="3" placeholder="Share your overall feedback…"></textarea>
      </div>
      <fieldset class="review-verdicts"><legend>Review decision</legend>
        ${Object.entries(reviewDecisions).map(([value, { title, detail, glyph }]) => `
          <label class="review-verdict ${value}"><input type="radio" name="decision" value="${value}" ${value === "comment" ? "checked" : ""}>
            ${icon(glyph)}<span><strong>${title}</strong><small>${detail}</small></span>
          </label>`).join("")}
      </fieldset>
      ${notes.length ? `<details class="review-drafts" ${notes.length < 3 ? "open" : ""}><summary>Inline drafts <span>${notes.length}</span></summary>
        ${notes.map((note) => `<label class="publish-item"><input type="checkbox" name="draft" value="${html(note.id)}" checked>
          <span><strong>${html(note.path)}:${lineSpan(note)}</strong><small>${html(note.body)}</small></span>
        </label>`).join("")}</details>` : ""}
      <p class="form-error" role="alert" hidden></p>
      <div class="dialog-footer">${action("close-dialog", "Cancel", { className: "button secondary" })}
        <button class="button primary" type="submit">${icon("send")}Publish review</button></div>
    </form>`, { description: `GitHub preview · PR #${session.id}`, glyph: "send" });
  updateReviewForm(dialog.querySelector("form"));
}

function publishDrafts(record, notes) {
  record.threads.push(...notes.map((note) => ({ ...note, origin: "github" })));
  const ids = new Set(notes.map((note) => note.id));
  record.notes = record.notes.filter((note) => !ids.has(note.id));
}

function submitReview(form, fields) {
  const decision = fields.get("decision");
  if (!Object.hasOwn(reviewDecisions, decision)) return;
  const body = fields.get("summary").trim();
  const record = review();
  const selected = new Set(fields.getAll("draft"));
  const notes = record.notes.filter((note) => selected.has(note.id) && note.inDiff !== false);
  if (!body && (decision === "changes" || (decision === "comment" && !notes.length))) {
    showFormError(form, decision === "changes" ? "Add a summary explaining the changes you’re requesting." : "Add a summary or include an inline draft.");
    form.elements.summary.focus();
    return;
  }
  (record.submissions ??= []).push({ decision, destination: "github", body, noteIds: notes.map((note) => note.id), date: new Date().toISOString() });
  publishDrafts(record, notes);
  session.inspector = "reviews";
  if (compactReview.matches) session.mobile = "inspector";
  persist();
  dialog.close();
  render();
  const tab = root.querySelector('[data-action="inspector"][data-value="reviews"]');
  (tab?.offsetWidth ? tab : root.querySelector('[data-action="publish-review"]'))?.focus({ preventScroll: true });
  toast("Review published to GitHub preview.");
}

function openShortcutDialog() {
  showDialog("Keyboard shortcuts", `<div class="shortcut-reference">${shortcuts.map(([id, title]) =>
    `<div><span>${title}</span><span class="key-pair">${keys(binding(id))}</span></div>`).join("")}</div>
    <div class="dialog-footer">${action("keyboard-settings", "Customize shortcuts", { className: "button secondary", glyph: "settings-2" })}
    ${action("close-dialog", "Done", { className: "button primary" })}</div>`,
  { description: data.settings.vim ? "Vim keys apply in the review workspace while navigating." : "Vim navigation is disabled in Settings.", glyph: "keyboard" });
}

function openKeyDialog(id) {
  const [, title] = shortcuts.find(([name]) => name === id);
  showDialog("Edit shortcut", `<form data-form="shortcut" data-key="${id}" class="dialog-form">
    <label for="shortcut-key">${html(title)}</label><input id="shortcut-key" name="binding" value="${html(binding(id))}" maxlength="24" autocomplete="off" aria-describedby="key-help">
    <p id="key-help" class="field-note">Use a single key or two keys separated by a space, such as Space v. Clear the field to unassign it.</p>
    <p class="form-error" role="alert" hidden></p>
    <div class="dialog-footer">${action("close-dialog", "Cancel", { className: "button secondary" })}<button type="submit" class="button primary">Save shortcut</button></div>
  </form>`, { glyph: "keyboard", focus: "#shortcut-key" });
  dialog.querySelector("#shortcut-key").select();
}

function worktreeDialog() {
  const pull = currentPull();
  showDialog("Review worktree", `<dl class="worktree-details"><div><dt>Repository</dt><dd>northstar/gateway</dd></div>
    <div><dt>Branch</dt><dd>${html(pull.branch)}</dd></div><div><dt>Commit</dt><dd>${pull.head}</dd></div>
    <div><dt>Demo path</dt><dd>worktrees/gateway/pr-${pull.id}</dd></div></dl>
    <div class="dialog-footer">${action("open-pr", "Open another PR", { className: "button secondary" })}${action("close-dialog", "Done", { className: "button primary" })}</div>`,
  { description: "The review shows the checked-out PR version of each source file.", glyph: "folder-git-2" });
}

function openSample(id) {
  dialog.close();
  navigate("review", id);
  toast(`PR #${id} ready in the review workspace.`);
}

function showFormError(form, message) {
  const error = form.querySelector(".form-error");
  error.textContent = message;
  error.hidden = false;
}

function openThread(id) {
  const note = [...review().notes, ...review().threads].find((entry) => entry.id === id);
  if (!note) return;
  if (session.route === "github") {
    navigate("review");
    requestAnimationFrame(() => openThread(id));
    return;
  }
  selectFile(note.path);
  session.view = note.inDiff === false ? "source" : "diff";
  if (session.view === "source") session.sourceSide = note.side;
  setLine(`${note.side}:${note.line}`);
  if (note.startLine) session.lineRange = { side: note.side, anchor: note.startLine, end: note.line };
  render();
  revealLine("center");
}

function focusFilter() {
  if (session.mobile !== "files" && compactReview.matches) {
    session.mobile = "files";
    render();
  }
  if (!compactReview.matches && data.settings.filesCollapsed) {
    data.settings.filesCollapsed = false;
    persist();
    render();
  }
  root.querySelector("#file-filter")?.focus();
}

const handlers = {
  "open-pr": openPullDialog,
  "sample-pr": (value) => openSample(Number(value)),
  "back-review": () => navigate("review"),
  "settings": () => navigate("settings", "review"),
  "keyboard-settings": () => { dialog.close(); navigate("settings", "keyboard"); },
  "github": () => { if (dialog.open) dialog.close(); navigate("github"); },
  "worktree": worktreeDialog,
  "shortcuts": openShortcutDialog,
  "edit-key": openKeyDialog,
  "reset-keys": () => { data.settings.keys = {}; persist(); render(); toast("Default shortcuts restored."); },
  "close-dialog": () => dialog.close(),
  "workspace-tab": changeView,
  "editor-tab": changeView,
  "open-source": () => changeView("source"),
  "layout": (value) => { session.layout = value; render(); revealLine(); },
  "expand-context": () => { session.expanded = !session.expanded; render(); revealLine(); },
  "filter": focusFilter,
  "toggle-file-panel": () => {
    data.settings.filesCollapsed = !data.settings.filesCollapsed;
    persist();
    render();
  },
  "close-mobile-files": () => {
    session.mobile = "code";
    render();
    focusEditor();
  },
  "toggle-inspector": () => {
    const collapsed = data.settings.inspectorCollapsed;
    if (!collapsed) session.inspectorScroll = root.querySelector(".inspector-body").scrollTop;
    data.settings.inspectorCollapsed = !collapsed;
    persist();
    render();
    if (collapsed) root.querySelector(".inspector-body").scrollTop = session.inspectorScroll;
    root.querySelector(collapsed ? ".inspector .desktop-collapse" : ".inspector-rail button").focus({ preventScroll: true });
  },
  "close-mobile-inspector": () => {
    session.mobile = "code";
    render();
    focusEditor();
  },
  "file": activateFile,
  "folder": (value) => {
    if (session.collapsed.has(value)) session.collapsed.delete(value);
    else session.collapsed.add(value);
    render();
  },
  "toggle-file": (value) => toggleViewed(value),
  "mobile": (value) => {
    session.mobile = value !== "code" && session.mobile === value ? "code" : value;
    render();
  },
  "inspector": (value) => { session.inspector = value; render(); },
  "comment": () => openComment(),
  "remote-comment": () => openComment({ remote: true }),
  "row-comment": (value, _, event) => {
    const [side, line] = value.split(":");
    if (event.shiftKey || !isInRange(side, Number(line))) selectLineFromGutter(value, event);
  },
  "select-line": (value, _, event) => selectLineFromGutter(value, event),
  "clear-line-range": clearLineRange,
  "publish-review": openReviewDialog,
  "publish-note": openReviewDialog,
  "thread-line": openThread,
  "definition": () => jumpToSymbol("definition"),
  "implementation": () => jumpToSymbol("implementation"),
  "references": showReferences,
  "symbol-menu": openSymbolMenu,
  "symbol-command": (kind) => explore(kind, { jump: ["declarations", "definitions", "implementations", "typeDefinitions", "super"].includes(kind) }),
  "navigation": (kind) => explore(kind),
  "nav-direction": (kind) => explore(kind, session.codeNavigation),
  "nav-access": (value, element) => {
    const state = session.codeNavigation;
    state.access = value;
    state.preview = -1;
    const surface = dialog.open ? dialog : root;
    element.parentElement.querySelectorAll("[data-action=nav-access]").forEach((control) => {
      control.setAttribute("aria-pressed", String(control === element));
    });
    surface.querySelector(".navigation-preview-slot").replaceChildren();
    surface.querySelector("[data-navigation-results]").innerHTML = navigationList(state);
  },
  "nav-open": (value) => openLocation({ ...session.codeNavigation.results[Number(value)], side: session.codeNavigation.side }),
  "nav-site": (value) => {
    const state = session.codeNavigation;
    const site = state.results[state.preview]?.sites?.[Number(value)];
    if (site) openLocation({ ...site, side: state.side });
  },
  "nav-peek": (value) => {
    const state = session.codeNavigation;
    state.preview = Number(value);
    const surface = dialog.open ? dialog : root;
    surface.querySelector(".navigation-preview-slot").innerHTML = previewLocation(state);
    surface.querySelector(".navigation-peek")?.scrollIntoView({ block: "nearest" });
  },
  "nav-expand": (value) => {
    const state = session.codeNavigation;
    const { path, line, column } = state.results[Number(value)];
    const file = codeIndex(state.side, path);
    explore(state.kind, { point: pointAt(file, line, column) ?? null, path, side: state.side });
  },
  "navigate-back": () => revisitLocation(),
  "navigate-forward": () => revisitLocation(true),
  "toggle-hints": () => {
    session.showHints = !session.showHints;
    render();
    openSymbolMenu();
  },
  "fold-code": (value) => {
    const start = Number(value);
    const key = `${session.id}:${session.side}:${currentFile().path}:${start}`;
    if (!session.folds.delete(key)) {
      session.folds.add(key);
      const fold = codeIndex()?.folds.find((entry) => entry.start === start);
      if (fold && session.line > start && session.line <= fold.end) setLine(`${session.side}:${start}`, undefined, 0);
    }
    render();
  },
  "line-references": (value) => {
    const [line, column] = value.split(":").map(Number);
    setLine(`${session.side}:${line}`, undefined, column);
    render();
    showReferences();
  },
  "show-problem": (value, element) => {
    const side = element.closest("[data-line]").dataset.line.split(":")[0];
    setLine(`${side}:${value}`, undefined, 0);
    explore("problems");
  },
  "expand-selection": expandCodeSelection,
  "commit": (value) => { session.commit = value; render(); root.querySelector("[data-scroll=code]").scrollTop = 0; },
  "commit-back": () => { session.commit = ""; render(); },
  "history-current": () => changeView("diff"),
  "commit-file": (value) => { selectFile(value, { keepView: true }); render(); },
  "blame-commit": (value) => { session.view = "history"; handlers.commit(value); },
};

function columnFromPointer(row, event) {
  const code = row.querySelector(":scope > code");
  const position = document.caretPositionFromPoint?.(event.clientX, event.clientY);
  const fallback = position ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = position?.offsetNode || fallback?.startContainer;
  if (!node || !code.contains(node)) return 0;
  const range = document.createRange();
  range.selectNodeContents(code);
  range.setEnd(node, position?.offset ?? fallback.startOffset);
  return range.toString().length;
}

let symbolPress;
let ignorePointerClickUntil = 0;
let lineDrag;

function beginLineDrag(event) {
  if (event.button !== 0 || !event.isPrimary || lineDrag) return;
  const control = event.target.closest(".selectable-line, .line-comment");
  if (!control) return;
  const fromComment = control.classList.contains("line-comment");
  if (event.pointerType === "touch" && !fromComment) return;
  const target = control.dataset.value;
  const side = target.split(":")[0];
  const origin = event.shiftKey ? rangeAnchor(side, target) : target;
  lineDrag = {
    id: event.pointerId, side, origin, end: target, scroller: control.closest(".editor-scroll"),
    fromComment, x: event.clientX, y: event.clientY, startY: event.clientY, moved: false, frame: 0,
  };
  if (fromComment) control.setPointerCapture(event.pointerId);
  if (event.pointerType !== "touch") event.preventDefault();
}

function paintLineDrag(drag) {
  const { top, bottom } = drag.scroller.getBoundingClientRect();
  const y = drag.fromComment ? Math.max(top + 1, Math.min(bottom - 1, drag.y)) : drag.y;
  const row = document.elementFromPoint(drag.x, y)?.closest(".code-row[data-line]");
  const target = row?.dataset.line;
  if (!drag.scroller.contains(row) || !target.startsWith(drag.side + ":") || target === drag.end) return;
  drag.moved = true;
  drag.end = target;
  const range = { side: drag.side, anchor: Number(drag.origin.split(":")[1]), end: Number(target.split(":")[1]) };
  drag.scroller.querySelectorAll(".code-row[data-line]").forEach((element) => {
    const [side, line] = element.dataset.line.split(":");
    element.classList.toggle("line-in-range", isInRange(side, Number(line), range));
  });
}

function scrollLineDrag(drag) {
  drag.frame = 0;
  if (drag !== lineDrag || !drag.scroller.isConnected) return;
  const { top, bottom } = drag.scroller.getBoundingClientRect();
  const direction = drag.y < top + 24 ? -1 : drag.y > bottom - 24 ? 1 : 0;
  const before = drag.scroller.scrollTop;
  drag.scroller.scrollTop += direction * 8;
  if (drag.scroller.scrollTop === before) return;
  paintLineDrag(drag);
  drag.frame = requestAnimationFrame(() => scrollLineDrag(drag));
}

function updateLineDrag(event) {
  const drag = lineDrag;
  if (!drag || drag.id !== event.pointerId) return;
  if (!drag.fromComment) drag.x = event.clientX;
  drag.y = event.clientY;
  paintLineDrag(drag);
  if (drag.fromComment && !drag.frame && Math.abs(drag.y - drag.startY) > 5) {
    drag.frame = requestAnimationFrame(() => scrollLineDrag(drag));
  }
}

function finishLineDrag(event) {
  const drag = lineDrag;
  if (!drag || drag.id !== event.pointerId) return;
  if (event.type === "pointerup") updateLineDrag(event);
  const { origin, end, moved } = drag;
  cancelAnimationFrame(drag.frame);
  lineDrag = undefined;
  if (!moved) return;
  if (event.type === "pointerup") {
    selectLineRange(origin, end);
    ignorePointerClickUntil = performance.now() + 350;
  }
  render();
  focusEditor();
}

function clearSymbolPress() {
  if (!symbolPress) return;
  clearTimeout(symbolPress.timer);
  symbolPress = undefined;
}

function symbolAt(target) {
  return session.route === "review" && session.view !== "history" && target instanceof Element
    ? target.closest(".editor-scroll [data-symbol]") : null;
}

function selectSymbolToken(token) {
  const row = token.closest("[data-line]");
  setLine(row.dataset.line, token.dataset.symbol, Number(token.dataset.column));
}

function handleSymbolDown(event) {
  if (event.pointerType === "mouse" || !event.isPrimary) return;
  const token = symbolAt(event.target);
  if (!token) return;
  clearSymbolPress();
  symbolPress = {
    id: event.pointerId, x: event.clientX, y: event.clientY,
    timer: setTimeout(() => {
      clearSymbolPress();
      if (!token.isConnected || dialog.open) return;
      ignorePointerClickUntil = performance.now() + 1000;
      selectSymbolToken(token);
      render();
      focusEditor();
      openSymbolMenu();
    }, 480),
  };
}

function handleSymbolMove(event) {
  if (symbolPress?.id === event.pointerId && Math.hypot(event.clientX - symbolPress.x, event.clientY - symbolPress.y) > 10) clearSymbolPress();
}

function handleSymbolContext(event) {
  const token = symbolAt(event.target);
  if (!token) return;
  event.preventDefault();
  clearSymbolPress();
  if (dialog.open) return;
  ignorePointerClickUntil = performance.now() + 1000;
  selectSymbolToken(token);
  render();
  focusEditor();
  openSymbolMenu();
}

function handleClick(event) {
  if (!(event.target instanceof Element)) return;
  const element = event.target.closest("[data-action]");
  if (element) {
    const menu = element.closest(".review-menu");
    if (menu) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
    handlers[element.dataset.action]?.(element.dataset.value, element, event);
    return;
  }
  const line = event.target.closest("[data-line]");
  if (!line || dialog.open || session.route !== "review" || session.view === "history") return;
  const token = symbolAt(event.target);
  if (token) {
    selectSymbolToken(token);
    render();
    focusEditor();
    showReferences();
    return;
  }
  if (!getSelection()?.isCollapsed) return;
  setLine(line.dataset.line, undefined, columnFromPointer(line, event));
  render();
  focusEditor();
}

const availableSpecialKeys = new Set(["Enter", "Space", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
function normalizeBinding(value) {
  return value.trim().split(/\s+/).map((part) => {
    const special = [...availableSpecialKeys].find((key) => key.toLowerCase() === part.toLowerCase());
    return special || part.toLowerCase();
  }).join(" ");
}

function handleSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const fields = new FormData(form);
  if (form.dataset.form === "pull") {
    const raw = fields.get("url").trim();
    const number = raw.match(/^#?(\d+)$/)?.[1] ||
      raw.match(/^(?:(?:https?:\/\/)?github\.com\/)?northstar\/gateway\/pull\/(\d+)\/?$/i)?.[1];
    if (!pulls[number]) { showFormError(form, "Choose sample PR #142 or #137 from northstar/gateway."); return; }
    openSample(Number(number));
  } else if (form.dataset.form === "comment") {
    const body = fields.get("body");
    const comment = readCommentForm(form);
    if (body.trim() && comment) {
      pendingComment = comment;
      saveComment(body);
    } else if (!body.trim()) form.elements.body.focus();
  } else if (form.dataset.form === "review") {
    submitReview(form, fields);
  } else if (form.dataset.form === "shortcut") {
    const id = form.dataset.key;
    const value = normalizeBinding(fields.get("binding"));
    if (value && (value.split(" ").length > 2 || value.split(" ").some((part) => part.length > 1 && !availableSpecialKeys.has(part)))) {
      showFormError(form, "Use one or two keys, for example j, Enter, or Space v."); return;
    }
    if (value && shortcuts.some(([name]) => name !== id && (binding(name) === value || binding(name)?.startsWith(value + " ") || value.startsWith(binding(name) + " ")))) {
      showFormError(form, "That key or sequence is already assigned."); return;
    }
    data.settings.keys[id] = value;
    persist(); dialog.close(); render(); toast("Shortcut saved.");
  }
}

function handleChange(event) {
  const control = event.target;
  if (control.dataset.remoteFile) { toggleViewed(control.dataset.remoteFile, true); return; }
  if (control.hasAttribute("data-pr-viewed")) {
    review().mode = control.value;
    persist();
    toast("Viewed preference saved.");
    return;
  }
  const name = control.dataset.setting || (control.type === "radio" && control.name);
  if (!name) return;
  data.settings[name] = control.type === "checkbox" ? control.checked : control.value;
  if (name === "layout") session.layout = "";
  persist(); render();
  const replacement = name === "mode" || name === "theme"
    ? root.querySelector(`[name="${name}"]:checked`) : root.querySelector(`[data-setting="${name}"]`);
  replacement?.focus({ preventScroll: true });
  toast("Setting saved.");
}

function handleFilter(event) {
  if (event.target.matches("[data-nav-query]")) {
    if (!session.codeNavigation) return;
    session.codeNavigation.query = event.target.value;
    const surface = dialog.open ? dialog : root;
    surface.querySelector("[data-navigation-results]").innerHTML = navigationList(session.codeNavigation);
    return;
  }
  if (event.target.id !== "file-filter") return;
  const input = event.target;
  const { selectionStart, selectionEnd } = input;
  session.filter = input.value;
  render();
  const updated = root.querySelector("#file-filter");
  updated.focus();
  updated.setSelectionRange(selectionStart, selectionEnd);
}

function moveFile(step, keepFocus) {
  const files = currentPull().files.filter((file) => file.path.toLowerCase().includes(session.filter.toLowerCase()));
  if (!files.length) return;
  const index = files.findIndex((file) => file.path === currentFile().path);
  const next = files[(Math.max(index, 0) + step + files.length) % files.length];
  activateFile(next.path);
  if (keepFocus) {
    session.mobile = "files";
    render();
    root.querySelector(".file-row.is-current .file-link")?.focus();
  }
}

function moveLine(step, byChange = false, extend = false) {
  const selector = byChange ? "[data-hunk]" : "[data-scroll=code] [data-line]";
  const rows = Array.from(root.querySelectorAll(selector));
  const restrictSide = extend || (!byChange && layout() === "split" && session.view === "diff");
  const sameSide = restrictSide ? rows.filter((row) => row.dataset.line.startsWith(session.side + ":")) : rows;
  const positions = sameSide.map((row) => byChange ? row.dataset.hunk : row.dataset.line);
  if (!positions.length) return;
  const active = `${session.side}:${session.line}`;
  let index = positions.indexOf(active);
  if (index < 0 && byChange) {
    const currentChunk = root.querySelector(".line-selected")?.closest("[data-hunk]");
    index = positions.indexOf(currentChunk?.dataset.hunk);
  }
  const next = positions[Math.min(positions.length - 1, Math.max(0, index + step))];
  if (extend) selectLineRange(rangeAnchor(session.side, active), next);
  else setLine(next);
  render();
  revealLine(byChange ? "center" : "nearest");
  focusEditor();
}

function handleKey(event) {
  const menu = root.querySelector(".review-menu[open]");
  if (menu && event.key === "Escape") {
    menu.open = false;
    menu.querySelector("summary").focus();
    event.preventDefault();
    return;
  }
  if (menu || (["Enter", " "].includes(event.key) && event.target instanceof Element && event.target.closest(".review-menu summary"))) return;
  if (session.route !== "review" || dialog.open || isTyping(event.target) || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
  if (event.key === "Tab") requestAnimationFrame(() => {
    if (document.activeElement?.matches(".editor")) revealLine();
  });
  if (event.key === "?") { event.preventDefault(); openShortcutDialog(); return; }
  if (event.key === "/") { event.preventDefault(); focusFilter(); return; }
  if (event.key === "F8" && session.view !== "history") {
    event.preventDefault();
    visitProblem(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.key === "F12" && session.view !== "history") {
    event.preventDefault();
    if (event.shiftKey) showReferences();
    else jumpToSymbol("definition");
    return;
  }
  const editorHasFocus = event.target instanceof Element && event.target.matches(".editor");
  if (event.key === "Escape" && session.lineRange) {
    event.preventDefault();
    clearLineRange();
    return;
  }
  if (editorHasFocus && session.view !== "history" && data.settings.vim && event.shiftKey && event.key.toLowerCase() === "v") {
    event.preventDefault();
    const active = `${session.side}:${session.line}`;
    selectLineRange(active, active);
    render();
    return;
  }
  if (editorHasFocus && session.view !== "history" &&
      (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
    event.preventDefault();
    openSymbolMenu();
    return;
  }
  if (editorHasFocus && session.view !== "history" && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    if (event.key === "ArrowUp" || event.key === "ArrowDown") moveLine(event.key === "ArrowUp" ? -1 : 1, false, event.shiftKey || Boolean(session.lineRange));
    else {
      setLine(`${session.side}:${session.line}`, undefined, session.column + (event.key === "ArrowLeft" ? -1 : 1));
      render();
      revealLine();
    }
    return;
  }
  if (!data.settings.vim) return;
  if (event.key === "Enter" && event.target instanceof Element && event.target.closest("button,a")) return;
  const key = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toLowerCase() : event.key;
  let sequence = chord ? chord + " " + key : key;
  if (chord && !shortcuts.some(([id]) => binding(id) === sequence)) sequence = key;
  const match = shortcuts.find(([id]) => binding(id) && binding(id) === sequence);
  const nextChord = !match && shortcuts.some(([id]) => binding(id)?.startsWith(key + " "));
  clearTimeout(chordTimeout);
  chord = nextChord ? key : "";
  if (nextChord) chordTimeout = setTimeout(() => { chord = ""; }, 950);
  if (!match && !nextChord) return;
  event.preventDefault();
  if (!match) return;
  const inFiles = event.target instanceof Element && !!event.target.closest("[data-region=files]");
  const move = (step) => inFiles ? moveFile(step, true) : moveLine(step, false, editorHasFocus && Boolean(session.lineRange));
  const actions = {
    next: () => move(1), previous: () => move(-1),
    nextChange: () => moveLine(1, true), previousChange: () => moveLine(-1, true),
    nextFile: () => moveFile(1, inFiles), previousFile: () => moveFile(-1, inFiles),
    openSource: () => changeView("source"), viewed: () => toggleViewed(currentFile().path),
    comment: () => openComment(), definition: () => jumpToSymbol("definition"), references: showReferences,
    implementation: () => jumpToSymbol("implementation"), typeDefinition: () => explore("typeDefinitions", { jump: true }),
    quickInfo: () => explore("quickInfo"), navigateBack: () => revisitLocation(), navigateForward: () => revisitLocation(true),
    outline: () => explore("outline"), workspaceSymbols: () => explore("workspace"), problems: () => explore("problems"),
    expandSelection: expandCodeSelection,
  };
  if (session.view === "history" && !["nextFile", "previousFile", "openSource", "viewed", "navigateBack", "navigateForward"].includes(match[0])) return;
  actions[match[0]]();
}

root.addEventListener("click", handleClick);
root.addEventListener("pointerdown", beginLineDrag);
document.addEventListener("pointermove", updateLineDrag);
document.addEventListener("pointerup", finishLineDrag);
document.addEventListener("pointercancel", finishLineDrag);
root.addEventListener("lostpointercapture", finishLineDrag);
root.addEventListener("pointerup", (event) => {
  if (event.pointerType !== "touch" || !event.isPrimary) return;
  const control = event.target.closest(".line-selection-bar button");
  if (!control?.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
  // Some touch browsers suppress the compatibility click immediately after a drag.
  ignorePointerClickUntil = performance.now() + 350;
  control.click();
});
root.addEventListener("pointerdown", handleSymbolDown);
root.addEventListener("pointermove", handleSymbolMove);
root.addEventListener("pointerup", clearSymbolPress);
root.addEventListener("pointercancel", clearSymbolPress);
root.addEventListener("contextmenu", (event) => {
  if (event.target.closest(".line-comment")) event.preventDefault();
  else handleSymbolContext(event);
});
root.addEventListener("click", (event) => {
  if (event.target.closest(".skip-link")) {
    event.preventDefault();
    const main = root.querySelector("main");
    main.tabIndex = -1;
    main.focus();
  }
});
root.addEventListener("input", handleFilter);
root.addEventListener("change", handleChange);
dialog.addEventListener("click", handleClick);
dialog.addEventListener("submit", handleSubmit);
dialog.addEventListener("change", (event) => {
  const { form, name } = event.target;
  if (form?.dataset.form === "review" && name === "decision") {
    form.querySelector(".form-error").hidden = true;
    updateReviewForm(form);
  }
});
dialog.addEventListener("input", handleFilter);
dialog.addEventListener("input", (event) => {
  const form = event.target.form;
  if (form?.dataset.form !== "comment" || !pendingComment) return;
  const anchor = readCommentForm(form);
  const saved = unsavedComments.get(pendingComment.draftKey);
  const range = anchor ? { startLine: anchor.startLine, line: anchor.line, inDiff: anchor.inDiff } : saved?.anchor;
  unsavedComments.set(pendingComment.draftKey, { body: form.elements.body.value, anchor: range });
  if (anchor && !anchor.remote) {
    dialog.querySelector(".dialog-head h2").textContent = anchor.startLine === anchor.line ? "Add a line comment" : "Add a range comment";
    dialog.querySelector(".dialog-head p").textContent = commentCaption(anchor);
  }
});
dialog.addEventListener("close", () => {
  if (dialog.open) return;
  pendingComment = undefined;
  if (dialogReturnFocus?.isConnected) dialogReturnFocus.focus();
});
document.addEventListener("pointerdown", (event) => {
  ignorePointerClickUntil = 0;
  const menu = root.querySelector(".review-menu[open]");
  if (menu && !menu.contains(event.target)) menu.open = false;
}, true);
document.addEventListener("click", (event) => {
  if (event.detail === 0 || performance.now() >= ignorePointerClickUntil) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);
document.addEventListener("keydown", handleKey, true);
window.addEventListener("hashchange", readRoute);
window.addEventListener("storage", (event) => {
  if (event.key !== storageKey) return;
  data = loadData();
  render();
});
prefersDark.addEventListener("change", syncTheme);
readRoute();
