import {evaluateQuality,compareQualityPreferences,preferenceUpgradeDecision,qualityCutoffStatus,maximumPreferenceScore} from './quality.mjs';
export function upgradeBaselineQuality(imported,profile){
 if(!imported.length||imported.some(j=>!j.import?.sha256||typeof j.title!=='string'||!j.title.trim()))return null;
 const qualities=imported.map(j=>{const quality=evaluateQuality({title:j.title,size:j.import.size},profile);return {...quality,formatVerified:typeof j.import.format==='string'&&j.import.format===quality.format,verified:true};});
 if(qualities.some(q=>q.review))return null;
 if(profile.formatOrder&&qualities.some(q=>!q.formatVerified))return null;
 return qualities.sort((a,b)=>compareQualityPreferences(b,a,profile))[0];
}
export function upgradeBaseline(imported,profile){return upgradeBaselineQuality(imported,profile)?.score??null;}
export function shouldSeekUpgrade(imported,profile){if(!profile?.allowUpgrades)return false;const quality=upgradeBaselineQuality(imported,profile);if(!quality)return false;const cutoff=qualityCutoffStatus(quality,profile);if(cutoff.formatMet===null)return false;return cutoff.formatMet===false||quality.score<Math.min(profile.upgradeCutoff,maximumPreferenceScore(profile));}
// Scores express user preferences in release names, never verified scan/retail quality.
export function planAcquisition(jobs,issueId,release,profile,{upgrade=false}={}){
 const related=jobs.filter(j=>j.issueId===issueId);
 const pending=related.find(j=>['prepared','submitting','downloading','importing','attention'].includes(j.state));
 if(pending)return {existing:pending,reason:'acquisition-pending'};
 const imported=related.filter(j=>j.state==='imported');
 if(!imported.length)return {upgrade:null};
 const existing=imported[0];
 if(!upgrade||!profile.allowUpgrades)return {existing,reason:'upgrade-not-enabled'};
 if(imported.some(j=>!j.import?.sha256))return {existing,reason:'existing-import-unverified'};
 const quality=evaluateQuality(release,profile);
 if(!quality.eligible||quality.review)return {existing,reason:'candidate-quality-unresolved'};
 const score=quality.score,baseline=upgradeBaselineQuality(imported,profile);
 if(baseline===null)return {existing,reason:'existing-quality-unresolved'};
 const decision=preferenceUpgradeDecision(quality,baseline,profile);if(!decision.allowed)return {existing,reason:decision.reason==='cutoff-already-met'?'cutoff-met':decision.reason};
 return {upgrade:{previousJobIds:imported.map(j=>j.id),baselineScore:baseline.score,candidateScore:score,baselineFormat:baseline.format,candidateFormat:quality.format,formatPreferenceEnabled:!!profile.formatOrder,profileId:profile.id,evidence:'release-claim',payloadQualityVerified:false,existingLibraryAction:'retain',sourceAction:'retain',torrentAction:'retain'}};
}
