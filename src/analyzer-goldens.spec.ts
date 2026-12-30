// Goldens of `aliases` and `imports`: what each answers over a curated set of fixture trees, as
// canonical JSON with posix paths relative to the fixture root. The analyzer is checked against these
// files, read as input; a change to one is edited by hand.
//
// Many fixtures are copies of rows in tsconfig.spec.ts, named after them.
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { createTypescriptNavigator } from './navigator.js';
import { createMemoryReader, type MemoryReader } from './__test-helpers__/memory-reader.js';
import type { ImportEdge } from '@softarc/native-federation/internal';
import { canonical, GOLDENS, relativeTo } from './__test-helpers__/goldens.js';

// Input, not a snapshot: the analyzers are held to the 4.x answers, and `-u` never rewrites them.
const readGolden = (name: string): unknown =>
  JSON.parse(
    fs.readFileSync(fileURLToPath(new URL(`${GOLDENS}/${name}`, import.meta.url)), 'utf-8')
  );

describe('alias golden', () => {
  const ROOT = path.resolve('/ws');
  const TSCONFIG = path.join(ROOT, 'tsconfig.json');
  const rel = relativeTo(ROOT);

  const writeTsConfig = (paths: Record<string, string[]>) =>
    createMemoryReader().setFile(TSCONFIG, JSON.stringify({ compilerOptions: { paths } }));

  const FIXTURES: Record<string, { io: MemoryReader; tsConfig: string }> = {
    'follows extends to a parent tsconfig and resolves against the file defining paths': {
      io: createMemoryReader()
        .setFile(
          path.join(ROOT, 'tsconfig.base.json'),
          JSON.stringify({ compilerOptions: { paths: { '@org/ui': ['libs/ui/index.ts'] } } })
        )
        .setFile(
          path.join(ROOT, 'apps/shell/tsconfig.federation.json'),
          JSON.stringify({ extends: '../../tsconfig.base.json', include: ['src/**/*.d.ts'] })
        ),
      tsConfig: path.join(ROOT, 'apps/shell/tsconfig.federation.json'),
    },
    'lets a child override the paths it inherits': {
      io: createMemoryReader()
        .setFile(
          path.join(ROOT, 'tsconfig.json'),
          JSON.stringify({ compilerOptions: { paths: { '@org/ui': ['libs/ui/index.ts'] } } })
        )
        .setFile(
          path.join(ROOT, 'apps/shell/tsconfig.app.json'),
          JSON.stringify({
            extends: '../../tsconfig.json',
            compilerOptions: { paths: { '@shell/data': ['src/data/index.ts'] } },
          })
        ),
      tsConfig: path.join(ROOT, 'apps/shell/tsconfig.app.json'),
    },
    'follows extends into a package': {
      io: createMemoryReader()
        .setFile(path.join(ROOT, 'package.json'), '{}')
        .setFile(
          path.join(ROOT, 'node_modules/@org/tsconfig/package.json'),
          JSON.stringify({ name: '@org/tsconfig', version: '1.0.0' })
        )
        .setFile(
          path.join(ROOT, 'node_modules/@org/tsconfig/tsconfig.json'),
          JSON.stringify({
            compilerOptions: { baseUrl: '../../..', paths: { '@org/ui': ['libs/ui/index.ts'] } },
          })
        )
        .setFile(TSCONFIG, JSON.stringify({ extends: '@org/tsconfig/tsconfig.json' })),
      tsConfig: TSCONFIG,
    },
    'resolves targets against baseUrl': {
      io: createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ compilerOptions: { baseUrl: 'src', paths: { '@a': ['a/index.ts'] } } })
      ),
      tsConfig: TSCONFIG,
    },
    'throws when a relative extends target does not exist': {
      io: createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ extends: './tsconfig.bse.json', compilerOptions: {} })
      ),
      tsConfig: TSCONFIG,
    },
    'throws when an extended package is not installed': {
      io: createMemoryReader()
        .setFile(path.join(ROOT, 'package.json'), '{}')
        .setFile(TSCONFIG, JSON.stringify({ extends: '@org/tsconfig/tsconfig.json' })),
      tsConfig: TSCONFIG,
    },
    // The key stays in the map: unselected keys are still checked against declarations.
    'skips a key with an empty target list': {
      io: writeTsConfig({ '@empty': [], '@a': ['a/index.ts'] }),
      tsConfig: TSCONFIG,
    },
    'does not throw on option diagnostics': {
      io: createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ compilerOptions: { notAnOption: true, paths: { '@a': ['a/index.ts'] } } })
      ),
      tsConfig: TSCONFIG,
    },
    // Every target is recorded, not only the first one.
    'keeps every target of a pattern': {
      io: writeTsConfig({ '@a': ['a/first.ts', 'a/second.ts'], '@w/*': ['libs/*/src'] }),
      tsConfig: TSCONFIG,
    },
    // An absolute map cannot tell '' from the base folder, so the target is dropped.
    'drops an empty target': {
      io: writeTsConfig({ '@x': ['', 'x/index.ts'], '@lone': [''] }),
      tsConfig: TSCONFIG,
    },
    'reads no aliases from a tsconfig without paths': {
      io: createMemoryReader().setFile(TSCONFIG, JSON.stringify({ compilerOptions: {} })),
      tsConfig: TSCONFIG,
    },
    'throws on a tsconfig that is not JSONC': {
      io: createMemoryReader().setFile(TSCONFIG, '{ "compilerOptions": '),
      tsConfig: TSCONFIG,
    },
    'reads JSONC, with comments and trailing commas': {
      io: createMemoryReader().setFile(
        TSCONFIG,
        `{
          // a comment
          "compilerOptions": { "paths": { "@a": ["a/index.ts",], }, },
        }`
      ),
      tsConfig: TSCONFIG,
    },
    'drops a target that is not a string': {
      io: createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ compilerOptions: { paths: { '@a': [42, 'a/index.ts'] } } })
      ),
      tsConfig: TSCONFIG,
    },
  };

  // Only the head of a failure is recorded: the diagnostic text after it is TypeScript's.
  function aliasesOf({ io, tsConfig }: { io: MemoryReader; tsConfig: string }): unknown {
    try {
      const aliases = createTypescriptNavigator(io, {
        workspaceRoot: ROOT,
      }).aliases(tsConfig);
      return Object.fromEntries(
        Object.entries(aliases).map(([k, targets]) => [k, targets.map(rel)])
      );
    } catch (e) {
      const message = (e as Error).message;
      return { error: message.slice(0, message.indexOf(': ')).replace(tsConfig, rel(tsConfig)) };
    }
  }

  it('reads every pattern with all of its targets', () => {
    const golden = Object.fromEntries(
      Object.entries(FIXTURES).map(([name, fixture]) => [name, aliasesOf(fixture)])
    );
    expect(JSON.parse(canonical(golden))).toEqual(readGolden('aliases.json'));
  });
});

