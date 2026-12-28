// Both providers through core's public API and a real build, for what no stand-in can show: core reads
// the aliases, the walk and the rewrites from the compiler, on a first build and on a save.
import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { pathToFileURL } from 'url';
import * as esbuild from 'esbuild';
import { expect, it, onTestFinished } from 'vitest';
import {
  federationBuilder,
  type FederationBuilder,
  type FederationInfo,
  type NFBuildAdapter,
  type NFBundleOptions,
} from '@softarc/native-federation';
import { matchesName } from '@softarc/native-federation/internal';
import { writeWorkspace } from './__test-helpers__/workspace.js';
import { typescriptAnalysis, typescriptNavigator } from './index.js';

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

// The smallest adapter core can build with.
function createAdapter(root: string): NFBuildAdapter {
  const bundles = new Map<string, NFBundleOptions>();
  return {
    sharedCacheKey: { adapter: 'end-to-end' },
    setup: async (name, options) => void bundles.set(name, options),
    async build(name) {
      const { entryPoints, bareImports, resolveMappingImport, ...options } = bundles.get(name)!;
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
            const mapped = found.path && resolveMappingImport?.(found.path, importer);
            return mapped ? { path: mapped, external: true } : undefined;
          });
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

function createWorkspace(files: Record<string, string>) {
  const { root, dispose } = writeWorkspace(files);
  onTestFinished(dispose);

  const build = async (outputPath: string) => {
    const fb = await federationBuilder.init({
      options: {
        workspaceRoot: root,
        outputPath,
        federationConfig: 'federation.config.mjs',
        tsConfig: 'tsconfig.json',
        cacheRoot: `.cache/${outputPath}`,
        navigator: typescriptNavigator,
        analysis: typescriptAnalysis,
      },
      adapter: createAdapter(root),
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

// The navigator answers with the declaration file, and core follows it to the script.
it('shares what the script of a built library imports', async () => {
  const { build, published } = createWorkspace({
    ...FILES,
    'tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '@org/lib': ['./built/lib'] } },
    }),
    'src/app.tsx': `export { hidden as App } from '@org/lib';`,
    'built/lib/package.json': JSON.stringify({
      name: '@org/lib',
      version: '1.0.0',
      module: './bundle/lib.mjs',
      exports: { '.': { types: './index.d.ts', default: './bundle/lib.mjs' } },
    }),
    'built/lib/index.d.ts': 'export declare const hidden: string;',
    'built/lib/bundle/lib.mjs': `import 'from-hidden';\nexport const hidden = 'hidden';`,
  });

  const { entries } = published(await build('dist'), 'dist');
  expect(Object.keys(entries)).toEqual(['from-hidden']);
});
