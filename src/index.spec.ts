import { expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ typescript: false }));
vi.mock('typescript', () => {
  loaded.typescript = true;
  throw new Error('loaded typescript');
});

it('loads TypeScript when core opens it, not on import or for the options', async () => {
  const { typescriptProvider } = await import('./index.js');
  const provider = typescriptProvider({ tsConfig: 'tsconfig.json' });
  expect(loaded.typescript).toBe(false);

  await expect(provider({ workspaceRoot: '/' })).rejects.toThrow();
  expect(loaded.typescript).toBe(true);
});
