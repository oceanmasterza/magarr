const help={
 'job-record-damaged':['The saved record for this job is damaged','Restore a backup taken before the damage. Magarr leaves the record unchanged and does not search for this issue again while it is here.'],
 'insufficient-library-space':['Not enough free space in the library folder','Free space on the library drive, or lower Minimum Free Space in Settings → Media Management, then retry. The download is untouched.'],
 'payload-outside-profile':['Downloaded PDF does not meet the selected profile','The actual PDF format or size is outside the profile saved at submission. Review it through Manual import if appropriate; retries retain the original policy.'],
 'download-stalled':['Download is stalled','No data has arrived for at least 6 hours. Magarr keeps watching it. Check its peers in the download client, or mark it failed to search for another release.'],
 'document-unreadable':['Downloaded document could not be verified','The file is damaged, encrypted or not the format its name claims, so it was not copied. Inspect it in the download client, or mark it failed to search for another release.'],
 'destination-conflict':['A different file is already at the library destination','Magarr never overwrites a library file. Move or rename the existing library file, then retry reconciliation.'],
 'library-disk-full':['The library drive is full','Free space on the library drive, then retry. Original files and torrents remain intact.'],
 'library-not-writable':['Magarr cannot write to the library folder','Check the folder permissions for the account Magarr runs as, then retry.'],
 'library-unavailable':['The library folder cannot be reached','Check that its drive or network share is connected, then retry.'],
 'library-path-too-long':['The library path for this issue is too long','Shorten the naming format or use a shorter root folder, then retry.'],
 'source-locked':['The downloaded file is in use or not readable','Close the program that has it open, or let the account Magarr runs as read it, then retry.'],
 'source-missing':['The downloaded file cannot be found','Check that the download folder is connected and the file is still there, then retry.'],
 'source-changed':['The downloaded file changed while it was being copied','Wait until the download has finished, then retry.'],
 'import-interrupted':['Import was interrupted','Magarr stopped while it was copying this file. Import the file again from Library Import.'],
 'client-job-missing':['Download not found in the client','Check the existing client job. Retry reconciliation after restoring its visibility; Magarr will not resubmit it.'],
 'client-needs-attention':['qBittorrent needs attention','Inspect the torrent in qBittorrent and restore access to its files. Keep the torrent and original files.'],
 'payload-requires-review':['Downloaded contents need review','Use Manual import to map individual PDFs. Automatic import expects one complete PDF.'],
 'catalogue-record-missing':['Catalogue record is missing','Restore the issue, its edition and its magazine, then retry.'],
 'source-size-mismatch':['Source file size does not match','Check completion and file integrity in the client before retrying.'],
 'storage-outside-download-root':['Download folder does not match configuration','Check the configured source mapping and download root, then retry reconciliation.'],
 'ambiguous-client-job':['Several client jobs match','Inspect the client history to resolve the job identity. Magarr will not choose or remove a job automatically.'],
 'sab-unavailable':['The download client is not answering','Magarr keeps trying and continues when the client answers. Check the client under Settings → Download Clients.'],
 'client-unavailable':['The download client is not answering','Magarr keeps trying and continues when the client answers. Check the client under Settings → Download Clients.'],
 'sab-import-error':['PDF inspection or copy failed','Check PDF validity, library permissions and free disk space. Originals remain in place.'],
 'client-or-import-error':['Client access or import failed','Check client connectivity, PDF inspection, folder permissions and disk space. Originals remain in place.'],
 'sab-password-required':['SABnzbd reports a password requirement','Inspect the existing SABnzbd job and supply the password there if available. Then retry reconciliation.'],
 'sab-repair-failed':['SABnzbd could not repair the download','Inspect repair and missing-block information in the existing SABnzbd job. Retry reconciliation after resolving it there.'],
 'sab-download-failed':['SABnzbd reports a failed download','Inspect the existing SABnzbd job. After resolving it in the client, retry reconciliation without submitting another NZB.']
};
export function sabFailureCode(message){const text=String(message||'').slice(0,16000).toLowerCase();return /password|encrypted/.test(text)?'sab-password-required':/repair|par2|missing.*block|not enough.*block/.test(text)?'sab-repair-failed':'sab-download-failed';}
// A direct, IRC or Relay download that stopped can be taken off the list in the queue (POST .../<id>/remove of its own
// address). Never a torrent or a Usenet job: those stay in their download client.
export const removableJob=job=>['direct','irc','relay'].includes(job?.protocol)&&!job.removedFromList&&(job.state==='failed'||job.protocol==='relay'&&job.state==='attention');
export function jobDiagnostics(job){
 const code=Object.hasOwn(help,job.workerError||'')?job.workerError:job.state==='failed'&&job.protocol==='usenet'?sabFailureCode(job.failure?.message):job.workerError?'client-or-import-error':null;
 if(!code)return null;const [title,action]=help[code];
 return {code,title,action,canRetry:job.state==='attention'&&['torrent','usenet'].includes(job.protocol)&&['submitting','downloading','importing'].includes(job.resumeState)||job.state==='failed'&&job.protocol==='usenet'&&typeof job.clientId==='string'&&!!job.clientId,canFail:code!=='job-record-damaged'&&['torrent','usenet'].includes(job.protocol)&&!job.inspectionOnly&&['prepared','submitting','downloading','attention'].includes(job.state),retention:'Original files and torrents are retained.'};
}
