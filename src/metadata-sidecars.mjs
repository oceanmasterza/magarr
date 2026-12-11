import {realpath,lstat,writeFile,readFile,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isWithin} from './importer.mjs';
const xml=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
export function sidecarDocuments({publication,edition,issue,imported}){
 const metadata={schemaVersion:1,type:'magarr-issue',publicationId:publication.id||null,publication:publication.title,edition:edition.label,language:edition.language||'und',issueId:issue.id,number:issue.number||null,coverDate:issue.coverDate||null,coverLabel:issue.coverLabel||null,datePrecision:issue.datePrecision||'unknown',releaseDate:issue.releaseDate||null,releaseDateStatus:issue.releaseDateStatus||'unknown',issn:edition.issn||null,issnL:edition.issnL||null,summary:issue.summary||publication.summary||null,sha256:imported.sha256,format:path.extname(imported.destination).slice(1).toLowerCase()};
 const title=publication.title+' — '+(issue.coverLabel||issue.number||issue.id);
 return {'.magarr.json':JSON.stringify(metadata,null,2)+'\n','.opf':'<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="magarr-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>'+xml(title)+'</dc:title><dc:identifier id="magarr-id">'+xml(issue.id)+'</dc:identifier><dc:language>'+xml(edition.language||'und')+'</dc:language>'+(publication.publisher?'<dc:publisher>'+xml(publication.publisher)+'</dc:publisher>':'')+(issue.releaseDateStatus==='confirmed'&&issue.releaseDate?'<dc:date>'+xml(issue.releaseDate)+'</dc:date>':'')+'<meta name="magarr:coverDate" content="'+xml(issue.coverDate)+'"/><meta name="magarr:releaseDate" content="'+xml(issue.releaseDate)+'"/><meta name="magarr:releaseDateStatus" content="'+xml(issue.releaseDateStatus||'unknown')+'"/>'+(edition.issn?'<dc:identifier opf:scheme="ISSN" xmlns:opf="http://www.idpf.org/2007/opf">'+xml(edition.issn)+'</dc:identifier>':'')+'</metadata></package>\n'};
}
export async function writeMetadataSidecars({enabled=false,libraryRoot,publication,edition,issue,imported}){
 if(!enabled)return {enabled:false};
 try{const root=await realpath(libraryRoot),destination=await realpath(imported.destination);if(!isWithin(root,destination))throw Error('outside-root');const basename=destination.slice(0,-path.extname(destination).length),results=[];
  for(const [extension,content]of Object.entries(sidecarDocuments({publication,edition,issue,imported}))){const target=basename+extension;try{const info=await lstat(target);if(!info.isFile()||info.isSymbolicLink())throw Error('unsafe-existing-sidecar');results.push({format:extension,status:(await readFile(target,'utf8'))===content?'existing':'conflict-preserved'});continue;}catch(error){if(error.code!=='ENOENT')throw error;}
   const temporary=path.join(path.dirname(target),'.magarr-sidecar-'+randomUUID()+'.partial');await writeFile(temporary,content,{flag:'wx'});try{await link(temporary,target);results.push({format:extension,status:'created'});}catch(error){if(error.code==='EEXIST')results.push({format:extension,status:'conflict-preserved'});else throw error;}finally{await unlink(temporary);}
  }return {enabled:true,results};
 }catch{return {enabled:true,error:'sidecar-write-failed'};}
}
