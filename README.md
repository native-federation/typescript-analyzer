# @softarc/native-federation-typescript-analyzer

The TypeScript analyzer for [Native Federation](https://native-federation.com). It reads imports,
exports and tsconfig `paths` with the TypeScript compiler, and hands them to
[`@softarc/native-federation`](https://github.com/native-federation/native-federation-core) (core),
which decides what to share.

Only adapter authors need this package directly. If you use an adapter, look at its documentation.

## Use

Install it next to core:

```bash
npm i @softarc/native-federation@next @softarc/native-federation-typescript-analyzer@next
```

An adapter pins both with `~`, and to the exact version while it uses prereleases: what core and the
analyzer expect of each other may change in a minor, and in any prerelease.

Pass the analyzer to `federationBuilder.init`, with the tsconfig your build compiles with:

```ts
import { federationBuilder } from '@softarc/native-federation';
import { typescriptAnalyzer } from '@softarc/native-federation-typescript-analyzer';

const fb = await federationBuilder.init({
  options: {
    workspaceRoot,
    outputPath,
    federationConfig: 'federation.config.mjs',
    analyzer: typescriptAnalyzer({ tsConfig: 'tsconfig.json' }),
  },
  adapter,
});
```

It reads the aliases of a tsconfig, resolves specifiers, lists what a file imports, and tells which
exports of two files are the same binding. TypeScript loads when core opens it, not on import.

`tsConfig` is read against `workspaceRoot`, and one that does not exist fails the build. Without it,
imports resolve through no `paths` or `baseUrl`, and none are added for JSX or helpers. The analyzer
never looks for one itself: it could find a file your build does not compile with.

A plain JavaScript project needs no tsconfig: call `typescriptAnalyzer()` without options. If it has
aliases, pass the file that holds them, such as `jsconfig.json`.

## Limits

A package that is imported only where the analyzer does not look is bundled into its importer, and
core gives no message. It does not see:

- The aliases of a tsconfig that only has `references`. Pass the one that holds the `paths`.
- A JSX runtime that is set only in the bundler. Set `jsx` in the tsconfig you pass.
- The imports of a file that is not JavaScript or TypeScript, such as `.vue`. An adapter for those
  wraps the analyzer.
- The file of a `new Worker(new URL('./worker.js', import.meta.url))`.
- The `browser` field of a package.json, or a condition of a `#name` import that only bundlers know,
  such as `module`.
- The target of a `#name` import inside an installed package.

If an installed package has both `x.ts` and `x.js`, it reads `x.ts`.

## Versions

- **Core:** this package follows core's minor. Use 5.0.x with core 5.0.x, from 5.0.0-next.7.
- **TypeScript:** 5.0 up to and including 6. Your workspace's copy is used when it is in that range
  ([why](docs/typescript-dependency.md)). A workspace on TypeScript 7 gets a second copy, for the
  analyzer only. The version of this package says nothing about TypeScript.
- **Node:** 22 and newer.

## License

[MIT](LICENSE.md)
