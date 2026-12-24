import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImportFilename,rankImportPublications,recognizeImport} from '../web/import-recognition.js';

// file name, magazine, cover date, issue number
const names=[
 ['Vogue UK - November 2026.pdf','Vogue UK','2026-11',''],
 ['The.Economist.2026.11.14.pdf','The Economist','2026-11-14',''],
 ['National Geographic 2026-11.pdf','National Geographic','2026-11',''],
 ['National Geographic 2026-11.epub','National Geographic','2026-11',''],
 ['New Scientist - 14 November 2026.pdf','New Scientist','2026-11-14',''],
 ['New Scientist - November 14, 2026.pdf','New Scientist','2026-11-14',''],
 ['New.Scientist.14.November.2026.TruePDF.pdf','New Scientist','2026-11-14',''],
 ['The Economist UK Edition - November 14 2026.pdf','The Economist UK Edition','2026-11-14',''],
 ['The Economist - 14th November 2026.pdf','The Economist','2026-11-14',''],
 ['PC Gamer Issue 412.pdf','PC Gamer','','412'],
 ['PC Gamer UK - Issue 412 - Christmas 2026.pdf','PC Gamer UK','2026','412'],
 ['PC.Gamer.UK.Issue.412.Christmas.2026.HYBRID.MAGAZiNE.eBook-TEAM.pdf','PC Gamer UK','2026','412'],
 ['BBC.Science.Focus.No.489.2026.HYBRID.MAGAZiNE.eBook-LiBRiCiDE.pdf','BBC Science Focus','2026','489'],
 ['Linux Format - Issue 322, December 2026.pdf','Linux Format','2026-12','322'],
 ['Linux Format No. 322.pdf','Linux Format','','322'],
 ['Linux Format #322.pdf','Linux Format','','322'],
 ['Linux Format 322 (December 2026).pdf','Linux Format','2026-12','322'],
 ['The MagPi 171 2026-11.pdf','The MagPi','2026-11','171'],
 ['MagPi171.pdf','MagPi','','171'],
 ['BBC Science Focus - New Year 2027.pdf','BBC Science Focus','2027',''],
 ['Time International Edition - Vol. 208 No. 19 - November 23, 2026.pdf','Time International Edition','2026-11-23','19'],
 ['The Economist - Vol 461 No 9521 - 14 Nov 2026.pdf','The Economist','2026-11-14','9521'],
 ['Der Spiegel - 14. November 2026.pdf','Der Spiegel','2026-11-14',''],
 ['Der Spiegel Nr 47 2026.pdf','Der Spiegel','2026','47'],
 ['Stern - Nr. 47 - 12 November 2026.pdf','Stern','2026-11-12','47'],
 ['Le Monde Diplomatique - Novembre 2026.pdf','Le Monde Diplomatique','2026-11',''],
 ['Paris Match - 12 novembre 2026.pdf','Paris Match','2026-11-12',''],
 ['Paris Match - 5 février 2026.pdf','Paris Match','2026-02-05',''],
 ['Paris Match - Août 2026.pdf','Paris Match','2026-08',''],
 ['El País Semanal - 15 noviembre 2026.pdf','El País Semanal','2026-11-15',''],
 ['GEO Deutschland - Dezember 2026.pdf','GEO Deutschland','2026-12',''],
 ['GEO Deutschland - März 2026.pdf','GEO Deutschland','2026-03',''],
 ['Vogue Italia - Dicembre 2026.pdf','Vogue Italia','2026-12',''],
 ['Veja - Março 2026.pdf','Veja','2026-03',''],
 ['Quest - Maart 2026.pdf','Quest','2026-03',''],
 ['ナショナル ジオグラフィック 2026年11月号.pdf','ナショナル ジオグラフィック','2026-11',''],
 ['Вокруг света - Ноябрь 2026.pdf','Вокруг света','2026-11',''],
 ['Вокруг света - Май 2026.pdf','Вокруг света','2026-05',''],
 ['Top Gear [UK] (2026-12).pdf','Top Gear UK','2026-12',''],
 ['Top_Gear_UK_-_December_2026.pdf','Top Gear UK','2026-12',''],
 ['Top Gear UK – Dec 2026.pdf','Top Gear UK','2026-12',''],
 ['Top Gear UK - Dec. 2026.pdf','Top Gear UK','2026-12',''],
 ['Empire.UK.January.2027.True.PDF-XYZ.pdf','Empire UK','2027-01',''],
 ['Empire (UK) 2027 01.pdf','Empire UK','2027-01',''],
 ['Empire 01.2027.pdf','Empire','2027-01',''],
 ['Empire 2027-01-07.pdf','Empire','2027-01-07',''],
 ['The Week UK - Issue 1513 - 14 November 2026.pdf','The Week UK','2026-11-14','1513'],
 ['The Week USA 11.20.2026.pdf','The Week USA','2026-11-20',''],
 ['Readers Digest UK 12 2026.pdf','Readers Digest UK','2026-12',''],
 ["Reader's Digest - December 2026.epub","Reader's Digest",'2026-12',''],
 ['2000AD prog 2408.cbz','2000AD','','2408'],
 ['2000 AD - Prog 2408 (2026).cbz','2000 AD','2026','2408'],
 ['2000 AD - Issue 2500.pdf','2000 AD','','2500'],
 ['Private Eye - Issue 1638 - 13 November 2026.pdf','Private Eye','2026-11-13','1638'],
 ['Autumn 2026 - Kinfolk.pdf','Kinfolk','2026',''],
 ['Kinfolk - Autumn 2026.pdf','Kinfolk','2026',''],
 ['Kinfolk - Issue 61 - Fall 2026.pdf','Kinfolk','2026','61'],
 ['Monocle - Winter 2026-27.pdf','Monocle','2026',''],
 ['001 - Wired UK - November 2026.pdf','Wired UK','2026-11',''],
 ['D:/in/17 - The New Yorker - October 19, 2026.pdf','The New Yorker','2026-10-19',''],
 ['Wired UK - 2026 11.pdf','Wired UK','2026-11',''],
 ['wired_uk_2026_11.pdf','wired uk','2026-11',''],
 ['WIRED-UK-2026-11.PDF','WIRED UK','2026-11',''],
 ['Wired UK November 2026.pdf.pdf','Wired UK','2026-11',''],
 ['Wired UK November 2026 (1).pdf','Wired UK','2026-11',''],
 ['Wired UK - November 2026 - copy.pdf','Wired UK','2026-11',''],
 ['Homes & Gardens UK - November 2026.pdf','Homes & Gardens UK','2026-11',''],
 ['25 Beautiful Homes - November 2026.pdf','25 Beautiful Homes','2026-11',''],
 ['The 200 Greatest Horror Films - October 2026.pdf','The 200 Greatest Horror Films','2026-10',''],
 ['T3 UK - November 2026.pdf','T3 UK','2026-11',''],
 ['911 & Porsche World - Issue 388 - November 2026.pdf','911 & Porsche World','2026-11','388'],
 ['Amateur Photographer - 10 November 2026.pdf','Amateur Photographer','2026-11-10',''],
 ['Amateur Photographer 20-11-2026.pdf','Amateur Photographer','2026-11-20',''],
 ['How It Works - Issue 220.pdf','How It Works','','220'],
 ['How It Works Issue 220 2026.pdf','How It Works','2026','220'],
 ['What Hi-Fi UK - Awards 2026.pdf','What Hi-Fi UK','2026',''],
 ['Country Living UK 2026-11 (November).pdf','Country Living UK','2026-11',''],
 ['National Geographic USA 2026 11 November.pdf','National Geographic USA','2026-11',''],
 ['National Geographic - 11 2026.pdf','National Geographic','2026-11',''],
 ['National Geographic Nov 2026.pdf','National Geographic','2026-11',''],
 ['National Geographic Sept 2026.pdf','National Geographic','2026-09',''],
 ['National Geographic - May 2026.pdf','National Geographic','2026-05',''],
 ['The Big Issue - 12 October 2026.pdf','The Big Issue','2026-10-12',''],
 ['A Very Long Magazine Title That Goes On And On '.repeat(4).trim()+' - November 2026.pdf','A Very Long Magazine Title That Goes On And On '.repeat(4).trim(),'2026-11','']
];

