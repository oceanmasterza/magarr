import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve('.'),assets=JSON.parse(await readFile('dotnet/ArrBridge/obj/project.assets.json','utf8'));
const manifest=JSON.parse(await readFile('assessment/upstream-manifest.json','utf8'));
const commit=manifest.find(x=>x.repo==='Sonarr/Sonarr').commit;
const packages=[];
for(const [identity,library] of Object.entries(assets.libraries)){
 if(library.type!=='package')continue;
 const directory=path.join(root,'runtime/nuget',library.path),nuspec=library.files.find(f=>f.endsWith('.nuspec'));if(!nuspec)throw new Error('Package specification missing');
 const xml=await readFile(path.join(directory,nuspec),'utf8');
 const license=/<license\b[^>]*type="([^"]+)"[^>]*>([^<]+)<\/license>/.exec(xml);
 const [id,version]=identity.split('/');
 const archive=path.join(directory,`${id.toLowerCase()}.${version.toLowerCase()}.nupkg`);
 const actualSha512=createHash('sha512').update(await readFile(archive)).digest('base64');
 const recordedArchiveHash=(await readFile(archive+'.sha512','utf8')).trim(),cacheMetadata=JSON.parse(await readFile(path.join(directory,'.nupkg.metadata'),'utf8'));
 if(actualSha512!==recordedArchiveHash||cacheMetadata.contentHash!==library.sha512)throw new Error('Restored package cache checksum mismatch: '+id);
 const packageRecord={id,version,sha512:library.sha512,archiveVerified:true,archiveSha512:actualSha512,licenseType:license?.[1]||'unspecified',license:license?.[2]||null,copyright:xml.match(/<copyright>([^<]*)<\/copyright>/)?.[1]||null,licenseUrl:xml.match(/<licenseUrl>([^<]*)<\/licenseUrl>/)?.[1]||null,authors:xml.match(/<authors>([^<]*)<\/authors>/)?.[1]||null,projectUrl:xml.match(/<projectUrl>([^<]*)<\/projectUrl>/)?.[1]||null,noticeFiles:[]};
 packages.push(packageRecord);
 if(id==='System.Data.SQLite'&&version==='2.0.4'&&packageRecord.copyright==='Public Domain'){
  packageRecord.supplementalEvidence={
   declaration:'Public Domain',basis:'Copyright field in the verified restored NuGet package; no SPDX license element is present',
   upstreamCopyrightUrl:'https://system.data.sqlite.org/home/doc/trunk/www/copyright.wiki',
   reviewedAt:'2026-12-03',
   scope:'Core System.Data.SQLite.dll only. Upstream separately identifies MS-PL SQL Generation code in the Linq and EF6 assemblies; neither assembly is in this package.',
   packageAssemblies:library.files.filter(f=>f.endsWith('.dll')),
   sourceRevisionVerified:false
  };
 }
 const notices=library.files.filter(f=>/(?:^|\/)(?:licen[cs]e|notice|copying|copyright)(?:[._-][^/]*)?$/i.test(f)&&!f.endsWith('/'));
 for(const [index,relativeName] of notices.entries()){
  const filename=path.resolve(directory,relativeName),relative=path.relative(directory,filename);if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Unsafe package notice path');
  const target=`licenses/packages/${id}-${version}-notice-${index+1}.txt`;await mkdir('licenses/packages',{recursive:true});await copyFile(filename,target);packageRecord.noticeFiles.push({source:relativeName,file:target,sha256:createHash('sha256').update(await readFile(filename)).digest('hex')});
 }
 if(license?.[1]==='file'){
  const filename=path.resolve(directory,license[2]),relative=path.relative(directory,filename);if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Unsafe package license path');
  await mkdir('licenses/packages',{recursive:true});const target=`licenses/packages/${id}-${version}.txt`;await copyFile(filename,path.join(root,target));if(!packageRecord.noticeFiles.some(f=>f.source===license[2]))packageRecord.noticeFiles.push({source:license[2],file:target,sha256:createHash('sha256').update(await readFile(filename)).digest('hex')});
 }
}
await mkdir('licenses',{recursive:true});await copyFile('runtime/sonarr-spike/LICENSE.md','licenses/Sonarr-GPL-3.0.txt');
await writeFile('assessment/bridge-dependencies.json',JSON.stringify({schemaVersion:1,generatedAt:new Date().toISOString(),upstream:{repository:'https://github.com/Sonarr/Sonarr',commit,licenseFile:'licenses/Sonarr-GPL-3.0.txt',sourcePreparation:'scripts/Prepare-ArrSource.ps1'},packages:packages.sort((a,b)=>a.id.localeCompare(b.id))},null,2)+'\n');
const notice=`Magarr arr feed parser bridge\n\nIncludes unmodified Sonarr RSS/Newznab parser source files and related types, plus Sonarr.Common.\nUpstream: https://github.com/Sonarr/Sonarr/tree/${commit}\nLicense text: licenses/Sonarr-GPL-3.0.txt\nSource preparation: scripts/Prepare-ArrSource.ps1\nThe explicit linked source list is in dotnet/ArrBridge/ArrBridge.csproj.\nMagarr's LanguageLookup.cs replaces only the name-lookup dependency used by the parser.\n\nNuGet package metadata (exact restored versions):\n${packages.map(p=>`${p.id} ${p.version}: ${p.licenseType} ${p.license||'UNRESOLVED'}`).join('\n')}\n\nThis inventory is not a completed distribution clearance. Package license files are copied where provided. Additional commit-pinned upstream notices and package mappings are in licenses/upstream/manifest.json, generated by scripts/collect-upstream-notices.mjs. IPAddressRange uses separately identified upstream version-tag evidence. Remaining provenance, corresponding-source delivery and redistribution review are still required before public distribution.\n`;
await writeFile('THIRD-PARTY-NOTICES.txt',notice);
await writeFile('THIRD-PARTY-NOTICES.txt','\nSupplemental package evidence:\n'+packages.filter(p=>p.supplementalEvidence).map(p=>`${p.id} ${p.version}: ${p.supplementalEvidence.declaration} declared in package copyright metadata. See assessment/bridge-dependencies.json for scope and the official copyright page. Exact source revision remains unverified.`).join('\n')+'\n',{flag:'a'});
console.log(JSON.stringify({packages:packages.length,unspecified:packages.filter(p=>p.licenseType==='unspecified').map(p=>p.id),imageSharpPresent:packages.some(p=>p.id==='SixLabors.ImageSharp')}));
