import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export function openCatalogue(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE IF NOT EXISTS issues (
    id TEXT PRIMARY KEY, document TEXT NOT NULL
  ); CREATE TABLE IF NOT EXISTS observations (
    id TEXT PRIMARY KEY, indexer_id INTEGER, title TEXT NOT NULL,
    document TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL
  ); PRAGMA user_version = 1;`);
  return db;
}

export function observationId(release) {
  // Observation identity only: equal title/size can still represent different torrents.
  // Production grab identity must use the tracker's stable ID/infohash, never this key.
  return createHash('sha256').update(JSON.stringify([release.indexerId, release.title, release.size])).digest('hex');
}

export function persistAssessment(db, issues, decisions, checkedAt) {
  const putIssue = db.prepare('INSERT INTO issues(id, document) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET document=excluded.document');
  const putObservation = db.prepare(`INSERT INTO observations(id,indexer_id,title,document,first_seen,last_seen) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET document=excluded.document,last_seen=excluded.last_seen`);
  db.exec('BEGIN');
  try {
    for (const issue of issues) putIssue.run(issue.id, JSON.stringify(issue));
    for (const decision of decisions) putObservation.run(decision.observationId, decision.indexerId ?? null, decision.title, JSON.stringify(decision), checkedAt, checkedAt);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { issues: db.prepare('SELECT COUNT(*) AS count FROM issues').get().count, observations: db.prepare('SELECT COUNT(*) AS count FROM observations').get().count };
}
