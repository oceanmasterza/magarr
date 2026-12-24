function text(value){
 return typeof value==='string'&&value.trim()?value:'';
}
function objectValue(value){
 return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
}

// Decide whether a header-search hit opens a library publication or starts guided add.
export function guidedAddPlan(record){
 const source=objectValue(record);
 if(!source)return {action:'ignore'};
 const nested=objectValue(source.candidate);
 if(source.discovery===true||nested){
  const base=nested||source;
  // A search result that is already in the library opens that magazine.
  if(base.inLibrary===true&&typeof base.publicationId==='string'&&base.publicationId)return {action:'open',publicationId:base.publicationId};
  const title=text(base.title)||text(source.title)||text(source.document?.title)||text(base.document?.title);
  if(!title)return {action:'ignore'};
  const candidate=text(base.title)?base:{...base,title};
  return {action:'guided-add',candidate};
 }
 const publicationId=source.id;
 const libraryTitle=text(source.document?.title);
 if((typeof publicationId==='string'||typeof publicationId==='number')&&String(publicationId).trim()&&libraryTitle)return {action:'open',publicationId};
 return {action:'ignore'};
}
