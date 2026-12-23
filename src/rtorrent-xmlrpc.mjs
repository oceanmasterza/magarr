const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const named=/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;

function decodeText(value){
  if(value.includes('<'))throw new Error('Invalid rTorrent response');
  return value.replace(named,(match,name,dec,hex)=>{
    if(name)return entities[name];
    const code=hex?Number.parseInt(hex,16):Number(dec);
    if(!Number.isInteger(code)||code<0||code>0x10FFFF||code>=0xD800&&code<=0xDFFF)throw new Error('Invalid rTorrent response');
    return String.fromCodePoint(code);
  });
}

function xmlText(value){return String(value).replace(/[&<>]/g,char=>char==='&'?'&amp;':char==='<'?'&lt;':'&gt;');}

function xmlValue(value){
  if(Buffer.isBuffer(value))return `<base64>${value.toString('base64')}</base64>`;
  if(typeof value==='string')return `<string>${xmlText(value)}</string>`;
  if(typeof value==='boolean')return `<boolean>${value?1:0}</boolean>`;
  if(typeof value==='number'){if(!Number.isSafeInteger(value))throw new Error('Invalid rTorrent value');return `<i8>${value}</i8>`;}
  if(Array.isArray(value))return `<array><data>${value.map(item=>`<value>${xmlValue(item)}</value>`).join('')}</data></array>`;
  if(value&&typeof value==='object')return `<struct>${Object.entries(value).map(([key,item])=>`<member><name>${xmlText(key)}</name><value>${xmlValue(item)}</value></member>`).join('')}</struct>`;
  throw new Error('Invalid rTorrent value');
}

export function encodeXmlRpc(method,params=[]){
  if(typeof method!=='string'||!params||!Array.isArray(params))throw new Error('Invalid rTorrent call');
  return `<?xml version="1.0" encoding="UTF-8"?><methodCall><methodName>${xmlText(method)}</methodName><params>${params.map(param=>`<param><value>${xmlValue(param)}</value></param>`).join('')}</params></methodCall>`;
}

export function encodeXmlRpcResponse(value){
  return `<?xml version="1.0" encoding="UTF-8"?><methodResponse><params><param><value>${xmlValue(value)}</value></param></params></methodResponse>`;
}

export function encodeXmlRpcFault(code,message){
  return `<?xml version="1.0" encoding="UTF-8"?><methodResponse><fault><value>${xmlValue({faultCode:code,faultString:String(message)})}</value></fault></methodResponse>`;
}

