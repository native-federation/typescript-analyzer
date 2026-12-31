import { describe, expect, it } from 'vitest';
import * as path from 'path';
import type { ExportEntry } from '@softarc/native-federation/internal';
import { createTypescriptExports } from './exports.js';
import { createMemoryReader } from './__test-helpers__/memory-reader.js';

const ROOT = path.resolve('/lib');
const f = (p: string) => path.join(ROOT, p);

const exportsOf = (text: string, file = 'a.ts') =>
  createTypescriptExports(createMemoryReader().setFile(f(file), text)).exports(f(file));

const own = (name: string, local = name): ExportEntry => ({ name, local });
const from = (name: string, specifier: string, imported = name): ExportEntry => ({
  name,
  from: specifier,
  imported,
});
const type = (name: string): ExportEntry => ({ name, type: true });

type Row = [title: string, text: string, entries: ExportEntry[]];

describe('createTypescriptExports: values of its own', () => {
  it.each<Row>([
    [
      'declarations carrying an export modifier',
      `export class A {}
       export function b() {}
       export const c = 1;
       export enum D {}
       class Hidden {}`,
      [own('A'), own('b'), own('c'), own('D')],
    ],
    [
      'every binding of a destructured export',
      `export const { a, b: renamed, d: { e }, ...rest } = obj; export const [c, , g = 1] = arr;`,
      ['a', 'renamed', 'e', 'rest', 'c', 'g'].map(name => own(name)),
    ],
    [
      'an export list, by the local name',
      `const a = 1; class B {} export { a, B as C, B as D };`,
      [own('a'), own('C', 'B'), own('D', 'B')],
    ],
    [
      'declarations of one name as one export',
      `export class C {}
       export interface C { extra: number }
       export enum E { A }
       export enum E { B = 1 }
       export function f(): void;
       export function f(a?: number) {}
       export namespace f { export const y = 1; }`,
      [own('C'), own('E'), own('f')],
    ],
    // Not X of N, nor A of K: core must not take these for one binding.
    [
      'nothing of what a namespace or an enum holds',
      `export class X {} export namespace N { export class X {} } export enum K { A }`,
      [own('X'), own('N'), own('K')],
    ],
    [
      'an `export import` alias',
      `import * as ns from './ns'; export import Alias = ns.Thing;`,
      [own('Alias')],
    ],
    ['an `import x = require()`', `import x = require('./x'); export { x };`, [own('x')]],
    [
      'a name TypeScript escapes',
      `export const __a = 1; export const ___b = 2;`,
      [own('__a'), own('___b')],
    ],
    ['a list without names', `import './x'; export {};`, []],
  ])('lists %s', (_, text, entries) => {
    expect(exportsOf(text)).toEqual(entries);
  });
});

describe('createTypescriptExports: default', () => {
  it.each<Row>([
    ['a named class', `export default class A {}`, [own('default', 'A')]],
    ['a named function', `export default function f() {}`, [own('default', 'f')]],
    ['a class without a name', `export default class {}`, [own('default')]],
    ['an expression', `export default 1 + 1;`, [own('default')]],
    ['a list', `const a = 1; export { a as default };`, [own('default', 'a')]],
    // Unlike in a list, the export does not follow the variable: it keeps the value of that moment.
    ['a variable', `let a = 1; export { a }; export default a; a = 2;`, [own('a'), own('default')]],
    ['a `var`', `var a = 1; export default a;`, [own('default')]],
    ['a constant', `const a = 1; export default a;`, [own('default', 'a')]],
    ['the name of a function', `function f() {} export default f;`, [own('default', 'f')]],
    ['the name of a class', `class A {} export default A;`, [own('default', 'A')]],
    ['the name of an enum', `enum E { a } export default E;`, [own('default', 'E')]],
    // As `export { D as default }`.
    ['a default import', `import D from './x'; export default D;`, [from('default', './x')]],
    ['a named import', `import { a } from './x'; export default a;`, [from('default', './x', 'a')]],
    [
      'a namespace import',
      `import * as ns from './x'; export default ns;`,
      [from('default', './x', '*')],
    ],
    ['a type import', `import type D from './x'; export default D;`, [type('default')]],
    ['an interface', `export default interface D {}`, [type('default')]],
    ['the name of a type', `type D = 1; export default D;`, [type('default')]],
    [
      'an interface beside a function',
      `export default interface D {} export default function () {}`,
      [own('default')],
    ],
  ])('reads %s', (_, text, entries) => {
    expect(exportsOf(text)).toEqual(entries);
  });
});

