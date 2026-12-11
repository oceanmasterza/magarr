import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarMonth} from '../web/calendar.mjs';
const issue=(id,coverDate,datePrecision)=>({id,document:{coverDate,datePrecision}});
test('calendar uses real UTC day cells and keeps month-only dates off arbitrary publication days',()=>{
 const result=calendarMonth([issue('month','2024-02','month'),issue('leap','2024-02-29','day'),issue('bad','2024-02-30','day'),issue('year','2024','year'),issue('other','2024-03-01','day')],'2024-02');
 assert.equal(result.cells.length,42);assert.equal(result.cells[0].date,'2024-01-29');assert.deepEqual(result.monthly.map(i=>i.id),['month']);assert.deepEqual(result.cells.flatMap(c=>c.issues).map(i=>i.id),['leap','other']);assert.equal(result.cells.find(c=>c.date==='2024-02-29').inMonth,true);assert.equal(result.cells.find(c=>c.date==='2024-03-01').inMonth,false);
 assert.throws(()=>calendarMonth([],'2024-13'));assert.throws(()=>calendarMonth([],''));
});
test('visible leading and trailing dates retain issues without placing adjacent month-only issues on day one',()=>{const result=calendarMonth([issue('leading','2024-01-31','day'),issue('trailing','2024-03-10','day'),issue('outside','2024-03-11','day'),issue('month-before','2024-01','month'),issue('month-after','2024-03','month')],'2024-02');assert.deepEqual(result.cells.flatMap(cell=>cell.issues).map(i=>i.id),['leading','trailing']);assert.deepEqual(result.monthly,[]);});