test('realistic magazine file names give the magazine, the cover date and the issue number',()=>{
 for(const [name,title,coverDate,number] of names){
  const parsed=parseImportFilename(name);
  assert.deepEqual([parsed.title,parsed.coverDate,parsed.number],[title,coverDate,number],name);
  assert.equal(parsed.datePrecision,coverDate.length===10?'day':coverDate.length===7?'month':coverDate.length===4?'year':'unknown',name);
  assert.equal(parsed.verified,false);
 }
});

test('a double issue is reported as a range and never shortened to one date',()=>{
 for(const [name,title,start,end,precision] of [
  ['Wired UK - November-December 2026.pdf','Wired UK','2026-11','2026-12','month'],
  ['Wired UK November December 2026.pdf','Wired UK','2026-11','2026-12','month'],
  ['National Geographic - May-June 2026.pdf','National Geographic','2026-05','2026-06','month'],
  ['National Geographic - July_August 2026.pdf','National Geographic','2026-07','2026-08','month'],
  ['Copacetic - Oct-Nov 2026.pdf','Copacetic','2026-10','2026-11','month'],
  ['Monocle - December-January 2026.pdf','Monocle','2026-12','2027-01','month'],
  ['Time USA - November 23-30, 2026.pdf','Time USA','2026-11-23','2026-11-30','day'],
  ['The New Yorker - November 16 & 23, 2026.pdf','The New Yorker','2026-11-16','2026-11-23','day']
 ]){const parsed=parseImportFilename(name);assert.equal(parsed.title,title,name);assert.equal(parsed.coverDate,'',name);assert.deepEqual(parsed.dateRange,{start,end,precision},name);}
});

