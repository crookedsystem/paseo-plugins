import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { pulls } from "./fixtures.js";

const require = createRequire(import.meta.url);
const ts = require(process.env.PASEO_TYPESCRIPT || "typescript");
const ambient = `
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
  }
}
declare module "vitest" {
  export function describe(name: string, run: () => void): void;
  export function it(name: string, run: () => unknown): void;
  export function expect<T>(actual: T): { toBe(expected: T): void; toEqual(expected: T): void };
}`;
const project = "/paseo-review/";
const textOf = (value) => ts.displayPartsToString(value);
const indentDepth = (node) => /^(function|method|class|interface|property|constructor|enum|type)$/.test(node.kind);

function analyze(pull, version) {
  const samples = Object.fromEntries(pull.files.filter((file) => file.path.endsWith(".ts") && file[version].length)
    .map((file) => [project + file.path, file[version].join("\n")]));
  const inputs = { ...samples, [project + "ambient.d.ts"]: ambient };
  const ls = ts.createLanguageService({
    getScriptFileNames: () => Object.keys(inputs),
    getScriptVersion: () => "1",
    getScriptSnapshot: (name) => {
      const text = inputs[name] ?? ts.sys.readFile(name);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => project,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getCompilationSettings: () => ({
      strict: true, noUnusedLocals: true, noUnusedParameters: true,
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    }),
    fileExists: (name) => name in inputs || ts.sys.fileExists(name),
    directoryExists: (name) => Object.keys(inputs).some((path) => path.startsWith(name.replace(/\/$/, "") + "/")) || ts.sys.directoryExists(name),
    readFile: (name) => inputs[name] ?? ts.sys.readFile(name),
    readDirectory: ts.sys.readDirectory,
  });
  const program = ls.getProgram();
  const checker = program.getTypeChecker();
  function location(file, span, label = "") {
    if (!span || !(file in samples)) return null;
    const source = program.getSourceFile(file);
    const { line, character } = source.getLineAndCharacterOfPosition(span.start);
    const text = source.text.split("\n")[line].trim();
    return { path: file.slice(project.length), line: line + 1, column: character, length: span.length, text, ...(label ? { label } : {}) };
  }
  const locations = (entries = []) => entries.map((ref) => location(ref.fileName, ref.textSpan)).filter(Boolean);
  const callLocation = (entry) => location(entry.file, entry.selectionSpan, entry.name);
  const byKey = ({path, line, column}) => `${path}:${line}:${column}`;
  const data = [];
  const hierarchy = [];
  const links = [];
  const members = [];
  const locationsOf = (nodes) => nodes.map((node) => location(node.getSourceFile().fileName, { start: node.getStart(), length: node.getWidth() })).filter(Boolean);
  const identityOf = (node) => {
    const [local] = locationsOf([node]);
    return local && byKey(locations(ls.getDefinitionAtPosition(node.getSourceFile().fileName, node.getStart()))[0] ?? local);
  };
  function link(value, destination, label) {
    if (!value || !destination) return;
    const [from, to] = [locationsOf([value])[0], locationsOf([destination])[0]];
    if (!from || !to) return;
    const expression = ts.isAwaitExpression(value) ? value.expression : value;
    const source = ts.isCallExpression(expression) ? expression.expression : expression;
    links.push({ from: { ...from, label }, to: { ...to, label }, source: identityOf(source), destination: identityOf(destination) });
  }
  const files = {};
  for (const file of Object.keys(samples)) {
    const source = program.getSourceFile(file);
    const points = {};
    const seen = new Set();
    const hints = {};
    const outline = [];
    const tree = ls.getNavigationTree(file);
    function walkTree(current, depth = 0) {
      for (const node of current.childItems ?? []) {
        if (node.kind === "alias") continue;
        const loc = location(file, node.nameSpan ?? node.spans[0]);
        const named = !node.text.endsWith(" callback");
        if (loc && named) outline.push({ ...loc, label: node.text, kind: node.kind, depth });
        if (indentDepth(node)) walkTree(node, depth + (named ? 1 : 0));
      }
    }
    walkTree(tree);
    const folds = ls.getOutliningSpans(file).flatMap(({ textSpan, kind }) => {
      const start = source.getLineAndCharacterOfPosition(textSpan.start).line + 1;
      const end = source.getLineAndCharacterOfPosition(textSpan.start + textSpan.length - 1).line + 1;
      return kind === "code" && end > start + 1 ? [{ start, end }] : [];
    });
    const problems = [...ls.getSyntacticDiagnostics(file), ...ls.getSemanticDiagnostics(file)].map((diagnostic) => ({
      ...location(file, { start: diagnostic.start, length: diagnostic.length }),
      code: diagnostic.code, severity: [6133, 6196, 6192].includes(diagnostic.code) ? "Warning" : ts.DiagnosticCategory[diagnostic.category],
      label: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    }));
    const inlayHints = ls.provideInlayHints(file, { start: 0, length: source.text.length }, {
      includeInlayParameterNameHints: "all", includeInlayParameterNameHintsWhenArgumentMatchesName: false,
      includeInlayVariableTypeHints: true, includeInlayFunctionLikeReturnTypeHints: true,
    });
    for (const hint of inlayHints) {
      const { line, character } = source.getLineAndCharacterOfPosition(hint.position);
      (hints[line + 1] ??= []).push({ column: character, text: hint.text, kind: hint.kind });
    }
    function walk(node) {
      if (ts.isVariableDeclaration(node)) link(node.initializer, node.name, "Assigned value");
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) link(node.right, node.left, "Assignment");
      if (ts.isCallExpression(node)) {
        const parameters = checker.getResolvedSignature(node)?.declaration?.parameters ?? [];
        node.arguments.forEach((argument, index) => link(argument, parameters[index]?.name, "Argument → parameter"));
      }
      if (ts.isReturnStatement(node)) {
        let owner = node.parent;
        while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
        if (owner?.name) link(node.expression, owner.name, "Return value");
      }
      if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
        const declared = node.name && locationsOf([node.name])[0];
        if (declared) {
          const parents = [];
          for (const clause of node.heritageClauses ?? []) for (const type of clause.types) {
            const declarations = checker.getTypeAtLocation(type).getSymbol()?.declarations ?? [];
            parents.push(...locationsOf(declarations.map((entry) => entry.name).filter(Boolean)));
          }
          hierarchy.push({ declared, parents });
          for (const member of node.members) {
            if (!member.name || !ts.isIdentifier(member.name)) continue;
            const supers = [];
            for (const clause of node.heritageClauses ?? []) for (const type of clause.types) {
              const parent = checker.getTypeAtLocation(type).getProperty(member.name.text);
              supers.push(...locationsOf((parent?.declarations ?? []).map((entry) => entry.name).filter(Boolean)));
            }
            members.push({ declared: locationsOf([member.name])[0], supers });
          }
        }
      }
      const symbol = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node) : undefined;
      if (symbol) {
        const start = node.getStart();
        const loc = location(file, { start, length: node.getWidth() });
        const quick = ls.getQuickInfoAtPosition(file, start);
        if (quick && !seen.has(start)) {
          seen.add(start);
          const definitions = locations(ls.getDefinitionAtPosition(file, start));
          const isDeclaration = node.parent.name === node && ts.isDeclaration(node.parent);
          const definitionKeys = new Set(definitions.map(byKey));
          const references = (ls.getReferencesAtPosition(file, start) ?? []).flatMap((ref) => {
            const found = location(ref.fileName, ref.textSpan);
            if (!found || definitionKeys.has(byKey(found)) || /^(import|export\s+(?:type\s+)?\{)\b/.test(found.text)) return [];
            return [{ ...found, label: ref.isWriteAccess ? "Write" : "Read" }];
          });
          const typeDefinitions = locations(ls.getTypeDefinitionAtPosition(file, start));
          const qualified = ls.getSignatureHelpItems(file, start, undefined);
          const callTarget = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
          const ownSignatures = checker.getSignaturesOfType(checker.getTypeAtLocation(callTarget), ts.SignatureKind.Call);
          const resolved = ts.isCallExpression(callTarget.parent) && callTarget.parent.expression === callTarget
            ? checker.getResolvedSignature(callTarget.parent) : undefined;
          const signature = resolved || ownSignatures.length
            ? [...new Set([resolved, ...ownSignatures].filter(Boolean).map((entry) => node.text + checker.signatureToString(entry)))]
            : qualified?.items.map((item) => textOf(item.prefixDisplayParts) +
              item.parameters.map((parameter) => textOf(parameter.displayParts)).join(textOf(item.separatorDisplayParts)) +
              textOf(item.suffixDisplayParts)) ?? [];
          let callers = [];
          let callees = [];
          for (const candidate of [loc, ...definitions]) {
            const candidateFile = project + candidate.path;
            const candidateSource = program.getSourceFile(candidateFile);
            const point = candidateSource.getPositionOfLineAndCharacter(candidate.line - 1, candidate.column);
            if (!ls.prepareCallHierarchy(candidateFile, point)) continue;
            callers = ls.provideCallHierarchyIncomingCalls(candidateFile, point).flatMap((call) => {
              const from = callLocation(call.from);
              return from ? [{ ...from, label: from.label.replace(project, ""), sites: call.fromSpans.map((span) => location(call.from.file, span)).filter(Boolean) }] : [];
            });
            callees = ls.provideCallHierarchyOutgoingCalls(candidateFile, point).flatMap((call) => {
              const to = callLocation(call.to);
              return to ? [{ ...to, sites: call.fromSpans.map((span) => location(candidateFile, span)).filter(Boolean) }] : [];
            });
            if (callers.length || callees.length) break;
          }
          const ranges = [];
          let range = ls.getSmartSelectionRange(file, start);
          while (range) {
            const from = source.getLineAndCharacterOfPosition(range.textSpan.start);
            const to = source.getLineAndCharacterOfPosition(range.textSpan.start + range.textSpan.length);
            ranges.push({ line: from.line + 1, column: from.character, endLine: to.line + 1, endColumn: to.character });
            range = range.parent;
          }
          const implementations = locations(ls.getImplementationAtPosition(file, start));
          const declaredAt = locationsOf((symbol.declarations ?? []).map((entry) => entry.name).filter(Boolean));
          const declarations = isDeclaration ? [loc] : declaredAt.length ? declaredAt : definitions;
          const identity = definitions[0] ?? declarations[0];
          const point = {
            ...loc, name: node.text, kind: quick.kind, identity: identity ? byKey(identity) : node.text,
            info: textOf(quick.displayParts), documentation: textOf(quick.documentation), declarations,
            definitions, typeDefinitions, implementations, references, callers, callees, signature, ranges,
          };
          (points[loc.line] ??= []).push(point);
          data.push(point);
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(source);
    for (const target of Object.values(points).flat()) {
      if (!/^(function|method|interface|class|type)$/.test(target.kind) || !target.info.includes("(")) continue;
      const localDeclaration = outline.find((entry) => entry.label === target.name && entry.line === target.line);
      if (localDeclaration && target.references.length) target.referenceCount = target.references.length;
    }
    files[file.slice(project.length)] = { points, outline, folds, hints, problems };
  }
  for (const point of data) {
    const entries = new Set([point.identity, ...point.typeDefinitions.map(byKey)]);
    const active = hierarchy.find(({ declared }) => entries.has(byKey(declared)));
    if (active) {
      point.parents = active.parents;
      point.children = hierarchy.filter(({ parents }) => parents.some((parent) => byKey(parent) === byKey(active.declared))).map(({ declared }) => declared);
      if (point.children.length) point.implementations = point.children;
    }
    const member = members.find(({ declared }) => declared && byKey(declared) === point.identity);
    if (member) {
      point.supers = member.supers;
      point.overrides = members.filter(({ supers }) => supers.some((parent) => byKey(parent) === point.identity)).map(({ declared }) => declared);
    }
    const unique = (entries) => [...new Map(entries.map((entry) => [byKey(entry), entry])).values()];
    point.producers = unique(links.filter((link) => link.destination === point.identity).map((link) => link.from));
    point.consumers = unique(links.filter((link) => link.source === point.identity).map((link) => link.to));
  }
  ls.dispose();
  return files;
}

const navigation = Object.fromEntries(Object.values(pulls).map((pull) => [pull.id, {
  LEFT: analyze(pull, "before"), RIGHT: analyze(pull, "after"),
}]));
writeFileSync(new URL("./navigation-data.js", import.meta.url), "// Generated from the sample sources by build-navigation.mjs.\nexport const navigation = " + JSON.stringify(navigation) + ";\n");
