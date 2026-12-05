import ts from "typescript";

export type EdgeKind = "runtime" | "erased" | "dynamic";

export type LiteralImportSite = {
  line: number;
  kind: EdgeKind;
  specifier: ts.StringLiteralLike;
};

export type ComputedImportSite = {
  line: number;
  kind: EdgeKind;
  expression: string;
};

export type ImportSites = {
  literal: Array<LiteralImportSite>;
  computed: Array<ComputedImportSite>;
};

function lineOf(node: ts.Node, sourceFile: ts.SourceFile): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

// Without verbatimModuleSyntax, TypeScript drops an import or re-export whose every named element is marked `type`
function allElementsTypeOnly(elements: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>) {
  return elements.length > 0 && elements.every((element) => element.isTypeOnly);
}

function importDeclarationKind(node: ts.ImportDeclaration, verbatim: boolean): EdgeKind {
  const clause = node.importClause;
  if (clause === undefined) {
    return "runtime";
  }
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) {
    return "erased";
  }
  const namedBindings = clause.namedBindings;
  const onlyTypeSpecifiers =
    !verbatim &&
    clause.name === undefined &&
    namedBindings !== undefined &&
    ts.isNamedImports(namedBindings) &&
    allElementsTypeOnly(namedBindings.elements);
  return onlyTypeSpecifiers ? "erased" : "runtime";
}

function exportDeclarationKind(node: ts.ExportDeclaration, verbatim: boolean): EdgeKind {
  if (node.isTypeOnly) {
    return "erased";
  }
  const clause = node.exportClause;
  const onlyTypeSpecifiers =
    !verbatim &&
    clause !== undefined &&
    ts.isNamedExports(clause) &&
    allElementsTypeOnly(clause.elements);
  return onlyTypeSpecifiers ? "erased" : "runtime";
}

// `topLevelAwait` is computed on the first import() call
type KindContext = { sourceFile: ts.SourceFile; verbatim: boolean; topLevelAwait?: boolean };

type FunctionWithBody =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.AccessorDeclaration;

function isFunctionWithBody(node: ts.Node): node is FunctionWithBody {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isAccessor(node)
  );
}

// A function expression or arrow that is called where it is written, through any parentheses
function isImmediatelyInvoked(node: FunctionWithBody): boolean {
  let expression: ts.Node = node;
  while (ts.isParenthesizedExpression(expression.parent)) {
    expression = expression.parent;
  }
  return ts.isCallExpression(expression.parent) && expression.parent.expression === expression;
}

function isStatic(node: ts.PropertyDeclaration): boolean {
  return node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword) ?? false;
}

// Whether `child` waits until `parent` is called or constructed: a function's body or parameters,
// or an instance field's initializer. A function's decorators and computed name run where it is defined.
function waitsForCall(parent: ts.Node, child: ts.Node, iifeRunsAtLoad: boolean): boolean {
  if (isFunctionWithBody(parent)) {
    const inBodyOrParameters =
      child === parent.body || parent.parameters.some((parameter) => parameter === child);
    const runsNow = iifeRunsAtLoad && isImmediatelyInvoked(parent);
    return inBodyOrParameters && !runsNow;
  }
  return ts.isPropertyDeclaration(parent) && child === parent.initializer && !isStatic(parent);
}

// Whether a node runs while its module loads. `iifeRunsAtLoad` counts the body of a function
// called where it is written as load time.
function runsAtLoad(node: ts.Node, iifeRunsAtLoad: boolean): boolean {
  let child = node;
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    if (waitsForCall(parent, child, iifeRunsAtLoad)) {
      return false;
    }
    child = parent;
  }
  return true;
}

function isAwaitLike(node: ts.Node): boolean {
  const awaitUsing = ts.NodeFlags.AwaitUsing;
  return (
    ts.isAwaitExpression(node) ||
    (ts.isForOfStatement(node) && node.awaitModifier !== undefined) ||
    (ts.isVariableDeclarationList(node) && (node.flags & awaitUsing) === awaitUsing)
  );
}

