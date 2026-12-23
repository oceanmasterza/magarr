import assert from 'node:assert/strict';
import test from 'node:test';
import {openCatalogueIngest, upsertCatalogueTitle} from '../scripts/catalogue-ingest.mjs';
import {applyArchive, collectionTitle, runTitle, fetchArchive, languageName, ownCollection, parseCollections, runOf, STAGING_SQL} from '../scripts/catalogue-archive.mjs';
import {clean, entityReferences, recordFromEntity} from '../scripts/catalogue-enrich.mjs';
import {checkIngest} from '../scripts/check-title-database.mjs';
import {buildTitleDatabase, TitleDatabase} from '../src/mainstream-database.mjs';

test('collection pages keep single-magazine collections and consumer serials only', () => {
  const rack = parseCollections({response: {numFound: 3, docs: [
    {identifier: 'byte-magazine', title: 'Byte Magazine', item_count: 280, language: 'eng'},
    {identifier: 'lifestylemagazines_misc', title: 'Lifestyle Magazines: Misc', item_count: 9000},
    {identifier: 'bad id', title: 'Nope'},
    {identifier: 'gameinformer', title: 'Game Informer: The Archive', item_count: 300},
    {identifier: 'ptua-news', title: 'PTUA Newsletter', item_count: 50},
    {identifier: 'one-issue', title: 'One Issue Only', item_count: 1},
  ]}}, 'magazine_rack');
  assert.deepEqual(rack.rows.map(row => [row.identifier, row.language, row.itemCount, collectionTitle(row)]), [['byte-magazine', 'English', 280, 'Byte Magazine'], ['lifestylemagazines_misc', null, 9000, null], ['gameinformer', null, 300, 'Game Informer'], ['ptua-news', null, 50, null], ['one-issue', null, 1, null]]);
  const shelf = parseCollections({response: {numFound: 3, docs: [
    {identifier: 'pub_flower-grower', title: 'Flower Grower', issn: '0015-4318', publisher: 'Williams Press', language: 'English', subject: ['Gardening and Horticulture']},
    {identifier: 'pub_journal-of-horticulture', title: 'Journal of Horticulture', subject: 'Gardening and Horticulture'},
    {identifier: 'pub_statistics-quarterly', title: 'Statistics Quarterly', subject: ['Statistics']},
    {identifier: 'pub_fishing-gazette', title: 'Fishing Gazette', subject: ['Fish Trade']},
    {identifier: 'pub_warp-knitting-magazine', title: 'Warp Knitting Magazine', subject: ['Textile Industries And Fabrics']},
    {identifier: 'pub_cook-inlet-pioneer', title: 'Cook Inlet Pioneer', subject: ['newspapers']},
  ]}}, 'periodicals');
  assert.deepEqual(shelf.rows.map(ownCollection), [true, false, false, false, true, false]);
  assert.equal(shelf.rows[0].issn, '0015-4318');
  assert.throws(() => parseCollections({}, 'periodicals'), /invalid_archive_page/);
  assert.deepEqual([languageName('ger'), languageName(['English']), languageName('xx')], ['German', 'English', null]);
});

test('item titles lose their issue text and undated items are not issues', () => {
  assert.deepEqual(runOf({identifier: 'knit-1', title: 'Simply Knitting Issue 12 (March 2006)', date: '2006-03-01T00:00:00Z', language: 'eng'}), {key: 'simply knitting', title: 'Simply Knitting', year: 2006, language: 'English', publisher: null, identifier: 'knit-1'});
  assert.equal(runOf({identifier: 'x', title: 'Simply Knitting 2007-04'}).year, null);
  assert.equal(runOf({identifier: 'x', title: '1999-04'}), null);
  assert.equal(runOf({title: 'No identifier'}), null);
});

