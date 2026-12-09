import ts from "typescript";

import { compareRecordStrings } from "./build.ts";
import { declarationPath, symbolAtPath } from "./function-nodes.ts";
import { isInNodeModules, type OutputMapping, sourceOfDeclaration } from "./resolve.ts";

export type FunctionCallEdge = { from: string; to: string; line: number; specifier: string };
export type FunctionCallExternal = { from: string; line: number; specifier: string };
export type CallGapReason = "unresolved" | "indirect" | "declaration-without-source" | "anonymous";
export type FunctionCallGap = {
  from: string;
  line: number;
  specifier: string;
  reason: CallGapReason;
};
export type CallRecords = {
  edges: Map<string, FunctionCallEdge>;
  gaps: Map<string, FunctionCallGap>;
  externals: Map<string, FunctionCallExternal>;
};
/** The program that analyzes a source file a declaration was mapped back to. */
export type SourceProgram = {
  checker: ts.TypeChecker;
  file: ts.SourceFile;
  /** The graph node id of a function declaration in that program, when it is a node. */
  idOf: (declaration: ts.Node) => string | undefined;
};
export type CallContext = {
  checker: ts.TypeChecker;
  rootIds: Set<string>;
  functionIds: Set<string>;
  mappings: Array<OutputMapping>;
  toOutputPath: (file: string) => string;
  idsFor: (sourceFile: ts.SourceFile) => Map<ts.Node, string>;
  isDefaultLibrary: (sourceFile: ts.SourceFile) => boolean;
  sourceProgram: (file: string) => SourceProgram | undefined;
};

type CallNode = ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression;
type CallTarget =
  | { type: "node"; id: string }
  | { type: "gap"; reason: CallGapReason }
  | { type: "external" };
type ScanState = { sourceFile: ts.SourceFile; context: CallContext; records: CallRecords };

export function emptyCallRecords(): CallRecords {
  return { edges: new Map(), gaps: new Map(), externals: new Map() };
}

