import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    silent: 'passed-only',
    // Imports CommonJS packages the way Node does, so a named import Node cannot find fails here too.
    deps: { interopDefault: false },
  },
});
