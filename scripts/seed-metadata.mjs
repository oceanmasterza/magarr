import {readFile,mkdir} from 'node:fs/promises';
import {MetadataStore} from '../src/metadata-store.mjs';
await mkdir('runtime',{recursive:true});
const store=new MetadataStore('runtime/metadata.sqlite');
try {
  const {issues}=JSON.parse(await readFile('data/verified-issues.json','utf8'));
  const provenance={provider:'Raspberry Pi magazine publisher',record:issues[0].source,retrievedAt:issues[0].checkedOn+'T00:00:00Z'};
  const insert=(kind,id,document,source)=>{if(!store.get(kind,id))store.refresh(kind,id,document,source,0);};
  insert('publication','pilot-magpi',{title:'Raspberry Pi Official Magazine',aliases:['The MagPi','MagPi'],status:'pilot'},provenance);
  insert('edition','magpi-en',{publicationId:'pilot-magpi',label:'English',language:'en',market:null,status:'pilot'},provenance);
  const ns=issues.find(i=>i.publicationId==='pilot-new-scientist');
  const pc=issues.find(i=>i.publicationId==='pilot-pc-gamer');
  if(pc){const source={provider:'Pocketmags UK edition listing',record:pc.source,retrievedAt:pc.checkedOn+'T00:00:00Z'};
    insert('publication','pilot-pc-gamer',{title:'PC Gamer',aliases:[],publisher:'Future',status:'pilot'},source);
    insert('edition','pc-gamer-uk',{publicationId:'pilot-pc-gamer',label:'UK',language:'en',market:'GB',status:'distributor-verified'},source);
  }
  if(ns){const source={provider:'New Scientist publisher shop',record:ns.source,retrievedAt:ns.checkedOn+'T00:00:00Z'};
    insert('publication','pilot-new-scientist',{title:'New Scientist',aliases:[],status:'pilot'},source);
    insert('edition','new-scientist-unresolved',{publicationId:'pilot-new-scientist',label:'English; market unresolved',language:'en',market:null,status:'unresolved'},source);
  }
  const extraEditions={'pilot-linux-format':{id:'linux-format-en-unresolved',title:'Linux Format',aliases:[],provider:'Pocketmags publisher preview; local PDF inspection'},'pilot-bbc-history':{id:'bbc-history-unresolved',title:'BBC History Magazine',aliases:['BBC History'],provider:'HistoryExtra publisher archive'},'pilot-science-focus':{id:'science-focus-unresolved',title:'BBC Science Focus',aliases:['BBC Focus BBC Science Focus'],provider:'BBC Science Focus publisher'}};
  for(const [publicationId,details] of Object.entries(extraEditions)){
    const record=issues.find(i=>i.publicationId===publicationId);if(!record)continue;
    const source={provider:details.provider,record:record.source,retrievedAt:record.checkedOn+'T00:00:00Z'};
    insert('publication',publicationId,{title:details.title,aliases:details.aliases,status:'pilot'},source);
    insert('edition',details.id,{publicationId,label:'English; market unresolved',language:'en',market:null,status:'unresolved'},source);
  }
  for(const record of issues) {
    const {number,coverDate,coverLabel,datePrecision,kind,status}=record;
    if(record.editionId)insert('edition',record.editionId,{publicationId:record.publicationId,label:record.edition,language:record.language,market:record.market||null,status:record.status},{provider:record.sourceProvider,record:record.source,retrievedAt:record.checkedOn+'T00:00:00Z'});
    const editionId=record.editionId||(record.publicationId==='pilot-magpi'?'magpi-en':record.publicationId==='pilot-new-scientist'?'new-scientist-unresolved':record.publicationId==='pilot-pc-gamer'?'pc-gamer-uk':extraEditions[record.publicationId]?.id||null);
    if(!editionId)throw new Error('No explicit edition mapping for seed publication');
    insert('issue',record.id,{editionId,number,coverDate,coverLabel,datePrecision,kind,status},{provider:record.sourceProvider|| (record.publicationId==='pilot-magpi'?provenance.provider:record.publicationId==='pilot-pc-gamer'?'Pocketmags UK edition listing':extraEditions[record.publicationId]?.provider||'New Scientist publisher shop'),record:record.source,retrievedAt:record.checkedOn+'T00:00:00Z'});
  }
  console.log(JSON.stringify({schemaVersion:1,publications:store.list('publication').length,editions:store.list('edition').length,issues:store.list('issue').length}));
}finally{store.close();}
