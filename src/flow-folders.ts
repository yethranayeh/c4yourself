import type {
  FlowCallStep,
  FlowFolderExternal,
  FlowFolderGap,
  FlowFolderGraph,
  FlowFolderPair,
  FlowStep,
} from "./flow.ts";

type FolderGraphInput = {
  conditions: Array<string> | null;
  complete: boolean;
  entry: string;
  steps: Array<FlowStep>;
  folderOf: (id: string) => string;
};

function fileOf(id: string): string {
  const hash = id.indexOf("#");
  return hash === -1 ? id : id.slice(0, hash);
}

function pairKey(from: string, to: string): string {
  return `${from}\u0000${to}`;
}

function firstSite(step: FlowCallStep): FlowFolderPair["first"] {
  return { from: step.from, to: step.to, file: fileOf(step.from), line: step.line };
}

/** Folds a function walk into pairs of folders, internal counts, externals and gaps. */
export function flowFolderGraph(input: FolderGraphInput): FlowFolderGraph {
  const pairs: Array<FlowFolderPair> = [];
  const pairsByKey = new Map<string, FlowFolderPair>();
  const externals: Array<FlowFolderExternal> = [];
  const externalsByFolder = new Map<string, FlowFolderExternal>();
  const gaps: Array<FlowFolderGap> = [];
  let internalCallSites = 0;

  for (const step of input.steps) {
    if (step.kind === "gap") {
      gaps.push({
        folder: input.folderOf(step.from),
        from: step.from,
        file: fileOf(step.from),
        line: step.line,
        specifier: step.specifier,
        reason: step.reason,
      });
      continue;
    }
    const fromFolder = input.folderOf(step.from);
    if (step.kind === "external") {
      let external = externalsByFolder.get(fromFolder);
      if (external === undefined) {
        external = { folder: fromFolder, callSites: 0 };
        externals.push(external);
        externalsByFolder.set(fromFolder, external);
      }
      external.callSites += 1;
      continue;
    }
    const toFolder = input.folderOf(step.to);
    if (fromFolder === toFolder) {
      internalCallSites += 1;
      continue;
    }
    const key = pairKey(fromFolder, toFolder);
    let pair = pairsByKey.get(key);
    if (pair === undefined) {
      pair = {
        index: pairs.length + 1,
        from: fromFolder,
        to: toFolder,
        callSites: 0,
        first: firstSite(step),
      };
      pairs.push(pair);
      pairsByKey.set(key, pair);
    }
    pair.callSites += 1;
  }

  return {
    conditions: input.conditions,
    complete: input.complete,
    entry: input.entry,
    pairs,
    internalCallSites,
    externals,
    gaps,
  };
}

/** Keeps the call steps whose two folders are the given pair, in walk order. */
export function selectBetweenSteps(
  steps: Array<FlowStep>,
  folderOf: (id: string) => string,
  range: { from: string; to: string },
): Array<FlowStep> {
  return steps.filter(
    (step) =>
      step.kind === "call" && folderOf(step.from) === range.from && folderOf(step.to) === range.to,
  );
}
