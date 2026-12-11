import {randomBytes} from 'node:crypto';
const fail=code=>Object.assign(new Error(code),{code,status:400});
// Ephemeral search state contains Telegram pagination peers, never exposed to the browser.
export class TelegramPublicSearch{
 constructor({bridge,store,clock=Date.now}){Object.assign(this,{bridge,store,clock});this.searches=new Map();this.busy=false;this.cooldownUntil=0;}
 async search(input={}){
  if(this.busy)throw Object.assign(fail('telegram_busy'),{status:409});
  this.busy=true;
  try{
   for(const [key,value] of this.searches)if(value.expires<=this.clock())this.searches.delete(key);
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['query','groupId','cursor'].includes(k))||Object.keys(input).length!==1)throw fail('telegram_invalid_public_search');
   let key=input.cursor,state;
   if(key!==undefined){if(typeof key!=='string'||!(state=this.searches.get(key)))throw fail('telegram_public_cursor_expired');}
   else{
    let terms;
    if(input.groupId!==undefined){if(typeof input.groupId!=='string')throw fail('telegram_invalid_public_search');const group=this.store.searchGroup(input.groupId);if(!group)throw fail('telegram_unknown_search_group');terms=group.terms;}
    else{if(typeof input.query!=='string'||!input.query.trim()||input.query.trim().length>200)throw fail('telegram_invalid_public_search');terms=[input.query.trim()];}
    if(this.searches.size>=20)this.searches.delete(this.searches.keys().next().value);
    key=randomBytes(24).toString('base64url');state={terms:[...terms],pages:terms.map(()=>({offset:null,count:0,done:false})),next:0,seen:new Set(),expires:this.clock()+30*60000};this.searches.set(key,state);
   }
   const index=state.next,term=state.terms[index],page=state.pages[index];
   let result;
   if(this.cooldownUntil>this.clock())result={items:[],blocked:'telegram_flood_wait',quota:{waitTill:Math.ceil(this.cooldownUntil/1000)}};
   else try{result=await this.bridge.request('public-search',{query:term,offset:page.offset});}
   catch(error){
    if(error.code!=='telegram_flood_wait'||!Number.isSafeInteger(error.retryAfter)||error.retryAfter<1||error.retryAfter>2147483647)throw error;
    this.cooldownUntil=this.clock()+error.retryAfter*1000;
    result={items:[],blocked:'telegram_flood_wait',quota:{waitTill:Math.ceil(this.cooldownUntil/1000)}};
   }
   const items=[];
   for(const item of result.items||[]){if(!state.seen.has(item.id)){state.seen.add(item.id);items.push({...item,matchedTerm:term});}}
   if(!result.blocked){page.count++;page.done=!result.nextOffset||page.count>=10;page.offset=result.nextOffset||null;}
   const remaining=state.pages.map((p,i)=>i).filter(i=>!state.pages[i].done);
   state.next=remaining.find(i=>i>index)??remaining[0];
   const cursor=remaining.length?key:null;
   if(!cursor)this.searches.delete(key);
   return {items,cursor,terms:state.terms,term,quota:result.quota||null,blocked:result.blocked||null,coverage:'public-posts-partial',limitReached:state.pages.some(p=>p.count>=10&&p.offset),pageLimit:30,maxPagesPerTerm:10,expiresAt:new Date(state.expires).toISOString()};
  }finally{this.busy=false;}
 }
}
