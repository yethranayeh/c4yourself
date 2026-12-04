import type { ConditionGraph, GraphEdge } from "../graph/build.ts";
import type { EdgeKind } from "../graph/import-sites.ts";

/** One import cycle: its steps in order, and every file of the strongly connected component it was found in. */
export type ImportCycle = { steps: Array<GraphEdge>; files: Array<string> };

export type GraphCycles = { runtime: Array<ImportCycle>; dynamic: Array<ImportCycle> };

/** The edge chosen between two files: the first runtime edge, else the first dynamic one. */
type EdgesByFile = Map<string, Map<string, GraphEdge>>;

const runtimeKinds: ReadonlySet<EdgeKind> = new Set(["runtime"]);
const runtimeAndDynamicKinds: ReadonlySet<EdgeKind> = new Set(["runtime", "dynamic"]);

// Edges arrive sorted by file and line, so the first edge kept for a pair is its earliest import
function edgesByFile(edges: Array<GraphEdge>, kinds: ReadonlySet<EdgeKind>): EdgesByFile {
  const byFile: EdgesByFile = new Map();
  for (const edge of edges.filter((candidate) => kinds.has(candidate.kind))) {
    const targets = byFile.get(edge.from) ?? new Map<string, GraphEdge>();
    byFile.set(edge.from, targets);
    const existing = targets.get(edge.to);
    const replacesDynamic = existing?.kind === "dynamic" && edge.kind === "runtime";
    if (existing === undefined || replacesDynamic) {
      targets.set(edge.to, edge);
    }
  }
  return byFile;
}

type TarjanState = {
  index: Map<string, number>;
  lowLink: Map<string, number>;
  stack: Array<string>;
  onStack: Set<string>;
  component: Map<string, number>;
  componentCount: number;
};

function openNode(state: TarjanState, node: string) {
  const index = state.index.size;
  state.index.set(node, index);
  state.lowLink.set(node, index);
  state.stack.push(node);
  state.onStack.add(node);
}

function lowerLink(state: TarjanState, node: string, candidate: number) {
  state.lowLink.set(node, Math.min(state.lowLink.get(node)!, candidate));
}

function closeComponent(state: TarjanState, root: string) {
  let member: string;
  do {
    member = state.stack.pop()!;
    state.onStack.delete(member);
    state.component.set(member, state.componentCount);
  } while (member !== root);
  state.componentCount += 1;
}

function targetsOf(byFile: EdgesByFile, node: string): Array<string> {
  return [...(byFile.get(node)?.keys() ?? [])];
}

// Tarjan's algorithm with an explicit stack, so deep import chains cannot overflow the call stack
function visitFrom(state: TarjanState, root: string, byFile: EdgesByFile) {
  const frames: Array<{ node: string; targets: Array<string>; next: number }> = [];
  const enter = (node: string) => {
    openNode(state, node);
    frames.push({ node, targets: targetsOf(byFile, node), next: 0 });
  };
  enter(root);
  while (frames.length > 0) {
    const frame = frames.at(-1)!;
    const target = frame.targets[frame.next];
    frame.next += 1;
    if (target === undefined) {
      frames.pop();
      finishNode(state, frame.node, frames.at(-1)?.node);
    } else if (state.onStack.has(target)) {
      lowerLink(state, frame.node, state.index.get(target)!);
    } else if (!state.index.has(target)) {
      enter(target);
    }
  }
}

function finishNode(state: TarjanState, node: string, parent: string | undefined) {
  if (parent !== undefined) {
    lowerLink(state, parent, state.lowLink.get(node)!);
  }
  if (state.lowLink.get(node) === state.index.get(node)) {
    closeComponent(state, node);
  }
}

function componentOf(nodes: Array<string>, byFile: EdgesByFile): Map<string, number> {
  const state: TarjanState = {
    index: new Map(),
    lowLink: new Map(),
    stack: [],
    onStack: new Set(),
    component: new Map(),
    componentCount: 0,
  };
  for (const node of nodes) {
    if (!state.index.has(node)) {
      visitFrom(state, node, byFile);
    }
  }
  return state.component;
}

type PathSearch = { from: string; to: string; inComponent: (file: string) => boolean };

// Breadth-first, so the path is a shortest one, and the same graph always gives the same path
function shortestPath(byFile: EdgesByFile, search: PathSearch): Array<GraphEdge> {
  const reachedBy = new Map<string, GraphEdge | null>([[search.from, null]]);
  const queue = [search.from];
  for (let position = 0; position < queue.length && !reachedBy.has(search.to); position += 1) {
    for (const [target, edge] of byFile.get(queue[position]!) ?? []) {
      if (!reachedBy.has(target) && search.inComponent(target)) {
        reachedBy.set(target, edge);
        queue.push(target);
      }
    }
  }

  const steps: Array<GraphEdge> = [];
  for (let file = search.to; file !== search.from;) {
    const edge = reachedBy.get(file)!;
    steps.unshift(edge);
    file = edge.from;
  }
  return steps;
}

// One cycle per strongly connected component: the first edge that may start one, closed by a shortest path back
function cyclesIn(
  graph: ConditionGraph,
  byFile: EdgesByFile,
  startsCycle: (edge: GraphEdge) => boolean,
): Array<ImportCycle> {
  const component = componentOf(graph.nodes, byFile);
  const starts = new Map<number, GraphEdge>();
  for (const edge of graph.edges) {
    const id = component.get(edge.from);
    const chosen = byFile.get(edge.from)?.get(edge.to) === edge;
    const insideComponent = id !== undefined && id === component.get(edge.to);
    if (chosen && insideComponent && startsCycle(edge) && !starts.has(id)) {
      starts.set(id, edge);
    }
  }

  return [...starts].map(([id, start]) => {
    const inComponent = (file: string) => component.get(file) === id;
    const path = shortestPath(byFile, { from: start.to, to: start.from, inComponent });
    return { steps: [start, ...path], files: graph.nodes.filter(inComponent) };
  });
}

/**
 * Finds cycles made only of runtime edges, and cycles that need a dynamic edge to close.
 * Erased edges never close a cycle.
 */
export function findCycles(graph: ConditionGraph): GraphCycles {
  const runtime = cyclesIn(graph, edgesByFile(graph.edges, runtimeKinds), () => true);
  // A dynamic edge kept for a pair means that pair has no runtime edge, so its cycle needs it
  const dynamic = cyclesIn(
    graph,
    edgesByFile(graph.edges, runtimeAndDynamicKinds),
    (edge) => edge.kind === "dynamic",
  );
  return { runtime, dynamic };
}
