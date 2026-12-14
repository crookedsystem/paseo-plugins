import type ts from "typescript";
import type { LanguagePosition, LanguageTarget } from "./language-server/targets";
import { analyzeTypeScriptReview, resolvedSymbol, visitNodes, type TypeScriptCompiler } from "./typescript-review";

const TEST_LIMITATION = "TypeScript and JavaScript with explicit node:test, Vitest or Jest imports. Results are resolved references inside test callbacks.";
const FRAMEWORK_IMPORTS = new Set(["node:test", "vitest", "@jest/globals"]);
const TEST_NAMES = new Set(["it", "test"]);
const TEST_MODIFIERS = new Set(["only", "skip", "todo", "concurrent", "failing"]);

interface TestCase {
  call: ts.CallExpression;
  callback: ts.ArrowFunction | ts.FunctionExpression;
}

/** Resolve the symbols used by a recognized test callback in either direction. */
export function findTestRelationships(
  target: LanguageTarget, position: LanguagePosition, direction: "tests" | "subject",
) {
  return analyzeTypeScriptReview(target, position, TEST_LIMITATION, ({ ts, files, checker, source, token, location }) => {
    const testsByFile = new Map<ts.SourceFile, TestCase[]>();
    const productionFiles = new Set<ts.SourceFile>();
    for (const file of files) {
      if (file.isDeclarationFile) continue;
      const cases = findCases(ts, file, checker);
      if (cases.length > 0) testsByFile.set(file, cases);
      else productionFiles.add(file);
    }

    if (direction === "subject") {
      const cases = testsByFile.get(source) ?? [];
      const caseAtPosition = cases.findLast(({ callback }) => (
        callback.getStart() <= token.getStart() && token.getEnd() <= callback.getEnd()
      ));
      return (caseAtPosition ? [caseAtPosition] : cases).flatMap(({ callback }) => (
        referencedSymbols(ts, callback, checker).flatMap((symbol) => (
          (symbol.declarations ?? []).filter((decl) => productionFiles.has(decl.getSourceFile()))
            .map((decl) => location(declarationLocation(decl), symbol.getName()))
        ))
      ));
    }

    if (!productionFiles.has(source)) return [];
    const selected = resolvedSymbol(ts, checker, token);
    const selectedIsProduction = selected?.declarations?.some((decl) => productionFiles.has(decl.getSourceFile()));
    return Array.from(testsByFile.values()).flatMap((cases) => cases
      .filter(({ callback }) => referencedSymbols(ts, callback, checker).some((symbol) => (
        selectedIsProduction ? symbol === selected : symbol.declarations?.some((decl) => decl.getSourceFile() === source)
      )))
      .map(({ call }) => {
        const title = call.arguments[0];
        return location(call.expression, title && ts.isStringLiteralLike(title) ? title.text : "Related test");
      }));
  });
}

function findCases(ts: TypeScriptCompiler, file: ts.SourceFile, checker: ts.TypeChecker): TestCase[] {
  const result: TestCase[] = [];
  visitNodes(file, (node) => {
    if (!ts.isCallExpression(node) || !isTestCall(ts, node.expression, checker)) return;
    const callback = node.arguments.findLast((arg): arg is TestCase["callback"] => (
      ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)
    ));
    if (callback) result.push({ call: node, callback });
  });
  return result;
}

function isTestCall(ts: TypeScriptCompiler, expression: ts.Expression, checker: ts.TypeChecker): boolean {
  if (ts.isPropertyAccessExpression(expression)) {
    if (TEST_MODIFIERS.has(expression.name.text)) return isTestCall(ts, expression.expression, checker);
    return TEST_NAMES.has(expression.name.text) && ts.isIdentifier(expression.expression) &&
      !!checker.getSymbolAtLocation(expression.expression)?.declarations?.some(
        (decl) => ts.isNamespaceImport(decl) && isFrameworkImport(ts, decl),
      );
  }
  if (!ts.isIdentifier(expression)) return false;
  return !!checker.getSymbolAtLocation(expression)?.declarations?.some((decl) => (
    ts.isImportSpecifier(decl)
      ? TEST_NAMES.has((decl.propertyName ?? decl.name).text) && isFrameworkImport(ts, decl)
      : ts.isImportClause(decl) && !!decl.name &&
        ts.isStringLiteral(decl.parent.moduleSpecifier) && decl.parent.moduleSpecifier.text === "node:test"
  ));
}

function isFrameworkImport(ts: TypeScriptCompiler, decl: ts.Node): boolean {
  let current: ts.Node | undefined = decl;
  while (current && !ts.isImportDeclaration(current)) current = current.parent;
  return !!current && ts.isStringLiteral(current.moduleSpecifier) && FRAMEWORK_IMPORTS.has(current.moduleSpecifier.text);
}

function referencedSymbols(ts: TypeScriptCompiler, callback: TestCase["callback"], checker: ts.TypeChecker) {
  const references = new Set<ts.Symbol>();
  function walk(node: ts.Node): void {
    if (ts.isCallExpression(node) && isTestCall(ts, node.expression, checker)) return;
    if (ts.isIdentifier(node)) {
      const symbol = resolvedSymbol(ts, checker, node);
      if (symbol?.declarations?.length) references.add(symbol);
    }
    node.forEachChild(walk);
  }
  walk(callback.body);
  return [...references];
}

function declarationLocation(node: ts.Declaration): ts.Node {
  return (node as ts.NamedDeclaration).name ?? node;
}
