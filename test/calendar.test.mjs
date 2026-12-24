import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarMonth,calendarDay} from '../web/calendar.mjs';
const issue=(id,coverDate,datePrecision)=>({id,document:{coverDate,datePrecision}});
test('calendar uses real UTC day cells and shows a monthly issue on the first of its month',()=>{
 const result=calendarMonth([issue('month','2024-02','month'),issue('leap','2024-02-29','day'),issue('bad','2024-02-30','day'),issue('year','2024','year'),issue('other','2024-03-01','day')],'2024-02');
 assert.equal(result.cells.length,42);assert.equal(result.cells[0].date,'2024-01-29');
 assert.deepEqual(result.cells.find(c=>c.date==='2024-02-01').issues.map(i=>i.id),['month']);
 assert.deepEqual(result.cells.flatMap(c=>c.issues).map(i=>i.id),['month','leap','other']);assert.equal(result.cells.find(c=>c.date==='2024-02-29').inMonth,true);assert.equal(result.cells.find(c=>c.date==='2024-03-01').inMonth,false);
 assert.equal('monthly' in result,false);
 assert.throws(()=>calendarMonth([],'2024-13'));assert.throws(()=>calendarMonth([],''));
});
test('leading and trailing days keep their issues, and next month\'s issue shows on its first day when that day is visible',()=>{const result=calendarMonth([issue('leading','2024-01-31','day'),issue('trailing','2024-03-10','day'),issue('outside','2024-03-11','day'),issue('month-before','2024-01','month'),issue('month-after','2024-03','month')],'2024-02');assert.deepEqual(result.cells.flatMap(cell=>cell.issues).map(i=>i.id),['leading','month-after','trailing']);});
test('a year, a season, an unknown date and a malformed month name no calendar day',()=>{
 assert.equal(calendarDay({coverDate:'2026-12',datePrecision:'month'}),'2026-12-01');assert.equal(calendarDay({coverDate:'2026-12-24',datePrecision:'day'}),'2026-12-24');
 for(const d of [{coverDate:'2026',datePrecision:'year'},{coverDate:null,datePrecision:'season'},{coverDate:null,datePrecision:'unknown'},{coverDate:'2026-13',datePrecision:'month'},{coverDate:'2026-12',datePrecision:'day'},null])assert.equal(calendarDay(d),null);
});