describe('createTypescriptExports: exports of another file', () => {
  it.each<Row>([
    [
      'a named re-export, by both names',
      `export { Badge, Badge as PublicBadge, default as D, x as default } from './badge';`,
      [
        from('Badge', './badge'),
        from('PublicBadge', './badge', 'Badge'),
        from('D', './badge', 'default'),
        from('default', './badge', 'x'),
      ],
    ],
    [
      'a namespace, as one name',
      `export * as utils from './utils';`,
      [from('utils', './utils', '*')],
    ],
    ['stars', `export * from './a'; export * from 'pkg';`, [{ star: './a' }, { star: 'pkg' }]],
    // Listed as a value of its own, it would be another binding than that of ./a.
    [
      'an `import` and an `export` apart',
      `export { D, a, c, ns };
       import D, { a, b as c } from './a';
       import * as ns from './ns';`,
      [
        from('D', './a', 'default'),
        from('a', './a'),
        from('c', './a', 'b'),
        from('ns', './ns', '*'),
      ],
    ],
    // Compilers let the declaration win, since the import can only be of a type.
    [
      'but a declaration over an import',
      `import { K } from './k'; const K = 1; export { K };`,
      [own('K')],
    ],
  ])('lists %s', (_, text, entries) => {
    expect(exportsOf(text)).toEqual(entries);
  });
});

// The compiled file has none of them, and a type may hide a value of a star, so core has to know.
describe('createTypescriptExports: types', () => {
  it.each<Row>([
    [
      'what is a type by its declaration',
      `export interface Props {} export type Alias = string; interface Own {} export { Own };`,
      [type('Props'), type('Alias'), type('Own')],
    ],
    [
      'what is marked `type`, whatever it names',
      `class A {}
       export type { A };
       export type { Gone } from './other';
       export { type AlsoGone, Kept } from './other';
       export type * as ns from './other';`,
      [type('A'), type('Gone'), type('AlsoGone'), from('Kept', './other'), type('ns')],
    ],
    [
      'what a type import brings in',
      `import type D from './a';
       import type * as ns from './a';
       import { type T, v } from './a';
       import type R = require('./r');
       export { D, ns, T, v, R };`,
      [type('D'), type('ns'), type('T'), from('v', './a'), type('R')],
    ],
    [
      'a value of the same name as the value',
      `import type { K } from './k'; export const K = 1; type L = 1; const L = 1; export { L };`,
      [own('K'), own('L')],
    ],
    [
      'a `declare`, which the compiler drops',
      `export declare const a: 1; export declare class B {} export declare function c(): void;`,
      [type('a'), type('B'), type('c')],
    ],
    [
      'a namespace that holds types only',
      `export namespace N { export interface I {} export namespace M { export type T = 1; } }
       export namespace O.P { type T = 1; }
       export namespace V { interface I {} const x = 1; }`,
      [type('N'), type('O'), own('V')],
    ],
  ])('lists %s', (_, text, entries) => {
    expect(exportsOf(text)).toEqual(entries);
  });

  // Some compilers keep these exports, so none may be missing.
  it.each([
    'declare const A: 1;',
    'declare function A(): void;',
    'declare class A {}',
    'declare enum A { a }',
    'declare namespace A { const a: 1; }',
    'declare const A: 1; type A = 1;',
    `import type { A } from './a'; declare const A: 1;`,
    'export declare const A: 1;',
  ])('takes a name for a value where another export names it: %s', declaration => {
    const text = `${declaration} export { A as B }; export default A;`;
    expect(exportsOf(text)).toEqual(expect.arrayContaining([own('B', 'A'), own('default', 'A')]));
    expect(exportsOf(`${declaration} export { A as default };`)).toContainEqual(
      own('default', 'A')
    );
  });

  it('takes an ambient namespace of types for a type', () => {
    const text = `declare namespace A { interface I {} } export { A }; export default A;`;
    expect(exportsOf(text)).toEqual([type('A'), type('default')]);
  });

  it('leaves `export type *` out, which the compiled file does not have', () => {
    expect(exportsOf(`export type * from './types'; export * from './values';`)).toEqual([
      { star: './values' },
    ]);
  });

  // The names belong to the other module, and the compiled file does not have them.
  it('leaves out what a file adds to another module', () => {
    const text = `declare module './t' { export const extra: 1; }
                  declare global { const g: 1; }
                  export const re = 1;`;
    expect(exportsOf(text)).toEqual([own('re')]);
  });
});

