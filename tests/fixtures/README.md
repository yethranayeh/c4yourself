# Test fixtures

Mini TypeScript projects run against `c4yourself graph` by `tests/graph.test.ts` and against `c4yourself check` by `tests/check.test.ts`. The tool reads files statically and never executes them.

The import and export statements are the ones that really matter. The surrounding codei s just using imports so they count as runtime edges.

Shared config (`tsconfig.base.json` and `package.json`) lives in this folder. A fixture's `c4yourself.json` is its config for `c4yourself check`. `c4yourself.all-findings.json` checks several fixtures at once, so one run has every kind of finding.

| Folder                             | Fixture focus                                                                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `static-cycle`                     | Mutual imports between two modules.                                                                                                             |
| `re-export-cycle`                  | Mutual re-exports between two modules.                                                                                                          |
| `erased-cycle`                     | Cycle using only `import type`, `export type`, and `import("...")` type imports.                                                                |
| `inline-type`                      | Inline `import { type X }` with and without `verbatimModuleSyntax`.                                                                             |
| `dynamic-cycle`                    | Cycle closed via a dynamic `import()` call.                                                                                                     |
| `computed`                         | Dynamic `import()` and `require()` calls with literal and computed specifiers.                                                                  |
| `unresolved`                       | Unresolved relative and `#` subpath imports.                                                                                                    |
| `side-effect`                      | Top-level file write and exit to verify project code never runs.                                                                                |
| `conditions`                       | `#runtime` import with `bun` and `default` condition branches.                                                                                  |
| `workspace`                        | App importing a sibling package whose `tsconfig` `paths` point to built declarations; copied to a temp dir and linked like a workspace install. |
| `condition-cycle`                  | A cycle in every condition set, and a cycle through a `#runtime` import that closes only under the `bun` condition.                             |
| `folder-rules`                     | `db` imports `operations` at runtime, type-only, and through `#backend` under `bun` only. `c4yourself.allowed.json` has a rule it keeps.        |
| `require-positions`                | `require()` at load (top level, IIFE, class heritage, static field and block, decorator, computed name) and inside a function.                  |
| `await-import-cycle`               | Cycle closed by a top-level `await import()`. Fails.                                                                                            |
| `awaited-helper-cycle`             | Cycle closed by an `import()` in an async helper awaited at top level. Fails.                                                                   |
| `static-block-cycle`               | Cycle closed by an `import()` in a class static block that nothing awaits. Note.                                                                |
| `static-field-cycle`               | Cycle closed by a static field holding an `import()` promise awaited at top level. Fails.                                                       |
| `computed-key-cycle`               | Cycle closed by `await import()` in a computed method name. Fails.                                                                              |
| `lazy-back-edge`                   | Top-level `await import("./a.js")` where `a` reaches back only inside a function. Note.                                                         |
| `unrelated-await-lazy-import`      | Unrelated top-level await and an `import()` in a function called later. Fails, a known false fail.                                              |
| `unrelated-await-unawaited-import` | Unrelated top-level await and a top-level `import()` nobody awaits. Fails, a known false fail.                                                  |
| `require-called-later`             | CommonJS cycle closed by `require()` in a function called later. Note.                                                                          |
| `require-called-at-load`           | CommonJS cycle closed by `require()` in a function called during loading. Note, a known false pass.                                             |
| `require-esm-cycle`                | Top-level `require()` of an ES module that imports the requiring file. Fails.                                                                   |
| `commonjs-import-call`             | CommonJS cycle closed by an `import()` in a `.cts` file. Note.                                                                                  |
| `import-defer-cycle`               | Cycle closed by `import defer`. Fails.                                                                                                          |
| `local-require-cycle`              | Cycle through a call to a local function named `require`. Fails, a known false fail.                                                            |
| `aggregate-cycles`                 | Package aggregation with internal runtime, erased, dynamic and mixed cycles, a cycle that leaves the package, and two packages sharing a name.  |
| `folder-tree`                      | Package-rooted folder forest with pass-through ancestors and an edge split at a non-root folder.                                                |
| `nested-package`                   | Nested packages as separate roots with no cross-package folder edge.                                                                            |
| `functions`                        | Module-rooted function forest with nested declarations, an overload, accessors and anonymous callbacks.                                         |
