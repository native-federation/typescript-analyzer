# Native Federation TypeScript analyzer - AI Assistant Guide

`@softarc/native-federation-typescript-analyzer` gives
[core](https://github.com/native-federation/native-federation-core) (`@softarc/native-federation`)
its analyzer, built on the TypeScript compiler. ES modules only, Node 22 and newer, pnpm.

- `src/index.ts` - The entry point: `typescriptAnalyzer`, which takes the options and returns the
  function core calls
- `src/navigator.ts` - Its `aliases`, `resolver` and `imports`
- `src/exports.ts` - Its `exports` and `onlyForwards`: what one file holds; core follows it into
  other files
- `src/tsconfig.ts`, `src/host.ts` - Reading a tsconfig, and what TypeScript reads the disk through
- `src/file-reader.ts` - The disk, behind a port; specs use `__test-helpers__/memory-reader.ts`

What an analyzer must answer is in core's `src/lib/domain/core/analyzer.contract.ts`. Core and
this package know each other only by it.

## Rules

- Import only types from core, from its public entry points. ESLint checks this; specs may import
  values, never core's private files.
- `src/index.ts` loads TypeScript lazily: keep its static imports free of `typescript`.
- Open [TypeScript dependency](docs/typescript-dependency.md) before changing the `typescript` range
  or using a newer TypeScript API.
- No code for one adapter or framework, and no bundler names. Only `src/end-to-end.spec.ts` imports
  one, for a real build.
- Always use `.js` extensions in relative imports.
- Comment only what would puzzle a reader at that spot.

## Versions

The minor follows core's: 5.0.x goes with core 5.0.x. A new core minor changes the peer range
(`~5.1.0` for 5.1) and the core dev dependency in one PR. Renovate leaves core alone for that reason.
A release fails when its tag or the installed core is outside the peer range. So a change that needs
an unpublished core raises the peer range at once, and `pnpm add -D` that core, with the lockfile,
before the release.

A release is a pushed tag: `release.yml` takes the version from it (a prerelease goes to the `next`
dist-tag) and stages the package on npm. The version in `package.json` is not kept up to date.

## Testing

- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm knip`, `pnpm format` and `pnpm test` pass before
  a change is ready. Specs sit beside the code they cover.
- `node scripts/check-build.mjs` opens the built package and calls it, which no spec does.
- `core.yml` runs the specs of core's `v5-release` on this analyzer, on a pull request and daily,
  since core's own CI does not. It replaces core's `stand-in-analyzer.ts` with
  `src/__test-helpers__/core-stand-ins.ts`, so the two export the same names. To run it locally,
  clone core into `core` and run the commands of that workflow.
- The goldens in `src/__test-helpers__/goldens` are input, not snapshots: edit them by hand.
- CI repeats the typecheck and the suite on the lowest TypeScript of the range. To do so locally, run
  the commands of that step in `verify.yml`, then
  `git checkout package.json pnpm-lock.yaml && pnpm install`.
- The `windows` job runs only the specs that use a real disk or Windows paths; add a new one to it.

Commits follow conventional commits (`feat:`, `fix:`, `docs:`; `!` for a breaking change).
