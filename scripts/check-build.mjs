// Opens the built package and calls every member: importing it loads neither TypeScript nor the rest.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { typescriptAnalyzer } from '@softarc/native-federation-typescript-analyzer';

const at = file => fileURLToPath(new URL(`../${file}`, import.meta.url));
const index = at('src/index.ts');

const analyzer = await typescriptAnalyzer({ tsConfig: 'tsconfig.json' })({
  workspaceRoot: at('.'),
});
const scope = { aliases: analyzer.aliases() };
assert.equal(analyzer.resolve('./host.js', index, scope), at('src/host.ts'));
assert.ok(analyzer.imports(index, scope).some(({ file }) => file === at('src/navigator.ts')));

const session = analyzer.session([index], (specifier, fromFile) =>
  analyzer.resolve(specifier, fromFile, scope)
);
const names = session.exports(index, { complete: true });
assert.deepEqual([...names.keys()], ['typescriptAnalyzer']);
