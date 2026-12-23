const text=(value,max=300)=>typeof value==='string'?value.slice(0,max):null;
const number=value=>Number.isSafeInteger(value)&&value>=0?value:null;
export function eventSnapshot(job){
 const protocol=['torrent','usenet','direct','manual','telegram','irc','relay'].includes(job.protocol)?job.protocol:'unknown',file=job.import||job.inspection||{};
 return {title:text(job.title),issueId:text(job.issueId,128),protocol,state:text(job.state,60),indexerId:number(job.indexerId),provider:['mega','pixeldrain','mediafire','https','telegram','irc','relay'].includes(job.provider)?job.provider:null,client:protocol==='torrent'?'qBittorrent':protocol==='usenet'?'SABnzbd':null,profileId:text(job.qualityProfile?.id,128),profileName:text(job.qualityProfile?.name,100),format:['pdf','epub','cbz','cbr'].includes(file.format)?file.format:null,size:number(file.size),pages:number(file.pages)};
}
