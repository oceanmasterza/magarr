const normalize=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function validateCustomFormats(formats=[]){
 if(!Array.isArray(formats)||formats.length>50)throw Error('Invalid custom formats');
 const ids=new Set();
 for(const format of formats){
  if(!format||Object.keys(format).some(k=>!['id','name','score','mode','conditions'].includes(k))||typeof format.id!=='string'||! /^[a-zA-Z0-9-]{1,80}$/.test(format.id)||ids.has(format.id)||typeof format.name!=='string'||!format.name.trim()||format.name.length>100||!Number.isInteger(format.score)||Math.abs(format.score)>1000||!['all','any'].includes(format.mode)||!Array.isArray(format.conditions)||!format.conditions.length||format.conditions.length>20)throw Error('Invalid custom format definition');
  ids.add(format.id);
  for(const c of format.conditions){
   if(!c||Object.keys(c).some(k=>!['type','value','negate'].includes(k))||!['title','format','minSize','maxSize'].includes(c.type)||typeof c.negate!=='boolean')throw Error('Invalid custom format condition');
   if(c.type==='title'&&(typeof c.value!=='string'||!normalize(c.value)||c.value.length>100))throw Error('Invalid title condition');
   if(c.type==='format'&&!['pdf','epub','cbz','cbr'].includes(c.value))throw Error('Invalid format condition');
   if(['minSize','maxSize'].includes(c.type)&&(!Number.isSafeInteger(c.value)||c.value<0||c.value>2147483648))throw Error('Invalid size condition');
  }
 }
 return formats;
}
export function matchCustomFormats(release,format,definitions=[]){
 validateCustomFormats(definitions);const title=normalize(release.title);
 return definitions.filter(definition=>{
  const results=definition.conditions.map(c=>{
   let result;if(c.type==='title')result=` ${title} `.includes(` ${normalize(c.value)} `);
   else if(c.type==='format'){if(!format)return false;result=format===c.value;}
   else{if(!Number.isSafeInteger(release.size)||release.size<=0)return false;result=c.type==='minSize'?release.size>=c.value:release.size<=c.value;}
   return c.negate?!result:result;
  });return definition.mode==='all'?results.every(Boolean):results.some(Boolean);
 }).map(({id,name,score})=>({id,name,score}));
}
