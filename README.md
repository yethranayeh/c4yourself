# c4yourself

A way to _see_ your codebase for yourself. A map generated from your (agent's) code, starting from the perspective of the whole system down to a single function, like as if you were going from Earth to a street level view in Google Earth.

The project is meant to read a TypeScript project with the TypeScript compiler and build a graph of its packages, modules, functions and calls, and of the flows that pass through them. You zoom through the graph in a browser, or query it from a script or an agent and get the same answer for the same code. Its levels follow the [C4 model](https://c4model.com) and its dynamic diagrams.

The aim is to _never_ draw anything in the map by hand so as to avoid drift and staleness.

> It's quite annoying that agents produce documentation that is prone to go stale even from day 1.

## Install

```sh
npm install --save-dev c4yourself typescript
```

c4yourself reads your project with your project's own TypeScript, so `typescript` must be installed next to it. TypeScript 5.9 and 6.0 are supported. It runs on Node 22 or later and never runs your project's code.

## Print the import graph

```sh
npx c4yourself graph tsconfig.json
```

This prints the import graph of the files the tsconfig includes as JSON: `nodes`, `edges` with their kind (`runtime`, `erased` for type-only imports, or `dynamic` for `import()`), `gaps` for imports it could not resolve, and `externals` for built-in and installed packages. Imports resolve the way TypeScript resolves them, including `paths`, workspace packages and package.json `imports` and `exports`. Each `--conditions bun` (or any other condition set) adds a graph that resolves conditional imports with that set.

## Check imports

Add a `c4yourself.json` to your project:

```json
{
  "$schema": "./node_modules/c4yourself/c4yourself.schema.json",
  "tsconfigs": ["tsconfig.json"],
  "conditionSets": [["bun"]],
  "rules": [
    { "name": "db never imports operations", "from": ["src/db/**"], "never": ["src/operations/**"] }
  ]
}
```

Then run:

```sh
npx c4yourself check
```

The check fails with exit code 1 on an import cycle made only of runtime imports, on an import it cannot resolve, and on an import that breaks a rule. A cycle that only closes through a dynamic `import()` is reported without failing, and a cycle that needs a type-only import is ignored. Every finding names each file, line and import involved. `--json` prints the findings as JSON.

## License

MIT
