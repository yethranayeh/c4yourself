import ts from "typescript";

export type FunctionKind = "function" | "method" | "constructor" | "getter" | "setter";
export type ModuleNode = { id: string; name: string; parent: null; kind: "module" };
export type FunctionNode = {
  id: string;
  name: string;
  parent: string;
  kind: FunctionKind;
  line: number;
  endLine: number;
};
export type FunctionTreeNode = ModuleNode | FunctionNode;
export type FunctionNodes = { nodes: Array<FunctionNode>; ids: Map<ts.Node, string> };

type Candidate = {
  path: string;
  name: string;
  kind: FunctionKind;
  line: number;
  endLine: number;
  parent: Candidate | null;
  declaration: ts.Node;
};

type WalkState = {
  sourceFile: ts.SourceFile;
  segments: Array<string>;
  parent: Candidate | null;
  candidates: Array<Candidate>;
};

type DeclareEntry = { segment: string; name: string; kind: FunctionKind };

function isFunctionExpression(node: ts.Node): node is ts.FunctionExpression | ts.ArrowFunction {
  return ts.isFunctionExpression(node) || ts.isArrowFunction(node);
}

function propertyNameOf(name: ts.PropertyName | ts.BindingName | undefined): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) {
    return name.text;
  }
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return undefined;
}

function namedSegment(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node)) {
    return propertyNameOf(node.name);
  }
  if (ts.isMethodDeclaration(node)) {
    return propertyNameOf(node.name);
  }
  if (ts.isMethodSignature(node)) {
    return propertyNameOf(node.name);
  }
  if (ts.isPropertyDeclaration(node)) {
    return propertyNameOf(node.name);
  }
  if (ts.isPropertySignature(node)) {
    return propertyNameOf(node.name);
  }
  if (ts.isPropertyAssignment(node)) {
    return propertyNameOf(node.name);
  }
  if (ts.isVariableDeclaration(node)) {
    return propertyNameOf(node.name);
  }
  return undefined;
}

function prefixedName(
  node: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,
  prefix: string,
): string | undefined {
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    return undefined;
  }
  return `${prefix} ${name}`;
}

function classSegment(node: ts.ClassDeclaration | ts.ClassExpression): string | undefined {
  if (node.name === undefined) {
    return undefined;
  }
  return propertyNameOf(node.name);
}

function declarationSegment(node: ts.Node): string | undefined {
  const named = namedSegment(node);
  if (named !== undefined) {
    return named;
  }
  if (ts.isConstructorDeclaration(node)) {
    return "constructor";
  }
  if (ts.isGetAccessorDeclaration(node)) {
    return prefixedName(node, "get");
  }
  if (ts.isSetAccessorDeclaration(node)) {
    return prefixedName(node, "set");
  }
  if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
    return classSegment(node);
  }
  return undefined;
}

/** The path the source extractor gives the source declaration equivalent to a declaration. */
export function declarationPath(declaration: ts.Node): string | undefined {
  const segments: Array<string> = [];
  let current: ts.Node | undefined = declaration;
  while (current !== undefined && !ts.isSourceFile(current)) {
    if (ts.isInterfaceDeclaration(current) || ts.isTypeAliasDeclaration(current)) {
      return undefined;
    }
    const segment = declarationSegment(current);
    if (segment !== undefined) {
      segments.unshift(segment);
    }
    current = current.parent;
  }
  if (segments.length === 0) {
    return undefined;
  }
  return segments.join("/");
}

function lineOf(sourceFile: ts.SourceFile, position: number): number {
  return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function withSegment(state: WalkState, segment: string): WalkState {
  return { ...state, segments: [...state.segments, segment] };
}

function descend(node: ts.Node, state: WalkState): void {
  ts.forEachChild(node, (child) => visit(child, state));
}

function declareNode(node: ts.Node, state: WalkState, entry: DeclareEntry): void {
  const candidate: Candidate = {
    path: [...state.segments, entry.segment].join("/"),
    name: entry.name,
    kind: entry.kind,
    line: lineOf(state.sourceFile, node.getStart(state.sourceFile)),
    endLine: lineOf(state.sourceFile, node.end),
    parent: state.parent,
    declaration: node,
  };
  state.candidates.push(candidate);
  const nested: WalkState = {
    sourceFile: state.sourceFile,
    segments: [...state.segments, entry.segment],
    parent: candidate,
    candidates: state.candidates,
  };
  const body = (node as ts.FunctionLikeDeclaration).body;
  if (body !== undefined) {
    visit(body, nested);
  }
}

function visitFunctionDeclaration(node: ts.FunctionDeclaration, state: WalkState): void {
  if (node.body === undefined) {
    return;
  }
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    descend(node, state);
    return;
  }
  declareNode(node, state, { segment: name, name, kind: "function" });
}

function visitMethod(node: ts.MethodDeclaration, state: WalkState): void {
  if (node.body === undefined) {
    return;
  }
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    descend(node, state);
    return;
  }
  declareNode(node, state, { segment: name, name, kind: "method" });
}

function visitConstructor(node: ts.ConstructorDeclaration, state: WalkState): void {
  if (node.body === undefined) {
    return;
  }
  declareNode(node, state, { segment: "constructor", name: "constructor", kind: "constructor" });
}

function visitAccessor(
  node: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,
  state: WalkState,
): void {
  if (node.body === undefined) {
    return;
  }
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    descend(node, state);
    return;
  }
  const isGetter = ts.isGetAccessorDeclaration(node);
  declareNode(node, state, {
    segment: `${isGetter ? "get" : "set"} ${name}`,
    name,
    kind: isGetter ? "getter" : "setter",
  });
}

