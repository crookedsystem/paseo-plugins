import { navigation } from "./navigation-data.js";

export const symbolCommands = [
  ["declarations", "Go to declaration", "corner-up-right"],
  ["definitions", "Go to definition", "arrow-up-right"],
  ["implementations", "Go to implementation", "code-2"],
  ["typeDefinitions", "Go to type definition", "code-2"],
  ["super", "Go to super method or type", "corner-up-right"],
  ["references", "Find references", "waypoints"],
  ["peek", "Peek definition", "square-arrow-out-up-right"],
  ["quickInfo", "Quick info", "file-text"],
  ["signature", "Parameter info", "code-2"],
  ["callers", "Call hierarchy", "waypoints"],
  ["parents", "Type hierarchy", "git-branch"],
  ["methods", "Method hierarchy", "git-branch"],
  ["tests", "Related tests / source", "flask-conical"],
  ["producers", "Value flow", "waypoints"],
];

export const navigationTitles = {
  declarations: "Declarations", definitions: "Definitions", implementations: "Implementations",
  typeDefinitions: "Type definitions", super: "Super declaration", references: "References",
  peek: "Peek definition", quickInfo: "Quick info", signature: "Parameter info",
  callers: "Call hierarchy", callees: "Call hierarchy", parents: "Type hierarchy",
  children: "Type hierarchy", methods: "Method hierarchy", tests: "Related tests / source",
  producers: "Value flow", consumers: "Value flow", outline: "File outline",
  workspace: "Workspace symbols", problems: "Problems",
};

export const directions = [
  [["callers", "Callers"], ["callees", "Callees"]],
  [["parents", "Supertypes"], ["children", "Subtypes"]],
  [["producers", "To here"], ["consumers", "From here"]],
];

export const fileIndex = (id, side, path) => navigation[id]?.[side]?.[path];
export const workspaceIndex = (id, side) => Object.values(navigation[id]?.[side] ?? {});
export const pointAt = (file, line, column) => file?.points[line]?.find((point) =>
  point.column <= column && point.column + point.length > column);
export const findPoint = (file, name) => Object.values(file?.points ?? {}).flat().find((point) => point.name === name);

export function resultsFor(kind, { point, file, workspace }) {
  switch (kind) {
    case "peek": return point?.definitions;
    case "super": return point?.supers ?? point?.parents;
    case "methods": return [...(point?.supers ?? []).map((location) => ({ ...location, label: "Super method" })),
      ...(point?.overrides ?? []).map((location) => ({ ...location, label: "Override" }))];
    case "outline": return file?.outline;
    case "workspace": return workspace.flatMap((entry) => entry.outline);
    case "problems": return workspace.flatMap((entry) => entry.problems);
    case "tests": {
      const isTest = /(?:^|\/)tests\//;
      if (isTest.test(point?.path ?? "")) {
        const targets = (point?.definitions ?? []).filter(({ path }) => !isTest.test(path));
        return targets.length ? targets : Object.values(file?.points ?? {}).flat()
          .flatMap((token) => token.definitions.filter(({ path }) => !isTest.test(path)));
      }
      return point?.references.filter(({ path }) => isTest.test(path));
    }
    case "producers": return point?.producers;
    case "consumers": return point?.consumers;
    default: return point?.[kind];
  }
}

export function availableSymbolCommands(point, file) {
  if (!point) return [];
  return symbolCommands.filter(([kind]) => {
    switch (kind) {
      case "references": case "quickInfo": return true;
      case "signature": return point.signature.length > 0;
      case "callers": return point.callers.length > 0 || point.callees.length > 0;
      case "parents": return Boolean(point.parents?.length || point.children?.length);
      case "producers": return Boolean(point.producers?.length || point.consumers?.length);
      default: return Boolean(resultsFor(kind, { point, file })?.length);
    }
  });
}
