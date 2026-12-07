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

This prints the import graph of the files the tsconfig includes as JSON: `nodes`, `edges` with their kind (`runtime`, `erased` for type-only imports, or `dynamic`), `gaps` for imports it could not resolve, and `externals` for built-in and installed packages. Imports resolve the way TypeScript resolves them, including `paths`, workspace packages and package.json `imports` and `exports`. Each `--conditions bun` (or any other condition set) adds a graph that resolves conditional imports with that set.

The kind says whether an import can hold up loading. Node is the reference.

- An `import()` is `runtime` when its file has a top-level `await`, `for await` or `await using`, and `dynamic` otherwise. A module that awaits an `import()` of its own cycle while it loads never finishes loading. An `import()` that nothing awaits at load settles after the cycle has loaded.
- A `require()` or `import x = require()` is `runtime` where it runs at load and `dynamic` inside a function body or parameters, including methods, constructors, accessors and instance field initializers. Static blocks, static field initializers, decorators, computed member names, class heritage clauses and immediately invoked function bodies run at load.
- `import defer` is `runtime`.

The rule reads one file at a time and does not follow calls. An `import()` awaited at load from another file passes, and so does a function holding `require()` that runs during loading. A file with an unrelated top-level await fails on its `import()` calls, and so does a call to a local function named `require`.

### Aggregate by package

Add `--level packages` to group the same import graph by package:

```sh
npx c4yourself graph --level packages tsconfig.json
```

A package is the nearest `package.json` at or below the working directory. Its folder is the node id, `.` for the working directory, and its `name` field is the label. A missing `package.json` means no boundary, so the files belong to the working directory package. Files outside the working directory join the `.` package too.

The output is a new document with `formatVersion` 2 and `level` `packages`. Its `nodes` carry the file count, gap counts by reason, internal import counts and whether the package contains an import cycle made of runtime and dynamic imports, its `edges` carry counts for each import kind between packages, and its `externals` carry counts per package and module. The package graph is derived on demand from the file graph and is never stored. Without `--level`, the output stays the file graph with `formatVersion` 1.

### Aggregate by folder

Add `--level folders` to build one folder tree per package:

```sh
npx c4yourself graph --level folders tsconfig.json
```

The output has `formatVersion` 2 and `level` `folders`. Each package that has files is a root with a null `parent`, so nested packages make the document a forest. A nested package is its own root and never appears in the parent package tree. A root's `id` is the package id from the packages level and its `name` is the package name. A subfolder's `id` is its path from the working directory, its `name` is the last path segment, and its `parent` is the folder above it. Only folders that hold a file, directly or below them, appear.

Folder nodes carry the number of files under them, gap counts by reason, and internal import counts for imports whose two ends are both under the folder. Edges carry per-kind counts at the folder where the two ends first split, and they never cross a package boundary. When one end is directly in that folder, the edge starts or ends there. Imports between packages stay in the packages document. Externals attach to the file's immediate folder. Files outside the working directory join the `.` package and clamp to its root.

There is no cycle flag at the folder level yet. The packages level already flags cycles. The folder graph is derived on demand from the file graph and is never stored.

## Query one node

Ask for one node's neighbours at any level with `query`:

```sh
npx c4yourself query src/a/deep/x.ts tsconfig.json
npx c4yourself query src/a --level folders tsconfig.json
npx c4yourself query packages/lib --level packages packages/app/tsconfig.json packages/lib/tsconfig.json
```

The node is matched by its id in the graph at the chosen level, and one leading `./` is ignored. An id that is not in the graph at the requested level fails with exit code 1.

At the file level, `imports` and `importedBy` hold one record per import site with its `specifier`, `line` and `kind`, `externals` hold the external modules the file imports, and `gaps` hold the imports it cannot resolve with their reason:

```json
{
  "formatVersion": 2,
  "kind": "neighbours",
  "level": "files",
  "tsconfigs": ["tsconfig.json"],
  "graphs": [
    {
      "conditions": null,
      "complete": true,
      "node": { "id": "src/a/deep/x.ts" },
      "imports": [
        { "to": "src/b/deep/y.ts", "specifier": "../../b/deep/y.js", "line": 1, "kind": "runtime" }
      ],
      "importedBy": [],
      "externals": [],
      "gaps": []
    }
  ]
}
```

At the package and folder levels the edges become per-kind counts keyed by the other node, and the externals become counts per module. At the folder level `children` lists the folders directly below the node. The queried node is the document's own node record, so an aggregate level carries its file count, gap counts and internal counts.

The answer is a view of the same document at that level, built by the same code and never stored, so the same tree gives the same bytes.

### List functions and methods

Add `--level functions` to list the named functions and methods each module declares:

```sh
npx c4yourself graph --level functions tsconfig.json
```

The output has `formatVersion` 2 and `level` `functions`. It is a forest rooted at modules, with one graph per condition set as at the other levels, and the nodes do not vary by condition set.

Every module id the file graph prints is a root, including a module the graph records without scanning its source, such as a declaration file reached by an import. A module the file graph omits never appears. A module with no functions is a root with no children. A root carries `kind` `module`, a null `parent`, the module id as `id` and its last path segment as `name`.

A function's `id` is `<module id>#<path>`, where the path joins the declaration names with `/`, as in `src/main.ts#Config/run` and `src/main.ts#load/parse`. Classes and object literals are path segments but not nodes of their own. A getter and a setter get the segments `get value` and `set value`, and their `name` is the property name alone. When two declarations would share a path, both get an `@<line>` suffix, in the id only and never in the name. Nodes are sorted by id.

`kind` is `module`, `function`, `method`, `constructor`, `getter` or `setter`. `line` and `endLine` are the 1-based range of the declaration, and a `const` arrow function starts at its arrow. An overloaded function appears once, at its implementation. Anonymous function expressions and arrow functions passed as arguments are not listed yet, so `items.map(() => 0)` adds nothing.

```sh
npx c4yourself query src/main.ts --level functions tsconfig.json
npx c4yourself query src/main.ts#load --level functions tsconfig.json
```

At this level the node is the document's own record and `children` lists the nodes directly below it. `imports`, `importedBy` and `externals` are empty, since the level carries no edges yet.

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

The check fails with exit code 1 on an import cycle made only of runtime imports, on an import it cannot resolve, and on an import that breaks a rule. A cycle that only closes through a `dynamic` edge is reported without failing, and a cycle that needs a type-only import is ignored. Every finding names each file, line and import involved. Findings print like compiler diagnostics with the source line quoted, colored on a terminal and plain when piped or when `NO_COLOR` is set, and `--color always` or `--color never` overrides that. `--json` prints the findings as JSON.

## License

MIT
