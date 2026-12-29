import http from 'node:http';
// A local stand-in for Prowlarr on 127.0.0.1. No live indexer is contacted.
// Each indexer: {id,name,protocol,categories,mode,delayMs,status,rows}.
//  mode 'ok' answers after delayMs, 'hang' accepts the request and never answers, 'error' answers with status (500).
//  rows(query,categories,offset) gives the releases of one page; left out, one magazine release is returned.
export async function mockProwlarr({indexers=[],port=0,disabled=[]}={}){
 const requests=[],sockets=new Set(),timers=new Set();
 const json=(res,value)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));};
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');requests.push(url);
  if(url.pathname==='/api/v1/indexer')return json(res,indexers.map(item=>({id:item.id,name:item.name||'Indexer '+item.id,enable:true,protocol:item.protocol||'torrent',capabilities:{categories:[{id:7000,subCategories:(item.categories||[7010]).filter(id=>id!==7000).map(id=>({id}))}]}})));
  if(url.pathname==='/api/v1/indexerstatus')return json(res,disabled.map(id=>({indexerId:id,disabledTill:new Date(Date.now()+3600000).toISOString()})));
  if(url.pathname!=='/api/v1/search'){res.writeHead(404);return res.end();}
  const id=Number(url.searchParams.get('indexerIds')),item=indexers.find(entry=>entry.id===id),query=url.searchParams.get('query')||'',categories=url.searchParams.getAll('categories').map(Number),offset=Number(url.searchParams.get('offset')||0);
  if(!item){res.writeHead(404);return res.end();}
  if(item.mode==='hang')return;
  const answer=()=>{
   if(item.mode==='error'){res.writeHead(item.status||500);return res.end('failed');}
   json(res,typeof item.rows==='function'?item.rows(query,categories,offset):offset?[]:[{indexerId:id,guid:id+'-'+query,title:'Garden Sample - January 2024 [ENG / PDF]',size:40000000,seeders:10}]);
  };
  if(!item.delayMs)return answer();
  const timer=setTimeout(()=>{timers.delete(timer);if(!res.destroyed)answer();},item.delayMs);timers.add(timer);
 });
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 return {
  requests,baseUrl:'http://127.0.0.1:'+server.address().port,
  searches:id=>requests.filter(url=>url.pathname==='/api/v1/search'&&(id===undefined||Number(url.searchParams.get('indexerIds'))===id)),
  close:()=>new Promise(resolve=>{for(const timer of timers)clearTimeout(timer);for(const socket of sockets)socket.destroy();server.close(()=>resolve());})
 };
}
