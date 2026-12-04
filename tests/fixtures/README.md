# Test fixtures

Mini TypeScript projects run against `c4yourself graph` by `tests/graph.test.ts` and against `c4yourself check` by `tests/check.test.ts`. The tool reads files statically and never executes them.

The import and export statements are the ones that really matter. The surrounding codei s just using imports so they count as runtime edges.

Shared config (`tsconfig.base.json` and `package.json`) lives in this folder. A fixture's `c4yourself.json` is its config for `c4yourself check`. `c4yourself.all-findings.json` checks several fixtures at once, so one run has every kind of finding.

| Folder            | Fixture focus                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `static-cycle`    | Mutual imports between two modules.                                                                                                             |
| `re-export-cycle` | Mutual re-exports between two modules.                                                                                                          |
| `erased-cycle`    | Cycle using only `import type`, `export type`, and `import("...")` type imports.                                                                |
| `inline-type`     | Inline `import { type X }` with and without `verbatimModuleSyntax`.                                                                             |
| `dynamic-cycle`   | Cycle closed via a dynamic `import()` call.                                                                                                     |
| `computed`        | Dynamic `import()` and `require()` calls with literal and computed specifiers.                                                                  |
| `unresolved`      | Unresolved relative and `#` subpath imports.                                                                                                    |
| `side-effect`     | Top-level file write and exit to verify project code never runs.                                                                                |
| `conditions`      | `#runtime` import with `bun` and `default` condition branches.                                                                                  |
| `workspace`       | App importing a sibling package whose `tsconfig` `paths` point to built declarations; copied to a temp dir and linked like a workspace install. |
| `condition-cycle` | A cycle in every condition set, and a cycle through a `#runtime` import that closes only under the `bun` condition.                             |
| `folder-rules`    | `db` imports `operations` at runtime, type-only, and through `#backend` under `bun` only. `c4yourself.allowed.json` has a rule it keeps.        |
