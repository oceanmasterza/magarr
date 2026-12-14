// Optional smoke test: make Playwright available on NODE_PATH and run with Node 24.
// Every request is intercepted; no listener, service, user data or client is needed.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {magazineFixture} from '../test/app-fixture.mjs';

const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1280,height:860},serviceWorkers:'block'});
 page.setDefaultTimeout(4000);
 const {request,queued,searches,scans}=magazineFixture();
 const errors=[],calls=[];
 let signedOut=false,setup=false;
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!=='https://fixture.invalid'||!url.pathname.startsWith('/app/')){
   errors.push('Unexpected origin or path: '+url.pathname);
   return route.abort();
  }
  const path=url.pathname.slice('/app/api/v1/'.length);
  if(url.pathname.startsWith('/app/api/')){
   calls.push(path);
   if(path==='session'&&req.method()==='DELETE'){
    signedOut=true;
    return route.fulfill({json:{authenticated:false}});
   }
   if(path==='session'&&signedOut)return route.fulfill({status:401,json:{error:'authentication_required'}});
   if(path==='auth/options'&&setup)return route.fulfill({json:{setupRequired:true,passwordEnabled:false}});
   if(path==='acquisition-history')return route.fulfill({json:{
    items:[{title:'Atlas 12',eventType:'imported',protocol:'manual',event:'Imported',at:0}],
    eventTypes:['imported'],publications:[],typeNotice:'Fixture'
   }});
   if(path.startsWith('covers/'))return route.fulfill({status:404});
   if(path==='tags')return route.fulfill({json:{items:[{id:'a',label:'Science',publicationIds:['pub0']}]}});
   if(path==='metadata-coverage')return route.fulfill({json:{notice:'Fixture coverage',sourceProviders:[],automaticRefresh:{supported:false}}});
   if(path==='publication-discovery')return route.fulfill({json:{items:[{id:'existing',title:'Atlas',source:'Fixture'}]}});
   if(path==='metadata-sources/identity')return route.fulfill({json:{items:[]}});
  }
  const response=await request(url.pathname+url.search,req.method(),req.postData());
  if(response.status>=400)errors.push(url.pathname+' '+response.status);
  await route.fulfill(response);
 });
 const button=name=>page.getByRole('button',{name,exact:true});
 const content=page.locator('#content');
 const ready=async view=>{
  await page.locator(`body[data-view="${view}"] #content[aria-busy="false"]`).waitFor();
  assert.equal(await page.locator('#message').textContent(),'');
 };
 const visit=async view=>{
  await page.evaluate(target=>location.hash=target,view);
  await ready(view.split('/')[0]);
 };
 const fits=async label=>{
  const dimensions=await page.evaluate(()=>({width:innerWidth,actual:document.documentElement.scrollWidth}));
  assert.equal(dimensions.actual,dimensions.width,label+' page width '+JSON.stringify(dimensions));
 };
 await page.goto('https://fixture.invalid/app/');
 await ready('magazines');
 await fits('Desktop library');
 assert.equal(await page.locator('.publication-tile').count(),4);
 assert.equal(await page.locator('button button').count(),0);
 assert.match(await page.locator('[data-publication-id=pub0]').textContent(),/1 \/ 12 issues/);
 await button('Select Atlas').click();
 await button('Select Beacon').click();
 await button('Clear selection').click();
 assert.ok(await page.locator('.poster-select-bar').isHidden());
 await page.locator('.publication-open').first().click();
 await ready('publication');
 assert.ok(page.url().endsWith('#publication/pub0'));
 await fits('Magazine details');
 await page.goBack();
 await ready('magazines');
 await page.getByLabel('View',{exact:true}).selectOption('Table');
 await page.getByLabel('Filter by tag').selectOption('a');
 assert.equal(await content.locator('tbody tr').count(),1);
 await page.getByLabel('Filter magazines').fill('none');
 await button('Clear filters').click();
 assert.equal(await content.locator('tbody tr').count(),4);
 await page.getByLabel('View',{exact:true}).selectOption('Posters');
 await button('Add New').last().click();
 await ready('add');
 await page.getByLabel('Magazine name').fill('Atlas');
 await button('Search').click();
 await page.getByLabel('Matching magazines').selectOption('existing');
 await button('Open magazine').click();
 await ready('publication');
 await page.setViewportSize({width:360,height:780});
 await fits('Mobile magazine details');
 await button('Menu').click();
 assert.equal(await button('Menu').getAttribute('aria-expanded'),'true');
 await page.keyboard.press('Escape');
 assert.equal(await button('Menu').getAttribute('aria-expanded'),'false');
 await button('Menu').click();
 await button('Wanted').click();
 await ready('backlog');
 await fits('Wanted');
 await page.getByLabel('Saved table filter').selectOption('monitored-missing');
 await button('Select this page').click();
 await button('Search selected').click();
 assert.deepEqual(queued,[]);
 await button('Confirm automatic searches').click();
 await content.getByText(/searches queued;/).waitFor();
 assert.ok(queued.includes('issue3')&&!queued.includes('issue6')&&!queued.includes('issue1'));
 await content.locator('[data-issue-id=issue3]').getByText('Interactive search').click();
 await ready('search');
 await page.getByLabel('Filter releases').waitFor();
 assert.equal(searches[0].issueId,'issue3');
 await fits('Interactive search');
 await visit('library');
 await fits('Files');
 await button('Match issue').click();
 await page.getByLabel('Issue for untracked.pdf').waitFor();
 assert.ok(await button('Register existing file').isDisabled());
 await button('Refresh & Scan').click();
 await content.getByText('running',{exact:true}).waitFor();
 assert.deepEqual(scans,['manual']);
 await visit('queue');
 await content.locator('.queue-progress').waitFor();
 await fits('Queue');
 assert.equal(await content.locator('progress').getAttribute('value'),'42');
 await visit('acquisitions');
 await fits('History');
 await visit('calendar');
 await page.getByLabel('Cover month').fill('2026-12');
 await page.getByLabel('Cover month').dispatchEvent('change');
 await fits('Mobile calendar');
 await page.getByLabel('Calendar view').selectOption('Agenda');
 assert.equal(await content.locator('.calendar-issue').count(),35);
 await page.getByLabel('Calendar date source').selectOption('release');
 assert.match(await content.getByText('Export calendar').getAttribute('href'),/basis=release/);
 await visit('catalogue');
 await fits('Issues');
 await visit('magazines');
 await fits('Mobile library');
 const before=calls.length;
 await visit('settings');
 await fits('Settings index');
 await page.locator('.settings-tile').filter({hasText:'Appearance and display'}).click();
 await page.getByLabel('Theme').selectOption('Light');
 await fits('Light theme');
 assert.deepEqual(calls.slice(before).filter(path=>!path.startsWith('covers/')),[]);
 await visit('settings/monitoring');
 await button('Edit monitoring').first().waitFor();
 assert.equal(calls.includes('indexers'),false);
 await button('Edit monitoring').first().click();
 await page.locator('dialog[open] form').waitFor();
 await button('Close').click();
 await page.setViewportSize({width:800,height:700});
 await fits('Tablet monitoring');
 await button('Sign out').click();
 await button('Sign in').waitFor();
 await page.setViewportSize({width:320,height:720});
 await fits('Sign in');
 await button('Forgot password?').click();
 await page.locator('#recovery-form').waitFor();
 await fits('Password reset');
 setup=true;
 await page.reload();
 await button('Create Magarr login').waitFor();
 await fits('Account setup');
 assert.deepEqual(errors,[]);
 console.log('Chromium app checks passed: library, selection, deep links, Add New, Wanted, search, Files, queue, history, calendar, issues, navigation, settings, sign-out, login, recovery and setup.');
}catch(error){
 const page=browser.contexts()[0]?.pages()[0];
 if(page)console.error(await page.evaluate(()=>({route:location.hash,message:document.querySelector('#message')?.textContent,heading:document.querySelector('h1')?.textContent})));
 throw error;
}finally{await browser.close();}
