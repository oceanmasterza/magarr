// The name a backup is shown and downloaded under, as Sonarr names its own: magarr_backup_v0.1.0_2026.12.24_22.56.11.zip
export function backupFileName(item,version=''){
 const made=new Date(item?.createdAt),pad=value=>String(value).padStart(2,'0'),extension=item?.encrypted?'.magarr':'.zip';
 if(Number.isNaN(made.getTime()))return String(item?.name||'backup')+(item?.encrypted?'':extension);
 const release=String(version||'').match(/\d+(?:\.\d+){0,3}/)?.[0];
 return 'magarr_backup_'+(release?'v'+release+'_':'')+[made.getFullYear(),pad(made.getMonth()+1),pad(made.getDate())].join('.')+'_'+[pad(made.getHours()),pad(made.getMinutes()),pad(made.getSeconds())].join('.')+extension;
}
