import {readFile, writeFile, rename, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

// Sonarr.Api.V3.Qualities.QualityDefinitionResource, with magazine qualities.
const MIN = 0;
const MAX = 1000;
const ORDER = [
  {id: 1, name: 'PDF', weight: 1, title: 'PDF', minSize: 1, preferredSize: 20, maxSize: 256},
  {id: 2, name: 'EPUB', weight: 2, title: 'EPUB', minSize: 0.2, preferredSize: 5, maxSize: 80},
  {id: 3, name: 'CBZ', weight: 3, title: 'CBZ', minSize: 1, preferredSize: 40, maxSize: 400},
  {id: 4, name: 'CBR', weight: 4, title: 'CBR', minSize: 1, preferredSize: 40, maxSize: 400}
];

export function defaultQualityDefinitions() {
  return ORDER.map(item => ({
    id: item.id,
    quality: {id: item.id, name: item.name},
    title: item.title,
    weight: item.weight,
    minSize: item.minSize,
    preferredSize: item.preferredSize,
    maxSize: item.maxSize
  }));
}

function size(value, name) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error('Invalid ' + name);
  return number;
}

export function validateQualityDefinitions(items) {
  if (!Array.isArray(items) || items.length !== ORDER.length) throw new Error('Quality definitions must list PDF, EPUB, CBZ and CBR');
  const defaults = new Map(defaultQualityDefinitions().map(item => [item.id, item]));
  const seen = new Set();
  const next = items.map(item => {
    const id = Number(item?.id);
    const base = defaults.get(id);
    if (!base || seen.has(id)) throw new Error('Unknown quality definition');
    seen.add(id);
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title || title.length > 100) throw new Error('Quality title is required');
    const minSize = size(item.minSize, 'minimum size');
    const preferredSize = size(item.preferredSize, 'preferred size');
    const maxSize = size(item.maxSize, 'maximum size');
    if (minSize !== null && (minSize < MIN || minSize > (preferredSize ?? MAX))) throw new Error('Minimum size is out of range');
    if (preferredSize !== null && (preferredSize < (minSize ?? MIN) || preferredSize > (maxSize ?? MAX))) throw new Error('Preferred size is out of range');
    if (maxSize !== null && (maxSize < (preferredSize ?? MIN) || maxSize > MAX)) throw new Error('Maximum size is out of range');
    return {...base, title, minSize, preferredSize, maxSize};
  });
  if (seen.size !== ORDER.length) throw new Error('Quality definitions must list PDF, EPUB, CBZ and CBR');
  return next.sort((left, right) => left.weight - right.weight);
}

export function qualityDefinitionFile(root) {
  return path.join(root, 'runtime', 'quality-definitions.json');
}

export async function readQualityDefinitions(root) {
  try {
    const raw = await readFile(qualityDefinitionFile(root), 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    return {revision: parsed.revision, items: validateQualityDefinitions(parsed.items)};
  } catch (error) {
    if (error.code === 'ENOENT') return {revision: 0, items: defaultQualityDefinitions()};
    if (error instanceof SyntaxError) throw new Error('Invalid quality definitions');
    throw error;
  }
}

export async function saveQualityDefinitions(root, {items, expectedRevision}) {
  const current = await readQualityDefinitions(root);
  if (!Number.isInteger(expectedRevision) || expectedRevision !== current.revision) {
    throw Object.assign(new Error('Quality definitions changed'), {status: 409, code: 'revision_conflict'});
  }
  const document = {revision: current.revision + 1, items: validateQualityDefinitions(items)};
  const file = qualityDefinitionFile(root);
  await mkdir(path.dirname(file), {recursive: true});
  const temporary = file + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(document, null, 2) + '\n', {flag: 'wx'});
  await rename(temporary, file);
  return document;
}
