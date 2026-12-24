import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarPeriod} from '../web/calendar.mjs';
const issue=(id,coverDate,datePrecision)=>({id,document:{coverDate,datePrecision}});
test('calendar week crosses year boundaries and shows the January issue on 1 January',()=>{
 const model=calendarPeriod([issue('last','2026-12-31','day'),issue('first','2027-01-01','day'),issue('monthly','2027-01','month'),issue('february','2027-02','month')],'2027-01-01','Week');
 assert.equal(model.cells[0].date,'2026-12-28');assert.equal(model.cells[6].date,'2027-01-03');assert.equal(model.cells[3].issues[0].id,'last');assert.deepEqual(model.cells[4].issues.map(i=>i.id),['first','monthly']);assert.equal(model.cells.flatMap(c=>c.issues).length,3);
 assert.deepEqual(calendarPeriod([issue('monthly','2027-01','month')],'2027-01-08','Week').cells.flatMap(c=>c.issues),[]);
});
test('a week starts on the chosen first day',()=>{
 assert.equal(calendarPeriod([],'2026-12-24','Week',0).cells[0].date,'2026-12-20');assert.equal(calendarPeriod([],'2026-12-24','Week',1).cells[0].date,'2026-12-21');assert.equal(calendarPeriod([],'2026-12-24','Week',6).cells[0].date,'2026-12-19');
});
test('calendar day handles leap days and rejects impossible dates',()=>{
 assert.equal(calendarPeriod([issue('leap','2028-02-29','day')],'2028-02-29','Day').cells[0].issues[0].id,'leap');assert.throws(()=>calendarPeriod([],'2027-02-29','Day'),/Invalid/);assert.throws(()=>calendarPeriod([],'2027-01-01','Hour'),/Invalid/);
});
