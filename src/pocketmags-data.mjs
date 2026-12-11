const fail=()=>Object.assign(Error('publication_provider_invalid'),{status:502,code:'publication_provider_invalid'});
export function pocketmagsData(html){
 if(typeof html!=='string'||html.length>2*1024*1024)throw fail();
 const match=html.match(/<script\b(?=[^>]*\bid=["']__NUXT_DATA__["'])[^>]*>([\s\S]*?)<\/script>/i);
 if(!match)throw fail();
 let data;try{data=JSON.parse(match[1]);}catch{throw fail();}
 if(!Array.isArray(data)||data.length>100000)throw fail();
 const ref=index=>Number.isInteger(index)&&index>=0&&index<data.length?data[index]:undefined;
 return {data,ref};
}
