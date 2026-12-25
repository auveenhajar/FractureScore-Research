// Completion-based coverage. Counts unique reviewer/pair assignments, never repeat encounters.
const DAY=86400000;
export const INACTIVE_DAYS=14;
export const validScore=(t,cortices)=>{
  if(t.status!=='done'||!t.scores)return false;
  try {const s=typeof t.scores==='string'?JSON.parse(t.scores):t.scores;
    return Object.keys(s).length===cortices(t.kind).length&&cortices(t.kind).every(k=>[1,2,3,4].includes(s[k]));
  }catch{return false}
};
export function coverageSnapshot(pairs,reviewers,assignments,tasks,settings,cortices,t=Date.now()){
  const byPair=new Map(pairs.filter(p=>!p.retired).map(p=>[p.id,{...p,conventional:0,primary_conventional:0,reserve_conventional:0,rescue_conventional:0,matched:0,projected:0,at_risk:0,assigned:0,projected_conventional:0,target:p.cohort==='core'?settings.anticipated:settings.coverage}]));
  const byReviewer=new Map(reviewers.map(r=>[r.id,{...r,last:Number(r.created)||0,pending:0,assigned:0,seen:new Set(),sequences:[0,0,0,0]}]));
  const byAssignment=new Map(assignments.map(a=>[a.id,[]]));
  for(const task of tasks){
    byAssignment.get(task.assignment)?.push(task);
    const r=byReviewer.get(task.reviewer);
    if(r){r.last=Math.max(r.last,Number(task.opened)||0,Number(task.completed)||0);if(['pending','open'].includes(task.status)&&byPair.has(task.pair))r.pending++}
  }
  for(const a of assignments){
    const r=byReviewer.get(a.reviewer);
    if(r){r.last=Math.max(r.last,Number(a.created)||0);r.seen.add(a.pair);if(!a.reserve&&!a.rescue&&byPair.has(a.pair)){r.assigned++;r.sequences[a.sequence]++}}
  }
  for(const r of byReviewer.values()){
    r.inactive=r.assigned>0&&t-r.last>INACTIVE_DAYS*DAY;
    r.healthy=r.status==='active'&&!r.inactive;
    r.eligible=r.healthy&&!!r.linked;
  }
  const conventionalSeen=new Set(),projectedSeen=new Set();
  for(const a of assignments){
    const p=byPair.get(a.pair),r=byReviewer.get(a.reviewer);
    if(!p||!r)continue;
    const ts=byAssignment.get(a.id)||[];
    const primary=ts.filter(x=>x.phase==='primary');
    const base=ts.find(x=>x.kind==='A1'&&(x.phase==='primary'||x.phase==='reserve'||x.phase==='rescue'));
    const conventional=base&&validScore(base,cortices);
    const key=p.id+'|'+r.id;
    if(conventional&&!conventionalSeen.has(key)){conventionalSeen.add(key);p.conventional++;if(a.rescue)p.rescue_conventional++;else if(a.reserve)p.reserve_conventional++;else p.primary_conventional++}
    if((conventional||(base&&['pending','open'].includes(base.status)&&r.healthy))&&!projectedSeen.has(key)){projectedSeen.add(key);p.projected_conventional++}
    if(a.reserve||a.rescue)continue;
    p.assigned++;
    const matched=primary.length===3&&primary.every(x=>validScore(x,cortices));
    const viable=primary.length===3&&r.healthy&&primary.every(x=>['pending','open'].includes(x.status)||validScore(x,cortices));
    if(matched)p.matched++;
    if(matched||viable)p.projected++;else p.at_risk++;
  }
  const rows=[...byPair.values()];
  const summary={
    total:rows.length,zero:rows.filter(p=>p.conventional===0).length,one:rows.filter(p=>p.conventional===1).length,
    two_plus:rows.filter(p=>p.conventional>=2).length,matched_target:rows.filter(p=>p.matched>=p.target).length,
    matched_minimum:rows.filter(p=>p.matched>=2).length
  };
  return {rows,summary,reviewers:byReviewer};
}
// Propose at most the configured extra pairs per reviewer in one batch. Prioritize absence
// of a valid or expected conventional score, then zero/one matched comparisons, then target.
export function planRecovery(snapshot,assignments,mode,maxPerReviewer,random=Math.random){
  const reviewers=[...snapshot.reviewers.values()].filter(r=>r.eligible).map(r=>({...r,seen:new Set(r.seen),sequences:[...r.sequences],added:0}));
  const pairSequences=new Map();
  for(const a of assignments)if(!a.reserve&&!a.rescue){const counts=pairSequences.get(a.pair)||[0,0,0,0];counts[a.sequence]++;pairSequences.set(a.pair,counts)}
  const rows=snapshot.rows.map(p=>({...p,random:random()})).sort((a,b)=>Number(b.projected_conventional===0)-Number(a.projected_conventional===0)||a.projected-b.projected||a.random-b.random);
  const items=[],unresolved=[];
  for(const p of rows){
    const target=mode==='minimum'?Math.min(2,p.target):p.target;
    let needed=Math.max(target-p.projected,p.projected_conventional===0?1:0);
    while(needed>0){
      const candidates=reviewers.filter(r=>r.added<maxPerReviewer&&!r.seen.has(p.id)).map(r=>({r,w:random()})).sort((a,b)=>(a.r.pending+3*a.r.added)-(b.r.pending+3*b.r.added)||a.r.assigned+a.r.added-b.r.assigned-b.r.added||a.w-b.w);
      if(!candidates.length)break;
      const r=candidates[0].r,cross=pairSequences.get(p.id)||[0,0,0,0];
      const sequence=[0,1,2,3].map(i=>({i,w:2*r.sequences[i]+2*cross[i]+random()})).sort((a,b)=>a.w-b.w)[0].i;
      items.push({pair:p.id,patient:p.patient,timepoint:p.timepoint,reviewer:r.id,name:r.name,sequence,reason:p.projected_conventional===0?'No expected conventional score':'Matched coverage deficit'});
      r.seen.add(p.id);r.added++;r.sequences[sequence]++;cross[sequence]++;pairSequences.set(p.id,cross);p.projected++;p.projected_conventional++;needed--;
    }
    if(needed>0)unresolved.push({pair:p.id,patient:p.patient,timepoint:p.timepoint,needed});
  }
  return {mode,maxPerReviewer,items,unresolved,workload:reviewers.filter(r=>r.added).map(r=>({id:r.id,name:r.name,existing_pending:r.pending,added_pairs:r.added,added_tasks:r.added*3}))};
}
