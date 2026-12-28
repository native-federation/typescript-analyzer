// The analyzer through core's public API and a real build, for what no stand-in can show: core reads
// the aliases, the walk and the rewrites from the compiler, on a first build and on a save.
import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { pathToFileURL } from 'url';
import * as esbuild from 'esbuild';
import ts from 'typescript';
import { expect, it, onTestFinished } from 'vitest';
import {
  federationBuilder,
  type FederationBuilder,
  type FederationInfo,
  type NFAdapterOptions,
  type NFBuildAdapter,
  type NFBundleOptions,
} from '@softarc/native-federation';
import { matchesName } from '@softarc/native-federation/internal';
import { writeWorkspace } from './__test-helpers__/workspace.js';
import { typescriptAnalyzer } from './index.js';

const CORE_CONFIG = createRequire(import.meta.url).resolve('@softarc/native-federation/config');

const installed = (name: string, files: Record<string, string>, manifest = {}) =>
  Object.fromEntries(
    Object.entries({
      'package.json': JSON.stringify({ name, version: '1.0.0', type: 'module', ...manifest }),
      ...files,
    }).map(([file, text]) => [`node_modules/${name}/${file}`, text])
  );

const FILES = {
  'package.json': JSON.stringify({
    name: 'app',
    version: '1.0.0',
    dependencies: {
      ui: '^1.0.0',
      'jsx-lib': '^1.0.0',
      'from-hidden': '^1.0.0',
      'only-types': '^1.0.0',
      unused: '^1.0.0',
    },
  }),
  // The mappings come through `extends`, and `./jsx-runtime` is an import only the compiler adds.
  'tsconfig.base.json': JSON.stringify({
    compilerOptions: { paths: { '@org/a': ['libs/a/index.ts'], '@org/b': ['libs/b/index.ts'] } },
  }),
  'tsconfig.json': JSON.stringify({
    extends: './tsconfig.base.json',
    compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'jsx-lib' },
  }),
  'federation.config.mjs': `
    import { fromPackageJson, fromTsConfig, withNativeFederation }
      from ${JSON.stringify(pathToFileURL(CORE_CONFIG).href)};
    export default withNativeFederation({
      name: 'app',
      exposes: { './App': './src/app.tsx' },
      shared: fromPackageJson('package.json', { singleton: true }),
      sharedMappings: fromTsConfig('tsconfig.json'),
    });`,
  'src/app.tsx': `
    import type { T } from 'only-types';
    import { button } from 'ui';
    import { hidden } from '@org/a';
    import { b } from '@org/b';
    export const App = (t: T) => <p title={t}>{button}{hidden}{b}</p>;`,
  'libs/a/index.ts': `export * from './value';\nexport * from './hidden';`,
  'libs/a/value.ts': `export const value = 'value-one';`,
  'libs/a/hidden.ts': `import 'from-hidden';\nexport const hidden = 'hidden';`,
  'libs/b/index.ts': `import { value } from '../a/value';\nexport const b = 'b' + value;`,
  ...installed('ui', { 'index.js': `export const button = 'button';` }),
  ...installed(
    'jsx-lib',
    { 'jsx-runtime.js': `export const jsx = () => null;\nexport const jsxs = jsx;` },
    { exports: { './jsx-runtime': './jsx-runtime.js' } }
  ),
  ...installed('from-hidden', { 'index.js': '' }),
  ...installed('only-types', { 'index.js': '', 'index.d.ts': 'export type T = string;' }),
  ...installed('unused', { 'index.js': '' }),
};

interface AdapterOptions {
  /** Gets the first entry of every bundle built, relative to the root. */
  built?: string[];
  /** Reuses what a bundle read and resolved until `modifiedFiles` names the file. */
  caches?: boolean;
}

