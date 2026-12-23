const help={
 'job-record-damaged':['The saved record for this job is damaged','Restore a backup taken before the damage. Magarr leaves the record unchanged and does not search for this issue again while it is here.'],
 'insufficient-library-space':['Library free-space reserve would be exceeded','Increase available library space or adjust the minimum reserve in Media Management, restart Magarr after changing settings, then retry reconciliation. Original files and torrents remain intact.'],
 'payload-outside-profile':['Downloaded PDF does not meet the selected profile','The actual PDF format or size is outside the profile saved at submission. Review it through Manual import if appropriate; retries retain the original policy.'],
 'download-stalled':['Download is stalled','No data has arrived for at least 6 hours. Magarr keeps watching it. Check its peers in the download client, or mark it failed to search for another release.'],
 'document-unreadable':['Downloaded document could not be verified','The file is damaged, encrypted or not the format its name claims, so it was not copied. Inspect it in the download client, or mark it failed to search for another release.'],
 'destination-conflict':['A different file is already at the library destination','Magarr never overwrites a library file. Move or rename the existing library file, then retry reconciliation.'],
 'client-job-missing':['Download not found in the client','Check the existing client job. Retry reconciliation after restoring its visibility; Magarr will not resubmit it.'],
 'client-needs-attention':['qBittorrent needs attention','Inspect the torrent in qBittorrent and restore access to its files. Keep the torrent and original files.'],
 'payload-requires-review':['Downloaded contents need review','Use Manual import to map individual PDFs. Automatic import expects one complete PDF.'],
 'catalogue-record-missing':['Catalogue record is missing','Restore the issue and its parent edition/publication, then retry reconciliation.'],
 'source-size-mismatch':['Source file size does not match','Check completion and file integrity in the client before retrying.'],
 'storage-outside-download-root':['Download folder does not match configuration','Check the configured source mapping and download root, then retry reconciliation.'],
 'ambiguous-client-job':['Several client jobs match','Inspect the client history to resolve the job identity. Magarr will not choose or remove a job automatically.'],
 'sab-unavailable':['SABnzbd could not be reached','Check its connection and authentication settings. Reconciliation retries are bounded.'],
 'sab-import-error':['PDF inspection or copy failed','Check PDF validity, library permissions and free disk space. Originals remain in place.'],
 'client-or-import-error':['Client access or import failed','Check client connectivity, PDF inspection, folder permissions and disk space. Originals remain in place.'],
 'sab-password-required':['SABnzbd reports a password requirement','Inspect the existing SABnzbd job and supply the password there if available. Then retry reconciliation.'],
 'sab-repair-failed':['SABnzbd could not repair the download','Inspect repair and missing-block information in the existing SABnzbd job. Retry reconciliation after resolving it there.'],
 'sab-download-failed':['SABnzbd reports a failed download','Inspect the existing SABnzbd job. After resolving it in the client, retry reconciliation without submitting another NZB.']
};
export function sabFailureCode(message){const text=String(message||'').slice(0,16000).toLowerCase();return /password|encrypted/.test(text)?'sab-password-required':/repair|par2|missing.*block|not enough.*block/.test(text)?'sab-repair-failed':'sab-download-failed';}
export function jobDiagnostics(job){
 const code=Object.hasOwn(help,job.workerError||'')?job.workerError:job.state==='failed'&&job.protocol==='usenet'?sabFailureCode(job.failure?.message):job.workerError?'client-or-import-error':null;
 if(!code)return null;const [title,action]=help[code];
 return {code,title,action,canRetry:job.state==='attention'&&['torrent','usenet'].includes(job.protocol)&&['submitting','downloading','importing'].includes(job.resumeState)||job.state==='failed'&&job.protocol==='usenet'&&typeof job.clientId==='string'&&!!job.clientId,canFail:code!=='job-record-damaged'&&['torrent','usenet'].includes(job.protocol)&&!job.inspectionOnly&&['prepared','submitting','downloading','attention'].includes(job.state),retention:'Original files and torrents are retained.'};
}