test('staged titles merge into existing rows by ISSN and loose title, and add no duplicates', () => {
  const db = openCatalogueIngest();
  db.exec(STAGING_SQL);
  upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q1', title: 'Popular Photography', issn: '1542-0337', identifiers: {wikidata: 'Q1', sitelinks: 12}});
  upsertCatalogueTitle(db, {source: 'wikidata', externalId: 'Q2', title: 'The Flower Grower', startYear: 1890, coverStart: '1890-01', coverEnd: '1900-01', identifiers: {wikidata: 'Q2'}});
  const collection = db.prepare('INSERT INTO archive_collections(identifier, shelf, title, issn, language, publisher, subjects, item_count) VALUES(?,?,?,?,?,?,?,?)');
  collection.run('pub_popular-photography', 'periodicals', 'Popular Photography & Imaging', '1542-0337', 'English', 'Bonnier', '["Photography"]', 0);
  collection.run('pub_flower-grower', 'periodicals', 'Flower Grower', '0015-4318', 'English', 'Williams Press', '["Gardening and Horticulture"]', 0);
  collection.run('simplyknitting', 'magazine_rack', 'Simply Knitting', null, 'English', null, '[]', 40);
  collection.run('craftmagazines', 'magazine_rack', 'Craft Magazines', null, null, null, '[]', 900);
  collection.run('pub_annals-of-botany', 'periodicals', 'Annals of Botany', null, null, null, '["Biology--Botany"]', 0);
  const run = db.prepare('INSERT INTO archive_runs(key, title, issues, first_year, last_year, language, publisher, sample) VALUES(?,?,?,?,?,?,?,?)');
  run.run('simply knitting', 'Simply Knitting', 25, 2006, 2015, 'English', null, 'simply-knitting-012');
  run.run('flower grower', 'Flower Grower', 14, 1950, 1967, 'English', null, 'flower-grower-1950-01');
  run.run('sea angler', 'Sea Angler', 2, 2010, 2010, 'English', null, 'sea-angler-2010-05');
  run.run('sea angler number', 'Sea Angler Number 14', 1, 2012, 2012, 'English', null, 'sea-angler-14');
  run.run('football program', 'Football Program Nebraska at Ohio State', 9, 1990, 1999, null, null, 'fb');
  run.run('split upload', 'Split Upload', 3, 2001, 2001, null, null, 'split');
  run.run('one off special', 'One Off Special', 2, 2001, 2001, null, null, 'one-off');
  const counts = applyArchive(db, {now: '2026-12-23T00:00:00.000Z'});
  assert.deepEqual(counts, {staged: 12, kept: 6, merged: 3, added: 3, skipped: 0});
  assert.deepEqual([runTitle('Antic Magazine Number 12'), runTitle('Cutie Feburary'), runTitle('1990No 13'), runTitle('Огонёк 35 год'), runTitle('Literacy BC Newsletter'), runTitle('The Australian Women s Weekly 25 05'), runTitle('Bollettino de l Institut d Egypte')], ['Antic Magazine', 'Cutie', null, 'Огонёк', null, "The Australian Women's Weekly", "Bollettino de l'Institut d'Egypte"]);
  const rows = db.prepare('SELECT id, title, issn, publisher, language, source, identifiers_json FROM ingest_titles ORDER BY title, id').all();
  assert.deepEqual(rows.map(row => `${row.title}|${row.source}`), ['Flower Grower|internet-archive', 'Popular Photography|wikidata', 'Sea Angler|internet-archive', 'Simply Knitting|internet-archive', 'The Flower Grower|wikidata']);
  const photography = JSON.parse(rows[1].identifiers_json);
  assert.deepEqual([rows[1].publisher, rows[1].language, photography.archive.collection, photography.provenance.publisher], ['Bonnier', 'English', 'pub_popular-photography', 'internet-archive:pub_popular-photography']);
  const flower = JSON.parse(rows[0].identifiers_json);
  assert.deepEqual([rows[0].issn, flower.archive.collection, flower.archive.issues, flower.archive.firstYear, flower.archive.lastYear], ['0015-4318', 'pub_flower-grower', 14, 1950, 1967]);
  const knitting = JSON.parse(rows[3].identifiers_json);
  assert.deepEqual([knitting.archive.collection, knitting.archive.issues, knitting.provenance.title], ['simplyknitting', 40, 'internet-archive:simplyknitting']);
  assert.deepEqual(applyArchive(db, {now: '2026-12-24T00:00:00.000Z'}).added, 0, 'a second pass adds nothing');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ingest_titles').get().n, 5);
  clean(db);
  assert.deepEqual(checkIngest(db).filter(check => check.failures.length), []);
  const shipped = new TitleDatabase(buildTitleDatabase(db, ':memory:').db);
  const found = shipped.search('flower').items;
  assert.deepEqual(found.map(item => [item.title, item.firstYear, item.lastYear]), [['Flower Grower', 1950, null], ['The Flower Grower', 1890, 1900]]);
  assert.equal(shipped.search('knitting').items[0].title, 'Simply Knitting');
});

