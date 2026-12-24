const fail=(status,code)=>Object.assign(Error(code),{status,code});
// The history is a record of the work, not a condition for it: a full or locked database must not stop the task.
const note=write=>{try{return write();}catch{return undefined;}};
export class TaskCommands{
 constructor({db,clock=Date.now}){Object.assign(this,{db,clock});this.entries=new Map();db.exec("CREATE TABLE IF NOT EXISTS task_runs(id INTEGER PRIMARY KEY AUTOINCREMENT,task_id TEXT NOT NULL,name TEXT NOT NULL,trigger TEXT NOT NULL,state TEXT NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER,duration_ms INTEGER); UPDATE task_runs SET state='interrupted' WHERE state='running'");db.exec('CREATE TABLE IF NOT EXISTS task_commands(id TEXT PRIMARY KEY,document TEXT NOT NULL)');for(const row of db.prepare('SELECT id,document FROM task_commands').all()){const state=JSON.parse(row.document);if(state.state==='running'){state.state='interrupted';state.lastError='process_interrupted';this.persist(row.id,state);}}}
 persist(id,state){this.db.prepare('INSERT INTO task_commands VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(id,JSON.stringify(state));}
 instrument(target,method,{id,name,intervalSeconds=null,enabled=()=>true,nextRunAt=()=>null,resultStatus=()=> 'succeeded'}={}){
  if(!/^[a-z][a-z0-9-]{0,79}$/.test(id)||typeof name!=='string'||!name||this.entries.has(id)||typeof target?.[method]!=='function')throw Error('Invalid task registration');
  const original=target[method],row=this.db.prepare('SELECT document FROM task_commands WHERE id=?').get(id),entry={id,name,intervalSeconds,enabled,nextRunAt,resultStatus,state:row?JSON.parse(row.document):{state:'never-run',lastStartedAt:null,lastFinishedAt:null,lastDurationMs:null,lastError:null},pending:null};this.entries.set(id,entry);
  const registry=this;
  entry.invoke=function(trigger,args){
   if(entry.pending)return entry.pending;
   const started=registry.clock();entry.state={...entry.state,state:'running',lastStartedAt:started,lastError:null};note(()=>registry.persist(id,entry.state));const runId=note(()=>registry.db.prepare('INSERT INTO task_runs(task_id,name,trigger,state,started_at) VALUES(?,?,?,?,?)').run(id,name,trigger,'running',started).lastInsertRowid);
   entry.pending=Promise.resolve().then(()=>original.apply(target,args)).then(result=>{const outcome=resultStatus(result);if(!['succeeded','failed','skipped'].includes(outcome))throw Error('Invalid task outcome');entry.state.state=outcome;entry.state.lastError=outcome==='failed'?'task_reported_failure':null;return result;}).catch(error=>{entry.state.state='failed';entry.state.lastError='task_failed';throw error;}).finally(()=>{entry.state.lastFinishedAt=registry.clock();entry.state.lastDurationMs=Math.max(0,entry.state.lastFinishedAt-started);entry.pending=null;note(()=>registry.persist(id,entry.state));if(runId!==undefined)note(()=>{if(trigger==='scheduled'&&entry.state.state==='skipped')registry.db.prepare('DELETE FROM task_runs WHERE id=?').run(runId);else registry.db.prepare('UPDATE task_runs SET state=?,finished_at=?,duration_ms=? WHERE id=?').run(entry.state.state,entry.state.lastFinishedAt,entry.state.lastDurationMs,runId);registry.db.exec("DELETE FROM task_runs WHERE state<>'running' AND id NOT IN (SELECT id FROM task_runs ORDER BY id DESC LIMIT 200)");});});
   return entry.pending;
  };
  target[method]=(...args)=>entry.invoke('scheduled',args);return this.status(id);
 }
 // A task that does not say when it runs next is due one interval after it last started; an overdue one is due now.
 status(id){const e=this.entries.get(id);if(!e)throw fail(404,'task_not_found');const interval=typeof e.intervalSeconds==='function'?e.intervalSeconds():e.intervalSeconds,supplied=e.nextRunAt(),enabled=e.enabled()===true,seconds=Number.isFinite(interval)&&interval>0?interval:null,now=this.clock();const next=Number.isFinite(supplied)&&supplied>0?supplied:enabled&&seconds?Math.max(now,(e.state.lastStartedAt??now)+seconds*1000):null;return {id:e.id,name:e.name,...structuredClone(e.state),running:!!e.pending,enabled,intervalSeconds:seconds,nextRunAt:next};}
 list(){return {items:[...this.entries.keys()].map(id=>this.status(id)),runs:this.db.prepare('SELECT id,task_id AS taskId,name,trigger,state,started_at AS startedAt,finished_at AS finishedAt,duration_ms AS durationMs FROM task_runs ORDER BY id DESC LIMIT 50').all()};}
 async drain(){while(true){const pending=[...this.entries.values()].map(e=>e.pending).filter(Boolean);if(!pending.length)return;await Promise.allSettled(pending);}}
 async run(id){const e=this.entries.get(id);if(!e)throw fail(404,'task_not_found');if(!e.enabled())throw fail(409,'task_disabled');try{await e.invoke('manual',[]);}catch{/* Return recorded failure; never expose provider errors or credentials. */}return this.status(id);}
}

