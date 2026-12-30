import * as path from 'path';
import ts from 'typescript';
import type { AliasMap } from '@softarc/native-federation/internal';
import type { FileReader } from './file-reader.js';
import { inDiskCase, readOrUndefined } from './host.js';

// 1xxx is a syntax error, 5012 and 5083 "Cannot read file" (relative `extends`), 6053 "File not found"
// (package `extends`). The file itself is parsed before, so each is about one it extends.
const breaksExtends = ({ code }: ts.Diagnostic) => code < 2000 || [5012, 5083, 6053].includes(code);

export function resolveTsConfig(io: FileReader, workspaceRoot: string, tsConfig: string): string {
  const file = path.resolve(workspaceRoot, tsConfig);
  if (!io.isFile(file)) {
    const relative = path.isAbsolute(tsConfig)
      ? ''
      : ' A relative tsConfig is read against the workspace root.';
    throw new Error(
      `The tsconfig '${tsConfig}' resolves to ${file}, which does not exist.${relative}`
    );
  }
  // Every alias descends from this path, and core compares paths by case.
  return inDiskCase(io, file);
}

export function readCompilerOptions(io: FileReader, tsConfigPath: string): ts.CompilerOptions {
  // TypeScript cannot report a parse error for a path with backslashes.
  const { config, error } = ts.readConfigFile(tsConfigPath.replace(/\\/g, '/'), () =>
    readOrUndefined(io, tsConfigPath)
  );
  if (error) {
    throw new Error(
      `Could not parse ${tsConfigPath}: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`
    );
  }

  const host: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    // Only `options` is read, so TypeScript need not walk `include`.
    readDirectory: () => [],
    fileExists: file => io.isFile(file),
    readFile: file => readOrUndefined(io, file),
  };
  const { options, errors } = ts.parseJsonConfigFileContent(
    config,
    host,
    path.dirname(tsConfigPath),
    undefined,
    tsConfigPath
  );

  // Other diagnostics are the compile's; a broken `extends` silently drops the inherited options.
  const extendsErrors = errors.filter(breaksExtends);
  if (extendsErrors.length) {
    const messages = extendsErrors.map(
      e =>
        (e.file ? `${path.normalize(e.file.fileName)}: ` : '') +
        ts.flattenDiagnosticMessageText(e.messageText, '\n')
    );
    throw new Error(
      `Could not resolve the extends chain of ${tsConfigPath}: ${messages.join('; ')}`
    );
  }
  return options;
}

// Core compares a target by case with the files a resolver answers. What does not exist stays as it is.
function targetOnDisk(io: FileReader, target: string): string {
  const star = target.indexOf('*');
  if (star >= 0) {
    const folder = path.dirname(`${target.slice(0, star)}_`);
    return path.join(inDiskCase(io, folder), target.slice(folder.length));
  }
  if (io.isFile(target)) return inDiskCase(io, target);
  // A target may leave the extension out, and such a file wins from a folder of that name.
  const extension = ['.ts', '.tsx', '.d.ts', '.js', '.jsx'].find(ext => io.isFile(target + ext));
  return extension
    ? inDiskCase(io, target + extension).slice(0, -extension.length)
    : inDiskCase(io, target);
}

export function readAliases(io: FileReader, tsConfigPath: string): AliasMap {
  const options = readCompilerOptions(io, tsConfigPath);
  const aliases: Record<string, string[]> = {};
  if (!options.paths) return aliases;

  const base = path.normalize(pathsBase(options, tsConfigPath));
  for (const [key, targets] of Object.entries(options.paths)) {
    // An empty target would name the whole base folder; a non-string one the compile reports.
    aliases[key] = targets
      .filter((t: unknown) => typeof t === 'string' && t)
      .map(t => targetOnDisk(io, path.resolve(base, t)));
  }
  return aliases;
}

function pathsBase(options: ts.CompilerOptions, tsConfigPath: string): string {
  if (options.baseUrl) return options.baseUrl;

  // Internal: the directory of the tsconfig that defines `paths`, set by every TypeScript in the
  // dependency range. Guessed wrong, every mapping would point at a missing file without a word.
  const pathsBasePath = options['pathsBasePath'];
  if (typeof pathsBasePath !== 'string') {
    throw new Error(
      `TypeScript ${ts.version} no longer reports where the "paths" of ${tsConfigPath} are ` +
        'defined; set "baseUrl" next to them to work around it.'
    );
  }
  return pathsBasePath;
}
