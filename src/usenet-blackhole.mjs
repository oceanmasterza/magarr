import {mkdir, writeFile, readdir, lstat, stat} from 'node:fs/promises';
import path from 'node:path';

export function blackholeFolders({nzbFolder, watchFolder} = {}) {
  if (typeof nzbFolder !== 'string' || typeof watchFolder !== 'string' || !path.isAbsolute(nzbFolder) || !path.isAbsolute(watchFolder)) throw Object.assign(Error('invalid_client_folder'), {code: 'invalid_client_folder'});
  const nzb = path.resolve(nzbFolder), watch = path.resolve(watchFolder);
  const nested = (parent, child) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)); };
  if (nested(nzb, watch) || nested(watch, nzb)) throw Object.assign(Error('invalid_client_folder'), {code: 'invalid_client_folder'});
  return {nzbFolder: nzb, watchFolder: watch};
}

function safeName(name) {
  return typeof name === 'string' && name.startsWith('Magarr-') && name.length <= 180 && name === path.basename(name) && !/[\\/:\0<>"|?*]/.test(name);
}

// A folder's own time does not move while a file inside it grows, so look at the files.
// Null means the folder holds no file yet. The walk is bounded like the import scan.
async function newestChange(full) {
  const top = await stat(full);
  if (!top.isDirectory()) return top.mtimeMs;
  let newest = top.mtimeMs, files = 0, seen = 0;
  const walk = async (dir, depth) => {
    for (const entry of await readdir(dir, {withFileTypes: true})) {
      if (++seen > 1000 || depth > 6 || entry.isSymbolicLink()) return;
      const child = path.join(dir, entry.name);
      newest = Math.max(newest, (await stat(child)).mtimeMs);
      if (entry.isDirectory()) await walk(child, depth + 1); else files++;
    }
  };
  await walk(full, 0);
  return files ? newest : null;
}

export class UsenetBlackholeClient {
  constructor(config, clock = Date.now) {
    this.folders = blackholeFolders(config);
    this.clock = clock;
    this.graceMs = 30_000;
    // The downloader takes the NZB out of the folder, so a running job is in neither list.
    this.queueIsOpaque = true;
  }
  // Folder completed downloads must stay inside.
  completedRoot() { return this.folders.watchFolder; }
  async request(mode) {
    if (mode !== 'folders') throw Error('Blackhole operation not permitted');
    for (const dir of Object.values(this.folders)) {
      const info = await lstat(dir);
      if (info.isSymbolicLink() || !info.isDirectory()) throw Error('Blackhole folder is not a real directory');
    }
    return {ok: true};
  }
  async ensurePilotCategory() { await this.request('folders'); }
  async submit(bytes, name) {
    if (!safeName(name)) throw Error('Invalid NZB name');
    const payload = Buffer.from(bytes);
    if (!/<nzb\b/i.test(payload.toString('utf8'))) throw Error('Invalid NZB payload');
    await mkdir(this.folders.nzbFolder, {recursive: true});
    await writeFile(path.join(this.folders.nzbFolder, name + '.nzb'), payload, {flag: 'wx'});
    return {nzo_ids: [name]};
  }
  async queue() {
    const slots = [];
    let entries;
    try { entries = await readdir(this.folders.nzbFolder, {withFileTypes: true}); } catch { return {slots}; }
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.nzb')) continue;
      const id = entry.name.slice(0, -4);
      if (!safeName(id)) continue;
      slots.push({nzo_id: id, filename: id, status: 'Downloading'});
    }
    return {slots};
  }
  async history() {
    const slots = [];
    let entries;
    try { entries = await readdir(this.folders.watchFolder, {withFileTypes: true}); } catch { return {slots}; }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
      const stem = entry.name.replace(/\.(pdf|epub|cbz|cbr)$/i, '');
      const id = safeName(stem) ? stem : '';
      if (!id) continue;
      const full = path.join(this.folders.watchFolder, entry.name);
      let changed;
      try { changed = await newestChange(full); } catch { continue; }
      if (changed === null || this.clock() - changed < this.graceMs) continue;
      slots.push({nzo_id: id, name: id, status: 'Completed', storage: full, fail_message: ''});
    }
    return {slots};
  }
}
