import {readFileSync,writeFileSync} from 'node:fs';
const ui='web/download-client-settings.js',test='test/download-client-settings-ui.test.mjs';
let src=readFileSync(ui,'utf8');
const i=src.indexOf("policy.append(el('p',kind.value==='flood'"),j=src.indexOf('policyFields.directory=',i);
if(i<0||j<i)throw Error('Expected policy');
src=src.slice(0,i)+`
   const placement={
    flood:'Flood uses the tag magarr when supported. Otherwise the download directory separates magazines from other files. Seed time is measured from completion.',
    aria2:'Aria2 has no category or label. Use a dedicated download directory. A seed ratio of zero stops seeding on completion.',
    rtorrent:'rTorrent uses the ruTorrent label magarr and a separate download directory.',
    transmission:'Transmission uses the label magarr and a separate download directory.',
    deluge:'Deluge uses the Label plugin label magarr and a separate download directory.',
    qbittorrent:'qBittorrent uses the category and tag magarr and this save path.'
   };
   policy.append(el('p',placement[kind.value]),el('p','Leave seed limits blank for unlimited seeding. Magarr keeps the torrent and original data after import, even when a seed goal is met.'));
   `+src.slice(j);
src=src.replace("policyFields.remove=input(policy,'Remove torrent and data after seeding goals','','checkbox');policyFields.remove.checked=item.removeCompleted===true;",'')
 .replace('entry.removeCompleted=policyFields.remove.checked===true;','entry.removeCompleted=false;')
 .replace('removeCompleted:item.removeCompleted===true','removeCompleted:false');
if(src.includes('policyFields.remove'))throw Error('Unexpected reference');
let tests=readFileSync(test,'utf8');
tests=tests.replaceAll("label(form,'Remove torrent and data after seeding goals').checked=true;","assert.doesNotMatch(form.textContent,/Remove torrent and data/);")
 .replaceAll('assert.equal(item.removeCompleted,true);','assert.equal(item.removeCompleted,false);');
writeFileSync(ui,src);
writeFileSync(test,tests);
