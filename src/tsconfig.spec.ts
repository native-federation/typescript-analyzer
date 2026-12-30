import { describe, expect, it } from 'vitest';
import * as path from 'path';
import ts from 'typescript';
import { readAliases, resolveTsConfig } from './tsconfig.js';
import { createMemoryReader } from './__test-helpers__/memory-reader.js';
import type { FileReader } from './file-reader.js';

const ROOT = path.resolve('/ws');
const TSCONFIG = path.join(ROOT, 'tsconfig.json');

// `paths` holds each key's first target, as fromTsConfig seeds it.
function readMappings(io: FileReader, tsConfig: string) {
  const aliases = readAliases(io, tsConfig);
  const paths = Object.fromEntries(
    Object.entries(aliases).flatMap(([key, targets]) => (targets[0] ? [[key, targets[0]]] : []))
  );
  return { paths, keys: Object.keys(aliases) };
}

describe('resolveTsConfig', () => {
  it('resolves a relative tsConfig against the workspace root', () => {
    const file = path.join(ROOT, 'apps/shell/tsconfig.federation.json');
    const io = createMemoryReader().setFile(file, '{}');
    expect(resolveTsConfig(io, ROOT, 'apps/shell/tsconfig.federation.json')).toBe(file);
  });

  it('keeps an absolute tsConfig', () => {
    const file = path.resolve('/elsewhere/tsconfig.app.json');
    const io = createMemoryReader().setFile(file, '{}');
    expect(resolveTsConfig(io, ROOT, file)).toBe(file);
  });

  it('returns the on-disk spelling, but the name of a link', () => {
    const asked = path.join(ROOT, 'Apps/tsconfig.app.json');
    const disk = path.join(ROOT, 'apps/tsconfig.app.json');
    const link = path.join(ROOT, 'linked.json');
    const io = createMemoryReader().setFile(asked, '{}').setDiskCase(asked, disk);
    io.setSymlink(link, asked);
    expect(resolveTsConfig(io, ROOT, 'Apps/tsconfig.app.json')).toBe(disk);
    expect(resolveTsConfig(io, ROOT, 'linked.json')).toBe(link);
  });

  // A tsconfig that resolves only against cwd is not read either.
  it('throws naming the resolved path when the file does not exist', () => {
    const io = createMemoryReader().setFile(path.resolve('tsconfig.app.json'), '{}');
    const missing = path.join(ROOT, 'tsconfig.app.json');
    expect(() => resolveTsConfig(io, ROOT, 'tsconfig.app.json')).toThrow(
      `The tsconfig 'tsconfig.app.json' resolves to ${missing}, which does not exist. A relative ` +
        'tsConfig is read against the workspace root.'
    );
    expect(() => resolveTsConfig(io, ROOT, missing)).toThrow(/does not exist\.$/);
  });
});

const writeTsConfig = (paths: Record<string, string[]> | undefined) =>
  createMemoryReader().setFile(
    TSCONFIG,
    JSON.stringify(paths ? { compilerOptions: { paths } } : { compilerOptions: {} })
  );

