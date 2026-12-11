import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { resolveRelease, previewPath } from '../src/matcher.mjs';
import { validatePolicy } from '../src/retention.mjs';
import { openCatalogue, observationId, persistAssessment } from '../src/catalogue.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = p => JSON.parse(readFileSync(path.join(root, p), 'utf8').replace(/^\uFEFF/, ''));
const policy = read('config/pilot-policy.json');
validatePolicy(policy);
const issues = read('data/verified-issues.json').issues;
const publications = read('data/pilot-catalogue.json').candidates;
const snapshot = read('assessment/private/mam-searches.json');
const decisions = [], queries = [];
for (const query of snapshot) {
  const rows = query.samples || [];
  const localDecisions = rows.map(release => {
    const result = resolveRelease(release, issues);
    const issue = issues.find(i => i.id === result.issueId);
    const pub = publications.find(p => p.id === result.parsed.publicationId);
    return { observationId: observationId(release), indexerId: release.indexerId, title: release.title,
      query: query.query, observedAt: query.checkedAt, ...result,
      pathPreview: issue ? previewPath('C:\\Magarr-Pilot-Library', pub.title, issue) : null };
  });
  decisions.push(...localDecisions);
  queries.push({ query: query.query, status: query.status, returned: query.returnedCount ?? null,
    uniqueTitles: new Set(rows.map(r => r.title)).size,
    seededRows: rows.filter(r => r.seeders > 0).length,
    vipRows: localDecisions.filter(r => r.parsed.vip).length,
    packRows: localDecisions.filter(r => r.parsed.kind === 'pack').length,
    capped: rows.length >= 100,
    catalogueMatched: localDecisions.filter(r => r.decision === 'catalogue-matched').length,
    review: localDecisions.filter(r => r.decision === 'review').length,
    rejected: localDecisions.filter(r => r.decision === 'rejected').length });
}
const output = path.join(root, 'assessment/private');
mkdirSync(output, { recursive: true });
const db = openCatalogue(path.join(output, 'pilot.sqlite'));
const counts = persistAssessment(db, issues, decisions, new Date().toISOString());
db.close();
const summary = { generatedAt: new Date().toISOString(), mode: 'dry-run', networkRequests: 0,
  downloadActions: 0, deletionActions: 0, seedingPolicy: 'unlimited-retain-forever',
  capturedRows: decisions.length, distinctObservationKeys: new Set(decisions.map(d => d.observationId)).size,
  database: counts, queries,
  limitations: ['Rows are not unique issues or verified downloads.', 'VIP eligibility is unknown.',
    'Only two publisher-verified issues are seeded.', 'No accuracy estimate is inferred from unlabelled live results.',
    'Library paths are previews; no destination directory was created.'] };
writeFileSync(path.join(output, 'pilot-decisions.json'), JSON.stringify(decisions, null, 2));
writeFileSync(path.join(output, 'mam-summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
