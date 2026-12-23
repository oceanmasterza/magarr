import {identityKey} from './identity-store.mjs';
import {printedIssns,colophonTitle,serialBarcode} from './gpu-cover.mjs';

// This adapter accepts local OCR bounding boxes. It does not receive a filename.
const key=s=>identityKey(s);
function firstLine(boxes){
 const candidates=boxes.filter(b=>b.y<710&&b.h>=19&&b.c>.5&&/\p{L}{2}/u.test(b.t)&&!/(?:^www|\.com\b|(?:19|20)\d\d|^\d+$|^(?:the|free|special|issue|new|plus|digital|magazine)$)/i.test(b.t));
 const rank=b=>b.h*(1.15-b.y/850)*Math.min(1,b.w/260)*Math.max(.5,b.c);
 return candidates.sort((a,b)=>rank(b)-rank(a))[0]?.t||'';
}
export function readLocalEvidence(boxes,{head='',pages=[],ids=[],raw={}}){
 const text=boxes.map(b=>b.t).join('\n');
 const embedded=[...ids,head,...pages].join('\f');
 const codes=raw.codes||[];
 return {text,embedded,codes,first:firstLine(boxes),boxes,head,pages,ids};
}
export function localMastheadIndex(store){
 const {names,ids}=store.rows();
 // Bucket normalized titles by their first five characters so each page only
 // needs to check the titles that can begin at a given offset.
 const prefixes=new Map();
 for(const label of names.keys()){
  if(label.length<5||label.length>70)continue;
  const start=label.slice(0,5);
  if(!prefixes.has(start))prefixes.set(start,[]);
  prefixes.get(start).push(label);
 }
 function hits(s){
  const out=new Set();
  for(let i=0;i<=s.length-5;i++){
   const pool=prefixes.get(s.slice(i,i+5));
   if(pool)for(const label of pool)if(s.startsWith(label,i))out.add(label);
  }
  return out;
 }
 return evidence=>{
  const {first,embedded,text,codes,head,pages,boxes}=evidence;
  const imprint=colophonTitle(embedded);
  if(imprint)return {title:imprint,reason:'Publication statement'};
  const printed=[...new Set([...printedIssns(text+'\n'+embedded),...codes.map(serialBarcode).filter(Boolean)])];
  for(const line of evidence.ids){
   const m=line.match(/^\s*([\p{L}\p{N}][\p{L}\p{N}\p{M} ’'!,&:+-]{1,55}?)\s*(?:®|™)?\s*(?:VOLUME [^(]+)?\((?:USPS[^()]{0,32})?ISSN\b/iu);
   if(m&&printedIssns(line).length&&m[1].trim().split(/\s+/).length<=7)return {title:m[1].trim(),reason:'Publication statement'};
  }
  const bySerial=new Set(printed.flatMap(id=>ids.get(id)||[]));
  const top=boxes.filter(b=>b.y<610),cover=key(top.map(b=>b.t).join(' '));
  const coverHits=hits(cover),frontHits=hits(key(head.slice(0,900)));
  const headerCounts=new Map();
  for(const page of pages){
   for(const k of hits(key(page)))headerCounts.set(k,1+(headerCounts.get(k)||0));
  }
  const domainHits=new Set(),frequencies=new Map();
  for(const [,label] of (text+'\n'+head+'\n'+pages.join('\n')).matchAll(/\b(?:www\.)?([a-z0-9-]{4,})\.(?:com|org|net|co\.uk|ca|au)\b/ig)){
   const id=label.toLowerCase();frequencies.set(id,1+(frequencies.get(id)||0));
   domainHits.add(key(label));domainHits.add(key(label.replace(/^the/i,'')));
  }
  const domains=[...frequencies].sort((a,b)=>b[1]-a[1]);
  const primary=domains[0]?.[0]||'',freq=domains[0]?.[1]||0;
  const baseDomain=key(primary.replace(/^the/i,''));
  const distinctive=freq>=3&&freq>=(domains[1]?.[1]||0)*1.5&&!/(?:publishing|media|magazines|magazinesdirect|subscriptions|press|books|group|facebook|twitter|instagram|google|amazon|youtube|pinterest|hearst)$/i.test(primary);
  if(distinctive&&baseDomain.length>=4&&(freq>=8||primary.startsWith('the')||cover.includes(baseDomain)||key(head.slice(0,350)).includes(baseDomain))){
   const labels=(names.get(baseDomain)||[]).filter(r=>key(r.title)===baseDomain);
   const title=labels[0]?.title||primary.replace(/^the(?=.{4})/,'The ');
   if(!bySerial.size||labels.some(r=>bySerial.has(r)))return {title,reason:'Dominant publication domain'};
  }
  const large=top.filter(b=>b.h>=45&&b.c>.55&&!/(?:^the$|^free$|20\d\d|^[\d\W]+$)/i.test(b.t));
  const pieces=new Set();
  for(let i=0;i<Math.min(10,large.length);i++){
   let combined='';
   for(const item of large.slice(i,i+5)){
    combined+=key(item.t);
    if(combined.length>=6&&names.has(combined))pieces.add(combined);
   }
  }
  const seen=new Set([...pieces,...coverHits,...frontHits,...domainHits,...top.map(b=>key(b.t)),...headerCounts.keys(),...Array.from(bySerial,r=>key(r.title))]);
  const candidates=[];
  for(const k of seen){
   const records=names.get(k);
   if(!records||k.length<3)continue;
   const count=headerCounts.get(k)||0;
   const printedName=top.find(b=>key(b.t)===k);
   const main=key(first)===k,logo=printedName&&printedName.h>=55;
   if(/^(january|february|march|april|may|june|july|august|september|october|november|december|volume|issue|magazine|contents|weekly|monthly|copyright|publishing|international)$/.test(k))continue;
   const strong=count>=4&&k.length>=7;
   const domain=domainHits.has(k)&&(k===baseDomain&&distinctive||cover.includes(k));
   const inTop=coverHits.has(k);
   const inFront=frontHits.has(k);
   for(const r of records){
    const serial=bySerial.has(r);
    const segmented=pieces.has(k);
    const canonical=key(r.title)===k;
    if(!canonical&&!serial&&!main&&!logo&&!segmented)continue;
    if(!serial&&!segmented&&!strong&&!logo&&!main&&!domain&&!(inTop&&k.length>=8))continue;
    const score=(serial?140:0)+(segmented?49:0)+(canonical?5:0)+(main?44:0)+(logo?28:0)+(domain?46:0)+(inTop?17:0)+(inFront?7:0)+Math.min(32,count*4)+Math.min(k.length,24)+(r.source==='reviewed'?12:0);
    candidates.push({score,title:r.title,reason:serial?'Local ISSN matched a reference':domain?'Publication domain':strong?'Recurring page text':'Cover text'});
   }
  }
  candidates.sort((a,b)=>b.score-a.score);
  const winner=candidates[0];
  if(winner&&winner.score>=51)return winner;
  return {title:first,reason:'OCR layout'};
 };
}
