import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRelease} from '../src/matcher.mjs';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';

// Findings of an independent review of the matcher. Synthetic catalogue.
const mk=(id,pub,title,extra)=>({id,publicationId:pub,publicationTitle:title,publicationAliases:[],edition:'UK',language:'en',kind:'regular',status:'publisher-verified',...extra});
const catalogue=[
 mk('elle-mar','elle','Elle',{coverDate:'2026-03',number:'350'}),
 mk('cl-12','cl','Country Living',{number:'12'}),
 mk('cl-13','cl','Country Living',{number:'13',coverLabel:'January 2022'}),
 mk('wired-mar','wired','Wired',{coverDate:'2026-03'}),
 mk('time-mar','time','Time',{coverDate:'2026-03'}),
 mk('nyer-16','nyer','The New Yorker',{coverDate:'2026-03-16'}),
 mk('home-apr','home','Homes Monthly',{coverDate:'2026-04-02',publicationFrequency:'monthly'}),
 mk('home-may','home','Homes Monthly',{coverDate:'2026-05',publicationFrequency:'monthly'}),
 mk('spec-mar','spec','Spectator Sample',{coverDate:'2026-03',publicationFrequency:'weekly'}),
 mk('spec-0404','spec','Spectator Sample',{coverDate:'2026-04-04',publicationFrequency:'weekly'}),
 mk('pair-0402','pair','Pair Sample',{coverDate:'2026-04-02'}),
 mk('pair-0416','pair','Pair Sample',{coverDate:'2026-04-16',status:'catalogue-unverified'}),
 mk('next-jun','next','Next Sample',{coverDate:'2026-06',status:'forecast'})
];
const assume={assumeUntaggedLanguage:true};
const resolve=(title,preference=assume)=>resolveRelease({title,size:5e7},catalogue,preference);

test('a release that names a year does not match an undated issue on its number alone',()=>{
 for(const title of ['Country Living UK - No 12 - December 2021 PDF','Country Living UK - Issue 12 2019 PDF']){
  const result=resolve(title);assert.equal(result.issueId,null,title);assert.equal(result.decision,'review',title);
 }
 assert.equal(resolve('Country Living UK - No 12 PDF').issueId,'cl-12');                 // no year named: the number identifies it
 assert.equal(resolve('Country Living UK - No 13 - January 2022 PDF').issueId,'cl-13');  // the issue's own label agrees on the year
 assert.equal(resolve('Country Living UK - No 13 - January 2021 PDF').issueId,null);
});

test('extra title words and other countries after the title are a different magazine or edition',()=>{
 for(const title of ['Elle New Zealand - March 2026 PDF','Elle Digital Photographer March 2026 PDF','Elle Summer Living March 2026 PDF','Elle Magazine Decoration March 2026 PDF','Elle All Stars March 2026 PDF','Elle New Homes March 2026 PDF','Elle True Crime March 2026 PDF','Elle Middle School March 2026 PDF','Elle France - March 2026 PDF','Elle Italia Marzo 2026 PDF','Elle Presents Weddings March 2026 PDF'])
  for(const preference of [assume,{...assume,publicationId:'elle',edition:'UK',language:'en'}]){
   const result=resolve(title,preference);assert.equal(result.issueId,null,title);assert.equal(result.decision,'rejected',title+' '+result.reasons);
  }
 // A region tag that no catalogue edition of the title carries is rejected, not left for review.
 for(const title of ['Elle USA - March 2026 PDF','Elle Australia - March 2026 PDF','Time Magazine Europe - March 2026 PDF']){
  const result=resolve(title);assert.equal(result.decision,'rejected',title);assert.ok(result.reasons.includes('edition-mismatch'),title);
 }
 // The words stay usable where they are issue details.
 for(const [title,id] of [['Elle UK - March 2026 PDF','elle-mar'],['Elle - March 2026 True PDF','elle-mar'],['Elle Magazine UK March 2026 Digital Edition PDF','elle-mar'],['Elle Digital Edition March 2026 PDF','elle-mar'],['Elle 2026-03 PDF','elle-mar'],['Elle #350 March 2026 PDF','elle-mar'],['Time Magazine - March 2026 PDF','time-mar'],['New Yorker - 16 March 2026 PDF','nyer-16']])
  assert.equal(resolve(title).issueId,id,title);
});