function visitClass(
  node: ts.ClassDeclaration | ts.ClassExpression,
  state: WalkState,
  segment?: string,
): void {
  const name = segment ?? (node.name === undefined ? undefined : propertyNameOf(node.name));
  descend(node, name === undefined ? state : withSegment(state, name));
}

function visitBoundExpression(expression: ts.Expression, state: WalkState, name: string): void {
  const value = unwrapExpression(expression);
  if (isFunctionExpression(value)) {
    declareNode(value, state, { segment: name, name, kind: "function" });
    return;
  }
  if (ts.isObjectLiteralExpression(value)) {
    visit(value, withSegment(state, name));
    return;
  }
  if (ts.isClassExpression(value)) {
    visitClass(value, state, name);
    return;
  }
  visit(value, state);
}

function visitVariable(node: ts.VariableDeclaration, state: WalkState): void {
  const initializer = node.initializer;
  if (initializer === undefined) {
    return;
  }
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    visit(initializer, state);
    return;
  }
  visitBoundExpression(initializer, state, name);
}

function visitField(node: ts.PropertyDeclaration, state: WalkState): void {
  const initializer = node.initializer;
  if (initializer === undefined) {
    return;
  }
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    visit(initializer, state);
    return;
  }
  visitBoundExpression(initializer, state, name);
}

function visitObjectProperty(node: ts.PropertyAssignment, state: WalkState): void {
  const name = propertyNameOf(node.name);
  if (name === undefined) {
    visit(node.initializer, state);
    return;
  }
  visitBoundExpression(node.initializer, state, name);
}

function visitAssignment(node: ts.BinaryExpression, state: WalkState): boolean {
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    return false;
  }
  if (!ts.isPropertyAccessExpression(node.left)) {
    return false;
  }
  visitBoundExpression(node.right, state, node.left.name.text);
  return true;
}

function visitFunctionLike(node: ts.Node, state: WalkState): boolean {
  if (ts.isFunctionDeclaration(node)) {
    visitFunctionDeclaration(node, state);
    return true;
  }
  if (ts.isMethodDeclaration(node)) {
    visitMethod(node, state);
    return true;
  }
  if (ts.isConstructorDeclaration(node)) {
    visitConstructor(node, state);
    return true;
  }
  if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    visitAccessor(node, state);
    return true;
  }
  if (isFunctionExpression(node)) {
    descend(node, state);
    return true;
  }
  return false;
}

function visitValueLike(node: ts.Node, state: WalkState): boolean {
  if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
    visitClass(node, state);
    return true;
  }
  if (ts.isVariableDeclaration(node)) {
    visitVariable(node, state);
    return true;
  }
  if (ts.isPropertyDeclaration(node)) {
    visitField(node, state);
    return true;
  }
  if (ts.isPropertyAssignment(node)) {
    visitObjectProperty(node, state);
    return true;
  }
  if (ts.isBinaryExpression(node)) {
    return visitAssignment(node, state);
  }
  if (ts.isObjectLiteralExpression(node)) {
    descend(node, state);
    return true;
  }
  return false;
}

function visit(node: ts.Node, state: WalkState): void {
  if (visitFunctionLike(node, state)) {
    return;
  }
  if (visitValueLike(node, state)) {
    return;
  }
  descend(node, state);
}

function toFunctionNodes(candidates: Array<Candidate>, moduleId: string): FunctionNodes {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    counts.set(candidate.path, (counts.get(candidate.path) ?? 0) + 1);
  }
  const candidateIds = new Map<Candidate, string>();
  const ids = new Map<ts.Node, string>();
  for (const candidate of candidates) {
    const duplicated = (counts.get(candidate.path) ?? 0) > 1;
    const suffix = duplicated ? `@${candidate.line}` : "";
    const id = `${moduleId}#${candidate.path}${suffix}`;
    candidateIds.set(candidate, id);
    ids.set(candidate.declaration, id);
  }
  return {
    nodes: candidates.map((candidate) => ({
      id: candidateIds.get(candidate)!,
      name: candidate.name,
      parent: candidate.parent === null ? moduleId : candidateIds.get(candidate.parent)!,
      kind: candidate.kind,
      line: candidate.line,
      endLine: candidate.endLine,
    })),
    ids,
  };
}

export function functionNodesOf(sourceFile: ts.SourceFile, moduleId: string): FunctionNodes {
  const state: WalkState = { sourceFile, segments: [], parent: null, candidates: [] };
  visit(sourceFile, state);
  return toFunctionNodes(state.candidates, moduleId);
}

/** The symbol a declaration path names in a source file, following property names through each type. */
export function symbolAtPath(
  sourceFile: ts.SourceFile,
  path: string,
  checker: ts.TypeChecker,
): ts.Symbol | undefined {
  const [first, ...rest] = path.split("/");
  const nameNode = sourceFile.statements
    .flatMap((statement): Array<ts.PropertyName | ts.BindingName | undefined> =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.map((declaration) => declaration.name)
        : [(statement as ts.DeclarationStatement).name],
    )
    .find((name) => propertyNameOf(name) === first);
  if (nameNode === undefined) {
    return undefined;
  }
  let symbol = checker.getSymbolAtLocation(nameNode);
  for (const segment of rest) {
    if (symbol === undefined) {
      return undefined;
    }
    const hasDeclaredType =
      (symbol.flags &
        (ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) !==
      0;
    const location = symbol.valueDeclaration ?? symbol.declarations?.[0] ?? sourceFile;
    const type = hasDeclaredType
      ? checker.getDeclaredTypeOfSymbol(symbol)
      : checker.getTypeOfSymbolAtLocation(symbol, location);
    symbol = type.getProperty(segment);
  }
  return symbol;
}
