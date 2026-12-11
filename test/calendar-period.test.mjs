import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarPeriod} from '../web/calendar.mjs';
const issue=(id,coverDate,datePrecision)=>({id,document:{coverDate,datePrecision}});
test('calendar week crosses year boundaries without assigning month-only issues to days',()=>{
 const model=calendarPeriod([issue('last','2026-12-31','day'),issue('first','2027-01-01','day'),issue('monthly','2027-01','month')],'2027-01-01','Week');
 assert.equal(model.cells[0].date,'2026-12-28');assert.equal(model.cells[6].date,'2027-01-03');assert.equal(model.cells[3].issues[0].id,'last');assert.equal(model.cells[4].issues[0].id,'first');assert.equal(model.monthly[0].id,'monthly');assert.equal(model.cells.flatMap(c=>c.issues).length,2);
});
test('calendar day handles leap days and rejects impossible dates',()=>{
 assert.equal(calendarPeriod([issue('leap','2028-02-29','day')],'2028-02-29','Day').cells[0].issues[0].id,'leap');assert.throws(()=>calendarPeriod([],'2027-02-29','Day'),/Invalid/);assert.throws(()=>calendarPeriod([],'2027-01-01','Hour'),/Invalid/);
});
