import ts from "typescript";

import { compareRecordStrings } from "./build.ts";
import { type CallContext, classifyDeclaration } from "./calls.ts";

export type FunctionReference = { from: string; to: string; file: string; line: number };
export type ReferenceRecords = Map<string, FunctionReference>;

type Candidate = ts.Identifier | ts.PropertyAccessExpression;
type ScanState = { sourceFile: ts.SourceFile; context: CallContext; records: ReferenceRecords };
type WrapperExpression =
  | ts.ParenthesizedExpression
  | ts.AsExpression
  | ts.SatisfiesExpression
  | ts.NonNullExpression
  | ts.TypeAssertion;

export function emptyReferenceRecords(): ReferenceRecords {
  return new Map();
}

function lineOf(sourceFile: ts.SourceFile, position: number): number {
  return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function isTypePosition(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined && !ts.isSourceFile(current)) {
    if (ts.isTypeNode(current)) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function isWrapperExpression(node: ts.Node): node is WrapperExpression {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  );
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (isWrapperExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isWrappedOrAccessed(parent: ts.Node, current: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) {
    return parent.expression === current;
  }
  if (isWrapperExpression(parent)) {
    return parent.expression === current;
  }
  return false;
}

function stopsAsCallee(parent: ts.Node, current: ts.Node): boolean {
  if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
    return parent.expression === current;
  }
  if (ts.isTaggedTemplateExpression(parent)) {
    return parent.tag === current;
  }
  return false;
}

/** Whether the value feeds a call, new or tagged template as its callee. */
function isCallee(node: Candidate): boolean {
  let current: ts.Node = node;
  while (true) {
    const parent: ts.Node | undefined = current.parent;
    if (parent === undefined) {
      return false;
    }
    if (isWrappedOrAccessed(parent, current)) {
      current = parent;
      continue;
    }
    return stopsAsCallee(parent, current);
  }
}

function isDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) {
    return false;
  }
  if (ts.isPropertyAccessExpression(parent)) {
    return parent.name === node;
  }
  if (ts.isShorthandPropertyAssignment(parent)) {
    return false;
  }
  const named = parent as ts.NamedDeclaration;
  return named.name === node;
}

function isCandidate(node: ts.Node): node is Candidate {
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) {
    return false;
  }
  if (isTypePosition(node)) {
    return false;
  }
  if (ts.isIdentifier(node) && isDeclarationName(node)) {
    return false;
  }
  return !isCallee(node);
}

function symbolOf(candidate: Candidate, context: CallContext): ts.Symbol | undefined {
  if (ts.isPropertyAccessExpression(candidate)) {
    return context.checker.getSymbolAtLocation(candidate.name);
  }
  const parent = candidate.parent;
  if (parent !== undefined && ts.isShorthandPropertyAssignment(parent)) {
    return context.checker.getShorthandAssignmentValueSymbol(parent);
  }
  return context.checker.getSymbolAtLocation(candidate);
}

function resolvedSymbol(symbol: ts.Symbol, context: CallContext): ts.Symbol {
  if ((symbol.flags & ts.SymbolFlags.Alias) !== 0) {
    return context.checker.getAliasedSymbol(symbol);
  }
  return symbol;
}

function declarationTarget(symbol: ts.Symbol, context: CallContext): string | undefined {
  for (const declaration of symbol.getDeclarations() ?? []) {
    const target = classifyDeclaration(declaration, context);
    if (target.type === "node") {
      return target.id;
    }
  }
  return undefined;
}

function initializerOf(declaration: ts.Node): ts.Expression | undefined {
  if (
    ts.isVariableDeclaration(declaration) ||
    ts.isPropertyDeclaration(declaration) ||
    ts.isPropertyAssignment(declaration)
  ) {
    return declaration.initializer;
  }
  return undefined;
}

function initializerTarget(symbol: ts.Symbol, context: CallContext): string | undefined {
  for (const declaration of symbol.getDeclarations() ?? []) {
    const initializer = initializerOf(declaration);
    if (initializer === undefined) {
      continue;
    }
    const expression = unwrapExpression(initializer);
    const id = context.idsFor(declaration.getSourceFile()).get(expression);
    if (id !== undefined) {
      return id;
    }
  }
  return undefined;
}

function resolveReference(candidate: Candidate, context: CallContext): string | undefined {
  const type = context.checker.getTypeAtLocation(candidate);
  if (type.getCallSignatures().length === 0) {
    return undefined;
  }
  const symbol = symbolOf(candidate, context);
  if (symbol === undefined) {
    return undefined;
  }
  const resolved = resolvedSymbol(symbol, context);
  return declarationTarget(resolved, context) ?? initializerTarget(resolved, context);
}

function enclosingId(node: ts.Node, context: CallContext, sourceFile: ts.SourceFile): string {
  const ids = context.idsFor(sourceFile);
  let current = node.parent;
  while (current !== undefined) {
    const id = ids.get(current);
    if (id !== undefined) {
      return id;
    }
    current = current.parent;
  }
  return context.toOutputPath(sourceFile.fileName);
}

function recordReference(candidate: Candidate, state: ScanState): void {
  const target = resolveReference(candidate, state.context);
  if (target === undefined) {
    return;
  }
  const { sourceFile, context } = state;
  const record: FunctionReference = {
    from: enclosingId(candidate, context, sourceFile),
    to: target,
    file: context.toOutputPath(sourceFile.fileName),
    line: lineOf(sourceFile, candidate.getStart(sourceFile)),
  };
  state.records.set(JSON.stringify(record), record);
}

function visitReferences(node: ts.Node, state: ScanState): void {
  if (
    ts.isImportDeclaration(node) ||
    ts.isImportEqualsDeclaration(node) ||
    ts.isExportDeclaration(node) ||
    ts.isDecorator(node)
  ) {
    return;
  }
  if (isCandidate(node)) {
    recordReference(node, state);
  }
  ts.forEachChild(node, (child) => visitReferences(child, state));
}

export function scanReferences(
  sourceFile: ts.SourceFile,
  context: CallContext,
  records: ReferenceRecords,
): void {
  visitReferences(sourceFile, { sourceFile, context, records });
}

function compareNumbers(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareReferences(left: FunctionReference, right: FunctionReference): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  if (byFrom !== 0) {
    return byFrom;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  return compareRecordStrings(left.to, right.to);
}

export function sortedReferences(records: ReferenceRecords): Array<FunctionReference> {
  return [...records.values()].sort(compareReferences);
}
