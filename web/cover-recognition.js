import {rankImportPublications} from './import-recognition.js';
const magarrServer='magarr-server';
export function renderCoverRecognitionSettings({api,el}){
 const panel=el('details'),summary=el('summary','Cover reading'),notice=el('p'),form=el('form'),enabled=el('input'),automatic=el('input'),endpoint=el('input'),token=el('input'),lan=el('input'),ours=el('input'),imports=el('input'),own=[],save=el('button','Save cover reading'),test=el('button','Test connection');let revision=0,oursField;
 panel.append(summary,el('p','Reads the front page of a PDF to find or confirm the magazine, issue and month. Only an image of the front page is sent to the server chosen here; the file itself and your library stay on this PC. Suggestions need review, and a cover date is not treated as a release date.'),form,notice);notice.setAttribute('role','status');
 enabled.type=automatic.type=lan.type=ours.type=imports.type='checkbox';token.type='password';token.autocomplete='new-password';token.placeholder='Leave blank to keep the saved API key';endpoint.placeholder='https://covers.example.com';
 for(const [label,input] of [['Enable cover reading',enabled],['Read covers automatically when a file name is not enough',automatic],['Check the cover after each import and note the result in History',imports],['Use the Magarr server',ours],['Cover recognition server URL',endpoint],['Cover recognition API key',token],['Allow HTTP on a trusted local network',lan]]){const field=el('label',label);input.setAttribute('aria-label',label);field.append(input);form.append(field);if([endpoint,token,lan].includes(input))own.push(field);if(input===ours)oursField=field;}
 save.type='submit';test.type='button';form.append(save,test);
 const showOwn=()=>own.forEach(field=>field.hidden=ours.checked);ours.onchange=showOwn;
 const load=data=>{revision=data.revision;enabled.checked=data.enabled;automatic.checked=data.automaticFallback;imports.checked=data.checkImports;oursField.hidden=!data.magarrServer;ours.checked=data.endpoint===magarrServer;endpoint.value=ours.checked?'':data.endpoint;showOwn();lan.checked=data.allowInsecureLan;token.value='';};
 const controls=[enabled,automatic,imports,ours,endpoint,token,lan,save,test];controls.forEach(c=>c.disabled=true);notice.textContent='Loading cover server settings…';api('cover-recognition').then(data=>{load(data);notice.textContent='';}).catch(e=>notice.textContent=e.message).finally(()=>controls.forEach(c=>c.disabled=false));
 form.onsubmit=async event=>{event.preventDefault();save.disabled=test.disabled=true;try{load(await api('cover-recognition/settings',{method:'PUT',body:JSON.stringify({expectedRevision:revision,enabled:enabled.checked,automaticFallback:automatic.checked,checkImports:imports.checked,endpoint:ours.checked?magarrServer:endpoint.value.trim(),token:token.value,allowInsecureLan:lan.checked})}));notice.textContent='Cover reading settings saved.';}catch(e){notice.textContent=e.message;}finally{save.disabled=test.disabled=false;}};
 test.onclick=async()=>{test.disabled=true;notice.textContent='Checking saved server settings…';try{const data=await api('cover-recognition/test',{method:'POST',body:'{}'});notice.textContent=data.ready?['Server reachable.',[data.models?.ocr,data.models?.vision].filter(Boolean).join(', ')].filter(Boolean).join(' Models: '):'Server is not ready.';}catch(e){notice.textContent=e.message;}finally{test.disabled=false;}};
 panel.append(identityPanel(api,el));
 return panel;
}
export function coverProposal(result,catalogue){
 const title=String(result.publicationTitle||''),candidates=rankImportPublications(title,catalogue.publications,{query:title});
 return {title,coverLabel:result.issueLabel||result.issueNumber&&('Issue '+result.issueNumber)||result.coverDate||'',coverDate:result.coverDate||'',number:result.issueNumber||'',language:result.language||'',candidates};
}
export function renderCoverAnalysis({api,el,file,catalogue,isCurrent,onApply,getRevision=()=>0}){
 const section=el('div'),button=el('button','Read front cover with AI'),notice=el('p'),results=el('div');let running=false;
 button.type='button';button.setAttribute('aria-label','Read front cover with AI for '+file.relativePath);notice.setAttribute('role','status');section.append(button,notice,results);
 const run=async()=>{if(running||!isCurrent())return;const revision=getRevision();running=true;button.disabled=true;results.replaceChildren();notice.textContent='Reading the first-page image with the configured OCR and vision server…';try{
  const data=await api('cover-recognition/analyze',{method:'POST',body:JSON.stringify({relativePath:file.relativePath})});if(!isCurrent()||revision!==getRevision())return;const proposal=coverProposal(data,catalogue);
  notice.textContent='Cover suggestion: '+(data.publicationTitle||'Title unknown')+' · '+(proposal.coverLabel||'Issue unknown')+'. Model confidence: '+Math.round((data.confidence||0)*100)+'% (not a verification).';
  if(data.preview){
   const img=el('img');img.width=160;img.alt='Rendered front cover';
   img.src=(document.querySelector('meta[name=magarr-base]')?.content||'')+'/api/v1/cover-recognition/preview/'+data.sourceSha256;
   results.append(img,el('p','ISSN candidates: '+(data.issns?.join(', ')||'None verified')));
  }
  if(data.references){
   if(data.references.length){
    results.append(el('strong','From the identity database'));
    for(const row of data.references){
     const line=el('p',[row.source,row.title,row.edition,row.publisher,row.issns.join(', ')].filter(Boolean).join(' · '));
     if(row.url){const link=el('a',' Source');link.href=row.url;link.rel='noreferrer';link.target='_blank';line.append(link);}
     results.append(line);
    }
   }
   results.append(identityEditor(api,el,data.publicationTitle));
  }
  if(data.publicationTitle){
   const title=el('input'),lookup=el('button','Look up ISSN online'),sources=el('div');
   title.value=data.publicationTitle;title.maxLength=100;title.setAttribute('aria-label','Public magazine title for ISSN lookup');
   lookup.type='button';sources.setAttribute('role','status');
   lookup.onclick=async()=>{
    lookup.disabled=true;sources.replaceChildren(el('p','Checking serial records…'));
    try{
     const name=title.value.trim();
     const info=await api('cover-recognition/serials',{method:'POST',body:JSON.stringify({title:name})});
     if(!isCurrent()||title.value.trim()!==name)return;
     sources.replaceChildren(el('p',info.items.length?'Review the country and print or digital edition before using an ISSN.':'No matching serial identifiers found.'));
     for(const x of info.items){
      const link=el('a',x.source+' · '+x.title);link.href=x.url;link.target='_blank';link.rel='noopener noreferrer';
      const line=el('p');line.append(link);sources.append(line);
      for(const id of x.ids){
       const note=data.issns?.includes(id)?'also found locally':data.issns?.length?'different from local evidence':'online only';
       sources.append(el('p',id+' · '+note+(x.editionWarning?' · title or market differs':'')));
      }
     }
     if(info.unavailable.length)sources.append(el('p','Unavailable: '+info.unavailable.join(', ')));
    }catch{sources.replaceChildren(el('p','Lookup unavailable. Check the title and retry shortly.'));}
    finally{lookup.disabled=false;}
   };
   title.oninput=()=>sources.replaceChildren();
   results.append(el('p','Only the title below goes to Wikipedia and Wikidata when you click lookup.'),title,lookup,sources);
  }
  results.append(el('p','Cover date: '+(data.coverDate||'Unknown')+' · Release date: '+(data.releaseDate||'Unknown')));
  for(const evidence of data.evidence||[])results.append(el('p','Cover text: '+evidence));for(const warning of data.warnings||[])results.append(el('p',warning));
  if(data.publicationTitle){const apply=el('button','Review cover suggestion');apply.type='button';apply.setAttribute('aria-label','Review cover suggestion for '+file.relativePath);apply.onclick=()=>{if(isCurrent()&&revision===getRevision())onApply(proposal,data);};results.append(apply);}
 }catch(e){if(isCurrent())notice.textContent=e.code==='cover_still_running'?e.message:'Cover recognition unavailable: '+e.message;}finally{running=false;button.disabled=false;}};
 button.onclick=run;return {element:section,button,run};
}
function identityEditor(api,el,title='',onSaved=()=>{}){
 const box=el('details'),note=el('p'),save=el('button','Save confirmed identity'),fields={};
 note.setAttribute('role','status');save.type='button';
 box.append(el('summary','Remember a magazine identity'),el('p','Check the masthead and edition first. Use a separate record for each market or medium. Only add identifiers you have verified. Saving does not import any files.'));
 for(const [key,label] of [['title','Canonical magazine title'],['edition','Edition, country and medium'],['publisher','Publisher'],['aliases','Other title spellings (separate with semicolons)'],['masthead','Distinctive masthead text'],['issns','Confirmed ISSNs (comma separated)']]){
  const field=el('label',label),input=el('input');input.maxLength=key==='aliases'?1000:180;input.setAttribute('aria-label',label);
  if(key==='title')input.value=title;
  fields[key]=input;field.append(input);box.append(field);
 }
 const confirm=el('input'),label=el('label',' I verified this identity');confirm.type='checkbox';label.append(confirm);
 box.append(label,save,note);
 save.onclick=async()=>{
  if(!confirm.checked||!fields.title.value.trim()){note.textContent='Enter the title and confirm your review first.';return;}
  const data=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value.trim()]));
  data.aliases=data.aliases.split(';').map(s=>s.trim()).filter(Boolean);
  data.issns=data.issns.toUpperCase().split(/[,\s]+/).filter(Boolean);
  save.disabled=true;
  try{
   await api('cover-recognition/identities',{method:'POST',body:JSON.stringify({...data,confirmed:true})});
   confirm.checked=false;note.textContent='Saved on this PC. Run recognition again to apply it.';onSaved();
  }catch{note.textContent='Could not save. Check the title and ISSN checksums (0000-0000 format).';}
  finally{save.disabled=false;}
 };
 return box;
}
function identityPanel(api,el){
 const panel=el('details'),summary=el('summary','Magazine identity database'),q=el('input'),find=el('button','Find identities'),note=el('p'),items=el('div');
 q.placeholder='Title, publisher, ISSN or masthead';q.setAttribute('aria-label','Search magazine identities');
 find.type='button';note.setAttribute('role','status');
 const draw=async()=>{
  find.disabled=true;
  try{
   const r=await api('cover-recognition/identities?q='+encodeURIComponent(q.value.trim()));
   note.textContent=Object.entries(r.counts).map(([s,n])=>s+' '+n).join(' · ')+' — '+r.total+' matches'+(r.total>50?' (first 50 shown)':'');
   items.replaceChildren();
   for(const row of r.items){
    const entry=el('div');entry.append(el('strong',row.title),el('p',[row.source,row.edition,row.publisher,row.aliases.join(', '),row.masthead,row.issns.join(', ')].filter(Boolean).join(' · ')));
    if(row.source==='reviewed'){
     const remove=el('button','Remove saved identity');remove.type='button';
     remove.onclick=async()=>{if(!window.confirm('Remove the reviewed identity for '+row.title+'?'))return;
      try{await api('cover-recognition/identities',{method:'DELETE',body:JSON.stringify({id:row.id})});await draw();}
      catch{note.textContent='Could not remove this record.';}
     };entry.append(remove);
    }
    items.append(entry);
   }
  }catch{note.textContent='The identity database is unavailable.';}finally{find.disabled=false;}
 };
 const findRow=el('div');findRow.className='path-row';findRow.append(q,find);panel.append(summary,el('p','Search the magazines Magarr can recognize from a cover. A blank search lists the ones you confirmed.'),findRow,note,identityEditor(api,el,'',()=>{q.value='';draw();}),items);
 panel.ontoggle=()=>{if(panel.open)draw();};find.onclick=draw;
 return panel;
}
