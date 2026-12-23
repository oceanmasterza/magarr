import {createHash} from 'node:crypto';
import {parseRelease,resolveRelease} from './matcher.mjs';
import {evaluateQuality} from './quality.mjs';
const fingerprint=issue=>createHash('sha256').update(JSON.stringify(issue)).digest('hex');
export function assessReview(release,issue,profile){
  const parsed=parseRelease(release,issue?[issue]:[]),quality=evaluateQuality(release,profile);
  if(!issue||!['publisher-verified','user-verified'].includes(issue.status)||(issue.kind&&issue.kind!=='regular'))throw new Error('Invalid review target: verified regular issue required');
  if(parsed.excludedSibling||parsed.audioOrVideo||parsed.vip||parsed.kind!=='regular')throw new Error('Invalid review: unsupported release type or access');
  if(parsed.publicationId&&parsed.publicationId!==issue.publicationId||parsed.language&&parsed.language!==issue.language||parsed.editions.length>1||parsed.editions.length===1&&parsed.editions[0]!==issue.edition||parsed.number&&parsed.number!==issue.number)throw new Error('Invalid review: conflicting identity');
  if(parsed.date&&(!['day','month'].includes(parsed.date.precision)||parsed.date.value!==issue.coverDate)||parsed.years.some(year=>year!==issue.coverDate?.slice(0,4)))throw new Error('Invalid review: conflicting date');
  if(!quality.eligible||quality.review||quality.format!=='pdf')throw new Error('Invalid review: quality requirements not met');
  return {issueFingerprint:fingerprint(issue),quality};
}
export function validateCandidate(candidate,catalogue,profile){
  // A result found while "accept releases with no language tag" was on is checked the same way when grabbed.
  if(!candidate.review)return resolveRelease(candidate.release,catalogue,candidate.assumeUntaggedLanguage===true?{assumeUntaggedLanguage:true}:{});
  const issue=catalogue.find(i=>i.id===candidate.issueId);
  const checked=assessReview(candidate.release,issue,profile);
  if(checked.issueFingerprint!==candidate.review.issueFingerprint)throw new Error('Invalid release review: catalogue changed; review again');
  return {decision:'catalogue-matched',issueId:issue.id,parsed:parseRelease(candidate.release)};
}
export function confirmReview(candidate,catalogue,profile,{issueId,confirmed,note},now){
  if(confirmed!==true||typeof note!=='string'||note.trim().length<10||note.length>1000)throw new Error('Invalid review: confirmation and evidence note required');
  const issue=catalogue.find(i=>i.id===issueId),checked=assessReview(candidate.release,issue,profile);
  return {...candidate,issueId,eligible:true,review:{issueId,issueFingerprint:checked.issueFingerprint,note:note.trim(),confirmedAt:new Date(now).toISOString(),method:'local-user-confirmation',payloadVerified:false}};
}
