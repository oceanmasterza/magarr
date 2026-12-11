import {previewPath} from './matcher.mjs';

export function namingPreview(metadata,settings,input){
  if(typeof input.issueId!=='string'||Object.keys(input).some(k=>!['issueId','template'].includes(k)))throw Object.assign(new Error('invalid_preview'),{status:400,code:'invalid_preview'});
  const issue=metadata.get('issue',input.issueId);
  const edition=issue&&metadata.get('edition',issue.document.editionId);
  const publication=edition&&metadata.get('publication',edition.document.publicationId);
  if(!publication)throw Object.assign(new Error('not_found'),{status:404,code:'not_found'});
  const template=input.template===undefined?settings.namingTemplate:input.template;
  if(template!==null&&typeof template!=='string')throw Object.assign(new Error('invalid_template'),{status:400,code:'invalid_template'});
  try{
    return {path:previewPath(settings.libraryRoot,publication.document.title,{...issue.document,id:issue.id,edition:edition.document.label},'pdf',template),template,libraryRoot:settings.libraryRoot,scope:'Example for an initial torrent import. Usenet, manual imports and upgrades use different identity suffixes. Existing files are not renamed; this preview does not save settings.'};
  }catch{throw Object.assign(new Error('invalid_naming_path'),{status:400,code:'invalid_naming_path'});}
}
