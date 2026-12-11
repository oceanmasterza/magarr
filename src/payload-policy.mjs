import {validateProfile} from './quality.mjs';
export function checkPayloadPolicy(job,size,format='pdf'){
 // Historical pilot jobs predate profile snapshots; never invent their original policy.
 if(!job.qualityProfile)return {policy:'legacy-unspecified'};
 const profile=validateProfile(job.qualityProfile);
 if(!profile.formats.includes(format)||!Number.isSafeInteger(size)||size<profile.minBytes||size>profile.maxBytes)throw new Error('payload-outside-profile');
 if(profile.formatOrder&&job.upgrade&&format!==job.upgrade.candidateFormat)throw new Error('payload-outside-profile');
 return {policy:'submission-profile',profileId:profile.id,size};
}