test('fetch pages through the search API, commits each page with its cursor and resumes', async () => {
  const db = openCatalogueIngest();
  const urls = [];
  const fetcher = async url => {
    urls.push(String(url));
    const text = String(url);
    if (text.includes('mediatype%3Acollection') && text.includes('magazine_rack')) return Response.json({total: 1, items: [{identifier: 'byte-magazine', title: 'Byte Magazine', item_count: 3}]});
    if (text.includes('mediatype%3Acollection') && text.includes('title%3Amagazine')) return Response.json({total: 1, items: [{identifier: 'knitmag', title: 'Knit Magazine', item_count: 12}]});
    if (text.includes('mediatype%3Acollection')) return Response.json({total: 1, items: [{identifier: 'pub_sea-angler', title: 'Sea Angler', subject: 'Fish and Fisheries'}]});
    if (!text.includes('cursor=')) return Response.json({total: 4, cursor: 'next', items: [{identifier: 'a1', title: 'Sea Angler 2010-05', date: '2010-05-01T00:00:00Z'}, {identifier: 'a2', title: 'Sea Angler Issue 2', date: '2010-06-01T00:00:00Z'}]});
    return Response.json({total: 4, items: [{identifier: 'a3', title: 'Sea Angler July 2010', date: '2010-07-01T00:00:00Z'}, {identifier: 'a4', title: 'Undated Thing'}]});
  };
  const counts = await fetchArchive(db, {minutes: 1, log: () => {}, options: {fetcher}, pause: 0});
  assert.deepEqual(counts, {collections: 3, items: 4, requests: 5});
  assert.ok(urls.every(url => url.startsWith('https://archive.org/services/search/v1/scrape?')));
  assert.ok(urls.filter(url => url.includes('mediatype%3Atexts')).every(url => url.includes('sorts=downloads+desc')));
  assert.deepEqual(db.prepare('SELECT title, issues, first_year, last_year FROM archive_runs').all().map(row => Object.values(row)), [['Sea Angler', 3, 2010, 2010]]);
  assert.equal(db.prepare("SELECT value FROM archive_state WHERE name='runs:cursor'").get().value, 'done');
  assert.deepEqual(await fetchArchive(db, {minutes: 1, log: () => {}, options: {fetcher}, pause: 0}), {collections: 0, items: 0, requests: 0});
});

test('a Wikidata entity becomes a detail record', () => {
  const value = (datavalue, rank = 'normal') => ({rank, mainsnak: {snaktype: 'value', datavalue: {value: datavalue}}});
  const entity = {id: 'Q520154', labels: {en: {value: 'Wired'}}, aliases: {en: [{value: 'Wired Magazine'}, {value: 'Wired'}]}, sitelinks: {enwiki: {}, dewiki: {}}, claims: {
    P236: [value('1078-3148'), value('1059-1028', 'preferred'), value('0000-0000', 'deprecated')], P7363: [value('1059-1028')], P123: [value({id: 'Q333'})], P495: [value({id: 'Q30'})], P407: [value({id: 'Q1860'})],
    P31: [value({id: 'Q41298'})], P2896: [value({amount: '+1', unit: 'http://www.wikidata.org/entity/Q5151'})], P571: [value({time: '+1993-03-00T00:00:00Z'})], P856: [value('https://www.wired.com/')], P154: [value('Wired logo.svg')],
  }};
  assert.deepEqual(entityReferences(entity).sort(), ['Q1860', 'Q30', 'Q333', 'Q41298']);
  const record = recordFromEntity(entity, new Map([['Q333', 'Condé Nast'], ['Q30', 'United States'], ['Q1860', 'English'], ['Q41298', 'magazine']]), 61);
  assert.deepEqual(record, {qid: 'Q520154', title: 'Wired', aliases: ['Wired Magazine'], issns: ['1059-1028', '1078-3148'], issnL: '1059-1028', publisher: 'Condé Nast', country: 'United States', language: 'English', frequency: 'monthly', startYear: 1993, coverStart: '1993-03', coverEnd: null, website: 'https://www.wired.com/', logo: 'Wired logo.svg', sitelinks: 61, classes: ['magazine']});
  assert.equal(recordFromEntity({id: 'Q1', missing: ''}), null);
});
