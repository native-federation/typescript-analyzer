import * as path from 'path';
import type { FileReader } from '../file-reader.js';

export interface MemoryReader extends FileReader {
  setFile(file: string, text: string): MemoryReader;
  setSymlink(link: string, target: string): MemoryReader;
  /** The spelling on disk of a file asked for in another case, and so of the folders it is in. */
  setDiskCase(file: string, spelling: string): MemoryReader;
  remove(file: string): void;
}

export function createMemoryReader(): MemoryReader {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const links = new Map<string, string>();
  const diskCase = new Map<string, string>();

  const toKey = (p: string) => path.resolve(p).replace(/\\/g, '/');
  // Follows every link in the path, chained ones too.
  const realKey = (key: string): string => {
    for (const [link, target] of links) {
      if (key === link || key.startsWith(link + '/'))
        return realKey(target + key.slice(link.length));
    }
    return key;
  };
  const deref = (p: string) => realKey(toKey(p));
  const onDisk = (key: string): string => {
    const parts = key.split('/');
    let [shared, spelled] = [0, parts];
    for (const [asked, spelling] of diskCase) {
      const askedParts = asked.split('/');
      const differs = parts.findIndex((part, i) => part !== askedParts[i]);
      const same = differs < 0 ? parts.length : differs;
      if (same <= shared) continue;
      shared = same;
      spelled = [...spelling.split(/[\\/]/).slice(0, same), ...parts.slice(same)];
    }
    return path.normalize(spelled.join('/'));
  };

  const reader: MemoryReader = {
    setFile(file, text) {
      const key = toKey(file);
      files.set(key, text);
      for (let dir = path.posix.dirname(key); !dirs.has(dir); dir = path.posix.dirname(dir)) {
        dirs.add(dir);
      }
      return reader;
    },
    setSymlink(link, target) {
      links.set(toKey(link), toKey(target));
      return reader;
    },
    setDiskCase(file, spelling) {
      diskCase.set(toKey(file), spelling);
      return reader;
    },
    remove: file => void files.delete(toKey(file)),

    readText(file) {
      const text = files.get(deref(file));
      if (text === undefined) throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });
      return text;
    },
    isFile: file => files.has(deref(file)),
    isDirectory: dir => dirs.has(deref(dir)),
    readDir(dir) {
      const inside = [...files.keys(), ...dirs, ...links.keys()].filter(
        key => path.posix.dirname(key) === deref(dir)
      );
      return [...new Set(inside.map(key => path.posix.basename(key)))];
    },
    realpath: deref,
    realpathNative: file => {
      const key = deref(file);
      return files.has(key) || dirs.has(key) ? onDisk(key) : file;
    },
  };
  return reader;
}
