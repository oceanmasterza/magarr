import {validateCustomFormats,matchCustomFormats} from './custom-formats.mjs';
export const defaultProfile=Object.freeze({schemaVersion:1,id:'magazine-pdf',name:'Magazine PDF',formats:['pdf'],minBytes:1048576,maxBytes:268435456,preferredTerms:['truepdf','retail'],rejectedTerms:[],minimumScore:0,upgradeCutoff:30,allowUpgrades:true});
export function validateProfile(profile) {checkProfile(profile);return structuredClone(profile);}
// The checks alone: scoring runs them for every release and does not need the copy.
function checkProfile(profile) {
  const keys=Object.keys(defaultProfile);
  if(!profile||typeof profile!=='object'||Object.keys(profile).some(k=>!keys.includes(k)&&!['customFormats','formatOrder','formatCutoff','minimumUpgradeScore','formatGroups'].includes(k))||keys.some(k=>!Object.hasOwn(profile,k)))throw new Error('Invalid quality profile fields');
  validateCustomFormats(profile.customFormats);
  if(profile.schemaVersion!==1||! /^[a-z0-9][a-z0-9-]{0,63}$/.test(profile.id)||typeof profile.name!=='string'||!profile.name.trim()||profile.name.length>100)throw new Error('Invalid quality profile identity');
  if(!Array.isArray(profile.formats)||!profile.formats.length||new Set(profile.formats).size!==profile.formats.length||profile.formats.some(f=>!['pdf','epub','cbz','cbr'].includes(f)))throw new Error('Invalid document formats');
  if(profile.formatOrder!==undefined&&profile.formatOrder!==null){if(!Array.isArray(profile.formatOrder)||profile.formatOrder.length!==profile.formats.length||new Set(profile.formatOrder).size!==profile.formatOrder.length||profile.formatOrder.some(f=>!profile.formats.includes(f))||!profile.formatOrder.includes(profile.formatCutoff))throw new Error('Invalid format order or cutoff');}
  else if(profile.formatCutoff!==undefined&&profile.formatCutoff!==null)throw new Error('Format cutoff requires an explicit format order');
  if(profile.formatGroups!==undefined){
    if(!Array.isArray(profile.formatGroups)||profile.formatGroups.length>2||profile.formatGroups.length&&!profile.formatOrder)throw new Error('Invalid equivalent format groups');
    const grouped=new Set();
    for(const group of profile.formatGroups){
      if(!Array.isArray(group)||group.length<2||group.length>4)throw new Error('Invalid equivalent format group');
      const positions=[];for(const format of group){if(!profile.formats.includes(format)||grouped.has(format))throw new Error('Invalid equivalent format membership');grouped.add(format);positions.push(profile.formatOrder.indexOf(format));}
      positions.sort((a,b)=>a-b);if(positions.at(-1)-positions[0]!==positions.length-1)throw new Error('Equivalent formats must be adjacent in format order');
    }
  }
  if(profile.minimumUpgradeScore!==undefined&&(!Number.isInteger(profile.minimumUpgradeScore)||profile.minimumUpgradeScore<1||profile.minimumUpgradeScore>1000))throw new Error('Invalid minimum upgrade score');
  if(!Number.isSafeInteger(profile.minBytes)||!Number.isSafeInteger(profile.maxBytes)||profile.minBytes<0||profile.maxBytes<profile.minBytes||profile.maxBytes>2147483648)throw new Error('Invalid size limits');
  for(const key of ['preferredTerms','rejectedTerms'])if(!Array.isArray(profile[key])||profile[key].length>50||profile[key].some(t=>typeof t!=='string'||!t.trim()||t.length>100))throw new Error('Invalid quality terms');
  if(!Number.isInteger(profile.minimumScore)||profile.minimumScore<0||profile.minimumScore>1000||!Number.isInteger(profile.upgradeCutoff)||profile.upgradeCutoff<profile.minimumScore||profile.upgradeCutoff>1000||typeof profile.allowUpgrades!=='boolean')throw new Error('Invalid quality cutoffs');
}
const normalize=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function maximumPreferenceScore(profile){
  checkProfile(profile);
  return new Set(profile.preferredTerms.map(normalize).filter(Boolean)).size*10+(profile.customFormats||[]).reduce((total,f)=>total+Math.max(0,f.score),0);
}
const hasTerm=(title,term)=>` ${title} `.includes(` ${normalize(term)} `);
export function evaluateQuality(release,profile=defaultProfile) {
  checkProfile(profile);
  const title=normalize(release.title),reasons=[];
  const named=['pdf','epub','cbz','cbr'].filter(f=>hasTerm(title,f)||(f==='pdf'&&hasTerm(title,'truepdf')));
  // Scene magazine names ("...HYBRID.MAGAZINE.eBook-GROUP") are PDFs and seldom say so. The downloaded file is still inspected.
  const formats=named.length||!/\b(?:hybrid|retail) magazine\b|\bmagazine ebook\b/.test(title)?named:['pdf'];
  const format=formats.length===1?formats[0]:null;
  let eligible=true,review=false,score=0;
  if(formats.length!==1){review=true;reasons.push(formats.length?'conflicting-formats':'format-unverified');}
  else if(!profile.formats.includes(format)){eligible=false;reasons.push('format-rejected');}
  if(!Number.isSafeInteger(release.size)||release.size<=0){review=true;reasons.push('size-unverified');}
  else if(release.size<profile.minBytes||release.size>profile.maxBytes){eligible=false;reasons.push('size-outside-profile');}
  for(const term of profile.rejectedTerms)if(hasTerm(title,term)){eligible=false;reasons.push(`rejected-term:${term}`);}
  const preferred=[...new Set(profile.preferredTerms.map(normalize))].filter(term=>hasTerm(title,term));
  score=preferred.length*10;
  const customFormats=matchCustomFormats(release,format,profile.customFormats);score+=customFormats.reduce((total,f)=>total+f.score,0);
  if(score<profile.minimumScore){eligible=false;reasons.push('below-minimum-score');}
  return {eligible,review,format,formatRank:formatPreferenceRank(format,profile),score,preferred,customFormats,reasons,evidence:'release-claim',payloadVerified:false};
}
// Explicit order is lowest to highest. Legacy profiles intentionally have no
// relative format preference, even if their formats array has a particular order.
export function formatPreferenceRank(format,profile=defaultProfile){if(!profile.formats.includes(format))return null;if(!profile.formatOrder)return 0;let rank=0;const visited=new Set();for(const item of profile.formatOrder){if(visited.has(item))continue;const group=profile.formatGroups?.find(g=>g.includes(item))||[item];if(group.includes(format))return rank;for(const member of group)visited.add(member);rank++;}return null;}
export function compareQualityPreferences(left,right,profile=defaultProfile){checkProfile(profile);const a=formatPreferenceRank(left.format,profile),b=formatPreferenceRank(right.format,profile);if(profile.formatOrder&&a!==b)return (a??-1)-(b??-1);return (Number.isFinite(left.score)?left.score:-Infinity)-(Number.isFinite(right.score)?right.score:-Infinity);}
export function qualityCutoffStatus(existing,profile=defaultProfile){
 checkProfile(profile);const rank=formatPreferenceRank(existing.format,profile),cutoffRank=profile.formatOrder?formatPreferenceRank(profile.formatCutoff,profile):0;
 const formatMet=profile.formatOrder?(rank===null?null:rank>=cutoffRank):true,scoreMet=Number.isFinite(existing.score)?existing.score>=profile.upgradeCutoff:null;
 return {formatMet,scoreMet,met:formatMet===null||scoreMet===null?null:formatMet&&scoreMet,formatRank:rank,formatCutoffRank:cutoffRank,scoreCutoff:profile.upgradeCutoff};
}
// Preference only: callers must separately establish issue identity, eligibility
// and payload verification. This is also used before downloading a release.
export function preferenceUpgradeDecision(candidate,existing,profile=defaultProfile){
 checkProfile(profile);const result=(allowed,reason)=>({allowed,reason});
 if(!profile.allowUpgrades)return result(false,'upgrades-disabled');
 if(!Number.isFinite(candidate.score)||!Number.isFinite(existing.score))return result(false,'quality-score-missing');
 if(candidate.eligible===false||candidate.review===true||candidate.format&&!profile.formats.includes(candidate.format)||candidate.score<profile.minimumScore)return result(false,'candidate-quality-unresolved');
 if(profile.formatOrder){
  const candidateRank=formatPreferenceRank(candidate.format,profile),existingRank=formatPreferenceRank(existing.format,profile),cutoffRank=formatPreferenceRank(profile.formatCutoff,profile);
  if(candidateRank===null||existingRank===null)return result(false,'format-rank-unverified');
  if(candidateRank<existingRank)return result(false,'format-downgrade');
  if(candidateRank>existingRank)return existingRank<cutoffRank?result(true,'format-preference-improvement'):result(false,'format-cutoff-already-met');
 }
 if(existing.score>=profile.upgradeCutoff)return result(false,'cutoff-already-met');
 if(candidate.score<=existing.score)return result(false,'not-an-improvement');
 if(candidate.score-existing.score<(profile.minimumUpgradeScore??1))return result(false,'minimum-upgrade-score-not-met');
 return result(true,'quality-score-improvement');
}
export function upgradeDecision(candidate,existing,profile=defaultProfile) {
  checkProfile(profile);
  const retained={torrentAction:'retain',sourceAction:'retain',existingLibraryAction:'retain',importMode:'copy'};
  const result=(action,reason)=>({action,reason,...retained});
  if(!candidate.issueId||candidate.issueId!==existing.issueId)return result('review','issue-identity-mismatch');
  if(candidate.sha256&&candidate.sha256===existing.sha256)return result('reuse-existing','identical-content');
  if(!profile.allowUpgrades)return result('keep-existing','upgrades-disabled');
  if(!candidate.verified||!existing.verified)return result('review','verified-quality-required');
  if(!Number.isFinite(candidate.score)||!Number.isFinite(existing.score))return result('review','quality-score-missing');
  if(profile.formatOrder&&(candidate.formatVerified!==true||existing.formatVerified!==true||formatPreferenceRank(candidate.format,profile)===null||formatPreferenceRank(existing.format,profile)===null))return result('review','verified-format-required');
  const decision=preferenceUpgradeDecision(candidate,existing,profile);if(!decision.allowed)return result('keep-existing',decision.reason);
  return result('import-additional-copy','verified-quality-improvement');
}

