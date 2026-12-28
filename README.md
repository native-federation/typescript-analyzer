# @softarc/native-federation-typescript

The TypeScript provider for [Native Federation](https://native-federation.com). It reads imports,
exports and tsconfig `paths` with the TypeScript compiler, and hands them to
[`@softarc/native-federation`](https://github.com/native-federation/native-federation-core) (core),
which decides what to share.

Only adapter authors need this package directly. If you use an adapter, look at its documentation.

## Use

Install it next to core:

```bash
npm i @softarc/native-federation@next @softarc/native-federation-typescript@next
```

An adapter pins both with `~`, and to the exact version while it uses prereleases: what core and the
provider expect of each other may change in a minor, and in any prerelease.

Pass the provider, uncalled, to `federationBuilder.init`:

```ts
import { federationBuilder } from '@softarc/native-federation';
import { typescriptProvider } from '@softarc/native-federation-typescript';

const fb = await federationBuilder.init({
  options: {
    workspaceRoot,
    outputPath,
    federationConfig: 'federation.config.mjs',
    tsConfig: 'tsconfig.json',
    provider: typescriptProvider,
  },
  adapter,
});
```

It reads the aliases of a tsconfig, resolves specifiers, lists what a file imports, and tells which
exports of two files are the same binding. TypeScript loads when core opens it, not on import.

## Versions

- **Core:** this package follows core's minor. Use 5.1.x with core 5.1.x.
- **TypeScript:** 5.0 up to and including 6. Your workspace's copy is used when it is in that range
  ([why](docs/typescript-dependency.md)). The version of this package says nothing about TypeScript.
- **Node:** 22 and newer.

## License

[MIT](LICENSE.md)
