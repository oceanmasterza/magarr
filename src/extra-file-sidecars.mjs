import path from 'node:path';

const EXTENSION = /^[a-z0-9]{1,8}$/;
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'epub', 'cbz', 'cbr', 'cbt', 'zip', 'rar', '7z']);
const REPARSE_POINT = 0x400;

export function validateExtraFilePolicy(input) {
  if (input == null) return {enabled: false, extensions: []};
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('Extra-file policy must be an object');
  const enabled = input.enabled === undefined ? false : input.enabled;
  if (typeof enabled !== 'boolean') throw Error('Extra-file enabled must be true or false');
  const extensions = input.extensions === undefined ? [] : input.extensions;
  if (!Array.isArray(extensions)) throw Error('Extra-file extensions must be a list');
  if (extensions.length > 20) throw Error('At most 20 extra-file extensions are allowed');
  const seen = new Set();
  for (const extension of extensions) {
    if (typeof extension !== 'string' || /[\\/]/.test(extension) || extension.includes('.') || !EXTENSION.test(extension)) {
      throw Error('Extra-file extensions must be 1 to 8 lowercase letters or digits with no dot or path separator');
    }
    if (DOCUMENT_EXTENSIONS.has(extension)) throw Error('Document types cannot be copied as extra-file sidecars: ' + extension);
    if (seen.has(extension)) throw Error('Duplicate extra-file extension: ' + extension);
    seen.add(extension);
  }
  return {enabled, extensions: [...extensions]};
}

function basename(filePath) {
  const index = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return index < 0 ? filePath : filePath.slice(index + 1);
}

function sibling(filePath, name) {
  const index = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return index < 0 ? name : filePath.slice(0, index + 1) + name;
}

function samePath(left, right) {
  const normalize = value => value.replaceAll('\\', '/').replace(/\/+$/, '');
  const a = normalize(left), b = normalize(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function matchesSidecar(name, sourceBasename, extension) {
  if (typeof name !== 'string' || name.includes('/') || name.includes('\\') || name === '.' || name === '..') return false;
  const prefix = sourceBasename + '.';
  if (!name.startsWith(prefix)) return false;
  return name.slice(prefix.length).toLowerCase() === extension;
}

export function planExtraFiles({sourcePath, destinationPath, directoryEntries, policy} = {}) {
  const approved = validateExtraFilePolicy(policy ?? {enabled: false, extensions: []});
  if (!approved.enabled || !approved.extensions.length) return {copies: []};
  if (typeof sourcePath !== 'string' || !sourcePath || typeof destinationPath !== 'string' || !destinationPath) throw Error('Extra-file source and destination must be paths');
  if (!Array.isArray(directoryEntries)) throw Error('Extra-file directory entries must be a list');
  const sourceBasename = basename(sourcePath);
  if (!sourceBasename || sourceBasename === '.' || sourceBasename === '..') return {copies: []};
  const copies = [];
  for (const extension of approved.extensions) {
    const match = directoryEntries.find(entry => matchesSidecar(entry?.name, sourceBasename, extension));
    if (!match) continue;
    const source = sibling(sourcePath, match.name);
    const destination = destinationPath + '.' + extension;
    if (samePath(source, sourcePath) || samePath(destination, destinationPath) || samePath(source, destination)) continue;
    copies.push({source, destination, extension});
  }
  return {copies};
}

function isUnsafeLink(info) {
  if (!info || typeof info !== 'object') return false;
  if (typeof info.isSymbolicLink === 'function' && info.isSymbolicLink()) return true;
  if (info.isReparsePoint === true) return true;
  if (typeof info.reparseTag === 'number' && info.reparseTag !== 0) return true;
  const attributes = [info.attributes, info.fileAttributes].find(Number.isInteger);
  return typeof attributes === 'number' && (attributes & REPARSE_POINT) !== 0;
}

function outcome(extension, status, sha256) {
  return {extension, status, sha256};
}

export async function copyPlannedExtraFiles({copies, readFile, writeFileAtomic, stat, lstat, hash} = {}) {
  if (!Array.isArray(copies)) throw Error('Extra-file copies must be a list');
  if (!copies.length) return [];
  if ([readFile, writeFileAtomic, stat, lstat, hash].some(fn => typeof fn !== 'function')) throw Error('Extra-file copy requires injected IO');
  const results = [];
  for (const copy of copies) {
    let sha256 = null;
    try {
      if (!copy || typeof copy.source !== 'string' || typeof copy.destination !== 'string' || typeof copy.extension !== 'string') throw Error('Invalid extra-file copy');
      const sourceInfo = await lstat(copy.source);
      const parentInfo = await lstat(path.dirname(copy.destination));
      if (isUnsafeLink(sourceInfo) || isUnsafeLink(parentInfo)) {
        results.push(outcome(copy.extension, 'link', null));
        continue;
      }
      if (typeof sourceInfo.isFile === 'function' && !sourceInfo.isFile()) throw Error('Extra-file source is not a file');
      if (typeof parentInfo.isDirectory === 'function' && !parentInfo.isDirectory()) throw Error('Extra-file destination parent is not a directory');
      const sourceStat = await stat(copy.source);
      if (isUnsafeLink(sourceStat)) {
        results.push(outcome(copy.extension, 'link', null));
        continue;
      }
      if (typeof sourceStat.isFile === 'function' && !sourceStat.isFile()) throw Error('Extra-file source is not a file');
      const bytes = await readFile(copy.source);
      sha256 = await hash(bytes);
      let destinationInfo = null;
      try {
        destinationInfo = await lstat(copy.destination);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      if (isUnsafeLink(destinationInfo)) {
        results.push(outcome(copy.extension, 'link', sha256));
        continue;
      }
      if (destinationInfo) {
        if (typeof destinationInfo.isFile === 'function' && !destinationInfo.isFile()) throw Error('Extra-file destination is not a file');
        const existingHash = await hash(await readFile(copy.destination));
        results.push(outcome(copy.extension, existingHash === sha256 ? 'already-present' : 'collision', sha256));
        continue;
      }
      await writeFileAtomic(copy.destination, bytes);
      results.push(outcome(copy.extension, 'copied', sha256));
    } catch {
      results.push(outcome(copy?.extension, 'error', sha256));
    }
  }
  return results;
}
