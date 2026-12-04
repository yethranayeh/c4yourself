import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck as runCheckCommand } from "../src/check-command.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));
const temporaryFolders: Array<string> = [];

afterAll(() => {
  for (const folder of temporaryFolders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function runCheck(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "check", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

// A temporary folder holding the given files
function folderWith(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "c4yourself-check-json-"));
  temporaryFolders.push(folder);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(folder, name), content);
  }
  return folder;
}

function expectErrorDocument(result: ReturnType<typeof runCheck>, code: string) {
  expect(result.exitCode).toBe(1);
  expect(result.stdout).toBe("");
  const document = JSON.parse(result.stderr);
  expect(Object.keys(document)).toEqual(["error"]);
  expect(Object.keys(document.error)).toEqual(["code", "message"]);
  expect(document.error.code).toBe(code);
  expect(document.error.message).not.toBe("");
}

describe("c4yourself check --json", () => {
  test("prints a passing check as a findings document with exit 0", () => {
    const result = runCheck(join(fixturesPath, "erased-cycle"), "--json");
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      formatVersion: 1,
      passed: true,
      runtimeCycles: [],
      gaps: [],
      ruleViolations: [],
      dynamicCycles: [],
    });
  });

  test("prints every kind of finding with its condition sets and exits 1", () => {
    const result = runCheck(fixturesPath, "--json", "--config", "c4yourself.all-findings.json");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("");
    const document = JSON.parse(result.stdout);
    expect(document.formatVersion).toBe(1);
    expect(document.passed).toBe(false);
    expect(document.runtimeCycles).toEqual([
      {
        steps: [
          {
            from: "static-cycle/src/a.ts",
            line: 1,
            specifier: "./b.js",
            kind: "runtime",
            to: "static-cycle/src/b.ts",
          },
          {
            from: "static-cycle/src/b.ts",
            line: 1,
            specifier: "./a.js",
            kind: "runtime",
            to: "static-cycle/src/a.ts",
          },
        ],
        files: ["static-cycle/src/a.ts", "static-cycle/src/b.ts"],
        conditions: [null, ["bun"]],
      },
    ]);
    expect(document.gaps).toContainEqual({
      from: "unresolved/src/main.ts",
      line: 1,
      specifier: "./missing.js",
      kind: "runtime",
      reason: "unresolved",
      conditions: [null, ["bun"]],
    });
    expect(document.ruleViolations).toContainEqual({
      rule: "db never imports operations",
      from: "folder-rules/src/db/backend.ts",
      line: 1,
      specifier: "#backend",
      kind: "runtime",
      to: "folder-rules/src/operations/bun-backend.ts",
      conditions: [["bun"]],
    });
    expect(document.dynamicCycles).toHaveLength(1);
    expect(document.dynamicCycles[0].steps[0]).toMatchObject({
      from: "dynamic-cycle/src/a.ts",
      kind: "dynamic",
    });
  });

  test("gives byte-identical output for two runs", () => {
    const args = ["--json", "--config", "c4yourself.all-findings.json"];
    const first = runCheck(fixturesPath, ...args);
    const second = runCheck(fixturesPath, ...args);
    expect(first.stdout).not.toBe("");
    expect(second.stdout).toBe(first.stdout);
  });
});

describe("c4yourself check --json errors", () => {
  test.each([
    ["a missing config", folderWith({}), ["--json"]],
    [
      "a missing tsconfig",
      folderWith({ "c4yourself.json": JSON.stringify({ tsconfigs: ["missing.json"] }) }),
      ["--json"],
    ],
  ])("reports %s as not_found", (_name, folder, args) => {
    expectErrorDocument(runCheck(folder, ...args), "not_found");
  });

  test.each([
    ["an unknown flag", {}, ["--bogus", "--json"]],
    ["an unknown flag before --json is parsed", {}, ["--json", "--bogus"]],
    ["an extra argument", {}, ["--json", "extra"]],
    ["malformed JSON", { "c4yourself.json": "{" }, ["--json"]],
    ["a config that breaks the schema", { "c4yourself.json": "{}" }, ["--json"]],
    [
      "a tsconfig TypeScript rejects",
      {
        "c4yourself.json": JSON.stringify({ tsconfigs: ["tsconfig.json"] }),
        "tsconfig.json": JSON.stringify({ compilerOptions: { module: "not-a-module" } }),
      },
      ["--json"],
    ],
  ])("reports %s as invalid_input", (_name, files, args) => {
    expectErrorDocument(runCheck(folderWith(files), ...args), "invalid_input");
  });

  test("reports any other error as internal", () => {
    const written: Array<string> = [];
    const config = join(fixturesPath, "erased-cycle", "c4yourself.json");
    const exitCode = runCheckCommand(["--json", "--config", config], {
      stdout: () => {
        throw new Error("stdout is closed");
      },
      stderr: (text) => written.push(text),
      usageError: () => 1,
    });
    expect(exitCode).toBe(1);
    expect(JSON.parse(written.join("")).error.code).toBe("internal");
  });

  test("keeps text errors without --json", () => {
    const result = runCheck(folderWith({}));
    expect(result.exitCode).toBe(1);
    expect(() => JSON.parse(result.stderr)).toThrow();
  });
});
