const codes={'Invalid tag list':'invalid_tag_list','Invalid or duplicate tag identity':'invalid_tag_id','Tag names must be 1–50 letters, numbers, spaces, hyphens or underscores':'invalid_tag_name','Tag name already exists':'duplicate_tag_name','Unknown tagged publication':'unknown_tagged_publication'};
const fail=message=>Object.assign(Error(message),{status:400,code:codes[message]});
export class TagStore {
 constructor(metadata){this.metadata=metadata;this.db=metadata.db;this.db.exec('CREATE TABLE IF NOT EXISTS local_tags(singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL, document TEXT NOT NULL)');}
 get(){const row=this.db.prepare('SELECT * FROM local_tags WHERE singleton=1').get();return row?{revision:row.revision,...JSON.parse(row.document)}:{revision:0,items:[]};}
 save({items,expectedRevision}){
  if(!Array.isArray(items)||items.length>200)throw fail('Invalid tag list');
  const names=new Set(),ids=new Set(),publications=new Set(this.metadata.list('publication').map(p=>p.id));
  const cleaned=items.map(item=>{
   if(!item||typeof item.id!=='string'||!/^tag-[a-zA-Z0-9-]{1,80}$/.test(item.id)||ids.has(item.id))throw fail('Invalid or duplicate tag identity');ids.add(item.id);
   if(typeof item.label!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,49}$/u.test(item.label.trim()))throw fail('Tag names must be 1–50 letters, numbers, spaces, hyphens or underscores');
   const label=item.label.trim().normalize('NFKC'),key=label.toLowerCase();if(names.has(key))throw fail('Tag name already exists');names.add(key);
   if(!Array.isArray(item.publicationIds)||item.publicationIds.length>5000||item.publicationIds.some(id=>!publications.has(id)))throw fail('Unknown tagged publication');
   return {id:item.id,label,publicationIds:[...new Set(item.publicationIds)].sort()};
  });
  this.db.exec('BEGIN IMMEDIATE');try{
   const current=this.get();if(!Number.isSafeInteger(expectedRevision)||expectedRevision!==current.revision)throw Object.assign(Error('Tags changed; reload before saving'),{status:409,code:'tags_changed'});
   this.db.prepare('INSERT INTO local_tags(singleton,revision,document) VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET revision=excluded.revision,document=excluded.document').run(current.revision+1,JSON.stringify({items:cleaned}));
   this.db.exec('COMMIT');return this.get();
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
}
