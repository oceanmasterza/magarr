import {editionCompletion} from './metadata-completion.mjs';
import {parseRaspberryPiIndex} from './publisher.mjs';
const source='https://magazine.raspberrypi.com/issues';
export class PublisherRefresh {
  constructor({metadata,monitors,jobs,fetchImpl=fetch,clock=Date.now}){Object.assign(this,{metadata,monitors,jobs,fetchImpl,clock});this.running=null;
    monitors.db.exec('CREATE TABLE IF NOT EXISTS publisher_refresh(provider TEXT PRIMARY KEY,document TEXT NOT NULL)');
  }
  status(){const row=this.monitors.db.prepare('SELECT document FROM publisher_refresh WHERE provider=?').get('raspberry-pi');return row?JSON.parse(row.document):{provider:'raspberry-pi',status:'not-refreshed',nextAttemptAt:0};}
  save(document){this.monitors.db.prepare('INSERT INTO publisher_refresh VALUES(?,?) ON CONFLICT(provider) DO UPDATE SET document=excluded.document').run('raspberry-pi',JSON.stringify(document));return document;}
  tick(){
    if(editionCompletion(this.metadata,this.jobs,this.status().editionId||'magpi-en').complete)return Promise.resolve({...this.status(),skipped:'completed-collection'});
    if(!this.monitors.publications().some(m=>m.enabled&&m.editionId===(this.status().editionId||'magpi-en'))||this.status().nextAttemptAt>this.clock())return Promise.resolve(this.status());
    return this.refresh();
  }
  refresh(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
  async run(){
    const previous=this.status(),now=this.clock(),retrievedAt=new Date(now).toISOString();
    try{
      const response=await this.fetchImpl(source,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'text/html'}});
      if(!response.ok||!response.headers.get('content-type')?.includes('text/html'))throw new Error('Invalid publisher response');
      let size=0;const chunks=[];for await(const chunk of response.body){size+=chunk.length;if(size>5242880)throw new Error('Publisher page too large');chunks.push(Buffer.from(chunk));}
      let records=parseRaspberryPiIndex(Buffer.concat(chunks).toString('utf8'),{source,checkedOn:retrievedAt.slice(0,10)});
      let edition=this.metadata.get('edition','magpi-en');
      if(!edition){
        const names=['raspberry pi official magazine','the magpi','magpi'];
        const publication=this.metadata.list('publication').find(p=>[p.document.title,...(p.document.aliases||[])].some(n=>names.includes(n.trim().toLowerCase())));
        const publicationId=publication?.id||'publisher-raspberry-pi';
        edition=this.metadata.list('edition').find(e=>e.document.publicationId===publicationId&&e.document.language==='en'&&e.document.label==='English'&&!e.document.market);
        const additions=[];
        if(!publication)additions.push({kind:'publication',id:publicationId,document:{title:'Raspberry Pi Official Magazine',aliases:['The MagPi','MagPi'],status:'publisher-verified'}});
        if(!edition)additions.push({kind:'edition',id:'magpi-en',document:{publicationId,label:'English',language:'en',market:null,status:'publisher-verified'}});
        if(additions.length)this.metadata.insertBatch(additions,{provider:'Raspberry Pi magazine publisher',record:source,retrievedAt});
        edition=edition||this.metadata.get('edition','magpi-en');
      }
      const editionId=edition.id,existing=this.metadata.list('issue').filter(i=>i.document.editionId===editionId);
      records=records.map(record=>({...record,id:existing.find(i=>i.document.number===record.number)?.id||record.id}));
      // Check the entire batch before writing. Never silently change an existing issue identity.
      for(const record of records){const old=this.metadata.get('issue',record.id);if(old&&(old.base.editionId!==editionId||old.base.number!==record.number||old.base.coverDate!==record.coverDate))throw new Error('Publisher identity conflict');}
      let added=0,updated=0;
      for(const record of records){const {number,coverDate,coverLabel,datePrecision,kind,status}=record;
        const document={editionId,number,coverDate,coverLabel,datePrecision,kind,status},old=this.metadata.get('issue',record.id);
        if(old&&Object.entries(document).every(([key,value])=>old.base[key]===value))continue;
        this.metadata.refresh('issue',record.id,document,{provider:'Raspberry Pi magazine publisher',record:record.source,retrievedAt},old?.revision||0);
        if(old)updated++;else added++;
      }
      return this.save({provider:'raspberry-pi',status:'refreshed',source,editionId,lastSuccessAt:now,lastAttemptAt:now,nextAttemptAt:now+86400000,records:records.length,added,updated,failures:0});
    }catch{
      const failures=(previous.failures||0)+1;
      return this.save({...previous,provider:'raspberry-pi',status:'refresh-failed',lastAttemptAt:now,nextAttemptAt:now+Math.min(86400000,3600000*2**Math.min(failures-1,5)),failures});
    }
  }
}
