import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CallersDocument } from "../src/callers.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));

function fixture(name: string): string {
  return join(fixturesPath, name);
}

function runCallers(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "callers", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function textOf(cwd: string, ...args: Array<string>): string {
  const result = runCallers(cwd, ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return result.stdout;
}

function documentOf(cwd: string, ...args: Array<string>): CallersDocument {
  const result = runCallers(cwd, "--json", ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

type TextEntry = {
  distance: number;
  id: string;
};

function entryLines(text: string): Array<TextEntry> {
  return text
    .split("\n")
    .filter((line) => line.startsWith("d"))
    .map((line) => {
      const match = /^d(\d+) {2}(.*)$/.exec(line);
      if (match === null) {
        throw new Error(`not an entry line: ${line}`);
      }
      const id = match[2]!.split(/ (?:->|=>) /)[0]!;
      return { distance: Number(match[1]), id };
    });
}

const startText = `src/a.ts#start: 2 entries, complete false
d1  src/a.ts#run -> src/a.ts#start
d1  src/boot.ts -> src/a.ts#start
gaps: unresolved 0, indirect 1, declaration-without-source 0, anonymous 0
complete false: a call the map cannot name can hide an entry or a step.
`;

const logText = `src/b.ts#log: 3 entries, complete false
d1  src/direct.ts => src/b.ts#log
d2  src/a.ts#run -> src/a.ts#start => src/b.ts#log
d2  src/boot.ts -> src/a.ts#start => src/b.ts#log
gaps: unresolved 0, indirect 1, declaration-without-source 0, anonymous 0
complete false: a call the map cannot name can hide an entry or a step.
`;

const loopText = `src/loop.ts#loop: 1 entry, complete false
d0  src/loop.ts#loop
gaps: unresolved 0, indirect 1, declaration-without-source 0, anonymous 0
complete false: a call the map cannot name can hide an entry or a step.
`;

const runtimeText = `src/runtime-node.ts#runtimeLabel: 2 entries, complete true
d1  src/main.ts -> src/runtime-node.ts#runtimeLabel
d1  src/main.ts#announce -> src/runtime-node.ts#runtimeLabel
gaps: unresolved 0, indirect 0, declaration-without-source 0, anonymous 0
`;

const mutualText = `src/mutual.ts#ping: 0 entries, complete false
no entry reaches src/mutual.ts#ping.
gaps: unresolved 0, indirect 1, declaration-without-source 0, anonymous 0
complete false: a call the map cannot name can hide an entry or a step.
`;

const matchedEntryText = `src/b.ts#log: 0 entries, complete false
no matched entry reaches src/b.ts#log.
gaps: unresolved 0, indirect 1, declaration-without-source 0, anonymous 0
complete false: a call the map cannot name can hide an entry or a step.
`;

const twoConditionSetsText = `src/runtime-node.ts#runtimeLabel: 1 entry, complete true
d1  src/main.ts#announce -> src/runtime-node.ts#runtimeLabel
gaps: unresolved 0, indirect 0, declaration-without-source 0, anonymous 0

conditions: bun
src/runtime-node.ts#runtimeLabel: 0 entries, complete true
no matched entry reaches src/runtime-node.ts#runtimeLabel.
gaps: unresolved 0, indirect 0, declaration-without-source 0, anonymous 0
`;

const sharedJson = `{
  "formatVersion": 2,
  "kind": "callers",
  "level": "functions",
  "tsconfigs": [
    "tsconfig.json"
  ],
  "graphs": [
    {
      "conditions": null,
      "complete": false,
      "target": "src/tie.ts#shared",
      "gaps": {
        "unresolved": 0,
        "indirect": 1,
        "declaration-without-source": 0,
        "anonymous": 0
      },
      "entries": [
        {
          "id": "src/tie.ts#tieEntry",
          "distance": 2,
          "path": [
            {
              "from": "src/tie.ts#tieEntry",
              "to": "src/tie.ts#left",
              "kind": "call",
              "file": "src/tie.ts",
              "line": 14
            },
            {
              "from": "src/tie.ts#left",
              "to": "src/tie.ts#shared",
              "kind": "call",
              "file": "src/tie.ts",
              "line": 6
            }
          ]
        }
      ]
    }
  ]
}
`;

describe("c4yourself callers text", () => {
  test("prints call-only entries with their distances and paths", () => {
    const text = textOf(fixture("callers"), "src/a.ts#start", "tsconfig.json");
    expect(text).toBe(startText);
  });

  test("prints a reference step with its own arrow", () => {
    const text = textOf(fixture("callers"), "src/b.ts#log", "tsconfig.json");
    expect(text).toBe(logText);
  });

  test("prints a distance 0 entry with no path", () => {
    const text = textOf(fixture("callers"), "src/loop.ts#loop", "tsconfig.json");
    expect(text).toBe(loopText);
  });

  test("prints complete true and a module entry", () => {
    const text = textOf(fixture("conditions"), "src/runtime-node.ts#runtimeLabel", "tsconfig.json");
    expect(text).toBe(runtimeText);
  });

  test("says no entry reaches a function when none does", () => {
    const text = textOf(fixture("callers"), "src/mutual.ts#ping", "tsconfig.json");
    expect(text).toBe(mutualText);
  });

  test("says no matched entry when an entries glob was given", () => {
    const text = textOf(
      fixture("callers"),
      "--entries",
      "src/tie.ts#tieEntry",
      "src/b.ts#log",
      "tsconfig.json",
    );
    expect(text).toBe(matchedEntryText);
  });

  test("prints one block per condition set", () => {
    const text = textOf(
      fixture("conditions"),
      "--entries",
      "src/main.ts#announce",
      "--conditions",
      "bun",
      "src/runtime-node.ts#runtimeLabel",
      "tsconfig.json",
    );
    expect(text).toBe(twoConditionSetsText);
  });

  test("keeps the JSON document behind --json byte for byte", () => {
    const text = textOf(fixture("callers"), "--json", "src/tie.ts#shared", "tsconfig.json");
    expect(text).toBe(sharedJson);
    expect(text.length).toBe(915);
  });

  test("fails the same way with and without --json", () => {
    const cwd = fixture("callers");
    const failingRuns = [
      ["--entries", "src/nope/**", "src/b.ts#log", "tsconfig.json"],
      ["src/b.ts#nope", "tsconfig.json"],
    ];
    for (const args of failingRuns) {
      const text = runCallers(cwd, ...args);
      const json = runCallers(cwd, "--json", ...args);
      expect(text).toMatchObject({ exitCode: 1, stdout: "" });
      expect(json).toMatchObject({ exitCode: 1, stdout: "" });
      expect(text.stderr).not.toBe("");
      expect(json.stderr).toBe(text.stderr);
    }
  });

  // Two CLI spawns per case, so the default 15 seconds is tight on a loaded runner.
  test("agrees with the JSON document", () => {
    const runs: Array<[string, Array<string>]> = [
      ["callers", ["src/a.ts#start", "tsconfig.json"]],
      ["callers", ["src/b.ts#log", "tsconfig.json"]],
      ["callers", ["src/loop.ts#loop", "tsconfig.json"]],
      ["callers", ["--entries", "src/tie.ts#tieEntry", "src/b.ts#log", "tsconfig.json"]],
      [
        "conditions",
        [
          "--entries",
          "src/main.ts#announce",
          "--conditions",
          "bun",
          "src/runtime-node.ts#runtimeLabel",
          "tsconfig.json",
        ],
      ],
    ];
    for (const [name, args] of runs) {
      const cwd = fixture(name);
      const entries = documentOf(cwd, ...args).graphs.flatMap((graph) => graph.entries);
      const expected = entries.map((entry) => ({ distance: entry.distance, id: entry.id }));
      expect(entryLines(textOf(cwd, ...args))).toEqual(expected);
    }
  }, 60_000);
});
