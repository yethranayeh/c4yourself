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

function callersOf(cwd: string, ...args: Array<string>): CallersDocument {
  const result = runCallers(cwd, "--json", ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

describe("c4yourself callers", () => {
  test("lists the call-only paths to a function in id order", () => {
    const document = callersOf(fixture("callers"), "src/a.ts#start", "tsconfig.json");
    expect(document).toEqual({
      formatVersion: 2,
      kind: "callers",
      level: "functions",
      tsconfigs: ["tsconfig.json"],
      graphs: [
        {
          conditions: null,
          complete: false,
          target: "src/a.ts#start",
          gaps: { unresolved: 0, indirect: 1, "declaration-without-source": 0, anonymous: 0 },
          entries: [
            {
              id: "src/a.ts#run",
              distance: 1,
              path: [
                {
                  from: "src/a.ts#run",
                  to: "src/a.ts#start",
                  kind: "call",
                  file: "src/a.ts",
                  line: 12,
                },
              ],
            },
            {
              id: "src/boot.ts",
              distance: 1,
              path: [
                {
                  from: "src/boot.ts",
                  to: "src/a.ts#start",
                  kind: "call",
                  file: "src/boot.ts",
                  line: 3,
                },
              ],
            },
          ],
        },
      ],
    });
  });

  test("lists a reference entry first and call-then-reference paths after it", () => {
    const graph = callersOf(fixture("callers"), "src/b.ts#log", "tsconfig.json").graphs[0]!;
    expect(graph.target).toBe("src/b.ts#log");
    expect(graph.entries).toEqual([
      {
        id: "src/direct.ts",
        distance: 1,
        path: [
          {
            from: "src/direct.ts",
            to: "src/b.ts#log",
            kind: "reference",
            file: "src/direct.ts",
            line: 3,
          },
        ],
      },
      {
        id: "src/a.ts#run",
        distance: 2,
        path: [
          {
            from: "src/a.ts#run",
            to: "src/a.ts#start",
            kind: "call",
            file: "src/a.ts",
            line: 12,
          },
          {
            from: "src/a.ts#start",
            to: "src/b.ts#log",
            kind: "reference",
            file: "src/a.ts",
            line: 8,
          },
        ],
      },
      {
        id: "src/boot.ts",
        distance: 2,
        path: [
          {
            from: "src/boot.ts",
            to: "src/a.ts#start",
            kind: "call",
            file: "src/boot.ts",
            line: 3,
          },
          {
            from: "src/a.ts#start",
            to: "src/b.ts#log",
            kind: "reference",
            file: "src/a.ts",
            line: 8,
          },
        ],
      },
    ]);
    expect(graph.entries.map((entry) => entry.id)).not.toContain("src/b.ts#log");
  });

  test("keeps a recursive function that is its own entry at distance 0", () => {
    const graph = callersOf(fixture("callers"), "src/loop.ts#loop", "tsconfig.json").graphs[0]!;
    expect(graph.entries).toEqual([{ id: "src/loop.ts#loop", distance: 0, path: [] }]);
  });

  test("walks an equal-length tie through the earlier call", () => {
    const graph = callersOf(fixture("callers"), "src/tie.ts#shared", "tsconfig.json").graphs[0]!;
    expect(graph.entries).toEqual([
      {
        id: "src/tie.ts#tieEntry",
        distance: 2,
        path: [
          {
            from: "src/tie.ts#tieEntry",
            to: "src/tie.ts#left",
            kind: "call",
            file: "src/tie.ts",
            line: 14,
          },
          {
            from: "src/tie.ts#left",
            to: "src/tie.ts#shared",
            kind: "call",
            file: "src/tie.ts",
            line: 6,
          },
        ],
      },
    ]);
  });

  test("lists the nodes an entries glob matches in distance then id order", () => {
    const graph = callersOf(
      fixture("callers"),
      "--entries",
      "src/tie.ts#*",
      "src/tie.ts#shared",
      "tsconfig.json",
    ).graphs[0]!;
    expect(graph.entries).toEqual([
      { id: "src/tie.ts#shared", distance: 0, path: [] },
      {
        id: "src/tie.ts#left",
        distance: 1,
        path: [
          {
            from: "src/tie.ts#left",
            to: "src/tie.ts#shared",
            kind: "call",
            file: "src/tie.ts",
            line: 6,
          },
        ],
      },
      {
        id: "src/tie.ts#right",
        distance: 1,
        path: [
          {
            from: "src/tie.ts#right",
            to: "src/tie.ts#shared",
            kind: "call",
            file: "src/tie.ts",
            line: 10,
          },
        ],
      },
      {
        id: "src/tie.ts#tieEntry",
        distance: 2,
        path: [
          {
            from: "src/tie.ts#tieEntry",
            to: "src/tie.ts#left",
            kind: "call",
            file: "src/tie.ts",
            line: 14,
          },
          {
            from: "src/tie.ts#left",
            to: "src/tie.ts#shared",
            kind: "call",
            file: "src/tie.ts",
            line: 6,
          },
        ],
      },
    ]);
  });

  test("unions a repeated entries flag", () => {
    const graph = callersOf(
      fixture("callers"),
      "--entries",
      "src/a.ts#run",
      "--entries",
      "src/boot.ts",
      "src/a.ts#start",
      "tsconfig.json",
    ).graphs[0]!;
    expect(graph.entries.map((entry) => entry.id)).toEqual(["src/a.ts#run", "src/boot.ts"]);
  });

  test("rejects an entries glob that matches no node id", () => {
    const result = runCallers(
      fixture("callers"),
      "--entries",
      "src/nope/**",
      "src/b.ts#log",
      "tsconfig.json",
    );
    expect(result).toMatchObject({ exitCode: 1, stdout: "" });
    expect(result.stderr).not.toBe("");
  });

  test("accepts a matched entry that cannot reach the target", () => {
    const graph = callersOf(
      fixture("callers"),
      "--entries",
      "src/tie.ts#tieEntry",
      "src/b.ts#log",
      "tsconfig.json",
    ).graphs[0]!;
    expect(graph.entries).toEqual([]);
    expect(graph.complete).toBe(false);
    expect(graph.gaps).toEqual({
      unresolved: 0,
      indirect: 1,
      "declaration-without-source": 0,
      anonymous: 0,
    });
  });

  test("prints byte-identical output for two runs", () => {
    const cwd = fixture("callers");
    const firstRun = runCallers(cwd, "src/tie.ts#shared", "tsconfig.json");
    const secondRun = runCallers(cwd, "src/tie.ts#shared", "tsconfig.json");
    expect(firstRun.exitCode).toBe(0);
    expect(secondRun.exitCode).toBe(0);
    expect(firstRun.stderr).toBe("");
    expect(secondRun.stderr).toBe("");
    expect(secondRun.stdout).toBe(firstRun.stdout);
  });

  test("rejects a module and an unknown node as usage errors", () => {
    const cwd = fixture("callers");
    for (const node of ["src/b.ts", "src/b.ts#nope"]) {
      const result = runCallers(cwd, node, "tsconfig.json");
      expect(result).toMatchObject({ exitCode: 1, stdout: "" });
      expect(result.stderr).not.toBe("");
    }
  });

  test("emits one graph per condition set", () => {
    const document = callersOf(
      fixture("conditions"),
      "--entries",
      "src/main.ts#announce",
      "--conditions",
      "bun",
      "src/runtime-node.ts#runtimeLabel",
      "tsconfig.json",
    );
    expect(document.graphs.map((graph) => graph.conditions)).toEqual([null, ["bun"]]);
    expect(document.graphs[0]!.entries).toEqual([
      {
        id: "src/main.ts#announce",
        distance: 1,
        path: [
          {
            from: "src/main.ts#announce",
            to: "src/runtime-node.ts#runtimeLabel",
            kind: "call",
            file: "src/main.ts",
            line: 6,
          },
        ],
      },
    ]);
    expect(document.graphs[1]!.entries).toEqual([]);
  });
});
