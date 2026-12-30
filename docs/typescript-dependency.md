# TypeScript dependency

## Rules

- `typescript` is a regular dependency with a wide range, `>=5.0.0 <7`.
- `src/index.ts` imports it only once core opens the analyzer: neither importing this package nor
  calling `typescriptAnalyzer` loads TypeScript.
- 5.0 is the lowest version that has the module resolution core relies on. The main entry of
  TypeScript 7 exports only its version, and its JS API is a different one, at `typescript/sync` and
  `typescript/async`.
- CI runs the typecheck and the suite a second time with the lowest version of the range
  installed, so the floor is tested, not assumed: source and specs must typecheck on the floor as
  well as on the version the lockfile pins. Raising the floor is a deliberate change to the range.
- It is imported as `import ts from 'typescript'`, never `* as ts`: below 5.5 Node finds no named
  exports in it. The suite imports CommonJS packages as Node does, so the floor run catches this.
- Core is a peer dependency, imported for its types only. The analyzer reads the disk with a reader
  of its own (`src/file-reader.ts`).

**How it reads**

- Which import is a type import is syntax only: `import { type C, D }` is a value import, and so is
  `import { type B }` under `verbatimModuleSyntax`, or under `importsNotUsedAsValues` `preserve` or
  `error` on TypeScript 5.0-5.4.
- A bare import resolves with the conditions of a bundler, whatever `moduleResolution` says: under
  `nodenext` a CommonJS importer takes the `require` file of `#x`, while the bundler builds the
  `import` one. In workspace code the condition `browser` holds too, beside the tsconfig's own
  `customConditions`: core builds that code for the browser.
- An alias to a package's own files or its `@types` still means that package, so a resolver
  answers `null`. One that gives an installed file another name (`react` to `preact/compat`) answers
  the file.
- The analysis keeps the files of its last program, for every session it opens: a file whose text is
  unchanged is not parsed or bound again, except one declaring an ambient module.

## Why

- The analyzer reads tsconfig files, lists imports and reads exports with TypeScript's API, the way the
  compiler does. Only an installed plain JavaScript file is read with `es-module-lexer`, which is
  much faster than a parse, unless the lexer could miss an import in it.
- Workspaces already have their own TypeScript, often pinned by their framework. This package must
  not decide which compiler a workspace uses, and it must not fail an install because the
  workspace's version differs.
- Within the range, npm and pnpm reuse the workspace's copy. Outside it, a second copy is
  installed, which costs disk space but does not break anything.

## Rejected

- `typescript` as a peer dependency: npm fails an install when a peer range does not match instead of
  installing a second copy, which would block workspaces on another TypeScript version.
- Passing the last program as `oldProgram`: with every file unchanged, TypeScript keeps the old
  module resolutions unless the host reports them invalid, which needs a file watcher, and the
  analyzer has none. A file added beside a directory index would go unseen.

## Limits

- A TypeScript API newer than the floor fails the floor typecheck when the source calls it; an API
  reached in another way fails the floor run only as far as the suite covers it.
- In an installed `.js`, `.mjs` or `.cjs` file a type import (Flow) may count as a value import.
- An analysis session alive across an edit answers from its own program. On TypeScript 5.0-5.2 it may
  also decline, or follow an import as the disk now resolves it, but never answers with a binding its
  program lacks.
- A file with a chain of about a thousand calls overflows TypeScript itself, `tsc` included, and
  fails the build when the analysis reads it.
- Supporting TypeScript 7 needs a second implementation, not only a wider range.

Enforced by: `.github/workflows/verify.yml`, `eslint.config.mjs`, `src/navigator.spec.ts`,
`src/analysis.spec.ts`
Issues: core#133, core#158, core#229
