import {replacementPolicy} from './failed-downloads.mjs';

// A confirmed Usenet failure stays on disk. The release is blocklisted so the
// same NZB is not grabbed again, and a monitored issue can search immediately.
export function recordUsenetFailure({job, jobs = [], blocklist = null, monitors = null, failedPolicy = {}, clock = Date.now, reason = 'Usenet download failed'} = {}) {
  if (!job || job.protocol !== 'usenet' || job.state !== 'failed') return {blocked: false, searchQueued: false};
  const note = String(reason || 'Usenet download failed').replace(/[\r\n]+/g, ' ').trim().slice(0, 500) || 'Usenet download failed';
  let blocked = false;
  try {
    if (blocklist && typeof job.releaseTitle === 'string' && job.releaseTitle.trim() && Number.isSafeInteger(job.releaseSize) && job.releaseSize > 0) {
      blocklist.add({title: job.releaseTitle, size: job.releaseSize}, 'usenet', note);
      blocked = true;
    }
    const allowed = replacementPolicy(jobs, job.issueId, failedPolicy).allowed;
    let searchQueued = false;
    if (allowed && monitors?.get && monitors?.save) {
      const monitor = monitors.get(job.issueId);
      if (monitor && monitors.isEnabled?.(monitor)) {
        monitors.save({...monitor, nextSearchAt: clock(), status: 'search-queued', failures: 0, revision: (monitor.revision || 0) + 1});
        searchQueued = true;
      }
    }
    return {blocked, searchQueued};
  } catch {
    return {blocked, searchQueued: false};
  }
}