type Edge = Pick<ImportEdge, 'specifier'> & { file: string | null };

describe('package-edge golden', () => {
  const ROOT = path.resolve('/proj');
  const f = (p: string) => path.join(ROOT, p);
  const rel = relativeTo(ROOT);

  const FIXTURES: Record<string, { io: MemoryReader; entry: string }> = {
    'collects bare external specifiers from import and export declarations': {
      io: createMemoryReader().setFile(
        f('entry.ts'),
        `import { a } from 'react';
         export { b } from '@angular/core';`
      ),
      entry: 'entry.ts',
    },
    'keeps a relative import that resolves to nothing': {
      io: createMemoryReader().setFile(f('entry.ts'), `import './missing'; import 'dep';`),
      entry: 'entry.ts',
    },
    'detects CommonJS require() specifiers': {
      io: createMemoryReader().setFile(f('entry.ts'), `const x = require('lodash');`),
      entry: 'entry.ts',
    },
    'detects dynamic import() specifiers': {
      io: createMemoryReader().setFile(
        f('entry.ts'),
        `const load = () => import('@angular/animations/browser');
         const tpl = () => import(\`lazy-dep\`);`
      ),
      entry: 'entry.ts',
    },
    'follows relative dynamic imports': {
      io: createMemoryReader()
        .setFile(f('entry.ts'), `const m = () => import('./lazy');`)
        .setFile(f('lazy.ts'), `import 'lazy-external';`),
      entry: 'entry.ts',
    },
    'ignores dynamic imports with a computed specifier': {
      io: createMemoryReader().setFile(
        f('entry.ts'),
        'const load = (name) => import(name); const t = (n) => import(`pkg/${n}`);'
      ),
      entry: 'entry.ts',
    },
    'follows relative imports and does not treat them as external': {
      io: createMemoryReader()
        .setFile(f('entry.ts'), `import './local';`)
        .setFile(f('local.ts'), `import 'external-dep';`),
      entry: 'entry.ts',
    },
    'resolves a relative import to a directory index file': {
      io: createMemoryReader()
        .setFile(f('entry.ts'), `import './feature';`)
        .setFile(f('feature/index.ts'), `import 'feat-dep';`),
      entry: 'entry.ts',
    },
    'does not revisit files (handles cycles)': {
      io: createMemoryReader()
        .setFile(f('a.ts'), `import './b'; import 'dep-a';`)
        .setFile(f('b.ts'), `import './a'; import 'dep-b';`),
      entry: 'a.ts',
    },
    'returns nothing when the entry file does not exist': {
      io: createMemoryReader(),
      entry: 'missing.ts',
    },
  };

  // Every file reachable from the entry -> its edges, in the order the file declares them. The
  // golden predates edge kinds, so they are left out.
  function edgesOf({ io, entry }: { io: MemoryReader; entry: string }): Record<string, Edge[]> {
    const navigator = createTypescriptNavigator(io, {
      workspaceRoot: ROOT,
    });
    const resolve = navigator.resolver({});
    const graph: Record<string, Edge[]> = {};
    const queue = [f(entry)];
    // The loop visits what is pushed while it runs.
    for (const file of queue) {
      if (!io.isFile(file) || rel(file) in graph) continue;
      const edges = navigator
        .imports(file)
        .map(({ specifier }) => ({ specifier, file: resolve(specifier, file) }));
      graph[rel(file)] = edges.map(e => ({ ...e, file: e.file && rel(e.file) }));
      for (const edge of edges) if (edge.file) queue.push(edge.file);
    }
    return graph;
  }

  it('parses each reachable package file into import edges', () => {
    const golden = Object.fromEntries(
      Object.entries(FIXTURES).map(([name, fixture]) => [name, edgesOf(fixture)])
    );
    expect(JSON.parse(canonical(golden))).toEqual(readGolden('package-edges.json'));
  });
});
