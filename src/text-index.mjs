// Keeps the searchable text of one SQLite table in memory, so a search over 100,000 rows takes milliseconds
// instead of parsing every row again while all other requests wait.
let serial=0;

// Reports which rows changed since the last look, so an index in memory never answers from stale rows.
// Temporary triggers see every write on this connection, whoever makes it, and are never stored in the file:
// an older version can still open and write it. A commit by another connection changes data_version.
export class RowChanges{
 constructor(db,table,{limit=2000}={}){
  this.db=db;this.limit=limit;this.rows=new Set();this.everything=true;this.version=null;this.dataVersion=db.prepare('PRAGMA data_version');
  const name='magarr_changed_'+table+'_'+ ++serial;
  db.function(name,rowid=>{if(!this.everything){this.rows.add(rowid);if(this.rows.size>this.limit)this.reset();}return null;});
  db.exec(['INSERT','UPDATE','DELETE'].map(action=>`CREATE TEMP TRIGGER ${name}_${action} AFTER ${action} ON main.${table} BEGIN ${action==='INSERT'?'':`SELECT ${name}(old.rowid);`}${action==='DELETE'?'':`SELECT ${name}(new.rowid);`} END;`).join(''));
 }
 // The next take() asks for everything: call this when the rows of an earlier take() could not be read.
 reset(){this.everything=true;this.rows.clear();}
 // Null means read the whole table again. What is read inside a transaction can still be undone, so those rows stay marked.
 take(){const {data_version:version}=this.dataVersion.get();if(version!==this.version)this.reset();this.version=version;const rows=this.everything?null:[...this.rows];if(!this.db.isTransaction){this.everything=false;this.rows.clear();}return rows;}
}

const separator='\0';
// Text and query both lose the separator the same way, so it never joins two lines.
export const indexText=text=>text.includes(separator)?text.replaceAll(separator,'\ufffd'):text;
// Many short lines in one string: indexOf runs over it far faster than over separate strings.
class Lines{
 constructor(lines){this.starts=new Uint32Array(lines.length+1);let at=0;for(let n=0;n<lines.length;n++){this.starts[n]=at;at+=lines[n].length+1;}this.starts[lines.length]=at;this.text=lines.join(separator)+separator;}
 line(row){return this.text.slice(this.starts[row],this.starts[row+1]-1);}
 // Calls visit(row) once for every line that contains the text, in order, until it returns false.
 each(needle,visit){
  for(let at=this.text.indexOf(needle),row=0;at>=0;at=this.text.indexOf(needle,this.starts[row+1])){
   let high=this.starts.length-1;while(high-row>1){const middle=(row+high)>>>1;if(this.starts[middle]<=at)row=middle;else high=middle;}
   if(visit(row)===false)return;
  }
 }
}

// all: statement text that reads every row as "row" (its rowid) plus the columns lines() and entry() need, in result
// order. one: the same for a single rowid. entry(row) is what a search returns; lines(row) is its searchable text.
export class TextIndex{
 constructor(db,{table,all,one,lines,entry,limit=2000}){this.limit=limit;this.changes=new RowChanges(db,table,{limit});this.all=db.prepare(all);this.one=db.prepare(one);this.read=row=>lines(row).map(indexText);this.entry=entry;this.columns=null;}
 refresh(){
  const changed=this.changes.take();
  try{
   if(!changed||!this.columns)return this.rebuild();
   if(!changed.length)return;
   const ids=new Set(changed);for(let n=0;n<this.rowids.length;n++)if(ids.has(this.rowids[n])&&!this.stale[n]){this.stale[n]=1;this.staleCount++;}
   for(const id of ids){const row=this.one.get(id);if(row)this.fresh.set(id,{entry:this.entry(row),lines:this.read(row)});else this.fresh.delete(id);}
   if(this.fresh.size+this.staleCount>this.limit)this.rebuild();
  }catch(error){this.changes.reset();throw error;}
 }
 rebuild(){
  const columns=[],entries=[],rowids=[];
  for(const row of this.all.iterate()){const lines=this.read(row);for(let n=0;n<lines.length;n++)(columns[n]||=[]).push(lines[n]);entries.push(this.entry(row));rowids.push(row.row);}
  Object.assign(this,{entries,rowids:Float64Array.from(rowids),stale:new Uint8Array(entries.length),staleCount:0,fresh:new Map(),columns:columns.map(lines=>new Lines(lines))});
 }
 // Rows that satisfy any search {column,needle,accept(line)}, or all rows without searches. "ordered" follows the
 // statement and stops at the limit; "fresh" rows changed since the index was built and still need placing.
 select(searches,{keep=()=>true,limit=Infinity}={}){
  this.refresh();const ordered=[],fresh=[];
  const take=row=>{if(!this.stale[row]&&keep(this.entries[row]))ordered.push(this.entries[row]);return ordered.length<limit;};
  const visit=({column,needle,accept},use)=>this.columns[column]?.each(needle,row=>accept&&!accept(n=>this.columns[n].line(row))||use(row));
  if(!searches){for(let row=0;row<this.entries.length&&take(row);row++);}
  else if(searches.length===1)visit(searches[0],take);
  else{const found=new Uint8Array(this.entries.length);for(const search of searches)visit(search,row=>{found[row]=1;return true;});for(let row=0;row<found.length&&(!found[row]||take(row));row++);}
  for(const {entry,lines} of this.fresh.values())if(keep(entry)&&(!searches||searches.some(({column,needle,accept})=>lines[column].includes(needle)&&(!accept||accept(n=>lines[n])))))fresh.push(entry);
  return {ordered,fresh};
 }
}