function lineOf(sourceFile: ts.SourceFile, position: number): number {
  return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function calleeOf(node: CallNode): ts.Expression {
  if (ts.isTaggedTemplateExpression(node)) {
    return node.tag;
  }
  return node.expression;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** A short one-line form of the callee, with call and new arguments elided. */
function renderCallee(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return `${renderCallee(expression.expression)}.${expression.name.text}`;
  }
  if (ts.isElementAccessExpression(expression)) {
    const key = renderCallee(expression.argumentExpression);
    return `${renderCallee(expression.expression)}[${key}]`;
  }
  if (ts.isCallExpression(expression) || ts.isNewExpression(expression)) {
    return `${renderCallee(expression.expression)}(...)`;
  }
  if (ts.isArrayLiteralExpression(expression)) {
    return "[...]";
  }
  if (ts.isObjectLiteralExpression(expression)) {
    return "{...}";
  }
  if (ts.isParenthesizedExpression(expression)) {
    return renderCallee(expression.expression);
  }
  return collapseWhitespace(expression.getText());
}

function isAnonymousFunction(node: ts.Node): boolean {
  return ts.isFunctionExpression(node) || ts.isArrowFunction(node);
}

function isFunctionTypedValue(node: ts.Node): boolean {
  return (
    ts.isFunctionTypeNode(node) ||
    ts.isConstructorTypeNode(node) ||
    ts.isParameter(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isPropertySignature(node) ||
    ts.isBindingElement(node) ||
    ts.isPropertyAssignment(node)
  );
}

function isFunctionLikeWithoutBody(node: ts.Node): boolean {
  if (!ts.isFunctionLike(node)) {
    return false;
  }
  return (node as ts.FunctionLikeDeclaration).body === undefined;
}

/** The declaration that carries the body of an overloaded function or method. */
function implementationOf(
  declaration: ts.Node,
  checker: ts.TypeChecker,
): ts.FunctionLikeDeclaration | undefined {
  const named = declaration as ts.NamedDeclaration;
  if (named.name === undefined) {
    return undefined;
  }
  const symbol = checker.getSymbolAtLocation(named.name);
  if (symbol === undefined) {
    return undefined;
  }
  for (const candidate of symbol.getDeclarations() ?? []) {
    if (!ts.isFunctionLike(candidate)) {
      continue;
    }
    if ((candidate as ts.FunctionLikeDeclaration).body !== undefined) {
      return candidate as ts.FunctionLikeDeclaration;
    }
  }
  return undefined;
}

function inDocumentTarget(declaration: ts.Node, context: CallContext): CallTarget {
  const id = context.idsFor(declaration.getSourceFile()).get(declaration);
  if (id !== undefined) {
    return { type: "node", id };
  }
  if (isAnonymousFunction(declaration)) {
    return { type: "gap", reason: "anonymous" };
  }
  if (isFunctionTypedValue(declaration)) {
    return { type: "gap", reason: "indirect" };
  }
  if (ts.isClassLike(declaration)) {
    return { type: "gap", reason: "declaration-without-source" };
  }
  if (isFunctionLikeWithoutBody(declaration)) {
    const implementation = implementationOf(declaration, context.checker);
    if (implementation !== undefined) {
      return classifyDeclaration(implementation, context);
    }
    return { type: "gap", reason: "declaration-without-source" };
  }
  return { type: "gap", reason: "unresolved" };
}

/** The type of a symbol, descending into the declared type for a class, interface or type alias. */
function symbolType(
  symbol: ts.Symbol,
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
): ts.Type {
  const hasDeclaredType =
    (symbol.flags &
      (ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) !==
    0;
  if (hasDeclaredType) {
    return checker.getDeclaredTypeOfSymbol(symbol);
  }
  const location = symbol.valueDeclaration ?? symbol.declarations?.[0] ?? sourceFile;
  return checker.getTypeOfSymbolAtLocation(symbol, location);
}

/** The source node a declaration path value names, when the analyzed source has one. */
function sourceValueTarget(
  file: string,
  path: string,
  context: CallContext,
): CallTarget | undefined {
  const program = context.sourceProgram(file);
  if (program === undefined) {
    return undefined;
  }
  const symbol = symbolAtPath(program.file, path, program.checker);
  if (symbol === undefined) {
    return undefined;
  }
  let declaration = symbolType(symbol, program.file, program.checker)
    .getCallSignatures()[0]
    ?.getDeclaration();
  if (declaration === undefined) {
    return undefined;
  }
  if (isFunctionLikeWithoutBody(declaration)) {
    declaration = implementationOf(declaration, program.checker);
    if (declaration === undefined) {
      return undefined;
    }
  }
  const id = program.idOf(declaration);
  if (id === undefined) {
    return undefined;
  }
  return { type: "node", id };
}

/** Classifies a declaration under an output folder by mapping it back to its source. */
function mappedTarget(declaration: ts.Node, context: CallContext): CallTarget {
  const source = sourceOfDeclaration(declaration.getSourceFile().fileName, context.mappings);
  if (source === undefined || source.type === "external") {
    return { type: "external" };
  }
  if (source.type === "gap") {
    return { type: "gap", reason: "declaration-without-source" };
  }
  const moduleId = context.toOutputPath(source.file);
  if (!context.rootIds.has(moduleId)) {
    return { type: "external" };
  }
  const path = declarationPath(declaration);
  if (path !== undefined) {
    const id = `${moduleId}#${path}`;
    if (context.functionIds.has(id)) {
      return { type: "node", id };
    }
    const valueTarget = sourceValueTarget(source.file, path, context);
    if (valueTarget !== undefined) {
      return valueTarget;
    }
  }
  if (isFunctionTypedValue(declaration)) {
    return { type: "gap", reason: "indirect" };
  }
  return { type: "gap", reason: "declaration-without-source" };
}

export function classifyDeclaration(declaration: ts.Node, context: CallContext): CallTarget {
  const file = declaration.getSourceFile();
  if (context.isDefaultLibrary(file) || isInNodeModules(file.fileName)) {
    return { type: "external" };
  }
  if (context.rootIds.has(context.toOutputPath(file.fileName))) {
    return inDocumentTarget(declaration, context);
  }
  return mappedTarget(declaration, context);
}

/** The function a `.call`, `.apply` or `.bind` call reaches, when its signature names a node. */
function memberCallTarget(node: ts.CallExpression, context: CallContext): CallTarget | undefined {
  if (!ts.isPropertyAccessExpression(node.expression)) {
    return undefined;
  }
  const name = node.expression.name.text;
  const isMemberMethod = name === "call" || name === "apply" || name === "bind";
  if (!isMemberMethod) {
    return undefined;
  }
  const calleeType = context.checker.getTypeAtLocation(node.expression.expression);
  const signature = calleeType.getCallSignatures()[0];
  const declaration = signature?.getDeclaration();
  if (declaration === undefined) {
    return undefined;
  }
  const target = classifyDeclaration(declaration, context);
  return target.type === "node" ? target : undefined;
}

/** Resolves a construction whose class declares no constructor of its own. */
function implicitConstructorTarget(callee: ts.Expression, context: CallContext): CallTarget {
  const symbol = context.checker.getSymbolAtLocation(callee);
  if (symbol === undefined) {
    return { type: "gap", reason: "unresolved" };
  }
  let target = symbol;
  if ((symbol.flags & ts.SymbolFlags.Alias) !== 0) {
    target = context.checker.getAliasedSymbol(symbol);
  }
  const classDeclaration = (target.getDeclarations() ?? []).find(
    (declaration): declaration is ts.ClassLikeDeclaration => ts.isClassLike(declaration),
  );
  if (classDeclaration === undefined) {
    return { type: "gap", reason: "unresolved" };
  }
  const constructor = classDeclaration.members.find((member): member is ts.ConstructorDeclaration =>
    ts.isConstructorDeclaration(member),
  );
  if (constructor === undefined || constructor.body === undefined) {
    return { type: "gap", reason: "declaration-without-source" };
  }
  return classifyDeclaration(constructor, context);
}

function resolveTarget(node: CallNode, callee: ts.Expression, context: CallContext): CallTarget {
  if (ts.isCallExpression(node)) {
    const memberTarget = memberCallTarget(node, context);
    if (memberTarget !== undefined) {
      return memberTarget;
    }
  }
  const declaration = context.checker.getResolvedSignature(node)?.getDeclaration();
  if (declaration !== undefined) {
    return classifyDeclaration(declaration, context);
  }
  return implicitConstructorTarget(callee, context);
}

function callerOf(node: ts.Node, state: ScanState): string {
  const ids = state.context.idsFor(state.sourceFile);
  let current = node.parent;
  while (current !== undefined) {
    const id = ids.get(current);
    if (id !== undefined) {
      return id;
    }
    current = current.parent;
  }
  return state.context.toOutputPath(state.sourceFile.fileName);
}

function recordCall(node: CallNode, state: ScanState): void {
  const { sourceFile, context, records } = state;
  // A dynamic import() loads a module, so the file graph owns it rather than the call graph.
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return;
  }
  const callee = calleeOf(node);
  const specifier = renderCallee(callee);
  const line = lineOf(sourceFile, node.getStart(sourceFile));
  const from = callerOf(node, state);
  const target = resolveTarget(node, callee, context);
  if (target.type === "node") {
    const edge = { from, to: target.id, line, specifier };
    records.edges.set(JSON.stringify(edge), edge);
    return;
  }
  if (target.type === "external") {
    const external = { from, line, specifier };
    records.externals.set(JSON.stringify(external), external);
    return;
  }
  const gap = { from, line, specifier, reason: target.reason };
  records.gaps.set(JSON.stringify(gap), gap);
}

function visitCalls(node: ts.Node, state: ScanState): void {
  if (ts.isDecorator(node)) {
    return;
  }
  if (
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node)
  ) {
    recordCall(node, state);
  }
  ts.forEachChild(node, (child) => visitCalls(child, state));
}

export function scanCalls(
  sourceFile: ts.SourceFile,
  context: CallContext,
  records: CallRecords,
): void {
  visitCalls(sourceFile, { sourceFile, context, records });
}

function compareNumbers(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  if (left < right) {
    return -1;
  }
  return 1;
}

function compareCallEdges(left: FunctionCallEdge, right: FunctionCallEdge): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  if (byFrom !== 0) {
    return byFrom;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const byTo = compareRecordStrings(left.to, right.to);
  if (byTo !== 0) {
    return byTo;
  }
  return compareRecordStrings(left.specifier, right.specifier);
}

function compareCallGaps(left: FunctionCallGap, right: FunctionCallGap): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  if (byFrom !== 0) {
    return byFrom;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  if (bySpecifier !== 0) {
    return bySpecifier;
  }
  return compareRecordStrings(left.reason, right.reason);
}

function compareCallExternals(left: FunctionCallExternal, right: FunctionCallExternal): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  if (byFrom !== 0) {
    return byFrom;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  return compareRecordStrings(left.specifier, right.specifier);
}

export function sortedCalls(records: CallRecords): {
  edges: Array<FunctionCallEdge>;
  gaps: Array<FunctionCallGap>;
  externals: Array<FunctionCallExternal>;
} {
  return {
    edges: [...records.edges.values()].sort(compareCallEdges),
    gaps: [...records.gaps.values()].sort(compareCallGaps),
    externals: [...records.externals.values()].sort(compareCallExternals),
  };
}
