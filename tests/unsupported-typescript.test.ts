import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  assertCompilerApi,
  GraphInputError,
  UnsupportedTypeScriptError,
  type TypeScriptModule,
} from "../src/graph/build.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const preloadPath = fileURLToPath(
  new URL("./fixtures/unsupported-typescript/preload.ts", import.meta.url),
);
const fixturePath = fileURLToPath(new URL("./fixtures/erased-cycle", import.meta.url));
const packageVersion: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const peerRange: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).peerDependencies.typescript;

// The shape a TypeScript 7 module has: a version, without the compiler API
const typeScript7Module: TypeScriptModule = { version: "7.0.2" };

function runCli(args: Array<string>, preload: boolean) {
  const command = preload
    ? ["bun", "--preload", preloadPath, cliPath, ...args]
    : ["bun", cliPath, ...args];
  const result = Bun.spawnSync(command, { cwd: fixturePath });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function captureError(run: () => void): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to throw");
}

describe("assertCompilerApi", () => {
  test("rejects a TypeScript module without the compiler API", () => {
    const error = captureError(() => assertCompilerApi(typeScript7Module));
    expect(error).toBeInstanceOf(UnsupportedTypeScriptError);
    expect(error).toBeInstanceOf(GraphInputError);
    expect((error as UnsupportedTypeScriptError).code).toBe("unsupported_typescript");
    expect(error.message).toContain("7.0.2");
    expect(error.message).toContain(peerRange);
    expect(error.message).toContain("npm install");
  });

  test("accepts the installed TypeScript module", () => {
    expect(() => assertCompilerApi(ts)).not.toThrow();
  });
});

describe("c4yourself commands with an unsupported TypeScript", () => {
  test.each([
    [["graph", "tsconfig.json"]],
    [["check"]],
    [["query", "src/a.ts", "tsconfig.json"]],
    [["flow", "src/a.ts#run", "tsconfig.json"]],
    [["callers", "src/a.ts#run", "tsconfig.json"]],
  ])("fails %p with the supported range", (args) => {
    const result = runCli(args, true);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("7.0.2");
    expect(result.stderr).toContain(peerRange);
    expect(result.stderr).toContain("npm install");
  });

  test("reports the error as a JSON document for check --json", () => {
    const result = runCli(["check", "--json"], true);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    const document = JSON.parse(result.stderr);
    expect(document.error.code).toBe("unsupported_typescript");
    expect(document.error.message).not.toBe("");
  });

  test.each([[["--help"]], [["--version"]]])("keeps %p working", (args) => {
    const result = runCli(args, true);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
  });

  test("prints the package version for --version", () => {
    const result = runCli(["--version"], true);
    expect(result.stdout).toContain(packageVersion);
  });

  test("builds a graph with the installed TypeScript", () => {
    const result = runCli(["graph", "tsconfig.json"], false);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
  });
});
