const key='magarr-calendar-options-v1';
export const calendarOptionDefaults=Object.freeze({showUnmonitored:true,showCovers:false,showIssueDetails:true,showSpecialIcon:true,showCutoffUnmetIcon:true,fullColorEvents:true,colorAccessible:false});
export function calendarOptions(storage=globalThis.localStorage){try{const value=JSON.parse(storage?.getItem(key)||'{}');return {...calendarOptionDefaults,...Object.fromEntries(Object.entries(value).filter(([name,value])=>Object.hasOwn(calendarOptionDefaults,name)&&typeof value==='boolean'))};}catch{return {...calendarOptionDefaults};}}
export function saveCalendarOptions(patch,storage=globalThis.localStorage){if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.entries(patch).some(([name,value])=>!Object.hasOwn(calendarOptionDefaults,name)||typeof value!=='boolean'))throw Error('Invalid calendar options');const value={...calendarOptions(storage),...patch};storage?.setItem(key,JSON.stringify(value));return value;}
export function getStatusStyle(hasFile, downloading, isMonitored, isAvailable){
 if(downloading) return 'queue';
 if(hasFile && isMonitored) return 'downloaded';
 if(hasFile && !isMonitored) return 'unmonitored';
 if(isAvailable && isMonitored) return 'missingMonitored';
 if(!isMonitored) return 'missingUnmonitored';
 return 'continuing';
}
export function issueIsAvailable(issue, today){
 const date=issue?.document?.releaseDate||issue?.document?.coverDate;
 if(!date||!today) return false;
 if(/^\d{4}$/.test(date)) return date<=today.slice(0,4);
 if(/^\d{4}-\d{2}$/.test(date)) return date<=today.slice(0,7);
 return date.slice(0,10)<=today;
}
export function calendarEntryPresentation({owned=false,downloading=false,monitored=false,available=false,kind='regular',cutoffUnmet=false}={},options=calendarOptionDefaults){
 const status=getStatusStyle(owned,downloading,monitored,available);
 const labels={queue:'Downloading',downloaded:'Downloaded',unmonitored:'Unmonitored',missingMonitored:'Missing',missingUnmonitored:'Unmonitored',continuing:'Continuing'};
 const className=['calendar-issue',status];
 if(options.fullColorEvents) className.push('fullColor');
 if(options.colorAccessible) className.push('colorImpaired');
 return {statusLabel:labels[status],className:className.join(' '),markers:[...(options.showSpecialIcon&&kind!=='regular'?['Special']:[]),...(options.showCutoffUnmetIcon&&cutoffUnmet?['Cutoff unmet']:[])],showCover:options.showCovers,showDetails:options.showIssueDetails,hidden:!options.showUnmonitored&&!monitored,style:{}};
}
export function renderCalendarOptions(parent,{onChange=()=>{},storage=globalThis.localStorage}={}){const panel=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Calendar options';panel.append(summary);const labels={showUnmonitored:'Show unmonitored issues',showCovers:'Show magazine covers',showIssueDetails:'Show issue details',showSpecialIcon:'Show special issue labels',showCutoffUnmetIcon:'Show cutoff unmet labels',fullColorEvents:'Use full event colors',colorAccessible:'Use accessible blue/orange colors'};const inputs=new Map();for(const [name,title]of Object.entries(labels)){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=calendarOptions(storage)[name];input.onchange=()=>onChange(saveCalendarOptions({[name]:input.checked},storage));label.append(input,document.createTextNode(title));panel.append(label);inputs.set(name,input);}const reset=document.createElement('button');reset.type='button';reset.textContent='Reset calendar options';reset.onclick=()=>{const value=saveCalendarOptions(calendarOptionDefaults,storage);for(const [name,input]of inputs)input.checked=value[name];onChange(value);};panel.append(reset);parent.append(panel);return panel;}
