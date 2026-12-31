import ts from 'typescript';
import type { ExportEntry, ModuleAnalyzer } from '@softarc/native-federation/internal';
import type { FileReader } from './file-reader.js';
import { readOrUndefined } from './host.js';

type Exported = { local: string } | { from: string; imported: string } | { type: true };
type Names = Map<string, Exported>;

const TYPE: Exported = { type: true };
// Also for a variable that may change after `export default`. No declaration can be named `default`.
const EXPRESSION: Exported = { local: 'default' };

// Of a type and a value with one name, the compiled file has the value.
function put(names: Names, name: string, exported: Exported): void {
  if (exported !== TYPE || !names.has(name)) names.set(name, exported);
}

export function createTypescriptExports(
  io: FileReader
): Pick<ModuleAnalyzer, 'exports' | 'onlyForwards'> {
  const known = new Map<string, { text: string; entries: readonly ExportEntry[] | null }>();
  return {
    exports: file => {
      const text = readOrUndefined(io, file);
      if (text === undefined || file.endsWith('.d.cts')) return null;
      let answer = known.get(file);
      if (answer?.text !== text) {
        answer = { text, entries: readExports(file, text) };
        known.set(file, answer);
      }
      return answer.entries;
    },
    onlyForwards: file => {
      const text = readOrUndefined(io, file);
      if (text === undefined) return false;
      const source = parse(file, text);
      return !!source?.statements.every(
        node => ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || isErased(node)
      );
    },
  };
}

function parse(file: string, text: string): ts.SourceFile | undefined {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  // Internal, but the only way without a program. TypeScript drops statements it could not parse.
  const { parseDiagnostics } = source as unknown as { parseDiagnostics: readonly unknown[] };
  return parseDiagnostics.length > 0 ? undefined : source;
}

function readExports(file: string, text: string): ExportEntry[] | null {
  const source = parse(file, text);
  if (!source || !ts.isExternalModule(source)) return null;

  const { statements, isDeclarationFile } = source;
  const locals: Names = new Map();
  // A declaration wins from an import with its name, which then is one of a type.
  for (const statement of statements.filter(ts.isImportDeclaration)) addImports(statement, locals);
  for (const statement of statements) {
    const erased = isErased(statement);
    for (const name of declaredNames(statement)) put(locals, name, erased ? TYPE : { local: name });
  }
  const variables = new Set(statements.filter(isLetOrVar).flatMap(declaredNames));
  const localOf = (name: string): Exported => locals.get(name) ?? { local: name };

  const names: Names = new Map();
  const stars: ExportEntry[] = [];
  // Without an export list, a declaration file exports all it declares.
  const exportsAll =
    isDeclarationFile &&
    !statements.some(node => ts.isExportDeclaration(node) || ts.isExportAssignment(node));

  for (const statement of statements) {
    if (ts.isExportAssignment(statement)) {
      if (statement.isExportEquals) return null;
      const { expression } = statement;
      const isName = ts.isIdentifier(expression) && !variables.has(expression.text);
      put(names, 'default', isName ? localOf(expression.text) : EXPRESSION);
    } else if (ts.isExportDeclaration(statement)) {
      const { exportClause: clause, isTypeOnly, moduleSpecifier } = statement;
      const from = moduleSpecifier && textOf(moduleSpecifier);
      if (!clause) {
        if (!isTypeOnly) stars.push({ star: from! });
      } else if (ts.isNamespaceExport(clause)) {
        put(names, textOf(clause.name), isTypeOnly ? TYPE : { from: from!, imported: '*' });
      } else {
        for (const e of clause.elements) {
          const imported = textOf(e.propertyName ?? e.name);
          const value = from === undefined ? localOf(imported) : { from, imported };
          put(names, textOf(e.name), isTypeOnly || e.isTypeOnly ? TYPE : value);
        }
      }
    } else if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
      const [name] = declaredNames(statement);
      put(names, 'default', name === undefined ? EXPRESSION : localOf(name));
    } else if (
      hasModifier(statement, ts.SyntaxKind.ExportKeyword) ||
      (exportsAll && !ts.isImportEqualsDeclaration(statement))
    ) {
      const dropped = !isDeclarationFile && hasModifier(statement, ts.SyntaxKind.DeclareKeyword);
      for (const name of declaredNames(statement)) put(names, name, dropped ? TYPE : localOf(name));
    }
  }
  return [...[...names].map(([name, exported]) => ({ name, ...exported })), ...stars];
}

function addImports({ importClause, moduleSpecifier }: ts.ImportDeclaration, locals: Names): void {
  if (!importClause) return;
  const from = textOf(moduleSpecifier);
  const add = ({ text }: ts.Identifier, imported: string, isTypeOnly = importClause.isTypeOnly) =>
    put(locals, text, isTypeOnly ? TYPE : { from, imported });
  const { name, namedBindings } = importClause;
  if (name) add(name, 'default');
  if (!namedBindings) return;
  if (ts.isNamespaceImport(namedBindings)) return add(namedBindings.name, '*');
  for (const e of namedBindings.elements) {
    add(e.name, textOf(e.propertyName ?? e.name), importClause.isTypeOnly || e.isTypeOnly);
  }
}

const textOf = (node: ts.Node) => (node as ts.Identifier | ts.StringLiteral).text;

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(m => m.kind === kind);

// Whether the compiled file goes without. In doubt it does not: a value called a type would be
// missing after core's rewrite, while a type called a value only keeps core from one. So a `declare`
// is a value, except in its own `export`: some compilers keep `export { a }` and `export default a`.
const isErased = (node: ts.Statement): boolean =>
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  (ts.isImportEqualsDeclaration(node) && node.isTypeOnly) ||
  (ts.isModuleDeclaration(node) && holdsNoValue(node.body));

const holdsNoValue = (body: ts.ModuleDeclaration['body']): boolean =>
  !!body &&
  (ts.isModuleBlock(body)
    ? body.statements.every(isErased)
    : ts.isModuleDeclaration(body) && holdsNoValue(body.body));

function declaredNames(node: ts.Statement): string[] {
  if (ts.isVariableStatement(node)) {
    return node.declarationList.declarations.flatMap(d => boundNames(d.name));
  }
  const isNamed =
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isImportEqualsDeclaration(node) ||
    // Not `declare module 'x'` and `declare global`.
    (ts.isModuleDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      !(node.flags & ts.NodeFlags.GlobalAugmentation));
  return isNamed && node.name ? [textOf(node.name)] : [];
}

const isLetOrVar = (node: ts.Statement): boolean =>
  ts.isVariableStatement(node) && !(node.declarationList.flags & ts.NodeFlags.Const);

const boundNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap(e => (ts.isBindingElement(e) ? boundNames(e.name) : []));