// The smallest adapter core can build with.
function createAdapter(root: string, { built, caches }: AdapterOptions): NFBuildAdapter {
  const bundles = new Map<string, NFBundleOptions>();
  const cache = new Map<string, unknown>();
  const cached = async <T>(key: string[], read: () => T | Promise<T>): Promise<T> => {
    const id = key.join('\0');
    if (!caches || !cache.has(id)) cache.set(id, await read());
    return cache.get(id) as T;
  };
  return {
    sharedCacheKey: { adapter: 'end-to-end' },
    setup: async (name, options) => void bundles.set(name, options),
    async build(name, { modifiedFiles = [] } = {}) {
      const { entryPoints, bareImports, resolveMappingImport, ...options } = bundles.get(name)!;
      built?.push(path.relative(root, entryPoints[0]!.fileName).split(path.sep).join('/'));
      for (const file of modifiedFiles) {
        for (const id of cache.keys()) {
          if (`${id}\0`.startsWith(`${name}\0${file}\0`)) cache.delete(id);
        }
      }
      const imports: esbuild.Plugin = {
        name: 'imports',
        setup(build) {
          build.onResolve({ filter: /.*/ }, async ({ path: specifier, pluginData, ...from }) => {
            if (from.kind === 'entry-point' || pluginData === 'resolving') return undefined;
            if (bareImports.some(bare => matchesName(specifier, bare))) {
              return { path: specifier, external: true };
            }
            const { kind, importer, resolveDir } = from;
            const resolving = { kind, importer, resolveDir, pluginData: 'resolving' };
            const found = await build.resolve(specifier, resolving);
            const mapped = await cached(
              [name, importer, found.path],
              () => found.path && resolveMappingImport?.(found.path, importer)
            );
            return mapped ? { path: mapped, external: true } : undefined;
          });
          build.onLoad({ filter: /.*/ }, async ({ path: file }) => ({
            contents: await cached([name, file], () => fs.readFileSync(file, 'utf-8')),
            loader: 'default',
          }));
        },
      };
      const { metafile } = await esbuild.build({
        absWorkingDir: root,
        entryPoints: entryPoints.map(({ fileName, outName }) => ({
          in: fileName,
          out: outName.replace(/\.js$/, ''),
        })),
        outdir: options.outdir,
        platform: options.platform ?? 'browser',
        splitting: options.chunks,
        format: 'esm',
        bundle: true,
        metafile: true,
        logLevel: 'silent',
        plugins: [imports],
      });
      const outNames = entryPoints.map(({ outName }) => outName);
      return {
        inputs: Object.keys(metafile.inputs).map(file => path.resolve(root, file)),
        outputs: Object.keys(metafile.outputs).map(file => {
          const fileName = path.resolve(root, file);
          const entry = path.basename(file);
          return outNames.includes(entry)
            ? { fileName, kind: 'entry', entry }
            : { fileName, kind: 'chunk' };
        }),
      };
    },
    dispose: async () => {},
  };
}

function createWorkspace(files: Record<string, string>, adapterOptions: AdapterOptions = {}) {
  const { root, dispose } = writeWorkspace(files);
  onTestFinished(dispose);

  const build = async (
    outputPath: string,
    analyzer: NFAdapterOptions['analyzer'] = typescriptAnalyzer({ tsConfig: 'tsconfig.json' })
  ) => {
    const fb = await federationBuilder.init({
      options: {
        workspaceRoot: root,
        outputPath,
        federationConfig: 'federation.config.mjs',
        cacheRoot: `.cache/${outputPath}`,
        analyzer,
      },
      adapter: createAdapter(root, adapterOptions),
    });
    await fb.build();
    return fb;
  };

  const published = (fb: FederationBuilder, outputPath: string) => {
    const files = Object.fromEntries(
      ['remoteEntry.json', ...fb.outputFiles.map(file => file.fileName)]
        .sort()
        .map(file => [file, fs.readFileSync(path.join(root, outputPath, file), 'utf-8')])
    );
    const info: FederationInfo = JSON.parse(files['remoteEntry.json']!);
    const entries: Record<string, string> = Object.assign({}, ...info.shared.map(s => s.entries));
    return { files, entries, app: files[info.exposes[0]!.outFileName]! };
  };

  return { root, build, published };
}

it('publishes what the compiler reads, and rebuilds what a save changes', async () => {
  const { root, build, published } = createWorkspace(FILES);
  const fb = await build('dist');

  const first = published(fb, 'dist');
  expect(Object.keys(first.entries).sort()).toEqual([
    '@org/a',
    '@org/b',
    'from-hidden',
    'jsx-lib/jsx-runtime',
    'ui',
  ]);
  for (const name of ['@org/a', '@org/b', 'jsx-lib/jsx-runtime', 'ui']) {
    expect(first.app).toContain(`from "${name}"`);
  }
  // b imports a file of a by path: a's barrel exports the same binding, so it comes from there.
  expect(first.files[first.entries['@org/b']!]).toContain('from "@org/a"');

  // The barrel now has a `value` of its own, so b has to bundle the file it named.
  const barrel = path.join(root, 'libs/a/index.ts');
  fs.writeFileSync(barrel, `export const value = 'other';\nexport * from './hidden';`);
  await fb.build({ modifiedFiles: [barrel] });

  const second = published(fb, 'dist');
  const b = second.files[second.entries['@org/b']!];
  expect(b).toContain('value-one');
  expect(b).not.toContain('@org/a');
  expect(second).toEqual(published(await build('fresh'), 'fresh'));
});

