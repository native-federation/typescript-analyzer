import type {
  ModuleAnalysis,
  ModuleNavigator,
  ProviderOptions,
} from '@softarc/native-federation/internal';
import { diskReader } from './file-reader.js';

/** Returns the `provider` for `NFAdapterOptions`; TypeScript loads when core opens it. */
export function typescriptProvider(
  options: {
    /**
     * The tsconfig the build compiles with, against `workspaceRoot`; a missing file fails the build.
     * Without it, imports resolve through no `paths`.
     */
    tsConfig?: string;
  } = {}
): (core: ProviderOptions) => Promise<ModuleNavigator & ModuleAnalysis> {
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
