import path from 'node:path';
const flavor=value=>value.startsWith('/')&&!value.startsWith('//')?path.posix:path.win32;
export function validateMappings(mappings){
  if(!Array.isArray(mappings)||mappings.length>20)throw new Error('Invalid source mappings');
  const seen=new Set();
  for(const mapping of mappings){if(!mapping||typeof mapping.remote!=='string'||typeof mapping.local!=='string'||!flavor(mapping.remote).isAbsolute(mapping.remote)||!path.isAbsolute(mapping.local))throw new Error('Invalid source mapping paths');
    const f=flavor(mapping.remote),key=f===path.win32?f.normalize(mapping.remote).toLowerCase():f.normalize(mapping.remote);if(seen.has(key))throw new Error('Duplicate source mapping');seen.add(key);
  }
  return mappings;
}
export function mapSourcePath(value,mappings=[]){
  validateMappings(mappings);if(typeof value!=='string')throw new Error('Invalid client source path');
  const matches=[];
  for(const mapping of mappings){const f=flavor(mapping.remote);if(flavor(value)!==f||!f.isAbsolute(value))continue;const relative=f.relative(mapping.remote,value);if(relative==='..'||relative.startsWith('..'+f.sep)||f.isAbsolute(relative))continue;matches.push({mapping,relative});}
  matches.sort((a,b)=>b.mapping.remote.length-a.mapping.remote.length);
  if(!matches.length)return value;
  const {mapping,relative}=matches[0];const parts=relative.split(/[\\/]/).filter(Boolean);if(parts.some(x=>x==='..'||x.includes(':')))throw new Error('Invalid mapped source path');
  return path.resolve(mapping.local,...parts);
}