test('a day-dated release and a month-dated issue only meet when the magazine is known not to be weekly',()=>{
 for(const title of ['Wired UK - 7 March 2026 PDF','Wired UK - 21 March 2026 PDF']){const result=resolve(title);assert.equal(result.issueId,null,title);assert.equal(result.decision,'review',title);}
 assert.equal(resolve('Wired UK - March 2026 PDF').issueId,'wired-mar');
 assert.equal(resolve('Homes Monthly - 9 May 2026 PDF').issueId,'home-may');       // monthly: the day is incidental
 assert.equal(resolve('Homes Monthly - April 2026 PDF').issueId,'home-apr');
 assert.equal(resolve('Spectator Sample - 7 March 2026 PDF').issueId,null);        // weekly: never by month
 assert.equal(resolve('Spectator Sample - April 2026 PDF').issueId,null);
 assert.equal(resolve('Spectator Sample - 4 April 2026 PDF').issueId,'spec-0404');
 assert.equal(resolve('New Yorker - March 2026 PDF').issueId,'nyer-16');           // frequency unknown, the only issue that month
 assert.equal(resolve('Pair Sample - April 2026 PDF').issueId,null);               // frequency unknown, two issues that month (one unverified)
 assert.equal(resolve('Pair Sample - 2 April 2026 PDF').issueId,'pair-0402');
});

test('a release matching a forecast issue says so',()=>{
 const result=resolve('Next Sample - June 2026 PDF');
 assert.equal(result.decision,'catalogue-matched');assert.equal(result.issueId,'next-jun');assert.deepEqual(result.reasons,['forecast-issue-period-matched']);
});

test('background searches cannot push out results the user may still grab',async()=>{
 const issue={id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'}};
 const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pub',label:'English',language:'en'}}]:kind==='publication'?[{id:'pub',document:{title:'Garden Sample',aliases:[]}}]:[issue]};
 const wanted={title:'Garden Sample - January 2024 [ENG / PDF]',size:40000000,seeders:10};
 let now=0,batch=0;
 const rows=()=>{batch++;return [{...wanted,indexerId:1,guid:'wanted-'+batch},...Array.from({length:520},(_,n)=>({title:'Unrelated Book '+n+' [ENG / PDF]',size:40000000,seeders:1,indexerId:1,guid:batch+'-'+n}))];};
 const service=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},clock:()=>now,client:{indexers:async()=>[{id:1,name:'One',category:7010}],search:async()=>rows()}});
 const mine=await service.search({query:'Garden Sample',indexerId:'all'});
 assert.equal(mine.items.length,500);
 for(let run=0;run<12;run++){
  now+=6000;const background=await service[run%2?'rss':'search']({query:'Garden Sample',indexerId:'all'},run%2?undefined:{automatic:true});
  // A background search keeps only what it may act on.
  assert.deepEqual(background.items.filter(item=>service.results.has(item.id)).map(item=>item.eligible),[true]);
 }
 assert.ok(mine.items.every(item=>service.results.has(item.id)),'interactive results survive background searches');
 assert.equal(service.results.size,512);
 // The user's own searches are bounded too: the oldest of them go first.
 for(let run=0;run<14;run++){now+=6000;await service.search({query:'Garden Sample',indexerId:'all'});}
 assert.ok(service.results.size<=5012);assert.equal(service.results.has(mine.items[0].id),false);
 now+=16*60000;await service.search({query:'Garden Sample',indexerId:'all'});
 assert.equal(service.results.size,500);
});

