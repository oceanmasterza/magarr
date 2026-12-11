export async function readBoundedResponse(response,maxBytes){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new Error('Invalid response limit');
 if(Number(response.headers.get('content-length'))>maxBytes){await response.body?.cancel();throw new Error('Provider response exceeded limit');}
 if(!response.body)throw new Error('Provider response body missing');
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)throw new Error('Provider response exceeded limit');chunks.push(Buffer.from(value));}return Buffer.concat(chunks,size);}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
