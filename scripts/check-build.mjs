// Opens the built package and calls every member: importing it loads neither TypeScript nor the rest.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { typescriptProvider } from '@softarc/native-federation-typescript';

const at = file => fileURLToPath(new URL(`../${file}`, import.meta.url));
const tsConfig = at('tsconfig.json');
const index = at('src/index.ts');

const provider = await typescriptProvider({ workspaceRoot: at('.'), tsConfig });
const scope = { aliases: provider.aliases(tsConfig) };
assert.equal(provider.resolve('./host.js', index, scope), at('src/host.ts'));
assert.ok(provider.imports(index, scope).some(({ file }) => file === at('src/navigator.ts')));

const session = provider.session([index], (specifier, fromFile) =>
  provider.resolve(specifier, fromFile, scope)
);
const names = session.exports(index, { complete: true });
assert.deepEqual([...names.keys()], ['typescriptProvider']);
