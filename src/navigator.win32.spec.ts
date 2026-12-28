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
      aliasSource: null,
      tsConfig: null,
    });
    expect(navigator.resolve('./lib', 'C:\\ws\\dist\\a.ts', { aliases: {} })).toBe(
      'C:\\ws\\dist\\lib\\index.d.ts'
    );
  });

  it('names a tsconfig that does not parse', () => {
    const aliasSource = 'C:\\ws\\tsconfig.json';
    const io = createMemoryReader().setFile(aliasSource, '{ "compilerOptions": ');

    expect(() =>
      createTypescriptNavigator(io, {
        workspaceRoot: 'C:\\ws',
        aliasSource,
        tsConfig: null,
      }).aliases()
    ).toThrow(`Could not parse ${aliasSource}`);
  });
});
