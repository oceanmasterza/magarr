const fail=(status,code)=>Object.assign(Error(code),{status,code});
// Newznab/Torznab category numbers an indexer is searched with, in place of its default.
const validCategories=list=>Array.isArray(list)&&list.length>=1&&list.length<=20&&new Set(list).size===list.length&&list.every(value=>Number.isInteger(value)&&value>=1&&value<=999999);
export class SourcePolicy{
 constructor({db,metadata,tags}){Object.assign(this,{db,metadata,tags});db.exec('CREATE TABLE IF NOT EXISTS source_policy(id INTEGER PRIMARY KEY CHECK(id=1),document TEXT NOT NULL)');}
 settings(){const row=this.db.prepare('SELECT document FROM source_policy WHERE id=1').get();return {assumeUntaggedLanguage:false,...(row?JSON.parse(row.document):{revision:0,items:[]})};}
 save({expectedRevision,items,assumeUntaggedLanguage}){const previous=this.settings();if(expectedRevision!==previous.revision)throw fail(409,'revision_conflict');if(!Array.isArray(items)||items.length>201||assumeUntaggedLanguage!==undefined&&typeof assumeUntaggedLanguage!=='boolean')throw fail(400,'invalid_source_policy');const seen=new Set(),tags=this.tags?.get().items||[];for(const item of items){if(!item||Object.keys(item).some(k=>!['id','rss','automaticSearch','interactiveSearch','priority','tagIds','categories','minimumSeeders'].includes(k))||item.categories!==undefined&&!validCategories(item.categories)||item.minimumSeeders!==undefined&&(!Number.isInteger(item.minimumSeeders)||item.minimumSeeders<0||item.minimumSeeders>100000)||!/^prowlarr-[1-9]\d{0,14}$|^newznab$/.test(item.id)||seen.has(item.id)||['rss','automaticSearch','interactiveSearch'].some(k=>typeof item[k]!=='boolean')||!Number.isInteger(item.priority)||item.priority<1||item.priority>50||!Array.isArray(item.tagIds)||item.tagIds.length>200||new Set(item.tagIds).size!==item.tagIds.length||item.tagIds.some(id=>!tags.some(t=>t.id===id)))throw fail(400,'invalid_source_policy');seen.add(item.id);}const next={revision:previous.revision+1,items:structuredClone(items),assumeUntaggedLanguage:assumeUntaggedLanguage??previous.assumeUntaggedLanguage===true};this.db.prepare('INSERT INTO source_policy VALUES(1,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(JSON.stringify(next));return next;}
 rule(id){return this.settings().items.find(item=>item.id===id)||{id,rss:true,automaticSearch:true,interactiveSearch:true,priority:25,tagIds:[]};}
 publication(issueId){const issue=this.metadata?.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId);return edition?.document.publicationId;}
 allows(id,mode,{issueId=null,issueIds=[]}={}){const rule=this.rule(id),flag={rss:'rss',automatic:'automaticSearch',interactive:'interactiveSearch'}[mode];if(!flag||!rule[flag])return false;return !rule.tagIds.length||this.matchesTags(rule.tagIds,{issueId,issueIds});}
 // True when one of the issues belongs to a magazine that carries one of the tags.
 matchesTags(tagIds,{issueId=null,issueIds=[]}={}){const publications=new Set([issueId,...issueIds].filter(Boolean).map(id=>this.publication(id)).filter(Boolean));return !!this.tags?.get().items.some(tag=>tagIds.includes(tag.id)&&tag.publicationIds.some(id=>publications.has(id)));}
 // A torrent with fewer seeders is not grabbed. 0 accepts any.
 minimumSeeders(id){return this.rule(id).minimumSeeders??0;}
 priority(id){return this.rule(id).priority;}
 // null means the indexer's own default categories.
 categories(id){const list=this.rule(id).categories;return validCategories(list)?[...list]:null;}
}
