import type { CallersDocument, CallersEntry, CallersGraph, CallersStep } from "./callers.ts";

type CallersTextOptions = {
  matchedEntries: boolean;
};

function stepSeparator(step: CallersStep): string {
  return step.kind === "call" ? " -> " : " => ";
}

function entryPath(entry: CallersEntry): string {
  let text = entry.id;
  for (const step of entry.path) {
    text += `${stepSeparator(step)}${step.to}`;
  }
  return text;
}

function entryLine(entry: CallersEntry): string {
  return `d${entry.distance}  ${entryPath(entry)}`;
}

function headerLine(graph: CallersGraph): string {
  const noun = graph.entries.length === 1 ? "entry" : "entries";
  return `${graph.target}: ${graph.entries.length} ${noun}, complete ${graph.complete}`;
}

function noEntryLine(graph: CallersGraph, options: CallersTextOptions): string {
  const subject = options.matchedEntries ? "no matched entry" : "no entry";
  return `${subject} reaches ${graph.target}.`;
}

function gapLine(graph: CallersGraph): string {
  const { gaps } = graph;
  const declarationWithoutSource = gaps["declaration-without-source"];
  return `gaps: unresolved ${gaps.unresolved}, indirect ${gaps.indirect}, declaration-without-source ${declarationWithoutSource}, anonymous ${gaps.anonymous}`;
}

function blockLines(graph: CallersGraph, options: CallersTextOptions): Array<string> {
  const lines: Array<string> = [];
  if (graph.conditions !== null) {
    lines.push(`conditions: ${graph.conditions.join(",")}`);
  }
  lines.push(headerLine(graph));
  if (graph.entries.length === 0) {
    lines.push(noEntryLine(graph, options));
  }
  for (const entry of graph.entries) {
    lines.push(entryLine(entry));
  }
  lines.push(gapLine(graph));
  if (!graph.complete) {
    lines.push("complete false: a call the map cannot name can hide an entry or a step.");
  }
  return lines;
}

/** Formats the callers document as one text block per condition set. */
export function formatCallersText(document: CallersDocument, options: CallersTextOptions): string {
  const blocks = document.graphs.map((graph) => blockLines(graph, options).join("\n"));
  return `${blocks.join("\n\n")}\n`;
}
