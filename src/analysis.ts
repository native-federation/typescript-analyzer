import ts from 'typescript';
import type {
  AnalysisSession,
  BindingId,
  ModuleAnalyzer,
  Resolve,
} from '@softarc/native-federation/internal';
import type { FileReader } from './file-reader.js';
import { BASE_OPTIONS, compilerHost, type ParseFile, parseFresh } from './host.js';

type Surface = Map<string, BindingId>;

// The flag sits on the specifier or the clause one or two levels up, and erases the whole chain.
const isTypeOnlyAlias = (s: ts.Symbol): boolean =>
  !!s.declarations?.some(d =>
    [d, d.parent, d.parent?.parent].some(
      n => (n as { isTypeOnly?: boolean } | undefined)?.isTypeOnly
    )
  );

// All unresolved imports share one unknown symbol, so the importing alias stands in as the binding.
const resolvesNowhere = (checker: ts.TypeChecker, alias: ts.Symbol): boolean =>
  checker.isUnknownSymbol(
    checker.getImmediateAliasedSymbol(alias) ?? checker.getAliasedSymbol(alias)
  );

// `bindingOf` ends on an alias only where the import resolves nowhere.
const isUnresolved = (binding: ts.Symbol | null): boolean =>
  !!binding && (binding.flags & ts.SymbolFlags.Alias) !== 0;

function bindingOf(checker: ts.TypeChecker, s: ts.Symbol): ts.Symbol | null {
  const seen = new Set<ts.Symbol>();
  let current = s;
  while (current.flags & ts.SymbolFlags.Alias && !seen.has(current)) {
    if (isTypeOnlyAlias(current)) return null;
    seen.add(current);
    if (resolvesNowhere(checker, current)) return current;
    const next = checker.getImmediateAliasedSymbol(current);
    if (!next) return checker.getAliasedSymbol(current);
    current = next;
  }
  return current;
}

// An unresolved import cannot tell a type from a value, so it counts as a value.
const isValue = (checker: ts.TypeChecker, binding: ts.Symbol | null): binding is ts.Symbol =>
  !!binding &&
  ((binding.flags & ts.SymbolFlags.Value) !== 0 ||
    (isUnresolved(binding) && resolvesNowhere(checker, binding)));

// Readable, not unique: a class static and a top-level binding can share a file and name.
function readableId(binding: ts.Symbol): string {
  const declaration = binding.valueDeclaration ?? binding.declarations?.[0];
  if (!declaration) return `?#${binding.name}`;
  const names = [ts.isSourceFile(declaration) ? '*' : binding.name];
  for (let n = declaration.parent; n; n = n.parent) {
    if (ts.isModuleDeclaration(n) || ts.isEnumDeclaration(n)) names.unshift(n.name.text);
  }
  return `${declaration.getSourceFile().fileName}#${names.join('.')}`;
}

function bindingIds(): (binding: ts.Symbol) => BindingId {
  const ids = new Map<ts.Symbol, BindingId>();
  const issued = new Set<BindingId>();
  return binding => {
    let id = ids.get(binding);
    if (id !== undefined) return id;
    const base = readableId(binding);
    id = base;
    for (let n = 1; issued.has(id); n++) id = `${base}~${n}`;
    issued.add(id);
    ids.set(binding, id);
    return id;
  };
}

interface ModuleExports {
  // Name to binding, null for a type.
  own: Map<string, ts.Symbol | null>;
  // The modules it has an `export *` of.
  stars: ts.Symbol[];
  // It has an `export *` whose names cannot be listed.
  unlisted: boolean;
}

// CommonJS, `export =` and JSON: TypeScript lists names for an `export *` of one, while the built
// file has them only at run time, if at all.
function listsNoNames(module: ts.Symbol): boolean {
  const file = module.declarations?.find(ts.isSourceFile);
  return (
    !!module.exports?.has(ts.InternalSymbolName.ExportEquals) ||
    (!!file && (!ts.isExternalModule(file) || file.fileName.endsWith(ts.Extension.Dcts)))
  );
}

// TypeScript's own names start with two underscores, and it escapes a third onto those of a file.
const isInternal = (key: ts.__String) => /^__[^_]/.test(key as string);

function readExports(checker: ts.TypeChecker, module: ts.Symbol): ModuleExports {
  const table = module.exports ?? new Map<ts.__String, ts.Symbol>();
  const exported = table.has(ts.InternalSymbolName.ExportEquals)
    ? checker.getExportsOfModule(module)
    : [...table].flatMap(([key, symbol]) => (isInternal(key) ? [] : [symbol]));
  const own = new Map(
    exported.map(symbol => {
      const binding = bindingOf(checker, symbol);
      return [symbol.name, isValue(checker, binding) ? binding : null];
    })
  );

  const declarations = table.get(ts.InternalSymbolName.ExportStar)?.declarations ?? [];
  const targets = declarations
    .filter(ts.isExportDeclaration)
    .map(star => star.moduleSpecifier && checker.getSymbolAtLocation(star.moduleSpecifier));
  const stars = targets.filter(target => target !== undefined).filter(t => !listsNoNames(t));
  return { own, stars, unlisted: stars.length < targets.length };
}

