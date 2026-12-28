// Takes the place of `stand-in-analyzer.ts` in core when CI runs core's specs on this analyzer.
import type { NFAdapterOptions } from '@softarc/native-federation';
import type { ModuleAnalyzer } from '@softarc/native-federation/internal';
import { createTypescriptAnalysis } from '../analysis.js';
import type { FileReader } from '../file-reader.js';
import { createTypescriptNavigator } from '../navigator.js';

export const standInOptions = (
  io: FileReader,
  tsConfig?: string
): Required<Pick<NFAdapterOptions, 'analyzer'>> => ({
  analyzer: async options => ({
    ...createTypescriptNavigator(io, { ...options, tsConfig }),
    ...createTypescriptAnalysis(io),
  }),
});

export const standInAnalyzer = (io: FileReader, tsConfig?: string): ModuleAnalyzer => ({
  ...createTypescriptNavigator(io, { workspaceRoot: '/', tsConfig }),
  ...createTypescriptAnalysis(io),
});
