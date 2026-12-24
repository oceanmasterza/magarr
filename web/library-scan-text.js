// Plain words for what a library scan and "Identify untracked files" report.
const statuses={
  untracked:'Not in Magarr',
  identified:'Identified',
  verified:'Checked',
  missing:'Missing from disk',
  changed:'Changed since import',
  'changed-during-scan':'Changed during the scan',
  'outside-current-root':'Outside the root folders',
  'linked-path-skipped':'Link, not checked',
  'not-scanned':'Not checked',
  'limit-skipped':'Not checked',
  unreadable:'Could not be read',
  'unreadable-directory':'Folder could not be read',
  'root-unavailable':'Root folder not available',
  'checksum-unavailable':'No saved checksum',
  'not-file':'Not a file'
};
const reasons={
  'filename-date':'date in the file name',
  'filename-number':'issue number in the file name',
  'metadata-date':'date in the PDF details',
  'metadata-number':'issue number in the PDF details',
  'date-within-month':'date in the same month',
  'issn-date':'ISSN and date',
  'issn-number':'ISSN and issue number',
  isbn:'ISBN',
  pages:'page count',
  'pages-conflict':'the page count is different',
  'title-conflict':'the PDF names another magazine',
  'ambiguous-issue':'more than one issue fits',
  'single-signal':'only one thing matches',
  'no-catalogue-issue':'no issue of a magazine in the library fits',
  'pack-requires-review':'the file holds several issues',
  pdfinfo_unavailable:'the PDF reader is not set up',
  unreadable:'the file could not be read',
  file_not_found:'the file is no longer there'
};
const words=value=>String(value||'unknown').replace(/[-_]+/g,' ');
export function scanStatusText(status){const text=Object.hasOwn(statuses,status)?statuses[status]:words(status);return text[0].toUpperCase()+text.slice(1);}
export function scanReasonText(reason){return Object.hasOwn(reasons,reason)?reasons[reason]:words(reason);}
export function proposalText(proposal){
  const list=(proposal?.reasons||[]).map(scanReasonText).join(', ');
  return (proposal?.registered?'Added to the library':'Needs review')+(list?': '+list:'');
}
// What the scan did afterwards under the Media Management options, or '' when it did nothing.
export function scanFollowUpText(followUp){
  if(!followUp)return '';
  const count=(number,one,many)=>number?number+' '+(number===1?one:many):'';
  return [count(followUp.released,'missing file removed from the library','missing files removed from the library'),count(followUp.unmonitored,'issue no longer monitored','issues no longer monitored'),count(followUp.dated,'file date set','file dates set'),count(followUp.foldersRemoved,'empty folder deleted','empty folders deleted'),count(followUp.foldersCreated,'magazine folder created','magazine folders created')].filter(Boolean).join(' · ');
}