it('reads through no alias without a tsConfig, and fails on one that does not exist', async () => {
  const { build, published } = createWorkspace({
    ...FILES,
    'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@org/a': ['./libs/a'] } } }),
    'federation.config.mjs': FILES['federation.config.mjs'].replace(/sharedMappings: .*/, ''),
    'src/app.tsx': `export const App = () => [import('@org/a'), import('ui')];`,
    'libs/a/index.ts': `import 'from-hidden';`,
  });
  const sharedWith = async (outputPath: string, analyzer: NFAdapterOptions['analyzer']) =>
    Object.keys(published(await build(outputPath, analyzer), outputPath).entries).sort();

  const tsConfig = 'tsconfig.json';
  expect(await sharedWith('with', typescriptAnalyzer({ tsConfig }))).toEqual(['from-hidden', 'ui']);
  await expect(build('missing', typescriptAnalyzer({ tsConfig: 'no.json' }))).rejects.toThrow(
    /The tsconfig 'no\.json' resolves to .*, which does not exist\. A relative tsConfig/
  );
  expect(await sharedWith('without', typescriptAnalyzer())).toEqual(['ui']);
});

// Core compares these paths with those of the mappings by case. This asks the analyzer itself, since
// a bundler may treat the case of an import in its own way.
it('spells a file imported in another case as on disk', async ({ skip }) => {
  const { root } = createWorkspace(FILES);
  skip(!fs.existsSync(path.join(root, 'LIBS')), 'the disk tells cases apart');
  const analyzer = await typescriptAnalyzer()({ workspaceRoot: root });
  const app = path.join(root, 'src/app.tsx');
  const value = path.join(root, 'libs/a/value.ts');
  const scope = { aliases: { '@org/*': [path.join(root, 'LIBS/*')] } };
  expect(analyzer.resolve('../Libs/A/Value', app, scope)).toBe(value);
  expect(analyzer.resolve('@org/A/value', app, scope)).toBe(value);
});

it('shares the mappings a tsconfig spells in another case than the disk', async ({ skip }) => {
  const { root, build, published } = createWorkspace({
    ...FILES,
    'tsconfig.base.json': JSON.stringify({
      compilerOptions: {
        paths: { '@org/a': ['LIBS/A/Index.ts'], '@org/b': ['Libs/B/Index'], '@deep/*': ['LIBS/*'] },
      },
    }),
    'src/app.tsx': `import { hidden } from '../libs/a';\nimport { b } from '@org/b';\nimport { c } from '@deep/c';\nexport const App = [hidden, b, c];`,
    'libs/c/index.ts': `export const c = 'c';`,
  });
  skip(!fs.existsSync(path.join(root, 'LIBS')), 'the disk tells cases apart');

  const { files, entries } = published(await build('dist'), 'dist');
  expect(Object.keys(entries).sort()).toEqual(['@deep/c', '@org/a', '@org/b', 'from-hidden']);
  // The app and b import a by path.
  expect(files[entries['@org/b']!]).toContain('from "@org/a"');
});

it("keeps a link's name in the path of a file behind it", async () => {
  const { root } = createWorkspace(FILES);
  fs.symlinkSync(path.join(root, 'libs'), path.join(root, 'linked'), 'junction');
  const analyzer = await typescriptAnalyzer()({ workspaceRoot: root });
  const app = path.join(root, 'src/app.tsx');
  const scope = { aliases: { '@org/*': [path.join(root, 'linked/*')] } };
  const value = path.join(root, 'linked/a/value.ts');
  expect(analyzer.resolve('../linked/a/value', app, scope)).toBe(value);
  expect(analyzer.resolve('@org/a/value', app, scope)).toBe(value);
});

it('fails a build that passes the analyzer uncalled', async () => {
  const { build } = createWorkspace(FILES);
  // @ts-expect-error it takes the options, and returns what core calls
  await expect(build('dist', typescriptAnalyzer)).rejects.toThrow(
    'analyzer.aliases is not a function'
  );
});

