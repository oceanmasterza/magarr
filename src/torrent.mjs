import { createHash } from 'node:crypto';

export function inspectTorrent(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 4 * 1024 * 1024) throw new Error('Torrent metadata exceeds safe limit');
  let pos = 0, infoSlice;
  function parse(depth = 0) {
    if (depth > 64 || pos >= bytes.length) throw new Error('Malformed torrent');
    const start = pos, c = String.fromCharCode(bytes[pos]);
    if (c === 'i') {
      const end = bytes.indexOf(101, ++pos); if (end < 0) throw new Error('Malformed integer');
      const raw = bytes.subarray(pos, end).toString(); if (!/^-?(0|[1-9]\d*)$/.test(raw)) throw new Error('Malformed integer');
      pos = end + 1; const n = Number(raw); if (!Number.isSafeInteger(n)) throw new Error('Oversize integer'); return n;
    }
    if (c === 'l' || c === 'd') {
      pos++; const value = c === 'l' ? [] : Object.create(null);
      while (bytes[pos] !== 101) {
        if (pos >= bytes.length) throw new Error('Unclosed torrent container');
        if (c === 'l') value.push(parse(depth + 1));
        else {
          const keyBytes = parse(depth + 1); if (!Buffer.isBuffer(keyBytes)) throw new Error('Invalid dictionary key');
          const key = keyBytes.toString('utf8'); if (Object.hasOwn(value, key)) throw new Error('Duplicate torrent key');
          const valueStart = pos; value[key] = parse(depth + 1);
          if (depth === 0 && key === 'info') infoSlice = bytes.subarray(valueStart, pos);
        }
      }
      pos++; return value;
    }
    const colon = bytes.indexOf(58, pos); if (colon < 0 || colon - pos > 10) throw new Error('Malformed byte string');
    const rawLength = bytes.subarray(start, colon).toString(); if (!/^(0|[1-9]\d*)$/.test(rawLength)) throw new Error('Malformed byte length');
    const length = Number(rawLength); pos = colon + 1;
    if (pos + length > bytes.length) throw new Error('Truncated torrent');
    const value = bytes.subarray(pos, pos + length); pos += length; return value;
  }
  const torrent = parse();
  if (pos !== bytes.length || !infoSlice || !torrent.info) throw new Error('Missing torrent info');
  const info = torrent.info;
  if (info['meta version'] === 2 && !info.pieces) throw new Error('Pure v2 torrents need a dedicated adapter');
  const decodePath = value => {
    if (!Buffer.isBuffer(value)) throw new Error('Invalid torrent name');
    const s = value.toString('utf8');
    if (!s || s === '.' || s === '..' || /[\\/:\x00-\x1f]/.test(s) || /[. ]$/.test(s) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) throw new Error('Unsafe torrent path');
    return s;
  };
  const name = decodePath(info['name.utf-8'] || info.name);
  const files = info.files ? info.files.map(f => ({ name: [name, ...(f['path.utf-8'] || f.path).map(decodePath)].join('/'), length: f.length })) : [{ name, length: info.length }];
  if (!files.length || files.some(f => !Number.isSafeInteger(f.length) || f.length < 0)) throw new Error('Invalid torrent file lengths');
  const totalSize = files.reduce((sum, f) => sum + f.length, 0);
  if (!Number.isSafeInteger(totalSize)) throw new Error('Invalid total torrent size');
  return { infoHash: createHash('sha1').update(infoSlice).digest('hex'), name, files, totalSize, private: info.private === 1 };
}

// Reads the infohash from a magnet link: 40 hex characters or 32 base32 characters.
export function magnetInfo(uri) {
  if (typeof uri !== 'string' || uri.length > 16384 || !/^magnet:\?/i.test(uri) || /[\s\x00-\x1f\x7f]/.test(uri)) return null;
  const value = uri.match(/[?&]xt=urn:btih:([A-Za-z0-9]+)(?=&|$)/)?.[1];
  if (!value) return null;
  if (/^[a-fA-F0-9]{40}$/.test(value)) return { magnet: uri, infoHash: value.toLowerCase() };
  if (!/^[A-Za-z2-7]{32}$/.test(value)) return null;
  let bits = ''; for (const char of value.toUpperCase()) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0');
  return { magnet: uri, infoHash: Buffer.from(bits.match(/.{8}/g).map(byte => Number.parseInt(byte, 2))).toString('hex') };
}