class Parser{
  constructor(xml){this.s=xml;this.i=0;this.depth=0;}
  skip(){const s=this.s;let i=this.i;while(i<s.length&&s.charCodeAt(i)<=32)i++;this.i=i;}
  starts(text){return this.s.startsWith(text,this.i);}
  expect(text){this.skip();if(!this.starts(text))throw new Error('Invalid rTorrent response');this.i+=text.length;}
  finishTag(){const end=this.s.indexOf('>',this.i);if(end<0||this.s.slice(this.i,end).includes('<'))throw new Error('Invalid rTorrent response');const self=this.s[end-1]==='/';this.i=end+1;return self;}
  open(name){this.expect('<'+name);const self=this.finishTag();if(self)throw new Error('Invalid rTorrent response');}
  rawUntil(end){const at=this.s.indexOf(end,this.i);if(at<0)throw new Error('Invalid rTorrent response');const text=this.s.slice(this.i,at);this.i=at+end.length;return text;}
  enter(){if(++this.depth>12)throw new Error('Invalid rTorrent response');}
  leave(){this.depth--;}
  integer(text){const value=text.trim();if(!/^-?\d+$/.test(value))throw new Error('Invalid rTorrent response');const number=Number(value);if(!Number.isSafeInteger(number))throw new Error('Invalid rTorrent response');return number;}
  typed(){
    this.skip();
    if(this.starts('<string/>')){this.i+=9;return '';}
    if(this.starts('<string')){this.open('string');return decodeText(this.rawUntil('</string>'));}
    // xmlrpc-c's Apache dialect sends 64-bit integers as <ex:i8> and nil as <ex:nil/>.
    if(this.starts('<ex:nil')){this.expect('<ex:nil');if(!this.finishTag())this.expect('</ex:nil>');return null;}
    if(this.starts('<i4')||this.starts('<i8')||this.starts('<ex:i8')||this.starts('<int')){const tag=this.starts('<i4')?'i4':this.starts('<i8')?'i8':this.starts('<ex:i8')?'ex:i8':'int';this.open(tag);return this.integer(this.rawUntil(`</${tag}>`));}
    if(this.starts('<boolean')){this.open('boolean');const value=this.integer(this.rawUntil('</boolean>'));if(value!==0&&value!==1)throw new Error('Invalid rTorrent response');return value===1;}
    if(this.starts('<double')){this.open('double');const value=Number(this.rawUntil('</double>').trim());if(!Number.isFinite(value))throw new Error('Invalid rTorrent response');return value;}
    if(this.starts('<base64')){this.open('base64');return Buffer.from(this.rawUntil('</base64>').replace(/\s/g,''),'base64');}
    if(this.starts('<nil')){this.expect('<nil');if(!this.finishTag())this.expect('</nil>');return null;}
    if(this.starts('<array'))return this.array();
    if(this.starts('<struct'))return this.struct();
    throw new Error('Invalid rTorrent response');
  }
  value(){
    this.skip();
    if(!this.starts('<value'))return this.typed();
    this.expect('<value');
    if(this.finishTag())return '';
    // XML-RPC: a value with no type element is a string, whitespace included.
    const at=this.i;this.skip();
    if(this.starts('</value>')){this.i+=8;return '';}
    if(!this.starts('<')){this.i=at;return decodeText(this.rawUntil('</value>'));}
    const value=this.typed();
    this.expect('</value>');
    return value;
  }
  array(){
    this.enter();this.open('array');this.skip();
    if(this.starts('</array>')){this.i+=8;this.leave();return [];}
    this.expect('<data');
    if(this.finishTag()){this.expect('</array>');this.leave();return [];}
    const values=[];
    for(;;){this.skip();if(this.starts('</data>'))break;if(values.length>100000)throw new Error('Invalid rTorrent response');values.push(this.value());}
    this.i+=7;this.expect('</array>');this.leave();return values;
  }
  struct(){
    this.enter();this.expect('<struct');
    if(this.finishTag()){this.leave();return {};}
    const value={};
    for(;;){
      this.skip();if(this.starts('</struct>'))break;
      this.open('member');this.open('name');const key=decodeText(this.rawUntil('</name>'));
      if(Object.hasOwn(value,key))throw new Error('Invalid rTorrent response');
      value[key]=this.value();this.expect('</member>');
    }
    this.i+=9;this.leave();return value;
  }
}

function document(xml){
  if(typeof xml!=='string'||!xml||xml.length>16*1024*1024||xml.includes('<!DOCTYPE')||xml.includes('<!ENTITY'))throw new Error('Invalid rTorrent response');
  return new Parser(xml.replace(/^\uFEFF/,''));
}

export function decodeXmlRpc(xml){
  const p=document(xml);
  p.skip();if(p.starts('<?xml')){p.expect('<?xml');const end=p.s.indexOf('?>',p.i);if(end<0)throw new Error('Invalid rTorrent response');p.i=end+2;}
  p.open('methodResponse');p.skip();
  if(p.starts('<fault')){
    p.open('fault');const fault=p.value();p.expect('</fault>');p.expect('</methodResponse>');
    const error=new Error('rTorrent fault');
    error.faultCode=fault?.faultCode;error.faultString=typeof fault?.faultString==='string'?fault.faultString:'';
    throw error;
  }
  p.skip();if(p.starts('<params/>')){p.i+=9;p.expect('</methodResponse>');return null;}
  p.open('params');p.skip();
  if(p.starts('</params>')){p.expect('</params>');p.expect('</methodResponse>');return null;}
  p.open('param');const value=p.value();p.expect('</param>');p.expect('</params>');p.expect('</methodResponse>');
  return value;
}

export function decodeXmlRpcCall(xml){
  const p=document(xml);
  p.skip();if(p.starts('<?xml')){p.expect('<?xml');const end=p.s.indexOf('?>',p.i);if(end<0)throw new Error('Invalid rTorrent response');p.i=end+2;}
  p.open('methodCall');p.open('methodName');const method=decodeText(p.rawUntil('</methodName>'));
  p.skip();const params=[];
  if(p.starts('<params')){
    p.open('params');
    for(;;){p.skip();if(p.starts('</params>'))break;p.open('param');params.push(p.value());p.expect('</param>');}
    p.i+=9;
  }
  p.expect('</methodCall>');
  return {method,params};
}
