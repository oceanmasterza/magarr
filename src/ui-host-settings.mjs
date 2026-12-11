export function uiHostSettings(input={}){
 const urlBase=input.urlBase??'',instanceName=input.instanceName??'Magarr';
 if(typeof urlBase!=='string'||urlBase.length>100||urlBase!==''&&!/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(urlBase))throw Error('Invalid URL base');
 if(typeof instanceName!=='string'||!instanceName.trim()||instanceName.length>60||/[\x00-\x1f\x7f]/.test(instanceName))throw Error('Invalid instance name');
 return {urlBase,instanceName:instanceName.trim()};
}
