import type {
  ModuleAnalysis,
  ModuleNavigator,
  ProviderOptions,
} from '@softarc/native-federation/internal';
import { diskReader } from './file-reader.js';

/** The `navigator` for `NFAdapterOptions`; TypeScript loads on the first call, not on import. */
export async function typescriptNavigator(options: ProviderOptions): Promise<ModuleNavigator> {
  const { createTypescriptNavigator } = await import('./navigator.js');
  return createTypescriptNavigator(diskReader, options);
}

/** The `analysis` for `NFAdapterOptions`; TypeScript loads on the first call, not on import. */
export async function typescriptAnalysis(): Promise<ModuleAnalysis> {
  const { createTypescriptAnalysis } = await import('./analysis.js');
  return createTypescriptAnalysis(diskReader);
}