// a's compiled barrel has no `Store`, so an import of it from '@org/a' would not load.
it('bundles a file the barrel only reaches through `export type *`', async () => {
  const { build, published } = createWorkspace({
    ...FILES,
    'src/app.tsx': `import { value } from '@org/a';\nimport { b } from '@org/b';\nexport const App = [value, b];`,
    'libs/a/index.ts': `export * from './value';\nexport type * from './store';`,
    'libs/a/store.ts': `export class Store { id = 'store'; }`,
    'libs/b/index.ts': `import { Store } from '../a/store';\nexport const b = new Store();`,
  });

  const { files, entries } = published(await build('dist'), 'dist');
  const b = files[entries['@org/b']!];
  expect(b).toContain('"store"');
  expect(b).not.toContain('@org/a');
});

// A bundler lists no names for such a star, so a's built barrel has no `x`.
it('bundles a file whose names reach the barrel only through `export *` of a CommonJS file', async () => {
  const { build, published } = createWorkspace({
    ...FILES,
    'src/app.tsx': `import '@org/a';\nimport { b } from '@org/b';\nexport const App = b;`,
    'libs/a/index.ts': `export * from './mid';`,
    'libs/a/mid.ts': `export * from './legacy.cjs';`,
    'libs/a/legacy.cjs': `exports.x = 'legacy';`,
    'libs/b/index.ts': `import { x } from '../a/mid';\nexport const b = x;`,
  });

  const { files, entries } = published(await build('dist'), 'dist');
  const b = files[entries['@org/b']!];
  expect(b).toContain('legacy');
  expect(b).not.toContain('@org/a');
});

// The edit adds `extra` to t.ts, which b imports by path and a's barrel does not have, so b has to
// bundle that file, though none of b's own files changed.
it.each([
  ['', {}],
  [', with a caching bundler', { caches: true }],
])('rebuilds b when a save makes a reach a file that augments t.ts%s', async (_, options) => {
  const built: string[] = [];
  const { root, build, published } = createWorkspace(
    {
      ...FILES,
      'src/app.tsx': `import { x } from '@org/a';\nimport { b } from '@org/b';\nexport const App = [x, b];`,
      'libs/a/index.ts': `export { x } from './x';\nexport { z } from './z';`,
      'libs/a/x.ts': `export const x = 'x';`,
      'libs/a/z.ts': `export const z = 'z-one';`,
      'libs/a/t.ts': `export { z } from './z';`,
      'libs/a/re.ts': `declare module './t' {\n  export const extra: string;\n}\nexport const re = 're';`,
      'libs/b/index.ts': `import { x } from '../a/x';\nimport { z } from '../a/t';\nexport const b = x + z;`,
    },
    { ...options, built }
  );
  const fb = await build('dist');
  const first = published(fb, 'dist');
  expect(first.files[first.entries['@org/b']!]).not.toContain('z-one');

  built.length = 0;
  const x = path.join(root, 'libs/a/x.ts');
  fs.writeFileSync(x, `import './re';\nexport const x = 'x';`);
  await fb.build({ modifiedFiles: [x] });

  expect(built.sort()).toEqual(['libs/a/index.ts', 'libs/b/index.ts']);
  const second = published(fb, 'dist');
  expect(second.files[second.entries['@org/b']!]).toContain('z-one');
  const fresh = await build('fresh');
  expect(second).toEqual(published(fresh, 'fresh'));
  expect([...fb.inputs].sort()).toEqual([...fresh.inputs].sort());
});

// What a build shares when the app is these files, and its aliases are not mappings.
async function sharedBy(compilerOptions: object, files: Record<string, string>) {
  const { build, published } = createWorkspace({
    ...FILES,
    'tsconfig.json': JSON.stringify({ compilerOptions }),
    'federation.config.mjs': FILES['federation.config.mjs'].replace(/sharedMappings: .*/, ''),
    ...files,
  });
  return Object.keys(published(await build('dist'), 'dist').entries).sort();
}

const manifest = (more: object) =>
  JSON.stringify({ ...JSON.parse(FILES['package.json']), ...more });

