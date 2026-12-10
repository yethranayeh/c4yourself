# c4yourself

A way to _see_ your codebase for yourself. A map generated from your (agent's) code, starting from the perspective of the whole system down to a single function, like as if you were going from Earth to a street level view in Google Earth.

The project is meant to read a TypeScript project with the TypeScript compiler and build a graph of its packages, modules, functions and calls, and of the flows that pass through them. You zoom through the graph in a browser, or query it from a script or an agent and get the same answer for the same code. Its levels follow the [C4 model](https://c4model.com) and its dynamic diagrams.

The aim is to _never_ draw anything in the map by hand so as to avoid drift and staleness.

> It's quite annoying that agents produce documentation that is prone to go stale even from day 1.

## Install

```sh
npm install --save-dev c4yourself "typescript@^6.0.0"
```

c4yourself reads your project with your project's own TypeScript, so `typescript` must be installed next to it. TypeScript 5.9 and 6.0 are supported. Version 7.0 and later are not supported yet. npm's `latest` tag is 7.0, so installing `typescript` without a range makes every command stop with a message naming the supported versions, and the command above pins the range. A project that already has 5.9 or 6.0 only needs `c4yourself` added. It runs on Node 22 or later and never runs your project's code. `check` and `callers` print text by default, with `--json` for the document. `graph`, `query` and `flow` print JSON only.

## Print the import graph

```sh
npx c4yourself graph tsconfig.json
```

This prints the import graph of the files the tsconfig includes as JSON: `nodes`, `edges` with their kind (`runtime`, `erased` for type-only imports, or `dynamic`), `gaps` for imports it could not resolve, and `externals` for built-in and installed packages. `complete` is false when the graph holds a gap. Imports resolve the way TypeScript resolves them, including `paths`, workspace packages and package.json `imports` and `exports`. Each `--conditions bun` (or any other condition set) adds a graph that resolves conditional imports with that set.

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

### List functions and calls

Add `--level functions` to list the named functions and methods each module declares, and the calls between them:

```sh
npx c4yourself graph --level functions tsconfig.json
```

The output has `formatVersion` 2 and `level` `functions`. It is a forest rooted at modules, with one graph per condition set as at the other levels, and the nodes do not vary by condition set.

Every module id the file graph prints is a root, including a module the graph records without scanning its source, such as a declaration file reached by an import. A module the file graph omits never appears. A module with no functions is a root with no children. A root carries `kind` `module`, a null `parent`, the module id as `id` and its last path segment as `name`.

A function's `id` is `<module id>#<path>`, where the path joins the declaration names with `/`, as in `src/main.ts#Config/run` and `src/main.ts#load/parse`. Classes and object literals are path segments but not nodes of their own. A getter and a setter get the segments `get value` and `set value`, and their `name` is the property name alone. When two declarations would share a path, both get an `@<line>` suffix, in the id only and never in the name. Nodes are sorted by id.

`kind` is `module`, `function`, `method`, `constructor`, `getter` or `setter`. `line` and `endLine` are the 1-based range of the declaration, and a `const` arrow function starts at its arrow. An overloaded function appears once, at its implementation. Anonymous function expressions and arrow functions passed as arguments are not listed yet, so `items.map(() => 0)` adds nothing.

Each condition graph carries `edges`, `externals` and `gaps` beside its nodes. An edge is one record per call site, `{ "from", "to", "line", "specifier" }`. `from` is the nearest enclosing function node, or the module node for a call outside every function, including a class field initializer that is not a function. `to` is the function node the checker resolves the call to, in any module of the document, never a module. `line` is 1-based and `specifier` is the rendered callee, such as `parse`, `this.run`, `Config` for `new Config()` or `tag` for a tagged template. Edges carry no counts.

A workspace package reached through its built declarations, with `paths` pointing at a `dist` or `build` folder, resolves to the declaration file and the call is mapped back to the source module those declarations mirror. When that module is in the document, the source value at the declaration path is followed to the function node, including a member that holds a function declared elsewhere, such as an object property or a const alias. The same output mapping the import graph already uses does this. A declaration whose source does not name a function stays a gap, as `indirect` when it is a function-typed value.

An external call is a resolved call that leaves the mapped project: a call into an installed package, the default library, or a file the file graph does not include. It is the same fact the file graph records for an import into an installed package, not a problem. Each record is `{ "from", "line", "specifier" }` with no module name, because a call target does not name its module reliably.

Every specifier fits on one line. A recognised form renders short, and anything else falls back to its text with whitespace collapsed. An identifier is its name, a property access is `object.name`, an element access is `object[key]`, an array literal is `[...]`, an object literal is `{...}`, and a call used as the operand of a property access or another call is `callee(...)` with the arguments elided. A parenthesized expression keeps its parentheses where the expression it wraps binds looser than the property access, element access or call around it, as in `(a ?? b).c`, and drops them where it binds tighter, as in `foo.bar` from `(foo).bar`. For example, `execFileSync("git", args).trim()` gives `execFileSync(...).trim`, `this.run()` gives `this.run`, `[...].join(", ")` gives `[...].join`, `new Config()` gives `Config` and ``tag`x` `` gives `tag`.

Only a call expression, a `new` expression and a tagged template are calls. A call in a default parameter initializer belongs to the function that declares the parameter. An overloaded function resolves to its implementation. A call through `.call`, `.apply` or `.bind` targets the function its receiver resolves to when that receiver resolves to a node. Otherwise the normal rules apply to the whole call, and the specifier renders as `f.call`.

A property read that runs a getter, a decorator and an assignment that runs a setter are not calls. A named function passed as a value is a reference, described below. A dynamic `import()` loads a module and stays in the file graph, so it is not a call site.

A call that cannot be named is a gap, `{ "from", "line", "specifier", "reason" }`:

- `unresolved`: the checker found no signature or no declaration.
- `indirect`: the callee is a function-typed value, a parameter, property or variable typed as a function, rather than a function declaration.
- `declaration-without-source`: the resolved declaration is a function-like declaration with no body in a mapped or declaration file, such as a project `.d.ts`, a `declare function` in a `.ts`, or the implicit constructor of a class that declares none.
- `anonymous`: the target is an anonymous function expression in a mapped file, which is not a node.

Calls depend on the condition set. A conditional import can make the same specifier resolve to a different file, so each condition graph resolves its calls against its own TypeScript program. The default graph reuses the program the nodes were built from, so the nodes never vary by condition set. A call gap does not change the functions document's `complete`, which still describes the file graph for that condition graph.

Each condition graph also carries `references`, one record per named function used as a value, `{ "from", "to", "file", "line" }`. `from` is the nearest enclosing function node or the module node, `to` is the referenced function node in any module of the document, `file` is the file of the use and `line` is 1-based. It counts when the function is passed as an argument, assigned to a variable, a property, a class field, an object or array element, or returned or exported by name. A reference does not prove the function runs. The callee of a call, `new` or tagged template is not a reference, and neither is a declaration name or an identifier in an import or export clause, so importing a function is not a use of it. A reference to something with no node, such as a function from an installed package or a declaration file, records nothing. References are never edges in the call graph. The list is the same in every condition graph, sorted by `from`, then `line`, then `to`, with duplicates removed, so two runs are byte-identical.

Duplicate records by full content are removed, so a file included by two tsconfigs contributes one edge per site. Two runs are byte-identical.

```sh
npx c4yourself query src/main.ts --level functions tsconfig.json
npx c4yourself query src/main.ts#load --level functions tsconfig.json
```

At this level the node is the document's own record and `children` lists the nodes directly below it. `calls` lists the calls the node makes as `{ "to", "line", "specifier" }`, `calledBy` lists the records of the calls that target it as `{ "from", "line", "specifier" }`, `externals` lists the external calls it makes as `{ "line", "specifier" }` in document order, `references` lists the references the node makes as `{ "to", "file", "line" }`, `referencedBy` lists the references that target it as `{ "from", "file", "line" }`, and `gaps` lists the calls it cannot name as `{ "line", "specifier", "reason" }`. `imports` and `importedBy` are not part of this level.

### Follow the calls from one function

Choose a function and read the calls it can make, in source order:

```sh
npx c4yourself flow src/main.ts#load tsconfig.json
```

The entry is a function id from the functions level, with one leading `./` ignored. The output has `formatVersion` 2 and `kind` `flow`. The id picks the scenario and the sequence is read from the code rather than drawn by hand. Add `--level folders` to fold the same walk to the folders it crosses, described below.

The walk is depth first over the call graph, and within a function it follows the document's order of `line`, then `to`, then `specifier`. Every step carries `kind`, `depth`, `from`, `line` and `specifier`. `depth` is 1 for a call the entry makes and one more for each level below. A call step carries `to`, a gap step carries `reason`, and an external step carries neither. Calls, external calls and gaps all appear, so the sequence shows where the flow leaves the code.

A flow follows the call graph, not a run. Branches, loops and callbacks mean a real run can take a different path, so the steps are the calls the code can make and the order they appear in it. A gap step marks where the walk cannot follow the code, such as a call through a function-typed value. `complete` describes the walk rather than the file graph: at both levels it is false when the walk reaches a gap step and true when it reaches none.

The entry counts as reached before the walk begins. The first arrival at a function expands its calls, and any later step to a function already reached is marked `"repeated": true` and does not recurse. That one rule ends cycles and shows a diamond's shared callee once expanded and once repeated.

A `--conditions` flag adds a graph per condition set, as at the other levels, so a conditional import can change where the flow goes. Two runs print the same bytes.

### Read a flow's folder interactions

Add `--level folders` to fold the walk to the folders it crosses:

```sh
npx c4yourself flow src/main.ts#load --level folders tsconfig.json
```

This view is an overview of which folders a flow touches. Two flows that differ in behaviour often cross the same folders. A pair names the two folders that directly contain the calling and the called function, not their subtrees. A call from `src/db.ts` to `src/db/sqlite.ts` gives `src -> src/db`, and a call from `src/db/sqlite.ts` to `src/db/sqlite/driver.ts` gives `src/db -> src/db/sqlite`.

`callSites` counts distinct call sites in the code, not how often they run. A helper reached twice is expanded once, and each call counts where it leaves its folder. Pairs are numbered by first appearance in the walk, which is not a runtime sequence.

```json
{
  "level": "folders",
  "graphs": [
    {
      "entry": "src/main.ts#load",
      "internalCallSites": 8,
      "pairs": [
        {
          "index": 1,
          "from": "src",
          "to": "src/db",
          "callSites": 3,
          "first": {
            "from": "src/main.ts#load",
            "to": "src/db/query.ts#run",
            "file": "src/main.ts",
            "line": 12
          }
        }
      ]
    }
  ]
}
```

A call with both ends in one folder is left out, and `internalCallSites` reports how many. Gaps stay attached to their folder in `gaps`, and that list decides `complete`, which is false when it is not empty. `externals` counts external calls per folder. The view is built from the complete walk, so no step is dropped before folding.

Read the sites behind one pair with the functions view:

```sh
npx c4yourself flow src/main.ts#load --level functions --between src:src/db tsconfig.json
```

The output is the functions document with a top-level `between` and only that pair's call steps, in walk order. Their count equals the pair's `callSites`. The `--between` document keeps `complete` for the whole walk, not for the filtered steps, so a false value means the walk it came from reached a gap even when the printed steps do not include one.

### Compare two flows

Compare two entries by the functions each one reaches:

```sh
npx c4yourself flow src/main.ts#load --compare src/main.ts#run tsconfig.json
```

The output has `kind` `flow-compare` and `level` `functions`, and one graph per condition set as at the other levels. It prints JSON only and compares at the functions level only. Each side carries its `entry`, its `functions` count, its `complete` and its `gaps`, copied from that side's walk. Each side's `complete` follows the same rule over its own walk. `functions` counts the entry function.

`shared` counts the functions both sides reach. `onlyA` and `onlyB` list the functions only the first or only the second entry reaches, each as `{ "id", "first" }`. Only A means only A reaches the function through resolved calls, so a call the walk reports as a gap reaches nothing.

`first` is the call that first reached the function, as `{ "caller", "file", "line" }`, and it is null for the entry function itself. A later repeated step does not change it. The lists follow the order of first appearance in that flow's walk, not an alphabetical order. The same entry on both sides gives empty differences.

### List the entries that reach a function

Find every entry that reaches a function, and how far away it is:

```sh
npx c4yourself callers src/db/query.ts#run tsconfig.json
```

The node is a function id from the functions level, with one leading `./` ignored. Text is the default, and `--json` prints the document instead: `formatVersion` 2, `kind` `callers` and `level` `functions`, with one graph per condition set, and `--conditions` works as at the other levels. Two runs print the same bytes.

The default output is text, one line per entry with its distance and full path, then the gap counts and, when the map is incomplete, a last line saying so. When nothing reaches the target, the line after the header says so. `->` marks a call and `=>` a reference, so a line can be copied into `flow` or `callers`.

```text
src/db/query.ts#run: 1 entry, complete false
d2  src/main.ts#load -> src/db/index.ts#open => src/db/query.ts#run
gaps: unresolved 1, indirect 2, declaration-without-source 0, anonymous 0
complete false: a call the map cannot name can hide an entry or a step.
```

The walk follows two kinds of step, a call edge and a reference, so a function passed as a value still reaches the target. Every path step is `{ "from", "to", "kind", "file", "line" }`, where `kind` is `call` or `reference` and `file` and `line` are the site.

Each graph carries `conditions`, `complete`, `target`, `gaps` and `entries`. `gaps` holds all four reasons with counts, `unresolved`, `indirect`, `declaration-without-source` and `anonymous`.

Without `--entries`, the entries are every function and every module with no incoming call and no incoming reference. A node's call or reference to itself is ignored for that test, so a recursive function is still an entry. A module is always an entry, because a call or reference never targets one.

A function held in an object that other code uses later, such as a validator in a schema, is listed only under the module that builds the object. The code that uses the object through a library never appears, so an empty or short list does not prove that nothing is affected. This is separate from gaps, so it holds even when `complete` is true.

`--entries <glob>` is repeatable, uses the glob syntax from the check rules and is matched against node ids, including module ids. A pattern that matches nothing is a usage error. A pattern that matches nodes which cannot reach the target is not an error, the list is empty and the gap counts stay visible.

Each entry is `{ "id", "distance", "path" }`. `distance` counts steps and `path` is one shortest path from the entry to the target. Entries are ordered by distance, then id, and a tie between equally short paths follows the document's edge order. An entry that is the target itself has distance 0 and an empty path.

The same run with `--json` prints the document:

```json
{
  "formatVersion": 2,
  "kind": "callers",
  "level": "functions",
  "tsconfigs": ["tsconfig.json"],
  "graphs": [
    {
      "conditions": null,
      "complete": false,
      "target": "src/db/query.ts#run",
      "gaps": {
        "unresolved": 1,
        "indirect": 2,
        "declaration-without-source": 0,
        "anonymous": 0
      },
      "entries": [
        {
          "id": "src/main.ts#load",
          "distance": 2,
          "path": [
            {
              "from": "src/main.ts#load",
              "to": "src/db/index.ts#open",
              "kind": "call",
              "file": "src/main.ts",
              "line": 12
            },
            {
              "from": "src/db/index.ts#open",
              "to": "src/db/query.ts#run",
              "kind": "reference",
              "file": "src/db/index.ts",
              "line": 4
            }
          ]
        }
      ]
    }
  ]
}
```

`complete` here covers the whole graph, not one path. It is false when the graph holds a call it cannot name, because that call could be the one that reaches the target. `flow` keeps the narrower meaning, where `complete` covers only the walk.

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
