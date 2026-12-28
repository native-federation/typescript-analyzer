import type { AnalyzerOptions, ModuleAnalyzer } from '@softarc/native-federation/internal';
import { diskReader } from './file-reader.js';

/** Returns the `analyzer` for `NFAdapterOptions`; TypeScript loads when core opens it. */
export function typescriptAnalyzer(
  options: {
    /**
     * The tsconfig the build compiles with, against `workspaceRoot`; a missing file fails the build.
     * Without it, imports resolve through no `paths`.
     */
    tsConfig?: string;
  } = {}
): (core: AnalyzerOptions) => Promise<ModuleAnalyzer> {
  return async ({ workspaceRoot }) => {
    const [{ createTypescriptNavigator }, { createTypescriptAnalysis }] = await Promise.all([
      import('./navigator.js'),
      import('./analysis.js'),
    ]);
    return {
      ...createTypescriptNavigator(diskReader, { workspaceRoot, tsConfig: options.tsConfig }),
      ...createTypescriptAnalysis(diskReader),
    };
  };
}
