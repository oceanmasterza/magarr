// Reads a library copy's modified time and compares it with the cover date.
// The comparison does not rename, replace, or delete the file.
import {lstat} from 'node:fs/promises';
import {compareFileDate} from './file-date-report.mjs';

const fail = (status, code) => Object.assign(new Error(code), {status, code});

export async function fileDateForIssue({metadata, jobs, issueId, statImpl = lstat} = {}) {
  if (typeof issueId !== 'string' || !issueId || issueId.length > 200) throw fail(400, 'invalid_issue');
  const issue = metadata?.get?.('issue', issueId);
  if (!issue) throw fail(404, 'issue_not_found');
  const job = (jobs?.all?.() || []).find(item => item?.issueId === issueId && typeof item.import?.destination === 'string' && item.import.destination);
  let fileModifiedAt = null;
  if (job) {
    try {
      const info = await statImpl(job.import.destination);
      if (!info.isSymbolicLink() && info.isFile() && Number.isFinite(info.mtimeMs)) fileModifiedAt = new Date(info.mtimeMs).toISOString();
    } catch { /* a missing copy stays an unknown comparison */ }
  }
  return compareFileDate({
    fileModifiedAt,
    coverDate: issue.document?.coverDate ?? null,
    coverPrecision: issue.document?.datePrecision ?? null,
  });
}