describe('readAliases', () => {
  it('returns an empty map when there are no compilerOptions.paths', () => {
    expect(readMappings(writeTsConfig(undefined), TSCONFIG).paths).toEqual({});
  });

  it('throws on a tsconfig that is not valid JSONC', () => {
    const io = createMemoryReader().setFile(TSCONFIG, '{ "compilerOptions": { "paths": ');
    expect(() => readMappings(io, TSCONFIG)).toThrow(/Could not parse .*tsconfig\.json/);
  });

  it('parses JSONC (comments / trailing commas)', () => {
    const io = createMemoryReader().setFile(
      TSCONFIG,
      `{
        // a comment
        "compilerOptions": { "paths": { "@lib": ["libs/lib/src/index.ts"], } }
      }`
    );
    const { paths: result } = readMappings(io, TSCONFIG);
    expect(result).toEqual({ '@lib': path.join(ROOT, 'libs/lib/src/index.ts') });
  });

  // core#149: the compile follows `extends`, so the mapping set has to as well.
  describe('resolves paths the way TypeScript does', () => {
    it('follows extends to a parent tsconfig and resolves against the file defining paths', () => {
      const io = createMemoryReader()
        .setFile(
          path.join(ROOT, 'tsconfig.base.json'),
          JSON.stringify({ compilerOptions: { paths: { '@org/ui': ['libs/ui/index.ts'] } } })
        )
        .setFile(
          path.join(ROOT, 'apps/shell/tsconfig.federation.json'),
          JSON.stringify({ extends: '../../tsconfig.base.json', include: ['src/**/*.d.ts'] })
        );

      const { paths: result } = readMappings(
        io,
        path.join(ROOT, 'apps/shell/tsconfig.federation.json')
      );
      expect(result).toEqual({ '@org/ui': path.join(ROOT, 'libs/ui/index.ts') });
    });

    it('lets a child override the paths it inherits', () => {
      const io = createMemoryReader()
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
        );

      const { paths: result } = readMappings(io, path.join(ROOT, 'apps/shell/tsconfig.app.json'));
      expect(result).toEqual({ '@shell/data': path.join(ROOT, 'apps/shell/src/data/index.ts') });
    });

    it('follows extends into a package', () => {
      const io = createMemoryReader()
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
        .setFile(TSCONFIG, JSON.stringify({ extends: '@org/tsconfig/tsconfig.json' }));

      const { paths: result } = readMappings(io, TSCONFIG);
      expect(result).toEqual({ '@org/ui': path.join(ROOT, 'libs/ui/index.ts') });
    });

    it('resolves targets against baseUrl', () => {
      const io = createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ compilerOptions: { baseUrl: 'src', paths: { '@a': ['a/index.ts'] } } })
      );
      const { paths: result } = readMappings(io, TSCONFIG);
      expect(result).toEqual({ '@a': path.join(ROOT, 'src/a/index.ts') });
    });

    // A missing extends target is only a diagnostic to TypeScript; swallowed, the inherited
    // paths would vanish and every remote would bundle its own copy of the workspace libs.
    it('throws when a relative extends target does not exist', () => {
      const io = createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ extends: './tsconfig.bse.json', compilerOptions: {} })
      );
      expect(() => readMappings(io, TSCONFIG)).toThrow(
        /Could not resolve the extends chain of .*tsconfig\.json.*tsconfig\.bse\.json/
      );
    });

    it('throws when an extended tsconfig cannot be read', () => {
      const base = path.join(ROOT, 'tsconfig.base.json');
      const io = createMemoryReader()
        .setFile(base, '{}')
        .setFile(TSCONFIG, JSON.stringify({ extends: './tsconfig.base.json' }));
      const { readText } = io;
      io.readText = file => {
        if (path.normalize(file) !== base) return readText(file);
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      };
      expect(() => readMappings(io, TSCONFIG)).toThrow(
        /Could not resolve the extends chain of .*tsconfig\.base\.json.*EACCES/
      );
    });

    // TypeScript drops the whole file, and with it the inherited paths.
    it('throws on a syntax error in an extended tsconfig, naming that file', () => {
      const io = createMemoryReader()
        .setFile(TSCONFIG, JSON.stringify({ extends: './configs/app.json' }))
        .setFile(path.join(ROOT, 'configs/app.json'), JSON.stringify({ extends: './base.json' }))
        .setFile(path.join(ROOT, 'configs/base.json'), `{ "compilerOptions": { "paths": { }`);
      expect(() => readMappings(io, TSCONFIG)).toThrow(
        /Could not resolve the extends chain of .*tsconfig\.json: .*base\.json: '}' expected/
      );
    });

    it('throws when an extended package is not installed', () => {
      const io = createMemoryReader()
        .setFile(path.join(ROOT, 'package.json'), '{}')
        .setFile(TSCONFIG, JSON.stringify({ extends: '@org/tsconfig/tsconfig.json' }));
      expect(() => readMappings(io, TSCONFIG)).toThrow(
        /Could not resolve the extends chain.*@org\/tsconfig\/tsconfig\.json/
      );
    });

    // TypeScript accepts this when parsing and reports TS5066 at compile time.
    it('skips a key with an empty target list', () => {
      const io = writeTsConfig({ '@empty': [], '@a': ['a/index.ts'] });
      expect(Object.keys(readMappings(io, TSCONFIG).paths)).toEqual(['@a']);
    });

    // tsc tries '' as the base folder and falls through to the next target; mapping the base
    // folder would make the whole workspace one mapping, so the '' target is dropped instead.
    it('maps a key whose first target is empty to its next target, and skips a lone empty one', () => {
      const io = writeTsConfig({ '@x': ['', 'x/index.ts'], '@lone': [''] });
      const { paths, keys } = readMappings(io, TSCONFIG);
      expect(paths).toEqual({ '@x': path.join(ROOT, 'x/index.ts') });
      expect(keys).toEqual(['@x', '@lone']);
    });

    // TypeScript keeps a non-string target when parsing and reports TS5064 at compile time.
    it('drops a non-string target instead of throwing', () => {
      const io = createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ compilerOptions: { paths: { '@a': ['a/index.ts', 5, null] } } })
      );
      expect(readMappings(io, TSCONFIG).paths).toEqual({
        '@a': path.join(ROOT, 'a/index.ts'),
      });
    });

    // Joined instead of resolved, an absolute target would double the root (`/ws/ws/src/*`), so the
    // walk would lose the edge and prune a shared package reached only behind the alias.
    it('keeps an absolute target as it is', () => {
      const io = writeTsConfig({ '@app/*': [path.join(ROOT, 'src/*')] });
      expect(readAliases(io, TSCONFIG)).toEqual({ '@app/*': [path.join(ROOT, 'src/*')] });
    });

    // Core compares the targets with the files a resolver answers, by case.
    it('spells a target as on disk, as far as it exists', () => {
      const io = writeTsConfig({
        '@file': ['LIBS/a/INDEX.ts'],
        '@no-extension': ['LIBS/a/INDEX'],
        '@folder': ['LIBS/a'],
        '@star/*': ['LIBS/*'],
        '@star-in-name/*': ['LIBS/a-*/INDEX.ts'],
        '@star-in-missing/*': ['LIBS/none/*'],
        '@missing': ['LIBS/none.ts', './LIBS/a'],
        '@link/*': ['Linked/*'],
      })
        .setFile(path.join(ROOT, 'LIBS/a/INDEX.ts'), '')
        .setDiskCase(path.join(ROOT, 'LIBS/a/INDEX.ts'), path.join(ROOT, 'libs/a/index.ts'))
        .setSymlink(path.join(ROOT, 'Linked'), path.join(ROOT, 'LIBS/a'));
      const at = (...files: string[]) => files.map(file => path.join(ROOT, file));
      expect(readAliases(io, TSCONFIG)).toEqual({
        '@file': at('libs/a/index.ts'),
        '@no-extension': at('libs/a/index'),
        '@folder': at('libs/a'),
        '@star/*': at('libs/*'),
        '@star-in-name/*': at('libs/a-*/INDEX.ts'),
        '@star-in-missing/*': at('LIBS/none/*'),
        '@missing': at('LIBS/none.ts', 'libs/a'),
        '@link/*': at('Linked/*'),
      });
    });

    it('spells a target as on disk that comes through `extends`', () => {
      const compilerOptions = { baseUrl: '..', paths: { '@a': ['LIBS/a.ts'] } };
      const io = createMemoryReader()
        .setFile(path.join(ROOT, 'config/base.json'), JSON.stringify({ compilerOptions }))
        .setFile(TSCONFIG, JSON.stringify({ extends: './config/base.json' }))
        .setFile(path.join(ROOT, 'LIBS/a.ts'), '')
        .setDiskCase(path.join(ROOT, 'LIBS/a.ts'), path.join(ROOT, 'libs/a.ts'));
      expect(readAliases(io, TSCONFIG)).toEqual({ '@a': [path.join(ROOT, 'libs/a.ts')] });
    });

    // TypeScript 5.5 expands `${configDir}` to an absolute path while parsing; older versions
    // read it as a relative folder name.
    it.skipIf(/^5\.[0-4]$/.test(ts.versionMajorMinor))(
      'resolves a ${configDir} target to the folder of the tsconfig that uses it',
      () => {
        const io = createMemoryReader()
          .setFile(
            path.join(ROOT, 'tsconfig.base.json'),
            JSON.stringify({ compilerOptions: { paths: { '@app/*': ['${configDir}/src/*'] } } })
          )
          .setFile(
            path.join(ROOT, 'apps/shell/tsconfig.json'),
            JSON.stringify({ extends: '../../tsconfig.base.json' })
          );
        expect(readAliases(io, path.join(ROOT, 'apps/shell/tsconfig.json'))).toEqual({
          '@app/*': [path.join(ROOT, 'apps/shell/src/*')],
        });
      }
    );

    // TS 6 reports a deprecated baseUrl as an error; that is the compile's to raise, not ours.
    it('does not throw on option diagnostics', () => {
      const io = createMemoryReader().setFile(
        TSCONFIG,
        JSON.stringify({ compilerOptions: { notAnOption: true, paths: { '@a': ['a/index.ts'] } } })
      );
      expect(Object.keys(readMappings(io, TSCONFIG).paths)).toEqual(['@a']);
    });

    it('does not throw on option diagnostics of an extended tsconfig', () => {
      const compilerOptions = { notAnOption: true, target: 5, paths: { '@a': ['a/index.ts'] } };
      const io = createMemoryReader()
        .setFile(path.join(ROOT, 'base.json'), JSON.stringify({ compilerOptions }))
        .setFile(TSCONFIG, JSON.stringify({ extends: './base.json' }));
      expect(Object.keys(readMappings(io, TSCONFIG).paths)).toEqual(['@a']);
    });
  });
});
