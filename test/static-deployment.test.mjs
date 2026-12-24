import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixtureRequests} from './app-fixture.mjs';

test('running API serves its startup asset snapshot until the next deployment',async t=>{
 const folder=await mkdtemp(path.resolve('.static-deployment-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const webRoot=pathToFileURL(folder+path.sep);
 const assets=['api-client.js','magazine-search.css','folder-browser.js','form-controls.js','wanted-issues.js','issue-order.mjs','calendar-link.js','magazine-details.js','magazine-index.js','log-files.js','backup-names.mjs','magazine-add-form.js','poster-select.js','queue-rows.js','header-search-add.js','extra-file-settings.js','year-group-actions.js','library-watch-settings.js','queue-lifecycle.js','bulk-library-options.js','release-results.js','magarr-logo.png','magarr-icon.png','pack-review.js','connect-settings.js','download-client-settings.js','indexer-settings.js','issue-kind-controls.js','import-list-settings.js','publication-actions.js','library-reorganize.js','api-errors.js','import-errors.js','import-run.js','library-files.js','library-scan-text.js','acquisition-history.js','task-commands.js','table-preferences.js','calendar-options.js','issue-actions.js','magazine-add-recovery.js','download-progress.js','quality-order.js','auth-ui.js','magazine-add.js','root-folders.js','metadata-sources.js','irc-downloads.js','magazine-search.mjs','title-results.js','import-issue-choices.js','direct-feeds.js','opds.js','metadata-editor.js','discovery-providers.js','direct-downloads.js','index.html','app.js','telegram.js','calendar.mjs','display-preferences.mjs','style.css','bulk-import.js','source-search.js','relay-downloads.js','cover-recognition.js','import-recognition.js','media-management.js','quality-profiles.js','quality-definitions.js','custom-formats.js','metadata-settings.js','ui-settings.js','queue-import.js','manual-import-preview.js'];
 assets.push('settings-errors.js','settings-cards.js','tag-settings.js','general-settings.js','backups-page.js','record-names.js');
 const deploy=async version=>{
  for(const name of assets)await writeFile(path.join(folder,name),version+'-'+name);
  return fixtureRequests({webRoot});
 };
 const first=await deploy('old');
 const second=await deploy('new');
 for(const name of assets){
  const route=name==='index.html'?'/':name==='magarr-icon.png'?'/magarr-icon.png?v=20261204':'/'+name;
  assert.equal(String((await first(route)).body),'old-'+name);
  assert.equal(String((await second(route)).body),'new-'+name);
 }
});
