import {validateCustomFormats} from './custom-formats.mjs';

export function exportCustomFormats(profile) {
  return {schemaVersion:1,type:'magarr-custom-formats',formats:structuredClone(validateCustomFormats(profile.customFormats||[]))};
}

export function importCustomFormats(profiles,input) {
  if(!input||Object.keys(input).some(key=>!['profileId','expectedRevision','mode','document'].includes(key))||!['merge','replace'].includes(input.mode))throw Error('Invalid custom format import');
  const document=input.document;
  if(!document||document.schemaVersion!==1||document.type!=='magarr-custom-formats'||!Array.isArray(document.formats)||Object.keys(document).some(key=>!['schemaVersion','type','formats'].includes(key)))throw Error('Expected a Magarr custom format export');
  const incoming=validateCustomFormats(document.formats),record=profiles.list().find(row=>row.document.id===input.profileId);
  if(!record)throw Error('Profile not found');
  const formats=new Map((input.mode==='merge'?record.document.customFormats||[]:[]).map(rule=>[rule.id,rule]));
  for(const rule of incoming)formats.set(rule.id,rule);
  validateCustomFormats([...formats.values()]);
  return profiles.save({...record.document,customFormats:[...formats.values()]},input.expectedRevision);
}
