import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {importCatalogue} from '../src/catalogue-import.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourcePath = path.join(root, 'data', 'verified-issues.json');
const outputs = [
  path.join(root, 'data', 'mainstream-catalogue.json'),
  path.join(root, 'site', 'catalogue', 'mainstream-v1.json'),
];

const publications = {
  'pilot-magpi': {
    title: 'Raspberry Pi Official Magazine',
    aliases: ['The MagPi', 'MagPi', 'Raspberry Pi'],
    publisher: 'Raspberry Pi Ltd',
    status: 'mainstream-seed',
    editionId: 'magpi-en',
    edition: {label: 'English', language: 'en', market: null, status: 'publisher-verified'},
  },
  'pilot-new-scientist': {
    title: 'New Scientist',
    aliases: [],
    publisher: null,
    status: 'mainstream-seed',
    editionId: 'new-scientist-unresolved',
    edition: {label: 'English; market unresolved', language: 'en', market: null, status: 'unresolved'},
  },
  'pilot-pc-gamer': {
    title: 'PC Gamer',
    aliases: [],
    publisher: 'Future',
    status: 'mainstream-seed',
    editionId: 'pc-gamer-uk',
    edition: {label: 'UK', language: 'en', market: 'GB', status: 'distributor-verified'},
  },
  'pilot-bbc-history': {
    title: 'BBC History Magazine',
    aliases: ['BBC History'],
    publisher: null,
    status: 'mainstream-seed',
    editionId: 'bbc-history-unresolved',
    edition: {label: 'English; market unresolved', language: 'en', market: null, status: 'unresolved'},
  },
  'pilot-science-focus': {
    title: 'BBC Science Focus',
    aliases: ['BBC Focus', 'BBC Science Focus'],
    publisher: null,
    status: 'mainstream-seed',
    editionId: 'science-focus-unresolved',
    edition: {label: 'English; market unresolved', language: 'en', market: null, status: 'unresolved'},
  },
  'pilot-linux-format': {
    title: 'Linux Format',
    aliases: [],
    publisher: null,
    status: 'mainstream-seed',
    editionId: 'linux-format-en-unresolved',
    edition: {label: 'English; market unresolved', language: 'en', market: null, status: 'unresolved'},
  },
};

const {issues} = JSON.parse(await readFile(sourcePath, 'utf8'));
if (!Array.isArray(issues) || issues.length < 30) throw new Error('verified-issues seed is incomplete');

const publicationRecords = [];
const editionRecords = [];
const editionIds = new Set();

for (const [id, meta] of Object.entries(publications)) {
  if (!issues.some((issue) => issue.publicationId === id)) throw new Error('Missing issues for ' + id);
  publicationRecords.push({
    id,
    document: {
      title: meta.title,
      aliases: meta.aliases,
      ...(meta.publisher ? {publisher: meta.publisher} : {}),
      status: meta.status,
      summary: 'Public Magarr beta seed. Coverage is partial and not a complete publisher history.',
    },
  });
  editionRecords.push({
    id: meta.editionId,
    document: {publicationId: id, ...meta.edition},
  });
  editionIds.add(meta.editionId);
}

for (const issue of issues) {
  if (issue.editionId && !editionIds.has(issue.editionId)) {
    editionRecords.push({
      id: issue.editionId,
      document: {
        publicationId: issue.publicationId,
        label: issue.edition || 'English',
        language: issue.language || 'en',
        market: issue.market || null,
        status: issue.status,
      },
    });
    editionIds.add(issue.editionId);
  }
}

const issueRecords = issues.map((issue) => {
  const meta = publications[issue.publicationId];
  if (!meta) throw new Error('Unknown publication in seed: ' + issue.publicationId);
  const editionId = issue.editionId || meta.editionId;
  const document = {
    editionId,
    coverLabel: issue.coverLabel,
    datePrecision: issue.datePrecision,
    kind: issue.kind,
    status: issue.status,
  };
  if (issue.number != null) document.number = issue.number;
  if (issue.volume != null) document.volume = issue.volume;
  if (issue.coverDate !== undefined) document.coverDate = issue.coverDate;
  if (issue.summary != null) document.summary = issue.summary;
  return {id: issue.id, document};
});

const catalogue = {
  schemaVersion: 1,
  format: 'magarr-catalogue',
  purpose: 'local-transfer',
  redistributionApproved: false,
  publications: publicationRecords.sort((a, b) => a.id.localeCompare(b.id)),
  editions: editionRecords.sort((a, b) => a.id.localeCompare(b.id)),
  issues: issueRecords.sort((a, b) => a.id.localeCompare(b.id)),
};

const store = new MetadataStore(':memory:');
try {
  const preview = importCatalogue(store, {catalogue});
  if (preview.conflicts.length || preview.additions.length !== publicationRecords.length + editionRecords.length + issueRecords.length) {
    throw new Error('Catalogue seed failed validation preview');
  }
  importCatalogue(store, {catalogue, confirmed: true, previewDigest: preview.previewDigest});
} finally {
  store.close();
}

const body = JSON.stringify(catalogue) + '\n';
const sha256 = createHash('sha256').update(body).digest('hex');
for (const output of outputs) {
  await mkdir(path.dirname(output), {recursive: true});
  await writeFile(output, body);
}

const coverage = {
  schemaVersion: 1,
  format: 'magarr-catalogue-coverage',
  catalogueUrl: 'https://magarr.media/catalogue/mainstream-v1.json',
  generatedAt: new Date().toISOString(),
  sha256,
  publications: publicationRecords.length,
  editions: editionRecords.length,
  issues: issueRecords.length,
  note: 'Partial beta seed for mainstream English-language titles already verified in Magarr development. Not a complete publisher archive. Import marks records local-import-unverified.',
};
await writeFile(path.join(root, 'site', 'catalogue', 'coverage.json'), JSON.stringify(coverage, null, 2) + '\n');

console.log(JSON.stringify({
  publications: publicationRecords.length,
  editions: editionRecords.length,
  issues: issueRecords.length,
  sha256,
  outputs: outputs.map((file) => path.relative(root, file).replaceAll('\\', '/')),
}));
