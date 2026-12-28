import type {
  ModuleAnalysis,
  ModuleNavigator,
  ProviderOptions,
} from '@softarc/native-federation/internal';
import { diskReader } from './file-reader.js';

/** The `provider` for `NFAdapterOptions`; TypeScript loads on the first call, not on import. */
export async function typescriptProvider(
  options: ProviderOptions
): Promise<ModuleNavigator & ModuleAnalysis> {
  const [{ createTypescriptNavigator }, { createTypescriptAnalysis }] = await Promise.all([
    import('./navigator.js'),
    import('./analysis.js'),
  ]);
  return {
    ...createTypescriptNavigator(diskReader, options),
    ...createTypescriptAnalysis(diskReader),
  };
}
