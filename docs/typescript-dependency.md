# TypeScript dependency

## Rules

- `typescript` is a regular dependency with a wide range, `>=5.0.0 <7`.
- `src/index.ts` imports it only once its factory is called, so importing this package does not load
  TypeScript.
- 5.0 is the lowest version that has the module resolution core relies on. TypeScript 7 ships
  without the JS API.
- CI runs the typecheck and the suite a second time with the lowest version of the range
  installed, so the floor is tested, not assumed: source and specs must typecheck on the floor as
  well as on the version the lockfile pins. Raising the floor is a deliberate change to the range.
- It is imported as `import ts from 'typescript'`, never `* as ts`: below 5.5 Node finds no named
  exports in it. The suite imports CommonJS packages as Node does, so the floor run catches this.
- Core is a peer dependency, imported for its types only. The provider reads the disk with a reader
  of its own (`src/file-reader.ts`).

## Why

- The provider reads tsconfig files, lists imports and reads exports with TypeScript's API, the way the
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

## Limits

- A TypeScript API newer than the floor fails the floor typecheck when the source calls it; an API
  reached in another way fails the floor run only as far as the suite covers it.
- Supporting TypeScript 7 needs a second implementation, not only a wider range.

Enforced by: `.github/workflows/verify.yml`, `eslint.config.mjs`
Issues: core#133, core#158, core#229
