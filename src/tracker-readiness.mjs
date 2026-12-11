import {readBoundedResponse} from './bounded-response.mjs';

export async function trackerReadiness(connections,fetchImpl=fetch){
 const config=await connections.prowlarr();
 const response=await fetchImpl(config.baseUrl+'/api/v1/indexer',{headers:{'X-Api-Key':config.apiKey},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error('Indexer inventory unavailable');
 const rows=JSON.parse((await readBoundedResponse(response,4194304)).toString('utf8'));
 if(!Array.isArray(rows)||rows.length>1000)throw new Error('Invalid indexer inventory');
 const selected=rows.find(row=>row.id===connections.indexerId);
 if(!selected)return {status:'tracker-missing',guidance:'The selected tracker ID is not configured in Prowlarr.'};
 if(selected.enable!==true)return {status:'tracker-disabled',guidance:'Enable the selected tracker in Prowlarr before searching.'};
 if(selected.protocol!=='torrent')return {status:'tracker-wrong-protocol',guidance:'Select a torrent indexer for the torrent adapter.'};
 const category=connections.category||7010;
 const hasMagazine=(rows,depth=0)=>Array.isArray(rows)&&depth<8&&rows.some(row=>row.id===category||hasMagazine(row.subCategories,depth+1));
 const supportsMagazines=hasMagazine(selected.capabilities?.categories);
 // Explicit projection: indexer fields contain credentials and private URLs.
 return {status:supportsMagazines?'tracker-configured':category===7010?'magazine-category-unconfirmed':'search-category-unconfirmed',indexerId:selected.id,category,trackerName:typeof selected.name==='string'?selected.name.slice(0,120):'Selected tracker',guidance:supportsMagazines?'Search category '+category+' is advertised. A live search is still required; freeleech and account access are not verified.':'Prowlarr does not advertise search category '+category+' for this tracker. Check its category mapping before the pilot.'};
}
