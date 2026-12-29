// Which download clients and indexers keep failing, as upstream ProviderStatusServiceBase: each failure in a
// row makes Magarr wait longer before it asks again, and the first answer clears it. Kept in memory: after a
// restart the next poll or search finds out again.
const steps=[0,30,60,120,300];
const plain={unreachable:'It did not answer. Check the address and port, and that it is running.',tls:'The secure connection was refused. Check the certificate, or use http:// if it has no HTTPS.',unauthorized:'It refused the username, password or API key.',not_found:'Nothing answered at that address. Check the URL base.',redirect:'The address sends Magarr on to another address. Enter the address it answers on, with https:// if it uses HTTPS.',unsupported_version:'Its version is too old.',missing_plugin:'A required plugin is not enabled.',limit_reached:'The request limit of the account is used up.',unexpected_response:'It gave an answer Magarr did not expect.'};
export const failureText=reason=>plain[reason]||plain.unexpected_response;
export class SourceHealth{
 constructor({clock=Date.now,waitSeconds=steps}={}){Object.assign(this,{clock,waitSeconds});this.rows=new Map();this.answers=new Map();}
 // reason is one of the fixed words above; detail a short fixed phrase such as "HTTP 503". Never a URL or a secret.
 failed(id,{reason='unreachable',detail=''}={}){
  const now=this.clock(),row=this.rows.get(id)||{id,failures:0,firstFailureAt:now};
  row.failures++;row.lastFailureAt=now;row.reason=Object.hasOwn(plain,reason)?reason:'unexpected_response';row.detail=typeof detail==='string'&&/^[\w .-]{0,80}$/.test(detail)?detail:'';
  row.retryAt=now+1000*this.waitSeconds[Math.min(row.failures,this.waitSeconds.length-1)];this.rows.set(id,row);
  if(this.rows.size>500)this.rows.delete(this.rows.keys().next().value);
  return {...row};
 }
 succeeded(id){this.answers.delete(id);this.answers.set(id,this.clock());if(this.answers.size>500)this.answers.delete(this.answers.keys().next().value);return this.rows.delete(id);}
 // When it last answered, whoever asked: a poll, a search or a scheduled check. 0 when it has not answered since the start.
 answeredAt(id){return this.answers.get(id)??0;}
 // True while Magarr is waiting before it asks this client or indexer again.
 waiting(id){const row=this.rows.get(id);return !!row&&row.retryAt>this.clock();}
 retryAt(id){return this.rows.get(id)?.retryAt??0;}
 get(id){const row=this.rows.get(id);return row?{...row}:null;}
 // Rows of clients or indexers that no longer exist are dropped.
 keep(prefix,ids){const wanted=new Set(ids.map(id=>prefix+id));for(const map of [this.rows,this.answers])for(const id of map.keys())if(id.startsWith(prefix)&&!wanted.has(id))map.delete(id);}
 list(prefix=''){return [...this.rows.values()].filter(row=>row.id.startsWith(prefix)).map(row=>({...row}));}
}
// Wraps a client or indexer object: every call that reaches the network reports whether it was answered.
// classify(error) returns {reason,detail} for a failure of the connection itself and null for anything else.
export function watchHealth(target,health,id,classify){
 if(!health||!target||typeof target!=='object')return target;
 return new Proxy(target,{get(object,property){
  const value=Reflect.get(object,property,object);if(typeof value!=='function'||property==='constructor')return value;
  return (...args)=>{const result=value.apply(object,args);if(!result||typeof result.then!=='function')return result;
   return result.then(answer=>{health.succeeded(id);return answer;},error=>{const why=classify(error);if(why)health.failed(id,why);throw error;});};
 }});
}
