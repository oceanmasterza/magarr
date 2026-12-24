// The layout of every Settings tab that lists things: a card for each, a "+" card to add one, and a window to edit one.
const make=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
export function cardGrid(){return make('div',undefined,'settings-cards');}
// labels: [text, kind] pairs; kind is '', 'good', 'warning' or 'danger'.
export function settingsCard({name,label,labels=[],onOpen}){
 const card=make('article',undefined,'settings-card'),open=make('button',name,'link-button settings-card-name'),row=make('div',undefined,'settings-card-labels');
 open.type='button';open.setAttribute('aria-label',label||'Edit '+name);open.onclick=onOpen;
 for(const [text,kind] of labels)row.append(make('span',text,kind?'pill '+kind:'pill'));
 card.append(open,row);return card;
}
export function addCard(title,onClick){const add=make('button','+','settings-card settings-card-add');add.type='button';add.title=title;add.setAttribute('aria-label',title);add.onclick=onClick;return add;}
export function helpText(text){return make('p',text,'help-text');}
// A field with its name, and one line of help under it when the name does not say enough.
export function formRow(parent,title,node,help){const label=make('label',title,node.type==='checkbox'?'form-row check-row':'form-row');label.append(node);node.fieldLabel=label;parent.append(label);if(help){node.fieldHelp=helpText(help);parent.append(node.fieldHelp);}return node;}
export function modalForm(title,className=''){
 const dialog=make('dialog',undefined,('modal '+className).trim()),form=make('form',undefined,'arr-form'),header=make('header',undefined,'modal-header'),body=make('div',undefined,'modal-body'),footer=make('footer',undefined,'modal-footer'),status=make('p',undefined,'form-status');
 status.setAttribute('role','status');header.append(make('h2',title));form.append(header,body,footer);dialog.append(form);dialog.onclose=()=>dialog.remove();
 return {dialog,form,body,footer,status,show(){body.append(status);document.body.append(dialog);dialog.showModal();}};
}
export function footerButton(text,{className='',title='',type='button'}={}){const button=make('button',text,className);button.type=type;if(title)button.title=title;return button;}
