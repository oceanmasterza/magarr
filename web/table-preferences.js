const mounted=new WeakMap(),sizes=[10,25,50,100];
const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(value);
const schemaHash=labels=>{let hash=2166136261;for(const char of labels.join('|'))hash=Math.imul(hash^char.charCodeAt(0),16777619);return (hash>>>0).toString(16);};
function cleanPrefs(value,columns,filterIds,defaultPageSize){return {pageSize:sizes.includes(value?.pageSize)?value.pageSize:defaultPageSize,page:Number.isSafeInteger(value?.page)&&value.page>=0&&value.page<100000?value.page:0,sortColumn:columns.includes(value?.sortColumn)?value.sortColumn:null,descending:value?.descending===true,hiddenColumns:Array.isArray(value?.hiddenColumns)?[...new Set(value.hiddenColumns.filter(id=>columns.includes(id)))].slice(0,Math.max(0,columns.length-1)):[],filterId:filterIds.includes(value?.filterId)?value.filterId:'all'};}
// A long list passes records instead of rows, so only the pages that are looked at are built:
// {create: () => row, values?: text of each column for sorting and filtering, sortValues?: what a column sorts by
// when that is not its text (a date), dataset?: data for the filters}.
export function enhancePersistentTable(table,{viewId,storage=globalThis.localStorage,defaultPageSize=25,filters=[],records=null}={}){
 if(mounted.has(table))return mounted.get(table);if(!validId(viewId)||!sizes.includes(defaultPageSize)||!Array.isArray(filters)||filters.length>30||filters.some(filter=>!validId(filter.id)||filter.id==='all'||typeof filter.label!=='string'||filter.label.length>100||typeof filter.predicate!=='function')||new Set(filters.map(filter=>filter.id)).size!==filters.length)throw Error('Invalid table preferences configuration');
 const body=table.tBodies?.[0],headers=[...(table.tHead?.rows?.[0]?.cells||[])];if(!body||!headers.length)return null;
 const rows=records||[...body.rows],labels=headers.map((header,index)=>(header.textContent||'Column '+(index+1)).trim().slice(0,100)),columns=labels.map((label,index)=>'column-'+index),filterIds=['all',...filters.map(filter=>filter.id)],key='magarr-table-v1:'+viewId+':'+schemaHash(labels);
 let stored;try{stored=JSON.parse(storage?.getItem(key)||'{}');}catch{}let preferences=cleanPrefs(stored,columns,filterIds,defaultPageSize),query='';
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;},bar=el('div'),search=el('input'),size=el('select'),preset=el('select'),previous=el('button','Previous'),next=el('button','Next'),count=el('span'),reset=el('button','Reset table'),chooser=el('details'),summary=el('summary','Columns'),storageNotice=el('span');bar.className='table-controls';previous.className='table-pager-previous';next.className='table-pager-next';count.className='table-pager-count';reset.className='table-reset';chooser.className='table-options';search.type='search';search.placeholder='Filter table';search.setAttribute('aria-label','Filter table (not saved)');size.setAttribute('aria-label','Rows per page');preset.setAttribute('aria-label','Saved table filter');count.setAttribute('aria-live','polite');storageNotice.setAttribute('role','status');for(const button of [previous,next,reset])button.type='button';for(const n of sizes){const option=el('option',String(n));option.value=String(n);size.append(option);}for(const filter of [{id:'all',label:'All records'},...filters]){const option=el('option',filter.label);option.value=filter.id;preset.append(option);}size.value=String(preferences.pageSize);preset.value=preferences.filterId;chooser.append(summary);const toggles=[];
 const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
 let saved,hiddenColumns;
 const setHidden=(node,index,hidden)=>{if(node.cells[index])node.cells[index].hidden=hidden;};
 const built=row=>{
  if(!row.create)return row;
  if(!row.node){row.node=row.create();for(const [index,id]of columns.entries())if(preferences.hiddenColumns.includes(id))setHidden(row.node,index,true);}
  return row.node;
 };
 const valuesOf=row=>row.values||=[...built(row).cells].map(cell=>cell.textContent);
 const includes=(row,needle)=>(row.create?row.search??=valuesOf(row).join('\n').toLocaleLowerCase():row.textContent.toLocaleLowerCase()).includes(needle);
 const persist=()=>{
  const serialized=JSON.stringify(preferences);
  if(saved===serialized)return;
  try{
   storage?.setItem(key,serialized);
   saved=serialized;
   storageNotice.textContent='';
  }catch{storageNotice.textContent='Table preferences could not be saved in this browser.';}
 };
 const redraw=()=>{
  const filter=filters.find(filter=>filter.id===preferences.filterId);
  const needle=query.trim().toLocaleLowerCase();
  const matches=filter||needle?rows.filter(row=>
   (!filter||filter.predicate(row.dataset?row:built(row)))&&(!needle||includes(row,needle))):rows;
  const column=columns.indexOf(preferences.sortColumn);
  let selected=matches;
  if(column>=0){
   const direction=preferences.descending?-1:1;
   selected=matches.map(row=>{
    if(row.create)return {row,value:row.sortValues?.[column]??valuesOf(row)[column]??''};
    const cell=row.cells[column];
    return {row,value:cell?.dataset?.sortValue??cell?.textContent??''};
   }).sort((a,b)=>direction*collator.compare(a.value,b.value)).map(item=>item.row);
  }
  const pages=Math.max(1,Math.ceil(selected.length/preferences.pageSize));
  preferences.page=Math.min(preferences.page,pages-1);
  for(const [index,header]of headers.entries()){
   header.setAttribute('aria-sort',column===index?(preferences.descending?'descending':'ascending'):'none');
   if(hiddenColumns===preferences.hiddenColumns)continue;
   const hidden=preferences.hiddenColumns.includes(columns[index]);
   header.hidden=hidden;
   for(const row of rows){const node=row.create?row.node:row;if(node)setHidden(node,index,hidden);}
   toggles[index].checked=!hidden;
   toggles[index].disabled=!hidden&&preferences.hiddenColumns.length===columns.length-1;
  }
  hiddenColumns=preferences.hiddenColumns;
  const start=preferences.page*preferences.pageSize,visible=selected.slice(start,start+preferences.pageSize).map(built);
  // Telemetry changes in place. Detaching unchanged rows would lose focus and open controls.
  if(body.rows.length!==visible.length||visible.some((row,i)=>body.rows[i]!==row))body.replaceChildren(...visible);
  const caption=selected.length?'Page '+(preferences.page+1)+' / '+pages+' · '+selected.length+' records':'No matching records';
  if(count.textContent!==caption)count.textContent=caption;
  previous.disabled=preferences.page===0;
  next.disabled=preferences.page>=pages-1;
  persist();
  return {total:selected.length,page:preferences.page,pages};
 };
 for(const [index,header]of headers.entries()){const label=el('label'),toggle=el('input');toggle.type='checkbox';label.append(toggle,document.createTextNode(labels[index]));chooser.append(label);toggles.push(toggle);toggle.onchange=()=>{const hidden=new Set(preferences.hiddenColumns);toggle.checked?hidden.delete(columns[index]):hidden.add(columns[index]);if(hidden.size<columns.length)preferences.hiddenColumns=[...hidden];redraw();};if(!/^(actions?|selection|registration)$/i.test(labels[index])){const button=el('button',labels[index]+' ↕');button.type='button';button.onclick=()=>{preferences.descending=preferences.sortColumn===columns[index]?!preferences.descending:false;preferences.sortColumn=columns[index];preferences.page=0;redraw();};header.replaceChildren(button);}}
 search.oninput=()=>{query=search.value;preferences.page=0;redraw();};
 preset.onchange=()=>{preferences.filterId=filterIds.includes(preset.value)?preset.value:'all';preferences.page=0;redraw();};
 size.onchange=()=>{const n=Number(size.value);if(sizes.includes(n))preferences.pageSize=n;preferences.page=0;redraw();};
 previous.onclick=()=>{preferences.page=Math.max(0,preferences.page-1);redraw();};
 next.onclick=()=>{preferences.page++;redraw();};
 reset.onclick=()=>{preferences=cleanPrefs({},columns,filterIds,defaultPageSize);query='';search.value='';size.value=String(preferences.pageSize);preset.value='all';redraw();};
 bar.append(search,...(filters.length?[preset]:[]),size,chooser,previous,count,next,reset,storageNotice);
 table.before(bar);
 if(table.parentNode){
  const viewport=el('div');
  viewport.className='table-viewport';
  viewport.tabIndex=0;
  viewport.setAttribute('role','region');
  viewport.setAttribute('aria-label',labels.slice(0,3).join(', ')+' table');
  table.before(viewport);
  viewport.append(table);
 }
 const controller={capture:()=>({query,preferences:structuredClone(preferences)}),restore:snapshot=>{
  preferences=cleanPrefs(snapshot.preferences,columns,filterIds,defaultPageSize);
  query=typeof snapshot.query==='string'?snapshot.query:'';
  search.value=query;
  size.value=String(preferences.pageSize);
  preset.value=preferences.filterId;
  return redraw();
 },rows,redraw,preferences:()=>structuredClone(preferences),controls:{bar,search,size,preset,previous,next,count,reset,toggles}};
 mounted.set(table,controller);
 redraw();
 return controller;
}
