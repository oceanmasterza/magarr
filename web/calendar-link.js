// Sonarr's "iCal Link" dialog: the address a calendar app subscribes to. The app cannot sign in, so the address
// carries the API key.
export function calendarFeedUrl({origin,base='',apiKey,unmonitored=false,basis='cover'}){
 return origin+base+'/feed/v1/calendar/magarr.ics?unmonitored='+(unmonitored?'true':'false')+'&basis='+(basis==='release'?'release':'cover')+'&apikey='+encodeURIComponent(apiKey);
}
export async function openCalendarLink({api,appBase='',basis='cover',unmonitored=false,document=globalThis.document,location=globalThis.location,navigator=globalThis.navigator}){
 const el=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
 const dialog=el('dialog',undefined,'calendar-link'),form=el('form'),include=el('input'),dates=el('select'),address=el('input'),copy=el('button','Copy'),subscribe=el('a','Open in calendar app'),close=el('button','Close'),status=el('p');
 form.className='arr-form';include.type='checkbox';include.checked=unmonitored;address.readOnly=true;address.setAttribute('aria-label','iCal Feed');copy.type=close.type='button';status.setAttribute('role','status');
 for(const [value,text] of [['cover','Cover dates'],['release','Release dates']]){const option=el('option',text);option.value=value;dates.append(option);}
 dates.value=basis==='release'?'release':'cover';
 const row=(caption,control,help)=>{const line=el('div',undefined,'form-row'),label=el('label',caption);if(control.type==='checkbox'){line.classList?.add('check-row');}label.append(control);line.append(label);if(help)line.append(el('small',help,'muted'));return line;};
 const feed=el('div',undefined,'input-row');feed.append(address,copy,subscribe);
 const feedRow=el('div',undefined,'form-row'),feedLabel=el('label','iCal Feed');feedRow.append(feedLabel,feed);
 form.append(row('Include Unmonitored',include),row('Dates',dates),feedRow,status);
 const actions=el('div',undefined,'actions');actions.append(close);
 dialog.append(el('h2','Magarr Calendar Feed'),form,actions);
 let apiKey='';
 const draw=()=>{
  if(!apiKey){address.value='';copy.disabled=true;subscribe.removeAttribute?.('href');return;}
  address.value=calendarFeedUrl({origin:location.origin,base:appBase,apiKey,unmonitored:include.checked,basis:dates.value});
  copy.disabled=false;subscribe.href=address.value.replace(/^https?:/,'webcal:');
 };
 include.onchange=dates.onchange=draw;
 copy.onclick=async()=>{if(!address.value)return;try{await navigator.clipboard.writeText(address.value);status.textContent='Copied';}catch{address.select?.();status.textContent='Press Ctrl+C to copy';}};
 address.onfocus=()=>address.select?.();
 close.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove();
 draw();document.body.append(dialog);dialog.showModal();
 try{apiKey=String((await api('auth/api-key')).apiKey||'');if(!apiKey)throw Error('The API key is not available.');draw();}
 catch(error){status.textContent=error.message;}
 return {dialog,controls:{include,dates,address,copy,subscribe,close,status}};
}
