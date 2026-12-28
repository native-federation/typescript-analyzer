import { expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ typescript: false }));
vi.mock('typescript', () => {
  loaded.typescript = true;
  throw new Error('loaded typescript');
});

it('loads TypeScript on the first call, not on import', async () => {
  const { typescriptProvider } = await import('./index.js');
  expect(loaded.typescript).toBe(false);

  await expect(typescriptProvider({ workspaceRoot: '/', tsConfig: null })).rejects.toThrow();
  expect(loaded.typescript).toBe(true);
});
