import { globToRegExp } from "./check/glob.ts";
import { flowFunctionsFor } from "./flow.ts";
import { compareRecordStrings } from "./graph/build.ts";
import type { CallGapReason, FunctionCallGap } from "./graph/calls.ts";
import type { FunctionConditionGraph, FunctionTreeNode } from "./graph/functions.ts";

export type CallersStep = {
  from: string;
  to: string;
  kind: "call" | "reference";
  file: string;
  line: number;
};
export type CallersEntry = {
  id: string;
  distance: number;
  path: Array<CallersStep>;
};
export type CallersGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  target: string;
  gaps: Record<CallGapReason, number>;
  entries: Array<CallersEntry>;
};
export type CallersDocument = {
  formatVersion: 2;
  kind: "callers";
  level: "functions";
  tsconfigs: Array<string>;
  graphs: Array<CallersGraph>;
};
export type CallersOptions = {
  node: string;
  entries: Array<string>;
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  cwd: string;
};

export class CallersInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallersInputError";
  }
}

type StepIndex = {
  steps: Array<CallersStep>;
  byFrom: Map<string, Array<CallersStep>>;
  byTo: Map<string, Array<CallersStep>>;
};

type Walk = {
  index: StepIndex;
  distances: Map<string, number>;
  target: string;
};

function fileOf(id: string): string {
  const hash = id.indexOf("#");
  return hash === -1 ? id : id.slice(0, hash);
}

function compareNumbers(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function kindOrder(kind: CallersStep["kind"]): number {
  return kind === "call" ? 0 : 1;
}

function compareSteps(left: CallersStep, right: CallersStep): number {
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const byTo = compareRecordStrings(left.to, right.to);
  if (byTo !== 0) {
    return byTo;
  }
  return compareNumbers(kindOrder(left.kind), kindOrder(right.kind));
}

function compareEntries(left: CallersEntry, right: CallersEntry): number {
  const byDistance = compareNumbers(left.distance, right.distance);
  if (byDistance !== 0) {
    return byDistance;
  }
  return compareRecordStrings(left.id, right.id);
}

function addStep(index: Map<string, Array<CallersStep>>, id: string, step: CallersStep): void {
  const steps = index.get(id);
  if (steps === undefined) {
    index.set(id, [step]);
    return;
  }
  steps.push(step);
}

/** Indexes the call and reference steps of one graph by both ends, outgoing steps sorted. */
function stepIndex(conditionGraph: FunctionConditionGraph): StepIndex {
  const steps: Array<CallersStep> = [];
  for (const edge of conditionGraph.edges) {
    steps.push({
      from: edge.from,
      to: edge.to,
      kind: "call",
      file: fileOf(edge.from),
      line: edge.line,
    });
  }
  for (const reference of conditionGraph.references) {
    steps.push({
      from: reference.from,
      to: reference.to,
      kind: "reference",
      file: reference.file,
      line: reference.line,
    });
  }
  const byFrom = new Map<string, Array<CallersStep>>();
  const byTo = new Map<string, Array<CallersStep>>();
  for (const step of steps) {
    addStep(byFrom, step.from, step);
    addStep(byTo, step.to, step);
  }
  for (const outgoing of byFrom.values()) {
    outgoing.sort(compareSteps);
  }
  return { steps, byFrom, byTo };
}

/** Shortest step count from each reachable node to the target, walked backwards. */
function distancesFor(index: StepIndex, target: string): Map<string, number> {
  const distances = new Map<string, number>([[target, 0]]);
  const queue: Array<string> = [target];
  let head = 0;
  while (head < queue.length) {
    const node = queue[head]!;
    head += 1;
    const distance = distances.get(node)!;
    for (const step of index.byTo.get(node) ?? []) {
      if (distances.has(step.from)) {
        continue;
      }
      distances.set(step.from, distance + 1);
      queue.push(step.from);
    }
  }
  return distances;
}

/** Nodes with no incoming call or reference, ignoring a node's step to itself. */
function defaultEntries(
  conditionGraph: FunctionConditionGraph,
  steps: Array<CallersStep>,
): Array<string> {
  const incoming = new Set<string>();
  for (const step of steps) {
    if (step.from !== step.to) {
      incoming.add(step.to);
    }
  }
  return conditionGraph.nodes.map((node) => node.id).filter((id) => !incoming.has(id));
}

/** The union of the node ids each pattern matches, every pattern required to match one. */
function matchedEntries(patterns: Array<string>, nodes: Array<FunctionTreeNode>): Array<string> {
  const ids = nodes.map((node) => node.id);
  const matched = new Set<string>();
  for (const pattern of patterns) {
    const patternRegExp = globToRegExp(pattern);
    const hits = ids.filter((id) => patternRegExp.test(id));
    if (hits.length === 0) {
      throw new CallersInputError(`entries pattern '${pattern}' matches no node id`);
    }
    for (const id of hits) {
      matched.add(id);
    }
  }
  return [...matched];
}

/** Follows the first next hop that lowers the distance by one, from the entry to the target. */
function pathFrom(walk: Walk, entry: string): Array<CallersStep> {
  const { index, distances, target } = walk;
  const path: Array<CallersStep> = [];
  let current = entry;
  while (current !== target) {
    const distance = distances.get(current)!;
    const next = (index.byFrom.get(current) ?? []).find(
      (step) => distances.get(step.to) === distance - 1,
    );
    if (next === undefined) {
      return path;
    }
    path.push(next);
    current = next.to;
  }
  return path;
}

function gapCounts(gaps: Array<FunctionCallGap>): Record<CallGapReason, number> {
  const counts: Record<CallGapReason, number> = {
    unresolved: 0,
    indirect: 0,
    "declaration-without-source": 0,
    anonymous: 0,
  };
  for (const gap of gaps) {
    counts[gap.reason] += 1;
  }
  return counts;
}

function callersGraph(
  conditionGraph: FunctionConditionGraph,
  target: string,
  matched: Array<string> | null,
): CallersGraph {
  const index = stepIndex(conditionGraph);
  const distances = distancesFor(index, target);
  const entryIds = matched ?? defaultEntries(conditionGraph, index.steps);
  const walk: Walk = { index, distances, target };
  const entries: Array<CallersEntry> = [];
  for (const id of entryIds) {
    const distance = distances.get(id);
    if (distance === undefined) {
      continue;
    }
    entries.push({ id, distance, path: pathFrom(walk, id) });
  }
  entries.sort(compareEntries);
  return {
    conditions: conditionGraph.conditions,
    complete: conditionGraph.gaps.length === 0,
    target,
    gaps: gapCounts(conditionGraph.gaps),
    entries,
  };
}

/** Lists the entries that reach one function, per condition set, with their shortest paths. */
export function callersFrom(options: CallersOptions): CallersDocument {
  const { graph, functions, ids } = flowFunctionsFor(options, [options.node]);
  const target = ids[0]!;
  const nodes = functions.graphs[0]?.nodes ?? [];
  const matched = options.entries.length === 0 ? null : matchedEntries(options.entries, nodes);
  return {
    formatVersion: 2,
    kind: "callers",
    level: "functions",
    tsconfigs: graph.tsconfigs,
    graphs: functions.graphs.map((conditionGraph) => callersGraph(conditionGraph, target, matched)),
  };
}
