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

  // Core corrects letter case, and compares nothing before.
  it('leaves the letter case it is given', () => {
    const tsConfig = 'c:\\ws\\tsconfig.json';
    const paths = { '@a': ['LIBS/a.ts'] };
    const io = createMemoryReader()
      .setFile(tsConfig, JSON.stringify({ compilerOptions: { paths } }))
      .setFile('c:\\ws\\LIBS\\a.ts', '');
    const navigator = createTypescriptNavigator(io, { workspaceRoot: 'C:\\ws', tsConfig });
    expect(navigator.aliases(tsConfig)).toEqual({ '@a': ['c:\\ws\\LIBS\\a.ts'] });
    expect(navigator.resolver()('@a', 'c:\\ws\\main.ts')).toBe('c:\\ws\\LIBS\\a.ts');
    expect(navigator.resolver()('./LIBS/a', 'c:\\ws\\main.ts')).toBe('c:\\ws\\LIBS\\a.ts');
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
