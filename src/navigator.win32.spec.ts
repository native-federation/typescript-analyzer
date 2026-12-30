import type * as nodePath from 'path';
import { describe, expect, it, vi } from 'vitest';

// TypeScript reports resolved files with forward slashes; running the navigator against path.win32
// checks that a relative import still gives a Windows path.
vi.mock('path', async () => {
  const actual = await vi.importActual<typeof nodePath>('path');
  return { ...actual.win32, default: actual.win32 };
});

const { createTypescriptNavigator } = await import('./navigator.js');
const { createMemoryReader } = await import('./__test-helpers__/memory-reader.js');

describe('createTypescriptNavigator on Windows paths', () => {
  it('names a relatively imported declaration file', () => {
    const io = createMemoryReader()
      .setFile('C:\\ws\\dist\\lib\\index.d.ts', '')
      .setFile('C:\\ws\\dist\\a.ts', '');
    const navigator = createTypescriptNavigator(io, {
      workspaceRoot: 'C:\\ws',
    });
    expect(navigator.resolver()('./lib', 'C:\\ws\\dist\\a.ts')).toBe(
      'C:\\ws\\dist\\lib\\index.d.ts'
    );
  });

  it('knows the own files of an aliased package from those of another', () => {
    const own = 'C:\\ws\\node_modules\\@org\\ds\\src\\index.ts';
    const other = 'C:\\ws\\node_modules\\kit\\index.js';
    const io = createMemoryReader().setFile(own, '').setFile(other, '');
    const navigator = createTypescriptNavigator(io, { workspaceRoot: 'C:\\ws' });
    const resolve = navigator.resolver({ '@org/ds': [own], '@/kit': [other] });
    expect(resolve('@org/ds', 'C:\\ws\\a.ts')).toBeNull();
    expect(resolve('@/kit', 'C:\\ws\\a.ts')).toBe(other);
  });

  // An adapter may report the drive in another case than core's workspaceRoot has. Core compares the
  // files of the aliases with those of the mappings by case.
  it('gives the aliases of a tsConfig in the case of the disk', () => {
    const tsConfig = 'c:\\ws\\tsconfig.json';
    const disk = 'C:\\ws\\tsconfig.json';
    const text = '{ "compilerOptions": { "paths": { "@a": ["a.ts"] } } }';
    const io = createMemoryReader().setFile(tsConfig, text).setFile(disk, text);
    io.setFile('c:\\ws\\a.ts', '').setFile('C:\\ws\\a.ts', '').setDiskCase(tsConfig, disk);
    const navigator = createTypescriptNavigator(io, { workspaceRoot: 'C:\\ws', tsConfig });
    expect(navigator.aliases(tsConfig)).toEqual({ '@a': ['C:\\ws\\a.ts'] });
    expect(navigator.resolver()('@a', 'c:\\ws\\main.ts')).toBe('C:\\ws\\a.ts');
  });

  it('gives a file imported in another case, and under another drive letter, as on disk', () => {
    const asked = 'c:\\ws\\libs\\value.ts';
    const disk = 'C:\\ws\\Libs\\Value.ts';
    const io = createMemoryReader().setFile(asked, '').setDiskCase(asked, disk);
    const navigator = createTypescriptNavigator(io, { workspaceRoot: 'C:\\ws' });
    const resolve = navigator.resolver({ '@org/value': [asked] });
    expect(resolve('./libs/value', 'c:\\ws\\a.ts')).toBe(disk);
    expect(resolve('@org/value', 'c:\\ws\\a.ts')).toBe(disk);
  });

  it('gives an alias target in the case of the disk', () => {
    const tsConfig = 'C:\\ws\\tsconfig.json';
    const paths = { '@org/*': ['LIBS/*'], '@root/*': ['c:\\*'] };
    const io = createMemoryReader()
      .setFile(tsConfig, JSON.stringify({ compilerOptions: { paths } }))
      .setFile('C:\\ws\\LIBS\\a.ts', '')
      .setDiskCase('C:\\ws\\LIBS\\a.ts', 'C:\\ws\\libs\\a.ts');
    const navigator = createTypescriptNavigator(io, { workspaceRoot: 'C:\\ws' });
    expect(navigator.aliases(tsConfig)).toEqual({
      '@org/*': ['C:\\ws\\libs\\*'],
      '@root/*': ['c:\\*'],
    });
  });

  it('names a tsconfig that does not parse', () => {
    const tsConfig = 'C:\\ws\\tsconfig.json';
    const io = createMemoryReader().setFile(tsConfig, '{ "compilerOptions": ');

    expect(() =>
      createTypescriptNavigator(io, {
        workspaceRoot: 'C:\\ws',
      }).aliases(tsConfig)
    ).toThrow(`Could not parse ${tsConfig}`);
  });
});