test('a date that cannot be read with certainty is not guessed',()=>{
 assert.equal(parseImportFilename('Example - February 31, 2026.pdf').coverDate,'');
 // 10-11-2026 is 10 November in Europe and 11 October in the USA: only the year is certain.
 const unsure=parseImportFilename('Amateur Photographer 10-11-2026.pdf');assert.equal(unsure.title,'Amateur Photographer');assert.equal(unsure.coverDate,'2026');assert.equal(unsure.datePrecision,'year');
 // A name with no issue details stays whole.
 for(const name of ['scan0001.pdf','Marco Polo.pdf','May Contain Nuts.pdf','Route 66.pdf','Blade Runner 2049.pdf','Winter Sports.pdf'])assert.equal(parseImportFilename(name).coverDate,'',name);
 assert.equal(parseImportFilename('Marco Polo.pdf').title,'Marco Polo');assert.equal(parseImportFilename('Route 66.pdf').title,'Route 66');
});

test('a file named with a country or edition is offered its magazine for review, never matched silently',()=>{
 const publications=[{id:'g',document:{title:'PC Gamer'}},{id:'e',document:{title:'The Economist'}},{id:'t',document:{title:'Time'}}];
 for(const [name,id] of [['PC Gamer UK - Issue 412.pdf','g'],['The Economist UK Edition - November 14 2026.pdf','e'],['Time International Edition - November 23, 2026.pdf','t']]){
  const ranked=rankImportPublications(name,publications);assert.equal(ranked[0]?.id,id,name);assert.equal(ranked[0].score,0.95);assert.match(ranked[0].reasons[0],/review required/);
  assert.equal(recognizeImport(name,{publications,editions:[],issues:[]}).status,'ambiguous');
 }
 assert.equal(rankImportPublications('PC Gamer - Issue 412.pdf',publications)[0].score,1);
});

test('a year or a zero-padded number in the file name agrees with the catalogue issue it belongs to',()=>{
 const catalogue={publications:[{id:'p',document:{title:'Kinfolk'}}],editions:[{id:'e',document:{publicationId:'p'}}],issues:[
  {id:'autumn',document:{editionId:'e',coverLabel:'Autumn 2026',coverDate:'2026-09',datePrecision:'month',number:'061'}},
  {id:'winter',document:{editionId:'e',coverLabel:'Winter 2026',coverDate:'2026-12',datePrecision:'month',number:'62'}}]};
 assert.equal(recognizeImport('Kinfolk - Autumn 2026.pdf',catalogue).issueId,'autumn');
 assert.equal(recognizeImport('Kinfolk - Issue 61 - Fall 2026.pdf',catalogue).issueId,'autumn');
 assert.equal(recognizeImport('Kinfolk Issue 62.pdf',catalogue).issueId,'winter');
 assert.equal(recognizeImport('Kinfolk - Issue 61 - Winter 2025.pdf',catalogue).status,'conflict');
 assert.equal(recognizeImport('Kinfolk - Spring 2027.pdf',catalogue).status,'new-issue');
});

// Identifying a file already in the library uses the same reading of its name.
import {identifyFile} from '../src/file-identity.mjs';
test('an untracked library file named in another language or with a bare issue number is identified with a second signal',()=>{
 const issues=[
  {id:'spiegel-47',publicationId:'spiegel',publicationTitle:'Der Spiegel',aliases:[],number:'47',coverDate:'2026-11-14',datePrecision:'day',pages:132},
  {id:'geo-12',publicationId:'geo',publicationTitle:'GEO Deutschland',aliases:[],number:null,coverDate:'2026-12',datePrecision:'month',pages:148},
  {id:'linux-322',publicationId:'linux',publicationTitle:'Linux Format',aliases:[],number:'322',coverDate:'2026-12',datePrecision:'month',pages:100}];
 const info=pages=>'Title:          \nPages:          '+pages+'\n';
 assert.deepEqual([identifyFile({name:'GEO Deutschland - Dezember 2026.pdf',text:info(148),issues}).decision,identifyFile({name:'GEO Deutschland - Dezember 2026.pdf',text:info(148),issues}).issueId],['accept','geo-12']);
 assert.equal(identifyFile({name:'Der Spiegel - 14th November 2026.pdf',text:info(132),issues}).issueId,'spiegel-47');
 assert.equal(identifyFile({name:'Linux Format 322 (December 2026).pdf',text:info(100),issues}).issueId,'linux-322');
 // One signal alone is still only a suggestion, and a wrong page count still blocks it.
 assert.equal(identifyFile({name:'GEO Deutschland - Dezember 2026.pdf',text:'',issues}).decision,'review');
 assert.equal(identifyFile({name:'GEO Deutschland - Dezember 2026.pdf',text:info(12),issues}).decision,'review');
 assert.equal(identifyFile({name:'GEO Deutschland - Januar 2027.pdf',text:info(148),issues}).issueId,null);
});

import {extractFileSignals} from '../src/file-identity.mjs';
test('an empty PDF title does not swallow the page count on the next line',()=>{
 const signals=extractFileSignals({name:'x.pdf',text:'Title:          \r\nPages:          148\r\nSubject:        \r\nKeywords:       news\r\n'});
 assert.equal(signals.title,'');assert.equal(signals.pages,148);assert.equal(signals.subject,'');assert.equal(signals.keywords,'news');
});
