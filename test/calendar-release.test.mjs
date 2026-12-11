import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarIssues,calendarMonth} from '../web/calendar.mjs';
test('release calendar separates observed cover dates, confirmed releases and estimates without inventing dates',()=>{
 const make=(id,date,status)=>({id,document:{coverDate:'2026-12',datePrecision:'month',releaseDate:date,releaseDateStatus:status}});
 const issues=[make('confirmed','2026-11-25','confirmed'),make('forecast','2026-11-27','estimated'),make('unknown','2026-11-26','unknown'),make('bad','2026-02-30','confirmed'),make('partial','2026-11','confirmed')];
 const projected=calendarIssues(issues,'release');
 assert.deepEqual(projected.map(i=>i.id),['confirmed','forecast']);
 assert.equal(projected[1].document.releaseDateStatus,'estimated');
 assert.equal(issues[0].document.coverDate,'2026-12');
 assert.equal(calendarMonth(projected,'2026-11').cells.flatMap(c=>c.issues).length,2);
 assert.equal(calendarIssues(issues),issues);assert.throws(()=>calendarIssues(issues,'upload'));
});
