import { resolve } from "node:path";

import { buildImportGraph, compareRecordStrings } from "./graph/build.ts";
import type { CallGapReason } from "./graph/calls.ts";
import {
  buildFunctionGraph,
  type FunctionConditionGraph,
  type FunctionImportGraph,
} from "./graph/functions.ts";

export type FlowCallStep = {
  kind: "call";
  depth: number;
  from: string;
  to: string;
  line: number;
  specifier: string;
  repeated?: true;
};
export type FlowExternalStep = {
  kind: "external";
  depth: number;
  from: string;
  line: number;
  specifier: string;
};
export type FlowGapStep = {
  kind: "gap";
  depth: number;
  from: string;
  line: number;
  specifier: string;
  reason: CallGapReason;
};
export type FlowStep = FlowCallStep | FlowExternalStep | FlowGapStep;
export type FlowGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  entry: string;
  steps: Array<FlowStep>;
};
export type FlowDocument = {
  formatVersion: 2;
  kind: "flow";
  tsconfigs: Array<string>;
  graphs: Array<FlowGraph>;
};
export type FlowOptions = {
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  node: string;
  cwd: string;
};

export class FlowInputError extends Error {
  readonly code = "unknown_node" as const;

  constructor(message: string) {
    super(message);
    this.name = "FlowInputError";
  }
}

// A template carries what every step has and leaves depth and from to the walk.
type CallTemplate = { kind: "call"; to: string; line: number; specifier: string };
type ExternalTemplate = { kind: "external"; to: ""; line: number; specifier: string };
type GapTemplate = {
  kind: "gap";
  to: "";
  line: number;
  specifier: string;
  reason: CallGapReason;
};
type FlowTemplate = CallTemplate | ExternalTemplate | GapTemplate;

type FlowFrame = {
  id: string;
  depth: number;
  steps: Array<FlowTemplate>;
  index: number;
};

type WalkState = {
  byFrom: Map<string, Array<FlowTemplate>>;
  visited: Set<string>;
  steps: Array<FlowStep>;
  stack: Array<FlowFrame>;
};

function stripDotSlash(node: string): string {
  return node.startsWith("./") ? node.slice(2) : node;
}

function compareNumbers(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function templateReason(template: FlowTemplate): string {
  if (template.kind === "gap") {
    return template.reason;
  }
  return "";
}

function compareTemplates(left: FlowTemplate, right: FlowTemplate): number {
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const byTo = compareRecordStrings(left.to, right.to);
  if (byTo !== 0) {
    return byTo;
  }
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  if (bySpecifier !== 0) {
    return bySpecifier;
  }
  const byKind = compareRecordStrings(left.kind, right.kind);
  if (byKind !== 0) {
    return byKind;
  }
  return compareRecordStrings(templateReason(left), templateReason(right));
}

function addTemplate(
  byFrom: Map<string, Array<FlowTemplate>>,
  from: string,
  template: FlowTemplate,
): void {
  const templates = byFrom.get(from);
  if (templates === undefined) {
    byFrom.set(from, [template]);
    return;
  }
  templates.push(template);
}

/** Indexes the calls, externals and gaps of one graph by their caller, each list sorted. */
function templateIndex(conditionGraph: FunctionConditionGraph): Map<string, Array<FlowTemplate>> {
  const byFrom = new Map<string, Array<FlowTemplate>>();
  for (const edge of conditionGraph.edges) {
    addTemplate(byFrom, edge.from, {
      kind: "call",
      to: edge.to,
      line: edge.line,
      specifier: edge.specifier,
    });
  }
  for (const external of conditionGraph.externals) {
    addTemplate(byFrom, external.from, {
      kind: "external",
      to: "",
      line: external.line,
      specifier: external.specifier,
    });
  }
  for (const gap of conditionGraph.gaps) {
    addTemplate(byFrom, gap.from, {
      kind: "gap",
      to: "",
      line: gap.line,
      specifier: gap.specifier,
      reason: gap.reason,
    });
  }
  for (const templates of byFrom.values()) {
    templates.sort(compareTemplates);
  }
  return byFrom;
}

function stepsFor(byFrom: Map<string, Array<FlowTemplate>>, id: string): Array<FlowTemplate> {
  return byFrom.get(id) ?? [];
}

function appendCallStep(state: WalkState, frame: FlowFrame, template: CallTemplate): void {
  const depth = frame.depth + 1;
  if (state.visited.has(template.to)) {
    state.steps.push({
      kind: "call",
      depth,
      from: frame.id,
      to: template.to,
      line: template.line,
      specifier: template.specifier,
      repeated: true,
    });
    return;
  }
  state.steps.push({
    kind: "call",
    depth,
    from: frame.id,
    to: template.to,
    line: template.line,
    specifier: template.specifier,
  });
  state.visited.add(template.to);
  state.stack.push({
    id: template.to,
    depth,
    steps: stepsFor(state.byFrom, template.to),
    index: 0,
  });
}

function advanceWalk(state: WalkState): void {
  const frame = state.stack[state.stack.length - 1];
  if (frame === undefined) {
    return;
  }
  if (frame.index >= frame.steps.length) {
    state.stack.pop();
    return;
  }
  const template = frame.steps[frame.index];
  frame.index += 1;
  if (template === undefined) {
    return;
  }
  const depth = frame.depth + 1;
  if (template.kind === "call") {
    appendCallStep(state, frame, template);
    return;
  }
  if (template.kind === "external") {
    state.steps.push({
      kind: "external",
      depth,
      from: frame.id,
      line: template.line,
      specifier: template.specifier,
    });
    return;
  }
  state.steps.push({
    kind: "gap",
    depth,
    from: frame.id,
    line: template.line,
    specifier: template.specifier,
    reason: template.reason,
  });
}

/** Walks the call graph depth first from one function, marking a second reach as repeated. */
export function walkFlow(conditionGraph: FunctionConditionGraph, entry: string): Array<FlowStep> {
  const byFrom = templateIndex(conditionGraph);
  const state: WalkState = {
    byFrom,
    visited: new Set<string>([entry]),
    steps: [],
    stack: [{ id: entry, depth: 0, steps: stepsFor(byFrom, entry), index: 0 }],
  };
  while (state.stack.length > 0) {
    advanceWalk(state);
  }
  return state.steps;
}

function assertFunctionNode(functions: FunctionImportGraph, id: string): void {
  const nodes = functions.graphs[0]?.nodes ?? [];
  const node = nodes.find((candidate) => candidate.id === id);
  if (node === undefined) {
    throw new FlowInputError(`node '${id}' is not in the functions graph`);
  }
  if (node.kind === "module") {
    throw new FlowInputError(`node '${id}' is a module, not a function`);
  }
}

/** Builds the depth-first walk of the calls one function can make under each condition set. */
export function flowFrom(options: FlowOptions): FlowDocument {
  const graph = buildImportGraph({
    tsconfigs: options.tsconfigs.map((tsconfig) => resolve(options.cwd, tsconfig)),
    conditionSets: options.conditionSets,
    cwd: options.cwd,
  });
  const functions = buildFunctionGraph(graph, options.cwd);
  const id = stripDotSlash(options.node);
  assertFunctionNode(functions, id);
  return {
    formatVersion: 2,
    kind: "flow",
    tsconfigs: graph.tsconfigs,
    graphs: functions.graphs.map((conditionGraph) => ({
      conditions: conditionGraph.conditions,
      complete: conditionGraph.complete,
      entry: id,
      steps: walkFlow(conditionGraph, id),
    })),
  };
}