describe('createTypescriptExports: a declaration file', () => {
  it.each(['a.d.ts', 'a.d.mts'])('lists what `declare` announces as a value in %s', file => {
    const text = `export declare const a: 1;
                  export declare function f(): void;
                  export declare namespace f { const z: 1; }
                  export interface I {}
                  export declare namespace N { interface I {} }
                  declare const _default: 1;
                  export default _default;
                  export * from './b';`;
    expect(exportsOf(text, file)).toEqual([
      own('a'),
      own('f'),
      type('I'),
      type('N'),
      own('default', '_default'),
      { star: './b' },
    ]);
  });

  // As TypeScript reads it, which is why a compiler adds `export {}` to the ones it writes.
  it('lists every declaration, exported or not, unless it has an export list', () => {
    const text = `import type { T } from './t';
                  import x = require('./x');
                  export declare const a: T;
                  declare const b: 1;
                  declare global { const g: 1; }`;
    expect(exportsOf(text, 'a.d.ts')).toEqual([own('a'), own('b')]);
    expect(exportsOf(`${text} export {};`, 'a.d.ts')).toEqual([own('a')]);
  });
});

describe('createTypescriptExports: null where it cannot tell', () => {
  it.each<[title: string, file: string, text: string]>([
    ['a file it cannot parse', 'a.ts', `export class Own {} @@@ !!! export class Hidden {}`],
    ['CommonJS', 'a.cjs', `exports.x = 'v';`],
    ['CommonJS in a .js file', 'a.js', `module.exports.helper = function () {};`],
    ['the types of a CommonJS file', 'a.d.cts', `export declare const x: string;`],
    ['`export =`', 'a.ts', `const eq = { x: 1 }; export type T = 1; export = eq;`],
    ['`export =` in a declaration file', 'a.d.ts', `declare const eq: { x: 1 }; export = eq;`],
    ['JSON', 'a.json', `{ "x": "v" }`],
    ['a script', 'a.ts', `const a = 1;`],
    ['ambient modules', 'a.d.ts', `declare module 'foo' { export const c: number; }`],
  ])('gives null for %s', (_, file, text) => {
    expect(exportsOf(text, file)).toBeNull();
  });

  // Generated code nests one level per item, deeper than the call stack.
  it('reads a file with a long chain of calls', () => {
    expect(exportsOf(`export const d = z${'.a()'.repeat(20_000)};`)).toEqual([own('d')]);
  });

  it('gives null for a missing file', () => {
    expect(createTypescriptExports(createMemoryReader()).exports(f('missing.ts'))).toBeNull();
  });
});

describe('createTypescriptExports: a file that changes', () => {
  it('answers again for a new text, and with what it has for the same one', () => {
    const io = createMemoryReader().setFile(f('a.ts'), `export class Own {} @@@`);
    const { exports } = createTypescriptExports(io);
    expect(exports(f('a.ts'))).toBeNull();

    io.setFile(f('a.ts'), `export class Own {}`);
    const fixed = exports(f('a.ts'));
    expect(fixed).toEqual([own('Own')]);
    expect(exports(f('a.ts'))).toBe(fixed);

    io.remove(f('a.ts'));
    expect(exports(f('a.ts'))).toBeNull();
  });

  it('throws while a file cannot be read, naming it, and answers once it can', () => {
    const io = createMemoryReader().setFile(f('a.ts'), `export class A {}`);
    const { readText } = io;
    const { exports } = createTypescriptExports(io);
    io.readText = () => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    };
    expect(() => exports(f('a.ts'))).toThrow(`Could not read ${f('a.ts')}: EACCES`);

    io.readText = readText;
    expect(exports(f('a.ts'))).toEqual([own('A')]);
  });
});

describe('createTypescriptExports: a file that only forwards', () => {
  it.each<[title: string, text: string, answer: boolean]>([
    ['re-exports', `export { a } from './a'; export * from './b'; export * as c from './c';`, true],
    ['an import and an export apart', `import { a } from './a'; export { a };`, true],
    ['imports for what they run', `import './register'; import 'polyfill';`, true],
    ['types beside them', `export * from './b'; export interface I {} export type T = 1;`, true],
    ['a declaration', `export * from './b'; const a = 1;`, false],
    ['a statement', `export * from './b'; register();`, false],
    ['a default expression', `import a from './a'; export default a;`, false],
    ['a syntax error', `export * from './b'; @import './c';`, false],
    ['a namespace with a value', `export * from './b'; namespace N { export const a = 1 }`, false],
  ])('tells for %s', (_, text, answer) => {
    const io = createMemoryReader().setFile(f('a.ts'), text);
    expect(createTypescriptExports(io).onlyForwards(f('a.ts'))).toBe(answer);
  });

  it('does not for a missing file', () => {
    expect(createTypescriptExports(createMemoryReader()).onlyForwards(f('a.ts'))).toBe(false);
  });
});
