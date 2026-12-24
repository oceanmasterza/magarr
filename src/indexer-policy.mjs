export function indexerPolicy(input={}){
 const usenetMinimumAgeMinutes=input.usenetMinimumAgeMinutes??0,usenetRetentionDays=input.usenetRetentionDays??0,maximumSizeMiB=input.maximumSizeMiB??0;
 if(!Number.isInteger(maximumSizeMiB)||maximumSizeMiB<0||maximumSizeMiB>1048576)throw Error('Invalid maximum release size');
 if(!Number.isInteger(usenetMinimumAgeMinutes)||usenetMinimumAgeMinutes<0||usenetMinimumAgeMinutes>10080||!Number.isInteger(usenetRetentionDays)||usenetRetentionDays<0||usenetRetentionDays>36500)throw Error('Invalid Usenet age or retention');
 return {usenetMinimumAgeMinutes,usenetRetentionDays,maximumSizeMiB};
}
export function sourceEligibility(release,protocol,settings={},now=Date.now()){
 const policy=indexerPolicy(settings),reasons=[];
 // A release larger than the maximum size is not grabbed, whatever the protocol. 0 means no limit.
 if(policy.maximumSizeMiB&&Number.isSafeInteger(release.size)&&release.size>policy.maximumSizeMiB*1048576)reasons.push('above-maximum-size');
 if(protocol!=='usenet'||!policy.usenetMinimumAgeMinutes&&!policy.usenetRetentionDays)return {eligible:reasons.length===0,reasons};
 const published=typeof release.publishDate==='string'?Date.parse(release.publishDate):NaN;
 if(!Number.isFinite(published)||published>now)reasons.push('release-age-unverified');
 else{const age=now-published;if(age<policy.usenetMinimumAgeMinutes*60000)reasons.push('below-minimum-age');if(policy.usenetRetentionDays&&age>policy.usenetRetentionDays*86400000)reasons.push('outside-usenet-retention');}
 return {eligible:reasons.length===0,reasons};
}