// An await inside an async function called at load is not a top-level await, so IIFE bodies do not count
function containsTopLevelAwait(node: ts.Node): boolean {
  if (isAwaitLike(node) && runsAtLoad(node, false)) {
    return true;
  }
  return ts.forEachChild(node, containsTopLevelAwait) ?? false;
}

/**
 * The kind of an `import()` call: runtime when its file has a top-level `await`, `for await` or
 * `await using`, dynamic otherwise. A module that awaits an import() of a module in its own cycle
 * at load never finishes loading (Node exits with code 13). An import() nobody awaits at load
 * settles after the cycle has loaded. The file decides, wherever the call sits in it.
 */
function importCallKind(context: KindContext): EdgeKind {
  context.topLevelAwait ??= containsTopLevelAwait(context.sourceFile);
  return context.topLevelAwait ? "runtime" : "dynamic";
}

/**
 * The kind of a `require()` call: runtime at load position, dynamic inside a function body or
 * parameters (including methods, accessors, constructors and instance field initializers).
 * require() is synchronous, so its position decides when it runs, and a require() inside a
 * function that runs later is the usual way to break a CommonJS cycle. Static blocks, static
 * field initializers, decorators, computed member names, class heritage clauses and the bodies of
 * immediately invoked functions run at load.
 */
function requireCallKind(node: ts.CallExpression): EdgeKind {
  return runsAtLoad(node, true) ? "runtime" : "dynamic";
}

function callKind(node: ts.CallExpression, context: KindContext): EdgeKind | undefined {
  if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return importCallKind(context);
  }
  if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
    return requireCallKind(node);
  }
  return undefined;
}

// Module augmentations (`declare module "./x"` inside a module) only add types
function isModuleAugmentation(node: ts.ModuleDeclaration, sourceFile: ts.SourceFile): boolean {
  return ts.isStringLiteral(node.name) && ts.isExternalModule(sourceFile);
}

function specifierOf(node: ts.Node, sourceFile: ts.SourceFile): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (ts.isCallExpression(node)) {
    return node.arguments[0];
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal as ts.Expression;
  }
  if (ts.isModuleDeclaration(node) && isModuleAugmentation(node, sourceFile)) {
    return node.name as ts.StringLiteral;
  }
  return undefined;
}

function kindOf(node: ts.Node, context: KindContext): EdgeKind | undefined {
  if (ts.isImportDeclaration(node)) {
    return importDeclarationKind(node, context.verbatim);
  }
  if (ts.isExportDeclaration(node)) {
    return node.moduleSpecifier === undefined
      ? undefined
      : exportDeclarationKind(node, context.verbatim);
  }
  if (ts.isImportEqualsDeclaration(node)) {
    return node.isTypeOnly ? "erased" : "runtime";
  }
  if (ts.isCallExpression(node)) {
    return callKind(node, context);
  }
  if (ts.isImportTypeNode(node)) {
    return "erased";
  }
  if (ts.isModuleDeclaration(node) && isModuleAugmentation(node, context.sourceFile)) {
    return "erased";
  }
  return undefined;
}

function addSite(sites: ImportSites, node: ts.Node, context: KindContext) {
  const kind = kindOf(node, context);
  if (kind === undefined) {
    return;
  }
  const specifier = specifierOf(node, context.sourceFile);
  const line = lineOf(specifier ?? node, context.sourceFile);
  if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
    sites.literal.push({ line, kind, specifier });
    return;
  }
  const expression = specifier === undefined ? "" : specifier.getText(context.sourceFile);
  sites.computed.push({ line, kind, expression });
}

/** Lists every place a file refers to another module, without running or type-checking it. */
export function collectImportSites(sourceFile: ts.SourceFile, verbatim: boolean): ImportSites {
  const sites: ImportSites = { literal: [], computed: [] };
  const context: KindContext = { sourceFile, verbatim };
  const visit = (node: ts.Node) => {
    addSite(sites, node, context);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
}
