import * as path from 'path';
import ts from 'typescript';
import type { FileReader } from './file-reader.js';

// The permissive superset of what a lib can spell: no extension, a folder, `./x.js` for `x.ts`.
export const BASE_OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};

/** Undefined for a missing file; any other read error is thrown, naming the file. */
export function readOrUndefined(io: FileReader, file: string): string | undefined {
  try {
    return io.readText(file);
  } catch (e) {
    const { code, message } = e as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw new Error(`Could not read ${file}: ${message}`, { cause: e });
  }
}

export const resolutionHost = (io: FileReader): ts.ModuleResolutionHost => ({
  getCurrentDirectory: () => '/',
  fileExists: file => io.isFile(file),
  readFile: file => readOrUndefined(io, file),
  directoryExists: dir => io.isDirectory(dir),
  getDirectories: dir => io.readDir(dir).filter(e => io.isDirectory(path.join(dir, e))),
  realpath: file => io.realpath(file),
  useCaseSensitiveFileNames: () => ts.sys?.useCaseSensitiveFileNames ?? true,
});