// As ES resolves an export: a value a file exports itself ends the search through its stars. A type
// does not, since the compiled file has none.
function candidatesFor(
  name: string,
  root: ts.Symbol,
  reached: ReadonlyMap<ts.Symbol, ModuleExports>
): Set<ts.Symbol | null> {
  const found = new Set<ts.Symbol | null>();
  const pending = new Set([root]);
  for (const module of pending) {
    const { own, stars } = reached.get(module)!;
    const binding = own.get(name);
    if (binding !== undefined) found.add(binding);
    if (!binding) for (const star of stars) pending.add(star);
  }
  return found;
}

function surfaceOf(
  program: ts.Program,
  idOf: (binding: ts.Symbol) => BindingId,
  file: string,
  requireComplete: boolean
): Surface | null {
  const source = program.getSourceFile(file);
  if (!source) return null;

  // A file TypeScript could not parse in full would under-report its exports.
  if (program.getSyntacticDiagnostics(source).length > 0) return null;

  const checker = program.getTypeChecker();
  const root = checker.getSymbolAtLocation(source);
  if (!root) return null;

  const reached = new Map<ts.Symbol, ModuleExports>();
  const pending = [root];
  for (const module of pending) {
    if (reached.has(module)) continue;
    const read = readExports(checker, module);
    // No star carries a default.
    if (module !== root) read.own.delete(ts.InternalSymbolName.Default);
    reached.set(module, read);
    pending.push(...read.stars);
  }
  if (requireComplete && [...reached.values()].some(module => module.unlisted)) return null;

  const everywhere = new Map<string, Set<ts.Symbol | null>>();
  for (const { own } of reached.values()) {
    for (const [name, binding] of own) {
      everywhere.set(name, (everywhere.get(name) ?? new Set()).add(binding));
    }
  }

  const surface: Surface = new Map();
  for (const [name, bindings] of everywhere) {
    // The search is only for a name with several: once per name, it is slow in a wide barrel.
    const candidates = bindings.size > 1 ? candidatesFor(name, root, reached) : bindings;
    const values = [...candidates].filter(binding => binding !== null);
    // Exported as neither.
    if (values.filter(binding => !isUnresolved(binding)).length > 1) continue;
    // TypeScript lets a type hide the value of a star, and two unresolved imports may be one binding:
    // the compiled file may export this name.
    if (values.length > 0 && candidates.size > 1) {
      if (requireComplete) return null;
      continue;
    }
    if (values[0]) surface.set(name, idOf(values[0]));
  }
  return surface;
}

const EXTENSIONS = [
  ts.Extension.Dts,
  ts.Extension.Dmts,
  ts.Extension.Dcts,
  ts.Extension.Ts,
  ts.Extension.Tsx,
  ts.Extension.Mts,
  ts.Extension.Cts,
  ts.Extension.Js,
  ts.Extension.Jsx,
  ts.Extension.Mjs,
  ts.Extension.Cjs,
  ts.Extension.Json,
];

const extensionOf = (file: string): ts.Extension =>
  EXTENSIONS.find(ext => file.endsWith(ext)) ?? ts.Extension.Ts;

// TS 5.0-5.2 keep a file's module resolutions on it and reuse them for a file declaring an
// ambient module. A program fills the internal `ambientModuleNames` in.
const isReusable = (source: ts.SourceFile): boolean =>
  (source as { ambientModuleNames?: readonly string[] }).ambientModuleNames?.length === 0;

interface ParsedFiles {
  last: ReadonlyMap<string, ts.SourceFile>;
}

// Resolves only through `resolve`, so navigation and analysis cannot disagree.
function createTypescriptSession(
  io: FileReader,
  roots: readonly string[],
  resolve: Resolve,
  parsed: ParsedFiles,
  parse: ParseFile
): AnalysisSession {
  // Options are fixed and every file resolves through `resolve`, so path plus text is enough.
  const reuse: ParseFile = (file, text) => {
    const old = parsed.last.get(file);
    return old?.text === text ? old : parse(file, text);
  };
  const host: ts.CompilerHost = {
    ...compilerHost(io, reuse),
    resolveModuleNameLiterals: (literals, containingFile) =>
      literals.map(literal => {
        const file = resolve(literal.text, containingFile);
        return {
          resolvedModule: file
            ? { resolvedFileName: file, extension: extensionOf(file) }
            : undefined,
        };
      }),
  };
  let program: ts.Program | undefined;
  const surfaces = new Map<string, Surface | null>();
  const idOf = bindingIds();

  const buildProgram = (): ts.Program => {
    const built = ts.createProgram(roots, BASE_OPTIONS, host);
    parsed.last = new Map(
      built
        .getSourceFiles()
        .filter(isReusable)
        .map(source => [source.fileName, source])
    );
    return built;
  };
  const currentProgram = (): ts.Program => (program ??= buildProgram());

  return {
    exports(file, { complete }) {
      const key = (complete ? 'C' : 'P') + file;
      const memo = surfaces.get(key);
      if (memo !== undefined) return memo;

      const value = surfaceOf(currentProgram(), idOf, file, complete);
      surfaces.set(key, value);
      return value;
    },
  };
}

export function createTypescriptAnalysis(
  io: FileReader,
  parse: ParseFile = parseFresh
): Pick<ModuleAnalyzer, 'session'> {
  const parsed: ParsedFiles = { last: new Map() };
  return {
    session: (roots, resolve) => createTypescriptSession(io, roots, resolve, parsed, parse),
  };
}
