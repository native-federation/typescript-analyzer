// Opens the built package and calls every member: importing it loads neither TypeScript nor the rest.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { typescriptAnalyzer } from '@softarc/native-federation-typescript-analyzer';

const at = file => fileURLToPath(new URL(`../${file}`, import.meta.url));
const index = at('src/index.ts');

const analyzer = await typescriptAnalyzer({ tsConfig: 'tsconfig.json' })({
  workspaceRoot: at('.'),
});
const resolve = analyzer.resolver();
assert.equal(resolve('./host.js', index), at('src/host.ts'));
assert.ok(analyzer.imports(index).some(({ specifier }) => specifier === './navigator.js'));
assert.deepEqual(analyzer.aliases(at('tsconfig.json')), {});

const session = analyzer.session([index], resolve);
const names = session.exports(index, { complete: true });
assert.deepEqual([...names.keys()], ['typescriptAnalyzer']);