test('with no stored frequency, the catalogue shows whether a magazine is monthly or weekly',()=>{
 const issues=(pub,title,dates,extra={})=>dates.map(coverDate=>mk(pub+'-'+coverDate,pub,title,{coverDate,...extra}));
 const monthly=issues('mon','Monthly Sample',['2025-10','2025-11','2025-12','2026-01','2026-02','2026-03']);
 const few=issues('few','Few Sample',['2026-01','2026-02','2026-03']);
 const weekly=[...issues('wk','Weekly Sample',['2026-01-03','2026-01-10','2026-02-07','2026-02-14','2026-02-21','2026-02-28']),mk('wk-2026-03','wk','Weekly Sample',{coverDate:'2026-03'})];
 const forecast=issues('est','Estimated Sample',['2025-10','2025-11','2025-12','2026-01','2026-02','2026-03'],{status:'forecast'});
 const regional=[...issues('reg','Regional Sample',['2025-11','2025-12','2026-01','2026-02','2026-03']),...issues('reg','Regional Sample',['2026-03'],{edition:'US'}).map(issue=>({...issue,id:'reg-us-2026-03'}))];
 const special=[...monthly.map(issue=>({...issue,id:'sp-'+issue.coverDate,publicationId:'sp',publicationTitle:'Extra Sample'})),mk('sp-extra','sp','Extra Sample',{coverDate:'2026-03-20',kind:'special'})];
 const all=[...monthly,...few,...weekly,...forecast,...regional,...special];
 const resolve=(title,preference=assume)=>resolveRelease({title,size:5e7},all,preference);
 assert.equal(resolve('Monthly Sample - 7 March 2026 PDF').issueId,'mon-2026-03');      // six issues, never two in a month
 assert.equal(resolve('Monthly Sample - 21 March 2026 PDF').issueId,'mon-2026-03');
 assert.equal(resolve('Monthly Sample - 7 April 2026 PDF').issueId,null);
 assert.equal(resolve('Few Sample - 7 March 2026 PDF').issueId,null);                    // too few issues to tell: review
 assert.equal(resolve('Few Sample - 7 March 2026 PDF').decision,'review');
 assert.equal(resolve('Weekly Sample - 7 March 2026 PDF').issueId,null);                 // two in a month elsewhere: weekly
 assert.equal(resolve('Weekly Sample - January 2026 PDF').issueId,null);
 assert.equal(resolve('Weekly Sample - 10 January 2026 PDF').issueId,'wk-2026-01-10');
 assert.equal(resolve('Estimated Sample - 7 March 2026 PDF').issueId,null);              // forecast rows are not evidence of frequency
 assert.equal(resolve('Estimated Sample - March 2026 PDF').issueId,'est-2026-03');
 assert.equal(resolve('Regional Sample UK - 7 March 2026 PDF').issueId,'reg-2026-03');   // another edition's issue is not a second issue that month
 assert.equal(resolve('Extra Sample - 7 March 2026 PDF').issueId,'sp-2026-03');        // nor is a special
 // A stored frequency wins over what the catalogue suggests.
 const stored=all.map(issue=>issue.publicationId==='mon'?{...issue,publicationFrequency:'weekly'}:issue.publicationId==='few'?{...issue,publicationFrequency:'monthly'}:issue);
 assert.equal(resolveRelease({title:'Monthly Sample - 7 March 2026 PDF'},stored,assume).issueId,null);
 assert.equal(resolveRelease({title:'Few Sample - 7 March 2026 PDF'},stored,assume).issueId,'few-2026-03');
 // Every stored frequency word: more than one issue a month keeps a day and a month apart, anything slower does not.
 const as=word=>resolveRelease({title:'Few Sample - 7 March 2026 PDF'},all.map(issue=>issue.publicationId==='few'?{...issue,publicationFrequency:word}:issue),assume).issueId;
 for(const word of ['daily','semiweekly','weekly','three times a month','fortnightly','semimonthly','every 10 days'])assert.equal(as(word),null,word);
 for(const word of ['monthly','bimonthly','quarterly','semiannual','annual','every 4 months','every 2 years'])assert.equal(as(word),'few-2026-03',word);
});

test('search gives the matcher the stored publication frequency',async()=>{
 const {publicationFrequency}=await import('../src/search.mjs');
 assert.equal(publicationFrequency({frequency:' Weekly '}),'weekly');assert.equal(publicationFrequency({cadence:{amount:2,unit:'week'}}),'weekly');assert.equal(publicationFrequency({cadence:{amount:1,unit:'month'}}),'monthly');
 for(const none of [undefined,{},{frequency:''},{cadence:{unit:'decade'}}])assert.equal(publicationFrequency(none),undefined);
 const build=publication=>{const data={publication:[{id:'pub',document:{title:'Garden Sample',aliases:[],...publication}}],edition:[{id:'en',document:{publicationId:'pub',label:'English',language:'en'}}],issue:[{id:'mar',document:{editionId:'en',coverDate:'2026-03',status:'publisher-verified'}}]};return new SearchService({metadata:{list:kind=>data[kind]},profiles:{list:()=>[{document:defaultProfile}]},client:{indexers:async()=>[{id:1,category:7010}],search:async()=>[{title:'Garden Sample - 7 March 2026 [ENG / PDF]',size:40000000,seeders:3,indexerId:1}]}});};
 const monthly=build({cadence:{amount:1,unit:'month'}});
 assert.equal(monthly.catalogue()[0].publicationFrequency,'monthly');
 const found=await monthly.search({query:'Garden Sample',indexerId:'all'});assert.equal(found.items[0].eligible,true);assert.equal(found.items[0].issueId,'mar');
 const unknown=build({});assert.equal(unknown.catalogue()[0].publicationFrequency,undefined);
 assert.equal((await unknown.search({query:'Garden Sample',indexerId:'all'})).items[0].eligible,false);
 assert.equal((await build({frequency:'weekly'}).search({query:'Garden Sample',indexerId:'all'})).items[0].eligible,false);
});
