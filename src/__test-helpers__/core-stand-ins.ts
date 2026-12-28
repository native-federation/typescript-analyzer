// Takes the place of `stand-in-providers.ts` in core when CI runs core's specs on this provider.
import type { NFAdapterOptions } from '@softarc/native-federation';
import type { ModuleAnalysis, ModuleNavigator } from '@softarc/native-federation/internal';
import { createTypescriptAnalysis } from '../analysis.js';
import type { FileReader } from '../file-reader.js';
import { createTypescriptNavigator } from '../navigator.js';

export const standInOptions = (
  io: FileReader,
  tsConfig?: string
): Required<Pick<NFAdapterOptions, 'provider'>> => ({
  provider: async options => ({
    ...createTypescriptNavigator(io, { ...options, tsConfig }),
    ...createTypescriptAnalysis(io),
  }),
});

export const standInProvider = (
  io: FileReader,
  tsConfig?: string
): ModuleNavigator & ModuleAnalysis => ({
  ...createTypescriptNavigator(io, { workspaceRoot: '/', tsConfig }),
  ...createTypescriptAnalysis(io),
});
