// Parsed rows of one JSON document table, kept in memory but never stale. node:sqlite is synchronous, so
// re-reading and re-parsing a large table on every call stops the whole server.
//  - Every write on this connection, including SQL run directly on `store.db`, fires a TEMP trigger that marks
//    the row. TEMP triggers belong to the connection: they are not stored in the file or seen by older versions.
//  - A commit by any other connection changes PRAGMA data_version, which drops everything.
//  - Inside a transaction marked rows are read from SQLite and not remembered, so a rollback needs no handling.
// Values are shared: a store must hand out copyJson(value), because callers edit what they receive.
export const copyJson=value=>{
  if(Array.isArray(value))return value.map(item=>item!==null&&typeof item==='object'?copyJson(item):item);
  const copy={...value};
  for(const key in copy)if(copy[key]!==null&&typeof copy[key]==='object')copy[key]=copyJson(copy[key]);
  return copy;
};
export function parseDocument(text){
  const value=JSON.parse(text);
  if(value===null||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid stored document');
  return value;
}
// An index only saves time, so a database that cannot take one (for example on a full disk) must still open.
export function addIndexes(db,sql){try{db.exec(sql);}catch{/* reads fall back to scanning */}}

export class RowCache{
  // `decode(row)` builds the value and throws when the stored JSON is damaged; `damaged(row)` then gives a
  // stand-in, or null to leave the row out of lists. The damaged row itself is never changed or removed.
  constructor(db,{table,key,group=null,columns='*',orderBy=key,sort=null,compare=(a,b)=>a.key<b.key?-1:a.key>b.key?1:0,decode,damaged=()=>null}){
    Object.assign(this,{db,table,key,sort,compare,decode,damaged});
    this.groups=new Map();this.reported=new Set();this.seen=null;this.lookups=0;
    const touch='magarr_touch_'+table,mark=row=>`${touch}(${group?row+'.'+group:"''"},${row}.${key})`;
    db.function(touch,(name,id)=>{this.groups.get(name)?.changed.add(id);return null;});
    for(const [event,marks] of [['INSERT',[mark('NEW')]],['UPDATE',[mark('OLD'),mark('NEW')]],['DELETE',[mark('OLD')]]])
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS ${touch}_${event} AFTER ${event} ON main.${table} BEGIN SELECT ${marks.join(',')}; END`);
    this.version=db.prepare('PRAGMA data_version');
    const inGroup=group?group+'=?':"''=?";
    this.selectAll=db.prepare(`SELECT ${columns} FROM ${table} WHERE ${inGroup} ORDER BY ${orderBy}`);
    this.selectOne=db.prepare(`SELECT ${columns} FROM ${table} WHERE ${inGroup} AND ${key}=?`);
  }
  entry(row){
    // The stored text is not kept: only what ordering needs.
    const key=row[this.key],sort=this.sort?.(row);
    try{return {key,sort,value:this.decode(row),damaged:false};}
    catch{
      if(!this.reported.has(key)){this.reported.add(key);console.error(`Magarr: the saved ${this.table} record ${key} is damaged. It was left unchanged; restore it from a backup.`);}
      return {key,sort,value:this.damaged(row),damaged:true};
    }
  }
  current(group){
    // The version is read before any row, so a commit in between is noticed by the next call.
    const version=this.version.get().data_version;
    if(version!==this.seen){this.groups.clear();this.seen=version;}
    return this.groups.get(group);
  }
  view(group=''){
    let view=this.current(group);
    const open=this.db.isTransaction;
    if(view?.changed.size&&(open||view.changed.size*4>view.entries.size))view=null;
    if(view?.changed.size){
      for(const key of view.changed){const row=this.selectOne.get(group,key);if(row)view.entries.set(key,this.entry(row));else view.entries.delete(key);}
      view.changed.clear();view.derived.clear();view.ordered=[...view.entries.values()].sort(this.compare);
    }
    if(!view){
      const ordered=this.selectAll.all(group).map(row=>this.entry(row));
      view={ordered,entries:new Map(ordered.map(entry=>[entry.key,entry])),changed:new Set(),derived:new Map()};
      if(!open)this.groups.set(group,view);
    }
    return view;
  }
  // Rows in order, without damaged rows that have no stand-in.
  entries(group=''){return this.derive(group,'entries',view=>view.ordered.filter(entry=>entry.value));}
  derive(group,name,build){
    const view=this.view(group);
    if(!view.derived.has(name))view.derived.set(name,build(view));
    return view.derived.get(name);
  }
  // One row, or undefined when there is none. Callers that ask row by row soon make reading the whole table cheaper.
  find(key,group=''){
    const view=this.current(group);
    if(view&&!view.changed.has(key))return view.entries.get(key);
    if(!this.db.isTransaction&&(view||++this.lookups>100)){this.lookups=0;return this.view(group).entries.get(key);}
    const row=this.selectOne.get(group,key);
    return row&&this.entry(row);
  }
}
