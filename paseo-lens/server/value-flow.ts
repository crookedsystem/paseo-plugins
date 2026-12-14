import type ts from "typescript";
import type { LanguagePosition, LanguageTarget } from "./language-server/targets";
import {
  analyzeTypeScriptReview, resolvedSymbol, visitNodes, type TypeScriptResultLocation, type TypeScriptCompiler,
} from "./typescript-review";

const FLOW_LIMITATION = "Potential direct TypeScript and JavaScript flows through initializers, assignments, resolved calls and returns. Dynamic dispatch, spreads and runtime branch order are outside this analysis.";
const MAX_FLOW_CANDIDATES = 160;

/** Find values feeding the selection (To here) or consuming it (From here). */
export function findValueFlow(
  target: LanguageTarget, position: LanguagePosition, direction: "to" | "from",
) {
  return analyzeTypeScriptReview(target, position, FLOW_LIMITATION, ({ ts, files, checker, token, location }) => {
    const selected = selection(ts, token);
    const symbol = valueSymbol(ts, checker, token);
    const results: (TypeScriptResultLocation | null)[] = [];
    const returnsByDeclaration = new Map<ts.FunctionLikeDeclaration, ts.Expression[]>();

    function matches(node: ts.Node): boolean {
      const part = unwrap(ts, node);
      if (selected.has(part)) return true;
      return !!symbol && valueSymbol(ts, checker, part) === symbol;
    }

    function flow(from: ts.Node, to: ts.Node, towardSource: string, towardUse: string): void {
      if (results.length >= MAX_FLOW_CANDIDATES) return;
      if (direction === "to" && matches(to)) results.push(location(from, towardSource));
      if (direction === "from" && matches(from)) results.push(location(to, towardUse));
    }

    for (const file of files) {
      if (file.isDeclarationFile) continue;
      visitNodes(file, (node) => {
        if (results.length >= MAX_FLOW_CANDIDATES) return;
        if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
          flow(node.initializer, node.name, "Initializer", `Initializes ${node.name.text}`);
        } else if (ts.isParameter(node) && node.initializer && ts.isIdentifier(node.name)) {
          flow(node.initializer, node.name, "Default parameter value", `Defaults ${node.name.text}`);
        } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          if (ts.isIdentifier(node.left) || ts.isPropertyAccessExpression(node.left)) {
            flow(node.right, node.left, "Assigned value", `Assigns ${node.left.getText()}`);
          }
        } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
          const callable = resolveCallable(ts, checker, node);
          if (!callable?.body) return;
          const parameters = callable.parameters.filter((param) => param.name.getText() !== "this");
          for (const [index, argument] of (node.arguments ?? []).entries()) {
            if (ts.isSpreadElement(argument)) break;
            const rest = parameters.at(-1);
            const parameter = parameters[index] ?? (rest?.dotDotDotToken ? rest : undefined);
            if (parameter && ts.isIdentifier(parameter.name)) {
              flow(argument, parameter.name, `Argument ${index + 1} to ${parameter.name.text}`, `Parameter ${parameter.name.text}`);
            }
          }
          if (direction === "to" && !matches(node)) return;
          let returns = returnsByDeclaration.get(callable);
          if (!returns) {
            returns = returnValues(ts, callable);
            if (direction === "from") returns = returns.filter(matches);
            returnsByDeclaration.set(callable, returns);
          }
          for (const value of returns) flow(value, node, "Returned value", "Uses the returned value");
        } else if (direction === "from" && symbol && ts.isIdentifier(node) && node !== token &&
                   isValueRead(ts, node) && valueSymbol(ts, checker, node) === symbol) {
          results.push(location(node, `Reads ${node.text}`));
        }
      });
    }
    return results;
  });
}

function unwrap(ts: TypeScriptCompiler, node: ts.Node): ts.Node {
  let current = node;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) ||
         ts.isTypeAssertionExpression(current) || ts.isNonNullExpression(current) ||
         ts.isSatisfiesExpression(current)) current = current.expression;
  return current;
}

function selection(ts: TypeScriptCompiler, token: ts.Node): Set<ts.Node> {
  const values = new Set<ts.Node>([token]);
  let node = token;
  while (node.parent) {
    const parent: ts.Node = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) values.add(parent);
    if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node) values.add(parent);
    if (ts.isReturnStatement(parent) && parent.expression && node.kind === ts.SyntaxKind.ReturnKeyword) {
      values.add(unwrap(ts, parent.expression));
    }
    if (!ts.isPropertyAccessExpression(parent) && !ts.isParenthesizedExpression(parent) &&
        !ts.isAsExpression(parent) && !ts.isNonNullExpression(parent)) break;
    node = parent;
  }
  return values;
}

function valueSymbol(ts: TypeScriptCompiler, checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const candidate = ts.isPropertyAccessExpression(node) ? node.name : node;
  if (!ts.isIdentifier(candidate)) return undefined;
  const symbol = resolvedSymbol(ts, checker, candidate);
  if (!symbol?.declarations?.some((decl) => (
    ts.isVariableDeclaration(decl) || ts.isParameter(decl) || ts.isBindingElement(decl) ||
    ts.isPropertyDeclaration(decl) || ts.isPropertyAssignment(decl) || ts.isShorthandPropertyAssignment(decl)
  ))) return undefined;
  return symbol;
}

function isValueRead(ts: TypeScriptCompiler, node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent) ||
      ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) return node !== parent.name;
  if (ts.isTypeNode(parent) || ts.isImportClause(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) {
    return false;
  }
  const expression = ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node;
  const owner = expression.parent;
  return !(ts.isBinaryExpression(owner) && owner.operatorToken.kind === ts.SyntaxKind.EqualsToken && owner.left === expression);
}

function isImplementation(ts: TypeScriptCompiler, node: ts.Node | undefined): node is ts.FunctionLikeDeclaration {
  return !!node && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)) && !!node.body;
}

function resolveCallable(ts: TypeScriptCompiler, checker: ts.TypeChecker, call: ts.CallExpression | ts.NewExpression) {
  const signature = checker.getResolvedSignature(call)?.declaration;
  if (isImplementation(ts, signature)) return signature;
  const expression = unwrap(ts, call.expression);
  const symbol = resolvedSymbol(ts, checker, ts.isPropertyAccessExpression(expression) ? expression.name : expression);
  for (const declaration of symbol?.declarations ?? []) {
    if (isImplementation(ts, declaration)) return declaration;
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const initializer = unwrap(ts, declaration.initializer);
      if (isImplementation(ts, initializer)) return initializer;
    }
    if (ts.isClassDeclaration(declaration)) {
      return declaration.members.find((member) => ts.isConstructorDeclaration(member) && !!member.body) as
        ts.ConstructorDeclaration | undefined;
    }
  }
  return undefined;
}

function returnValues(ts: TypeScriptCompiler, callable: ts.FunctionLikeDeclaration): ts.Expression[] {
  const body = callable.body;
  if (!body || ts.isConstructorDeclaration(callable)) return [];
  if (!ts.isBlock(body)) return [body];
  const results: ts.Expression[] = [];
  function visit(node: ts.Node): void {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) results.push(node.expression);
    else node.forEachChild(visit);
  }
  visit(body);
  return results;
}
