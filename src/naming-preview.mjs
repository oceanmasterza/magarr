import {previewPath} from './matcher.mjs';

// The tokens a naming format may use, in the order the settings page lists them.
export const namingTokens=[
  {token:'{Magazine}',example:'The Example Magazine'},
  {token:'{Edition}',example:'UK'},
  {token:'{Year}',example:'2026'},
  {token:'{Issue}',example:'November 2026'},
  {token:'{Number}',example:'412'}
];
const sample={publication:'The Example Magazine',issue:{id:'example-issue',edition:'UK',coverLabel:'November 2026',coverDate:'2026-11',datePrecision:'month',number:'412'}};

// With no issue chosen the example uses a made-up issue, so the format can be tried in an empty library.
export function namingPreview(metadata,settings,input){
  if(!input||typeof input!=='object'||input.issueId!==undefined&&typeof input.issueId!=='string'||Object.keys(input).some(k=>!['issueId','template'].includes(k)))throw Object.assign(new Error('invalid_preview'),{status:400,code:'invalid_preview'});
  let publication=sample.publication,issue=sample.issue;
  if(input.issueId){
    const record=metadata.get('issue',input.issueId);
    const edition=record&&metadata.get('edition',record.document.editionId);
    const parent=edition&&metadata.get('publication',edition.document.publicationId);
    if(!parent)throw Object.assign(new Error('not_found'),{status:404,code:'not_found'});
    publication=parent.document.title;issue={...record.document,id:record.id,edition:edition.document.label};
  }
  const template=input.template===undefined?settings.namingTemplate:input.template;
  if(template!==null&&typeof template!=='string')throw Object.assign(new Error('invalid_template'),{status:400,code:'invalid_template'});
  try{
    return {path:previewPath(settings.libraryRoot,publication,issue,'pdf',template||null),template,libraryRoot:settings.libraryRoot,tokens:namingTokens};
  }catch(error){throw Object.assign(new Error('invalid_naming_path'),{status:400,code:['library_path_too_long','invalid_naming_format','invalid_naming_token'].includes(error?.code)?error.code:'invalid_naming_path'});}
}