it.each<[string, object, Record<string, string>, string[]]>([
  [
    'require() and the imports the compiler adds',
    { jsx: 'react-jsx', jsxImportSource: 'jsx-lib', importHelpers: true },
    {
      'package.json': manifest({
        dependencies: { ui: '*', 'jsx-lib': '*', 'from-hidden': '*', tslib: '*', unused: '*' },
      }),
      'src/app.tsx': `const ui = require('ui');\nexport const App = () => <p>{ui}</p>;`,
      'node_modules/jsx-lib/jsx-runtime.js': `require('from-hidden');\nexport const jsx = () => null;`,
      ...installed('tslib', { 'index.js': '' }),
    },
    ['from-hidden', 'jsx-lib/jsx-runtime', 'tslib', 'ui'],
  ],
  [
    'nothing for `/// <reference>` and the type imports behind it',
    {},
    {
      'src/app.tsx': `/// <reference types="ui" />\n/// <reference path="./types.d.ts" />\nexport const App = 1;`,
      'src/types.d.ts': `import type { P } from 'from-hidden';\nexport declare const p: P;`,
    },
    [],
  ],
  // The analyzer answers with the declaration file, and core follows it to the script.
  [
    'what the script of a built library behind an alias imports, not what its types do',
    { paths: { '@org/lib': ['./built/lib'] } },
    {
      'src/app.tsx': `export { hidden as App } from '@org/lib';`,
      'built/lib/package.json': JSON.stringify({
        name: '@org/lib',
        version: '1.0.0',
        module: './bundle/lib.mjs',
        exports: { '.': { types: './index.d.ts', default: './bundle/lib.mjs' } },
      }),
      'built/lib/index.d.ts': `import type { T } from 'only-types';\nimport type { B } from 'ui';\nexport declare const hidden: T | B;`,
      'built/lib/bundle/lib.mjs': `import 'from-hidden';\nimport { button } from 'ui';\nexport const hidden = button;`,
    },
    ['from-hidden', 'ui'],
  ],
  [
    'an installed package an alias pattern matches but no target holds',
    { paths: { '@org/*': ['./libs/*'] } },
    {
      'package.json': manifest({ dependencies: { '@org/ds': '*', unused: '*' } }),
      'src/app.tsx': `import '@org/ds';\nexport { ui as App } from '@org/ui';`,
      'libs/ui/index.ts': `export const ui = 'ui';`,
      ...installed('@org/ds', { 'index.js': '' }),
    },
    ['@org/ds'],
  ],
  [
    'an installed package under a catch-all alias',
    { paths: { '*': ['./src/*'] } },
    { 'src/app.tsx': `export { button as App } from 'ui';` },
    ['ui'],
  ],
  [
    'what a file reached through the baseUrl imports',
    { baseUrl: '.' },
    {
      'src/app.tsx': `export { x as App } from 'src/lib/x';`,
      'src/lib/x.ts': `export { button as x } from 'ui';`,
    },
    ['ui'],
  ],
  [
    "what an installed package imports by a name the app's baseUrl also holds",
    { baseUrl: 'src' },
    {
      'src/app.tsx': `export { button as App } from 'ui';`,
      'src/from-hidden/index.ts': `import 'only-types';`,
      'node_modules/ui/index.js': `import 'from-hidden';\nexport const button = 'button';`,
    },
    ['from-hidden', 'ui'],
  ],
  [
    'what a file behind a package.json imports specifier imports',
    { module: 'esnext', moduleResolution: 'bundler' },
    {
      'package.json': manifest({ imports: { '#lib': './src/lib/x.ts' } }),
      'src/app.tsx': `export { x as App } from '#lib';`,
      'src/lib/x.ts': `export { button as x } from 'ui';`,
    },
    ['ui'],
  ],
  [
    'a package imported with a type and a value binding',
    {},
    { 'src/app.tsx': `import { type B, button } from 'ui';\nexport const App: B = button;` },
    ['ui'],
  ],
  [
    'a package imported with type bindings only under verbatimModuleSyntax',
    { verbatimModuleSyntax: true },
    { 'src/app.tsx': `import { type B } from 'ui';\nexport const App: B = 1;` },
    ['ui'],
  ],
])('shares %s', async (_, compilerOptions, files, shared) => {
  expect(await sharedBy(compilerOptions, files)).toEqual(shared);
});

// The absolute target `${configDir}` gives (TypeScript 5.5+), joined to a base, would lose the file.
it.skipIf(/^5\.[0-4]$/.test(ts.versionMajorMinor))(
  'shares what a file behind an alias with an absolute target imports',
  async () => {
    const shared = await sharedBy(
      { paths: { '@app/*': ['${configDir}/src/app/*'] } },
      {
        'src/app.tsx': `export { x as App } from '@app/x';`,
        'src/app/x.ts': `export { button as x } from 'ui';`,
      }
    );
    expect(shared).toEqual(['ui']);
  }
);
