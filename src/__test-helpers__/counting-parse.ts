import { type ParseFile, parseFresh } from '../host.js';

// A parse for createTypescriptAnalysis that counts, per file, the parses the provider could not
// serve from its last program.
export function countingParse(): {
  parse: ParseFile;
  parsed: (file: string) => number;
  total: () => number;
} {
  const counts = new Map<string, number>();
  return {
    parse: (file, text) => {
      counts.set(file, (counts.get(file) ?? 0) + 1);
      return parseFresh(file, text);
    },
    parsed: file => counts.get(file) ?? 0,
    total: () => [...counts.values()].reduce((a, b) => a + b, 0),
  };
}
