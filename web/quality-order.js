const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function qualityOrderControls(form,profile,accepted){
 const section=el('fieldset'),legend=el('legend','Quality order and upgrade cutoff'),enabled=el('input'),label=el('label',' Prefer document formats in this order'),list=el('div'),cutoff=el('select'),increment=el('input');enabled.type='checkbox';enabled.checked=Array.isArray(profile.formatOrder);label.prepend(enabled);section.append(legend,label,el('p','Highest quality is at the top. Group equivalent formats to give them equal preference; upgrades within a group require a better custom score.'),list);
 const initial=[...(profile.formatOrder||profile.formats)].reverse(),seen=new Set();let groups=[];
 for(const format of initial){if(seen.has(format))continue;const members=profile.formatGroups?.find(g=>g.includes(format))||[format],group=initial.filter(f=>members.includes(f));group.forEach(f=>seen.add(f));groups.push(group);}
 function draw(){
  const previousCutoff=cutoff.value||profile.formatCutoff,previousGroup=groups.find(g=>g.includes(previousCutoff))||[];
  const allowed=Object.keys(accepted).filter(k=>accepted[k].checked);groups=groups.map(g=>g.filter(f=>allowed.includes(f))).filter(g=>g.length);for(const f of allowed)if(!groups.some(g=>g.includes(f)))groups.push([f]);list.replaceChildren();
  for(const [index,group]of groups.entries()){
   const row=el('div'),name=group.map(f=>f.toUpperCase()).join(' / '),up=el('button','↑'),down=el('button','↓');up.type=down.type='button';up.setAttribute('aria-label','Move '+name+' higher');down.setAttribute('aria-label','Move '+name+' lower');up.disabled=index===0;down.disabled=index===groups.length-1;
   up.onclick=()=>{[groups[index-1],groups[index]]=[groups[index],groups[index-1]];draw();};down.onclick=()=>{[groups[index+1],groups[index]]=[groups[index],groups[index+1]];draw();};row.append(el('span',name+' '),up,down);
   if(index>0){const merge=el('button','Group with above');merge.type='button';merge.setAttribute('aria-label','Group '+name+' with above');merge.onclick=()=>{groups[index-1].push(...group);groups.splice(index,1);draw();};row.append(merge);}
   if(group.length>1){const split=el('button','Separate formats');split.type='button';split.setAttribute('aria-label','Separate '+name);split.onclick=()=>{groups.splice(index,1,...group.map(f=>[f]));draw();};row.append(split);}
   list.append(row);
  }
  const previous=allowed.includes(previousCutoff)?previousCutoff:previousGroup.find(f=>allowed.includes(f));cutoff.replaceChildren();for(const group of groups){const o=el('option',group.map(f=>f.toUpperCase()).join(' / '));o.value=group.includes(previous)?previous:group[0];o.selected=group.includes(previous);cutoff.append(o);}list.hidden=cutoff.disabled=!enabled.checked;
 }
 const cutoffLabel=el('label','Upgrade until format group');cutoffLabel.append(cutoff);section.append(cutoffLabel);increment.type='number';increment.min='1';increment.max='1000';increment.value=String(profile.minimumUpgradeScore||1);increment.required=true;const incLabel=el('label','Minimum custom score improvement');incLabel.append(increment);section.append(incLabel);form.append(section);enabled.onchange=draw;for(const input of Object.values(accepted))input.addEventListener('change',draw);draw();
 return document=>{document.minimumUpgradeScore=Number(increment.value);if(enabled.checked){document.formatOrder=groups.flat().reverse();document.formatCutoff=cutoff.value;const equivalent=groups.filter(g=>g.length>1).map(g=>[...g].reverse());if(equivalent.length)document.formatGroups=equivalent;else delete document.formatGroups;}else{delete document.formatOrder;delete document.formatCutoff;delete document.formatGroups;}return document;};
}
