export function scoreBenchmark(cases,predict){
 if(!Array.isArray(cases)||!cases.length)throw new Error('Invalid benchmark cases');
 const ids=new Set(),rows=[];
 for(const item of cases){
  if(typeof item.id!=='string'||ids.has(item.id)||!item.release||typeof item.release.title!=='string')throw new Error('Invalid benchmark identity');ids.add(item.id);
  if(item.expected===null||item.expected===undefined){rows.push({id:item.id,labelled:false});continue;}
  const expected=item.expected;
  if(!['match','review','reject'].includes(expected.action)||expected.action==='match'&&typeof expected.issueId!=='string'||typeof item.labelEvidence!=='string'||!item.labelEvidence.trim())throw new Error('Invalid benchmark label');
  const result=predict(item.release),matched=result.decision==='catalogue-matched';
  const predicted=matched?'match':result.decision==='rejected'?'reject':result.decision,correctIdentity=matched&&expected.action==='match'&&result.issueId===expected.issueId;
  rows.push({id:item.id,labelled:true,expected:expected.action,predicted,correctIdentity,correctOutcome:expected.action==='match'?correctIdentity:predicted===expected.action,falseMatch:matched&&(expected.action!=='match'||result.issueId!==expected.issueId)});
 }
 const labelled=rows.filter(r=>r.labelled),matches=labelled.filter(r=>r.predicted==='match'),positives=labelled.filter(r=>r.expected==='match'),correct=labelled.filter(r=>r.correctIdentity).length;
 return {total:cases.length,labelled:labelled.length,unlabelled:cases.length-labelled.length,predictedMatches:matches.length,correctMatches:correct,falseMatches:labelled.filter(r=>r.falseMatch).length,expectedMatches:positives.length,precision:matches.length?correct/matches.length:null,coverage:positives.length?correct/positives.length:null,outcomeAccuracy:labelled.length?labelled.filter(r=>r.correctOutcome).length/labelled.length:null,outcomeMismatches:labelled.filter(r=>!r.correctOutcome).map(r=>r.id),complete:labelled.length===cases.length,rows};
}
