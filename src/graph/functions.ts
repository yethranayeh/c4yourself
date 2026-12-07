import { posix, resolve } from "node:path";
import ts from "typescript";

import {
  compareRecordStrings,
  createOutputPathMapper,
  createProgram,
  type ImportGraph,
  loadConfig,
  scannedFiles,
} from "./build.ts";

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
export type FunctionConditionGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  nodes: Array<FunctionTreeNode>;
};
export type FunctionImportGraph = {
  formatVersion: 2;
  level: "functions";
  tsconfigs: Array<string>;
  graphs: Array<FunctionConditionGraph>;
};

type Candidate = {
  path: string;
  name: string;
  kind: FunctionKind;
  line: number;
  endLine: number;
  parent: Candidate | null;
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

function toFunctionNodes(candidates: Array<Candidate>, moduleId: string): Array<FunctionNode> {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    counts.set(candidate.path, (counts.get(candidate.path) ?? 0) + 1);
  }
  const ids = new Map<Candidate, string>();
  for (const candidate of candidates) {
    const duplicated = (counts.get(candidate.path) ?? 0) > 1;
    const suffix = duplicated ? `@${candidate.line}` : "";
    ids.set(candidate, `${moduleId}#${candidate.path}${suffix}`);
  }
  return candidates.map((candidate) => ({
    id: ids.get(candidate)!,
    name: candidate.name,
    parent: candidate.parent === null ? moduleId : ids.get(candidate.parent)!,
    kind: candidate.kind,
    line: candidate.line,
    endLine: candidate.endLine,
  }));
}

function functionNodesOf(sourceFile: ts.SourceFile, moduleId: string): Array<FunctionNode> {
  const state: WalkState = { sourceFile, segments: [], parent: null, candidates: [] };
  visit(sourceFile, state);
  return toFunctionNodes(state.candidates, moduleId);
}

function rootModuleIds(graph: ImportGraph): Set<string> {
  const ids = new Set<string>();
  for (const conditionGraph of graph.graphs) {
    for (const id of conditionGraph.nodes) {
      ids.add(id);
    }
  }
  return ids;
}

/** Lists the named functions and methods of every module, under the file graph's condition sets. */
export function buildFunctionGraph(graph: ImportGraph, cwd: string): FunctionImportGraph {
  const rootIds = rootModuleIds(graph);
  const toOutputPath = createOutputPathMapper(cwd);
  const functions = new Map<string, FunctionNode>();
  for (const tsconfig of graph.tsconfigs) {
    const program = createProgram(loadConfig(resolve(cwd, tsconfig)), null);
    for (const sourceFile of scannedFiles(program)) {
      const moduleId = toOutputPath(sourceFile.fileName);
      if (!rootIds.has(moduleId)) {
        continue;
      }
      for (const node of functionNodesOf(sourceFile, moduleId)) {
        functions.set(node.id, node);
      }
    }
  }
  const nodes: Array<FunctionTreeNode> = [];
  for (const id of rootIds) {
    nodes.push({ id, name: posix.basename(id), parent: null, kind: "module" });
  }
  nodes.push(...functions.values());
  nodes.sort((left, right) => compareRecordStrings(left.id, right.id));
  return {
    formatVersion: 2,
    level: "functions",
    tsconfigs: graph.tsconfigs,
    graphs: graph.graphs.map((conditionGraph) => ({
      conditions: conditionGraph.conditions,
      complete: conditionGraph.complete,
      nodes,
    })),
  };
}
