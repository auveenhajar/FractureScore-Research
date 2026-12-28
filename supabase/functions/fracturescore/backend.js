import {calibrationAdmin,calibrationReviewer,calibrationStatus,requireCalibration,requirePublishedCalibration,checkFormalPatient} from './calibration.js';
import {coverageSnapshot,planRecovery,INACTIVE_DAYS,validScore} from './coverage.js';
const uid=()=>crypto.randomUUID();
const now=()=>Date.now();
const DAY=86400000;
const reviewerNow=a=>now()+(a.st.pilot_mode?Number(a.reviewer?.pilot_offset_days||0)*DAY:0);
const encoder=new TextEncoder();
export const SEQUENCES=[['A1','A2_AP','A2_LAT'],['A1','A3_LAT','A3_AP'],['A2_AP','A2_LAT','A1'],['A3_LAT','A3_AP','A1']];
export const cortices=k=>k.endsWith('_AP')?['medial','lateral']:k.endsWith('_LAT')?['anterior','posterior']:['medial','lateral','anterior','posterior'];
export const repeatKind=k=>k.replace(/^A/,'R');
export function eligibility(task,history,settings,t=now()){
  const last=history.filter(h=>h.pair===task.pair||(task.timepoint!=null&&h.patient===task.patient&&h.timepoint===task.timepoint)).reduce((m,h)=>Math.max(m,h.completed||h.opened||0),0);
  if(!last)return {ready:true,at:0,other:0,last:0};
  const other=history.filter(h=>h.completed>last&&h.patient!==task.patient).length;
  const at=last+settings.wash_hours*3600000;
  return {ready:t>=at&&other>=settings.unrelated,at,other,last,countBlocked:other<settings.unrelated,timeBlocked:t<at};
}
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const rnd=()=>crypto.getRandomValues(new Uint32Array(1))[0]/4294967296;
const json=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const db=(env,sql,...args)=>env.DB.prepare(sql).bind(...args);
const all=async(env,sql,...args)=>(await db(env,sql,...args).all()).results;
const first=async(env,sql,...args)=>db(env,sql,...args).first();
const run=async(env,sql,...args)=>db(env,sql,...args).run();
const audit=(env,actor,action,details)=>db(env,'INSERT INTO audit VALUES(?,?,?,?,?)',uid(),now(),actor,action,JSON.stringify(details));
const clamp=(v,min,max)=>Number.isInteger(+v)&&+v>=min&&+v<=max?+v:fail('Invalid numeric setting.');
const field=(v,max=80)=>{v=String(v||'').trim();if(!v||v.length>max)fail('Check required fields.');return v};
function imageType(bytes){const a=new Uint8Array(bytes);return a[0]===255&&a[1]===216&&a[2]===255?'image/jpeg':a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71?'image/png':a[0]===82&&a[1]===73&&a[2]===70&&a[3]===70&&a[8]===87&&a[9]===69&&a[10]===66&&a[11]===80?'image/webp':null}
function chooseWeighted(list,weights){let t=rnd()*weights.reduce((a,b)=>a+b,0);for(let i=0;i<list.length;i++){t-=weights[i];if(t<=0)return list[i]}return list.at(-1)}
async function settings(env){return first(env,'SELECT * FROM settings WHERE id=1')}
async function identity(principal,env){
 const id=principal?.id;if(!id)fail('Sign in to continue.',401);
 // Administrator authorization must use the authenticated Supabase owner email, not the first visitor.
 // Unauthenticated visitors cannot claim the administrator role.
 const expected=String(env.ADMIN_EMAIL||'').trim().toLowerCase();
 const verifiedEmail=String(principal.email||'').trim().toLowerCase();
 if(!expected)fail('Administrator configuration is missing. Contact the coordinator.',503);
 const admin=!!verifiedEmail&&verifiedEmail===expected;
 if(admin){
  await run(env,'INSERT INTO settings(id,owner,pilot_mode) VALUES(1,?,?) ON CONFLICT(id) DO NOTHING',id,env.PILOT_MODE?1:0);
  await run(env,'UPDATE settings SET owner=? WHERE id=1 AND owner!=?',id,id);
 }
 const st=await settings(env);
 if(!st)fail('The research coordinator must open the administration dashboard first.',403);
 if(Boolean(st.pilot_mode)!==Boolean(env.PILOT_MODE))fail('Pilot mode configuration does not match this study. Use a fresh separate project; study mode cannot be changed.',403);
 const r=await first(env,'SELECT id,name,status,demo,pilot_offset_days FROM reviewers WHERE identity=?',id);
 return {id,admin,reviewer:r,st};
}
const needAdmin=a=>{if(!a.admin)fail('Administrator access required.',403)};
function needReviewer(a){if(!a.reviewer)fail('Redeem your invitation first.',403);if(a.reviewer.status!=='active')fail('Your participation is paused. Contact the coordinator.',403);return a.reviewer.id}
async function metrics(env){
 const pairs=await all(env,`SELECT p.id,p.patient,p.timepoint,p.cohort,p.retired,
  (SELECT COUNT(*) FROM assignments a JOIN reviewers r ON r.id=a.reviewer WHERE a.pair=p.id AND a.reserve=0 AND a.rescue=0 AND r.status!='withdrawn') assigned,
  (SELECT COUNT(*) FROM assignments a WHERE a.pair=p.id AND a.reserve=0 AND a.rescue=0 AND (SELECT COUNT(*) FROM tasks t WHERE t.assignment=a.id AND t.phase='primary' AND t.status='done' AND strpos(t.scores,'"NA"')=0)=3) complete
 FROM pairs p WHERE p.retired=0 ORDER BY p.cohort,p.patient,p.timepoint`);
 const reviewers=await all(env,`SELECT r.id,r.name,r.status,r.created,r.identity IS NOT NULL AS linked,r.demo,
 (SELECT COUNT(*) FROM assignments a WHERE a.reviewer=r.id AND a.reserve=0 AND a.rescue=0 AND EXISTS(SELECT 1 FROM pairs p WHERE p.id=a.pair AND p.retired=0)) pairs,
 (SELECT COUNT(*) FROM tasks t WHERE t.reviewer=r.id AND t.phase!='reserve' AND t.status!='cancelled' AND EXISTS(SELECT 1 FROM pairs p WHERE p.id=t.pair AND p.retired=0)) total,
 (SELECT COUNT(*) FROM tasks t WHERE t.reviewer=r.id AND t.phase!='reserve' AND t.status='done' AND EXISTS(SELECT 1 FROM pairs p WHERE p.id=t.pair AND p.retired=0)) done,
 (SELECT COUNT(*) FROM tasks t WHERE t.reviewer=r.id AND t.phase='reserve' AND t.status='done') reserves
 FROM reviewers r ORDER BY r.created`);
 const counts=await first(env,`SELECT COUNT(*) total,SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) done,SUM(CASE WHEN phase='primary' AND status='done' THEN 1 ELSE 0 END) primary_done,SUM(CASE WHEN phase='reserve' AND status='done' THEN 1 ELSE 0 END) reserve_done FROM tasks WHERE status!='cancelled' AND EXISTS(SELECT 1 FROM pairs p WHERE p.id=tasks.pair AND p.retired=0)`);
 const repeats=await repeatStats(env);
 return {pairs,reviewers,counts,repeats};
}
async function assign(env,rid,pair,seq,repeats,reserve=false,recoveryId=null,rescue=false,repeatKinds=null){
 const a=uid(),created=now();const plan=reserve||rescue?['A1']:[...SEQUENCES[seq],...(repeatKinds??(repeats?SEQUENCES[seq].map(repeatKind):[]))];
 const statements=[db(env,'INSERT INTO assignments(id,reviewer,pair,sequence,repeats,reserve,created,recovery_proposal_id,rescue) VALUES(?,?,?,?,?,?,?,?,?)',a,rid,pair,seq,repeats?1:0,reserve?1:0,created,recoveryId,rescue?1:0),...plan.map((k,i)=>db(env,'INSERT INTO tasks(id,assignment,reviewer,pair,position,kind,phase) VALUES(?,?,?,?,?,?,?)',uid(),a,rid,pair,i,k,rescue?'rescue':reserve?'reserve':i<3?'primary':'repeat'))];
 await env.DB.batch(statements);return plan.length;
}
async function loadCoverage(env,st){
 const [pairs,reviewers,assignments,tasks]=await Promise.all([
   all(env,'SELECT id,patient,timepoint,cohort,retired FROM pairs WHERE retired=0 ORDER BY patient,timepoint'),
   all(env,'SELECT id,name,status,created,identity IS NOT NULL AS linked FROM reviewers'),
   all(env,'SELECT * FROM assignments'),
   all(env,'SELECT id,assignment,reviewer,pair,phase,kind,status,opened,completed,scores FROM tasks')
 ]);
 return {snapshot:coverageSnapshot(pairs,reviewers,assignments,tasks,st,cortices),assignments};
}
async function previewRecovery(env,a,b){
 if(!a.st.started)fail('Start the study first.');
 const mode=b.mode==='minimum'?'minimum':b.mode==='target'?'target':fail('Choose a coverage target.');
 const max=clamp(b.maxPerReviewer??12,1,30);
 const {snapshot,assignments}=await loadCoverage(env,a.st);
 const plan=planRecovery(snapshot,assignments,mode,max,rnd);
 if(!plan.items.length)return {id:null,...plan};
 const id=uid();
 await run(env,'INSERT INTO recovery_proposals(id,actor,created,plan) VALUES(?,?,?,?)',id,a.id,now(),JSON.stringify(plan));
 return {id,...plan};
}
async function approveRecovery(env,a,b){
 if(!a.st.started)fail('Start the study first.');
 if(b.approved!==true)fail('Explicit administrator approval is required.');
 const proposal=await first(env,'SELECT * FROM recovery_proposals WHERE id=? AND actor=?',String(b.id||''),a.id);
 if(!proposal)fail('Proposal not found.',404);
 const plan=JSON.parse(proposal.plan);
 if(proposal.approved)return {assigned:plan.items.length,tasks:3*plan.items.length,alreadyApproved:true};
 if(now()-Number(proposal.created)>30*60000)fail('Proposal expired. Generate a new preview.',409);
 const {snapshot}=await loadCoverage(env,a.st);
 const paired=new Map(snapshot.rows.map(p=>[p.id,p]));
 // Revalidate the exact preview, never silently substitute another surgeon or pair.
 // Whole request uses a study-wide transaction lock; on any mismatch no assignments are created.
 for(const item of plan.items){
   const p=paired.get(item.pair),r=snapshot.reviewers.get(item.reviewer);
   if(!p||!r?.eligible||r.seen.has(item.pair))fail('Coverage or reviewer eligibility changed. Generate a new preview.',409);
   const target=plan.mode==='minimum'?Math.min(2,p.target):p.target;
   if(p.projected>=target&&p.projected_conventional>0)fail('Coverage has improved. Generate a new preview.',409);
   p.projected++;p.projected_conventional++;r.seen.add(item.pair);
 }
 let tasks=0;
 for(const x of plan.items)tasks+=await assign(env,x.reviewer,x.pair,x.sequence,false,false,proposal.id);
 await run(env,'UPDATE recovery_proposals SET approved=? WHERE id=?',now(),proposal.id);
 await audit(env,a.id,'coverage_recovery_approved',{proposal:proposal.id,mode:plan.mode,items:plan.items.map(x=>({pair:x.pair,reviewer:x.reviewer,sequence:x.sequence})),tasks}).run();
 return {assigned:plan.items.length,tasks,alreadyApproved:false};
}
async function allocation(env,rid,limit,st,repair=false,expand=false){
 const r=await first(env,'SELECT * FROM reviewers WHERE id=?',rid);if(!r||r.status!=='active')fail('Choose an active reviewer.');
 if(!st.started)fail('Start the study first.');
 const existing=await all(env,'SELECT a.*,p.cohort FROM assignments a JOIN pairs p ON p.id=a.pair WHERE a.reviewer=? AND p.retired=0',rid);
 const seen=new Set(existing.map(a=>a.pair));const counts=[0,0,0,0];existing.filter(a=>!a.reserve&&!a.rescue).forEach(a=>counts[a.sequence]++);
 const coverage=await all(env,`SELECT p.id,p.patient,p.cohort,p.timepoint,
 (SELECT COUNT(*) FROM assignments a JOIN reviewers r ON r.id=a.reviewer WHERE a.pair=p.id AND a.reserve=0 AND a.rescue=0 AND ((r.status!='withdrawn' AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.assignment=a.id AND t.phase='primary' AND (t.status='cancelled' OR (t.status='done' AND strpos(t.scores,'"NA"')>0)))) OR (SELECT COUNT(*) FROM tasks t WHERE t.assignment=a.id AND t.phase='primary' AND status='done' AND strpos(t.scores,'"NA"')=0)=3)) assigned,
 (SELECT COUNT(*) FROM assignments a WHERE a.pair=p.id AND a.reserve=0 AND a.rescue=0 AND (SELECT COUNT(*) FROM tasks t WHERE t.assignment=a.id AND t.phase='primary' AND status='done' AND strpos(t.scores,'"NA"')=0)=3) complete
 FROM pairs p WHERE p.retired=0`);
 const nGeneral=coverage.filter(p=>p.cohort==='general').length;
 const normalCap=Math.ceil(nGeneral*st.coverage/st.anticipated);
 const ordinary=existing.filter(a=>!a.reserve&&!a.rescue&&a.cohort==='general').length;
 let room=repair?limit:Math.max(0,Math.min(limit,normalCap-ordinary));
 const candidates=coverage.filter(p=>!seen.has(p.id)&&p.cohort==='general'&&(repair?p.complete<2&&p.assigned<st.coverage:(expand||p.assigned<st.coverage)));
 candidates.forEach(p=>p.rand=rnd());candidates.sort((a,b)=>(repair?a.complete-b.complete:0)||a.assigned-b.assigned||a.rand-b.rand);
 const chosen=[...coverage.filter(p=>p.cohort==='core'&&!seen.has(p.id)),...candidates.slice(0,room)].slice(0,4);
 const global=await first(env,`SELECT GREATEST(COUNT(DISTINCT t.assignment) FILTER (WHERE t.kind='R1'),COUNT(DISTINCT t.assignment) FILTER (WHERE t.kind!='R1')) n FROM tasks t JOIN pairs p ON p.id=t.pair WHERE p.retired=0 AND t.phase='repeat'`);
 const local=existing.filter(a=>a.repeats).length;const quota=Math.max(0,Math.ceil(st.repeat_target/st.anticipated)-local);
 // Preselect repeats blind to score: randomly spread across the new allocations.
 const repeatHistory=await all(env,'SELECT p.patient,p.timepoint,p.cohort FROM assignments a JOIN pairs p ON p.id=a.pair WHERE a.reviewer=? AND a.repeats=1 AND p.retired=0',rid);
 const repeatSet=new Set([...chosen].map(p=>({p,k:repeatHistory.filter(x=>x.patient===p.patient).length*3+repeatHistory.filter(x=>x.timepoint===p.timepoint).length+repeatHistory.filter(x=>x.cohort===p.cohort).length*.2+rnd()})).sort((a,b)=>a.k-b.k).slice(0,Math.min(quota,Math.max(0,st.repeat_target-global.n),Math.round(chosen.length*st.repeat_target/Math.max(1,st.anticipated*(st.core_target+normalCap))))).map(x=>x.p.id));
 let tasks=0,assigned=0;
 for(const p of chosen){
  const cross=await all(env,'SELECT sequence,COUNT(*) n FROM assignments WHERE pair=? AND reserve=0 AND rescue=0 GROUP BY sequence',p.id);
  const crossMap=Object.fromEntries(cross.map(x=>[x.sequence,x.n]));const options=[0,1,2,3].map(i=>({i,w:counts[i]*2+(crossMap[i]||0)*2+rnd()})).sort((a,b)=>a.w-b.w);
  try{tasks+=await assign(env,rid,p.id,options[0].i,repeatSet.has(p.id));counts[options[0].i]++;assigned++}catch(e){if(e.code!=='23505'&&!String(e.message).includes('UNIQUE'))throw e}
 }
 await audit(env,rid,'allocate',{assigned,tasks,repair,expand}).run();return {assigned,tasks,normalCap};
}
// Only receives tasks that already meet the eligibility rules (or the documented
// count-only fallback). Randomization stays within the highest available priority.
export function priorityPool(eligible,policy='seed_first'){
 if(!eligible.length)return [];
 const rescued=eligible.filter(x=>x.t.phase==='rescue');if(rescued.length)return rescued;
 if(policy==='weighted')return eligible;
 const continuing=eligible.filter(x=>x.t.phase==='primary'&&x.t.position>0);
 const fresh=eligible.filter(x=>x.t.phase==='primary'&&x.t.position===0);
 if(policy==='seed_first'){if(fresh.length)return fresh;if(continuing.length)return continuing;}
 else if(policy==='balanced_primary'){const primary=eligible.filter(x=>x.t.phase==='primary');if(primary.length)return primary;}
 else {if(continuing.length)return continuing;if(fresh.length)return fresh;}
 const repeat=eligible.filter(x=>x.t.phase==='repeat');
 if(repeat.length)return repeat;
 return eligible;
}
async function nextTask(env,rid,st,clock=now(),offset=0){
 if(!st.started)return {state:'not_started'};
 const open=await first(env,"SELECT t.* FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.reviewer=? AND t.status='open' AND p.retired=0",rid);
 if(open)return {state:'task',task:present(open)};
 const pending=await all(env,`SELECT t.*,p.patient,p.timepoint,p.cohort FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.reviewer=? AND p.retired=0 AND t.status='pending' AND NOT EXISTS(SELECT 1 FROM tasks x WHERE x.assignment=t.assignment AND x.position<t.position AND x.status!='done')`,rid);
 if(!pending.length){const count=await first(env,"SELECT COUNT(*) n FROM tasks WHERE reviewer=? AND status!='cancelled'",rid);return {state:count.n?'complete':'unassigned'};}
 // Cancelled opened assessments and old versions still represent exposures.
 const hist=await all(env,`SELECT t.pair,t.opened,t.completed,p.patient,p.timepoint FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.reviewer=? AND (t.status='done' OR (t.status='cancelled' AND t.opened IS NOT NULL))`,rid);
 const ready=pending.map(t=>({t,e:eligibility(t,hist,st,clock)}));
 const eligible=ready.filter(x=>x.e.ready);
 let chosen,waived=0;
 if(eligible.length){
   const pool=priorityPool(eligible,st.scheduler_policy);
   chosen=pool[0].t.phase==='rescue'?pool[0]:chooseWeighted(pool,pool.map(x=>x.t.phase==='repeat'?1.3:x.t.position>0?2:x.t.cohort==='core'?1.5:1));
 }else{
   const blocked=ready.filter(x=>!x.e.timeBlocked&&x.e.countBlocked);
   if(blocked.length){
     const choices=await all(env,`SELECT p.id,p.patient,p.timepoint FROM pairs p WHERE p.retired=0 AND p.cohort='general' AND NOT EXISTS(SELECT 1 FROM assignments a WHERE a.reviewer=? AND a.pair=p.id)`,rid);
     const pool=choices.filter(p=>blocked.some(b=>b.t.patient!==p.patient)&&!hist.some(h=>h.patient===p.patient&&h.timepoint===p.timepoint));
     if(pool.length){const p=pool[Math.floor(rnd()*pool.length)];await assign(env,rid,p.id,0,false,true);return nextTask(env,rid,st,clock,offset)}
     // Only relax the count when no normal task or useful reserve is available, never time.
     const fallbackPool=st.scheduler_policy==='weighted'?blocked:priorityPool(blocked,st.scheduler_policy);
     chosen=chooseWeighted(fallbackPool,fallbackPool.map(x=>st.scheduler_policy==='weighted'?(x.t.phase==='rescue'?5:1):(x.t.phase==='repeat'?1.3:x.t.position>0?2:x.t.cohort==='core'?1.5:1)));waived=1;
     await audit(env,rid,'washout_count_waived',{task:chosen.t.id,pair:chosen.t.pair,anchor:chosen.e.last,actualUnrelated:chosen.e.other,required:st.unrelated,minHours:st.wash_hours,reason:'no_eligible_task_or_useful_unexposed_reserve'}).run();
   }else return {state:'wait',nextAt:Math.min(...ready.map(x=>x.e.at)),remaining:pending.length};
 }
 const t=chosen.t;
 await run(env,"UPDATE tasks SET status='open',opened=?,washout_waived=?,washout_anchor=?,washout_count=?,pilot_offset_days=? WHERE id=? AND status='pending'",clock,waived,chosen.e.last||null,chosen.e.last?chosen.e.other:null,offset,t.id);
 return {state:'task',task:present(t)};
}
function present(t){const cs=cortices(t.kind);return {id:t.id,views:cs.length===4?['ap','lat']:cs[0]==='medial'?['ap']:['lat'],cortices:cs}}
async function progress(env,rid,st,clock=now(),tzOffset=0){
 // Device offset is used only for the displayed daily goal, never for eligibility.
 const shift=tzOffset*60000,dayStart=clock-(clock-shift)%DAY;
 const p=await first(env,`SELECT
 COUNT(*) FILTER (WHERE t.phase!='reserve' AND t.status!='cancelled' AND p.retired=0) total,
 COUNT(*) FILTER (WHERE t.phase!='reserve' AND t.status='done' AND p.retired=0) done,
 COUNT(*) FILTER (WHERE t.phase='reserve' AND t.status='done' AND p.retired=0) reserves,
 COUNT(*) FILTER (WHERE t.status='done' AND t.completed>=?) today
 FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.reviewer=?`,dayStart,rid);
 return {...p,daily:st.daily};
}
async function imageResponse(env,key){const obj=await env.BUCKET.get(key);if(!obj)fail('Image unavailable.',404);return new Response(obj.body,{headers:{'Content-Type':obj.httpMetadata?.contentType||'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})}
function csvCell(x){if(x==null)x='';if(typeof x==='object')x=JSON.stringify(x);x=String(x);if(/^[=+@\-\t\r]/.test(x))x="'"+x;return '"'+x.replaceAll('"','""')+'"'}
async function exportData(env,format){
 const [task,as,p,r,au,st]=await Promise.all([all(env,`SELECT t.*,p.patient,p.timepoint,p.cohort,a.sequence,a.reserve,a.rescue,a.recovery_proposal_id,p.retired AS pair_retired,p.replaces FROM tasks t JOIN pairs p ON p.id=t.pair JOIN assignments a ON a.id=t.assignment ORDER BY t.reviewer,t.completed,t.position`),all(env,'SELECT * FROM assignments'),all(env,'SELECT id,patient,timepoint,cohort,retired,created,replaces,quarantine_reason,quarantined_at FROM pairs'),all(env,'SELECT id,name,status,created,demo,pilot_offset_days FROM reviewers'),all(env,'SELECT * FROM audit ORDER BY at'),settings(env)]);
 if(format==='json'){delete st.owner;return new Response(JSON.stringify({protocol:st,pairs:p,reviewers:r,assignments:as,tasks:task,audit:au},null,2),{headers:{'Content-Type':'application/json','Content-Disposition':'attachment; filename="fracturescore-'+(st.pilot_mode?'PILOT-':'')+'export.json"','Cache-Control':'no-store'}})}
 const byR={};for(const t of task.filter(x=>x.completed).sort((a,b)=>a.completed-b.completed))(byR[t.reviewer]??=[]).push(t);
 const rows=task.map(t=>{const s=JSON.parse(t.scores||'{}');const h=(byR[t.reviewer]||[]).filter(x=>x.completed<t.completed);const previous=h.filter(x=>x.pair===t.pair).at(-1);return {...t,...s,pilot_mode:st.pilot_mode,previous_completed:t.washout_anchor??previous?.completed??'',wash_hours:t.washout_anchor&&t.opened?(t.opened-t.washout_anchor)/3600000:previous&&t.opened?(t.opened-previous.completed)/3600000:'',unrelated_since:t.washout_count??(previous?h.filter(x=>x.completed>previous.completed&&x.patient!==t.patient).length:''),score_total:t.status==='done'&&cortices(t.kind).every(k=>typeof s[k]==='number')?cortices(t.kind).reduce((a,k)=>a+s[k],0):''}});
 const cols=['pilot_mode','pilot_offset_days','id','assignment','reviewer','pair','patient','timepoint','cohort','sequence','phase','kind','position','status','opened','completed','previous_completed','wash_hours','unrelated_since','medial','lateral','anterior','posterior','score_total','recognition','note','reserve','rescue','recovery_proposal_id','pair_retired','replaces','cancelled_reason','washout_waived','washout_anchor','washout_count','corrected_at'];
 return new Response([cols.join(','),...rows.map(t=>cols.map(c=>csvCell(t[c])).join(','))].join('\r\n'),{headers:{'Content-Type':'text/csv','Content-Disposition':'attachment; filename="fracturescore-'+(st.pilot_mode?'PILOT-':'')+'assessments.csv"','Cache-Control':'no-store'}})
}
async function repeatRecords(env){
 const [assignments,tasks]=await Promise.all([
  all(env,`SELECT a.*,p.patient,p.timepoint,p.cohort,r.status AS reviewer_status,r.identity IS NOT NULL AS linked FROM assignments a JOIN pairs p ON p.id=a.pair JOIN reviewers r ON r.id=a.reviewer WHERE p.retired=0 AND a.reserve=0 AND a.rescue=0`),
  all(env,`SELECT t.* FROM tasks t JOIN pairs p ON p.id=t.pair WHERE p.retired=0 AND t.phase IN ('primary','repeat')`)
 ]);
 const map=new Map(assignments.map(a=>[a.id,{...a,tasks:[]}]));
 for(const t of tasks)map.get(t.assignment)?.tasks.push(t);
 return [...map.values()].map(a=>{
  const primary=a.tasks.filter(t=>t.phase==='primary'),repeat=a.tasks.filter(t=>t.phase==='repeat');
  const joint=primary.find(t=>t.kind==='A1'),ind=primary.filter(t=>t.kind!=='A1');
  const rj=repeat.find(t=>t.kind==='R1'),ri=repeat.filter(t=>t.kind!=='R1');
  const jp=!!joint&&validScore(joint,cortices),ip=ind.length===2&&ind.every(t=>validScore(t,cortices));
  const jointPlanned=!!rj,independentPlanned=ri.length===2;
  const jointComplete=jp&&!!rj&&validScore(rj,cortices),independentComplete=ip&&independentPlanned&&ri.every(t=>validScore(t,cortices));
  return {...a,jp,ip,jointPlanned,independentPlanned,jointComplete,independentComplete,primaryDone:primary.length===3&&primary.every(t=>t.status==='done'),nextPosition:Math.max(2,...a.tasks.map(t=>t.position))+1};
 });
}
function summarizeRepeats(records){
 const n=f=>records.filter(f).length;
 return {planned:n(x=>x.jointPlanned&&x.independentPlanned),complete:n(x=>x.jointComplete&&x.independentComplete),
  joint:{planned:n(x=>x.jointPlanned),complete:n(x=>x.jointComplete)},
  independent:{planned:n(x=>x.independentPlanned),complete:n(x=>x.independentComplete)},
  both:{planned:n(x=>x.jointPlanned&&x.independentPlanned),complete:n(x=>x.jointComplete&&x.independentComplete)}};
}
async function repeatStats(env){return summarizeRepeats(await repeatRecords(env))}
async function topupRepeats(env,a,b){
 if(!a.st.started)fail('Start the study first.');
 const mode=b.mode||'both';if(!['both','joint','independent'].includes(mode))fail('Choose a repeat methodology.');
 const records=await repeatRecords(env),stats=summarizeRepeats(records),max=clamp(b.count,1,100);
 const wantsJ=mode!=='independent',wantsI=mode!=='joint';
 if((!wantsJ||stats.joint.complete>=a.st.repeat_floor)&&(!wantsI||stats.independent.complete>=a.st.repeat_floor)&&!(mode==='both'&&stats.both.complete<a.st.repeat_floor))fail('Requested completion target already reached.');
 let roomJ=a.st.repeat_max-stats.joint.planned,roomI=a.st.repeat_max-stats.independent.planned;
 if((wantsJ&&roomJ<=0)||(wantsI&&roomI<=0))fail('Repeat allocation cap reached for requested method.');
 const {snapshot}=await loadCoverage(env,a.st);
 const cand=records.filter(x=>snapshot.reviewers.get(x.reviewer)?.eligible&&x.primaryDone&&(!wantsJ||x.jp&&!x.jointPlanned)&&(!wantsI||x.ip&&!x.independentPlanned));
 // Balance repeat sampling by reviewer, patient, visit, cohort and pathway without using score magnitude.
 const selected=records.filter(x=>(wantsJ&&x.jointPlanned)||(wantsI&&x.independentPlanned));
 const dims=['reviewer','patient','timepoint','cohort','sequence'];
 const maps=dims.map(k=>{const m=new Map();for(const x of selected)m.set(x[k],(m.get(x[k])||0)+1);return m});
 const weight=x=>maps.reduce((s,m,i)=>s+(m.get(x[dims[i]])||0)*(i===0?4:i===1?2:1),0);
 let added=0,tasks=0;const ids=[];
 while(cand.length&&added<max&&(!wantsJ||roomJ>0)&&(!wantsI||roomI>0)){
   cand.forEach(x=>x.rand=rnd());cand.sort((x,y)=>weight(x)-weight(y)||x.rand-y.rand);
   const x=cand.shift(),kinds=SEQUENCES[x.sequence].map(repeatKind).filter(k=>k==='R1'?wantsJ:wantsI);
   await env.DB.batch([db(env,'UPDATE assignments SET repeats=1 WHERE id=?',x.id),...kinds.map((k,i)=>db(env,"INSERT INTO tasks(id,assignment,reviewer,pair,position,kind,phase) VALUES(?,?,?,?,?,?,'repeat')",uid(),x.id,x.reviewer,x.pair,x.nextPosition+i,k))]);
   dims.forEach((k,i)=>maps[i].set(x[k],(maps[i].get(x[k])||0)+1));if(wantsJ)roomJ--;if(wantsI)roomI--;added++;tasks+=kinds.length;ids.push(x.id);
 }
 await audit(env,a.id,'repeat_topup',{mode,added,tasks,assignments:ids}).run();return {added,tasks,mode};
}
async function createRescue(env,a,b){
 if(!a.st.started)fail('Start the study first.');
 if(b.approved!==true)fail('Explicit approval is required.');
 const reason=field(b.reason,1000),rid=field(b.reviewer,80);
 const r=await first(env,"SELECT id FROM reviewers WHERE id=? AND status='active' AND identity IS NOT NULL",rid);
 if(!r)fail('Choose an active linked reviewer.');
 if(!Array.isArray(b.pairs)||!b.pairs.length||b.pairs.length>50||new Set(b.pairs).size!==b.pairs.length)fail('Select 1–50 distinct radiograph pairs.');
 const {snapshot}=await loadCoverage(env,a.st);
 for(const id of b.pairs){
   const p=snapshot.rows.find(p=>p.id===id);if(!p||p.conventional>0)fail('Rescue requires an active pair without a valid conventional score.',409);
   const existing=await all(env,'SELECT * FROM assignments WHERE reviewer=? AND pair=?',rid,id);
   if(existing.some(x=>x.rescue))fail('Selected surgeon already has a rescue for this pair.',409);
   const pending=await first(env,"SELECT COUNT(*) n FROM tasks WHERE reviewer=? AND pair=? AND status IN ('pending','open')",rid,id);
   if(pending.n>0&&b.cancelUnfinished!==true)fail('Selected surgeon has unfinished work for this pair. Explicitly approve cancellation before rescue.',409);
 }
 for(const id of b.pairs){
   // Existing completed scores remain; cancelled experimental tasks cannot resume.
   await run(env,"UPDATE tasks SET status='cancelled',cancelled_reason='conventional rescue conversion' WHERE reviewer=? AND pair=? AND status IN ('pending','open')",rid,id);
   await assign(env,rid,id,0,false,false,null,true);
 }
 await audit(env,a.id,'conventional_rescue_assigned',{reviewer:rid,pairs:b.pairs,reason,cancelUnfinished:b.cancelUnfinished===true}).run();
 return {assigned:b.pairs.length,tasks:b.pairs.length};
}
async function quarantine(env,a,b){
 if(!a.st.started)fail('Before launch, use the existing image library editor.');
 const reason=field(b.reason,1000);if(b.approved!==true)fail('Explicit approval is required.');
 const p=await first(env,'SELECT * FROM pairs WHERE id=?',b.id);if(!p||p.retired)fail('Choose an active radiograph pair.',409);
 await run(env,'UPDATE pairs SET retired=1,quarantine_reason=?,quarantined_at=? WHERE id=?',reason,now(),p.id);
 const x=await run(env,"UPDATE tasks SET status='cancelled',cancelled_reason='quarantined image version' WHERE pair=? AND status IN ('pending','open')",p.id);
 await audit(env,a.id,'pair_quarantined',{pair:p.id,reason,cancelled:x.meta.changes}).run();
 return {id:p.id,cancelled:x.meta.changes};
}
async function replacePair(env,a,f){
 if(!a.st.started)fail('Start the study first.');
 if(f.get('approved')!=='yes'||f.get('deidentified')!=='yes')fail('Confirm approval and de-identification.');
 const old=await first(env,'SELECT * FROM pairs WHERE id=? AND retired=1',f.get('id'));
 if(!old||await first(env,'SELECT id FROM pairs WHERE replaces=? OR (patient=? AND timepoint=? AND retired=0)',old.id,old.patient,old.timepoint))fail('Choose an unreplaced quarantined pair.',409);
 const reason=field(f.get('reason'),1000),ap=f.get('ap'),lat=f.get('lat');
 if(!ap?.arrayBuffer||!lat?.arrayBuffer||ap.size>12000000||lat.size>12000000)fail('Upload two images (12 MB max each).');
 const ab=await ap.arrayBuffer(),lb=await lat.arrayBuffer(),at=imageType(ab),lt=imageType(lb);if(!at||!lt)fail('Only JPEG, PNG or WebP images are accepted.');
 const id=uid(),ak=id+'/ap',lk=id+'/lat';
 const previous=await all(env,`SELECT a.* FROM assignments a JOIN reviewers r ON r.id=a.reviewer WHERE a.pair=? AND r.status!='withdrawn' AND a.reserve=0 AND a.rescue=0`,old.id);
 let tasks=0;
 try{
   await env.BUCKET.put(ak,ab,{httpMetadata:{contentType:at}});await env.BUCKET.put(lk,lb,{httpMetadata:{contentType:lt}});
   await run(env,'INSERT INTO pairs(id,patient,timepoint,cohort,ap_key,lat_key,created,replaces) VALUES(?,?,?,?,?,?,?,?)',id,old.patient,old.timepoint,old.cohort,ak,lk,now(),old.id);
   for(const x of previous){
     const repeats=(await all(env,"SELECT kind FROM tasks WHERE assignment=? AND phase='repeat' ORDER BY position",x.id)).map(t=>t.kind);
     tasks+=await assign(env,x.reviewer,id,x.sequence,repeats.length>0,false,null,false,repeats);
   }
   // Core pairs must also be assigned to currently active participants not previously assigned the old version.
   if(old.cohort==='core'){
     const others=await all(env,"SELECT r.id FROM reviewers r WHERE r.status='active' AND EXISTS(SELECT 1 FROM assignments a WHERE a.reviewer=r.id) AND NOT EXISTS(SELECT 1 FROM assignments a WHERE a.reviewer=r.id AND a.pair=?)",id);
     for(const r of others)tasks+=await assign(env,r.id,id,Math.floor(rnd()*4),false);
   }
   await audit(env,a.id,'pair_replaced',{old:old.id,replacement:id,reason,tasks}).run();
 }catch(e){await env.BUCKET.delete([ak,lk]);throw e}
 return {id,replaces:old.id,tasks};
}
async function correctScore(env,a,b){
 if(b.approved!==true)fail('Explicit approval is required.');
 const reason=field(b.reason,1000),t=await first(env,"SELECT t.* FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.id=? AND t.status='done' AND p.retired=0",b.id);
 if(!t)fail('Choose a completed assessment on an active pair.',409);
 const scores=b.scores||{},cs=cortices(t.kind);
 if(Object.keys(scores).length!==cs.length||!cs.every(k=>[1,2,3,4,'NA'].includes(scores[k])))fail('Score every requested cortex.');
 const note=String(b.note||'').trim().slice(0,1000);if(cs.some(k=>scores[k]==='NA')&&!note)fail('Explain unscoreable cortices.');
 // Optimistic check prevents overwriting a correction made since the administrator reviewed it.
 if(!b.expectedScores||Object.keys(b.expectedScores).length!==cs.length||!cs.every(k=>b.expectedScores[k]===JSON.parse(t.scores)[k]))fail('Original scores changed. Review the current assessment first.',409);
 await audit(env,a.id,'score_corrected',{task:t.id,reviewer:t.reviewer,reason,originalScores:JSON.parse(t.scores),originalNote:t.note,newScores:scores,newNote:note}).run();
 await run(env,'UPDATE tasks SET scores=?,note=?,corrected_at=? WHERE id=?',JSON.stringify(scores),note,now(),t.id);
 return {ok:true};
}
async function exceptions(env){
 const [quarantined,waivers,corrections]=await Promise.all([
   all(env,"SELECT p.id,p.patient,p.timepoint,p.cohort,p.quarantine_reason,p.quarantined_at,(SELECT id FROM pairs WHERE replaces=p.id) replacement FROM pairs p WHERE p.retired=1"),
   all(env,"SELECT t.id,t.reviewer,t.pair,p.patient,p.timepoint,t.opened,t.washout_anchor,t.washout_count FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.washout_waived=1"),
   all(env,"SELECT id,at,actor,details FROM audit WHERE action='score_corrected' ORDER BY at")
 ]);
 return {quarantined,waivers,corrections};
}

export async function api(req,env,principal,route){
 try{
 const u=new URL(req.url),path=route||u.pathname,method=req.method;
 const a=await identity(principal,env);
 if(path==='/api/me')return json({admin:a.admin,reviewer:a.reviewer,started:!!a.st.started,pilot_mode:!!a.st.pilot_mode});
 if(path==='/api/redeem'&&method==='POST'){
  const {code}=await req.json();if(a.reviewer)fail('Already linked.');
  const h=await hash(String(code||'').trim());const r=await first(env,"SELECT id FROM reviewers WHERE invite_hash=? AND identity IS NULL AND status='active'",h);if(!r)fail('Invalid or used invitation.',404);
  const changed=await run(env,'UPDATE reviewers SET identity=?,invite_hash=NULL WHERE id=? AND identity IS NULL AND invite_hash=?',a.id,r.id,h);if(!changed.meta.changes)fail('Invitation already used.',409);return json({ok:true})
 }
 if(path.startsWith('/api/admin/')){
 needAdmin(a);
 if(path.startsWith('/api/admin/calibration'))return await calibrationAdmin(req,env,a,path.slice(5),u);
 if(path==='/api/admin/rescue'&&method==='POST')return json(await createRescue(env,a,await req.json()));
 if(path==='/api/admin/quarantine'&&method==='POST')return json(await quarantine(env,a,await req.json()));
 if(path==='/api/admin/replace-pair'&&method==='POST')return json(await replacePair(env,a,await req.formData()));
 if(path==='/api/admin/assessment'&&method==='GET'){const t=await first(env,'SELECT t.*,p.retired AS pair_retired FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.id=?',u.searchParams.get('id'));if(!t)fail('Assessment not found.',404);return json(t)}
 if(path==='/api/admin/score-correction'&&method==='POST')return json(await correctScore(env,a,await req.json()));
 if(path==='/api/admin/exceptions'&&method==='GET')return json(await exceptions(env));
 if(path==='/api/admin/coverage'&&method==='GET'){
  const {snapshot}=await loadCoverage(env,a.st);
  const awaiting=await first(env,'SELECT COUNT(*) n FROM pairs p WHERE p.retired=1 AND NOT EXISTS(SELECT 1 FROM pairs q WHERE q.replaces=p.id)');
  return json({pairs:snapshot.rows,summary:{...snapshot.summary,awaiting_replacement:awaiting.n},inactive_days:INACTIVE_DAYS,reviewers:[...snapshot.reviewers.values()].map(r=>({id:r.id,name:r.name,status:r.status,linked:r.linked,inactive:r.inactive,eligible:r.eligible,pending:r.pending}))});
 }
 if(path==='/api/admin/recovery-preview'&&method==='POST')return json(await previewRecovery(env,a,await req.json()));
 if(path==='/api/admin/recovery-approve'&&method==='POST')return json(await approveRecovery(env,a,await req.json()));
 if(path==='/api/admin/overview')return json({...(await metrics(env)),settings:Object.fromEntries(Object.entries(a.st).filter(([k])=>k!=='owner'))});
 if(path==='/api/admin/settings'&&method==='POST'){
  if(a.st.started)fail('Protocol is frozen.');
  const b=await req.json();const vals=[clamp(b.core_target,1,45),clamp(b.anticipated,4,30),clamp(b.coverage,2,5),clamp(b.repeat_target,0,300),clamp(b.repeat_max,0,400),clamp(b.repeat_floor,0,300),clamp(b.wash_hours,1,720),clamp(b.unrelated,0,100),clamp(b.daily,1,100)];
  if(vals[4]<vals[3]||vals[5]>vals[3])fail('Repeat targets are inconsistent.');
  await env.DB.batch([db(env,'UPDATE settings SET core_target=?,anticipated=?,coverage=?,repeat_target=?,repeat_max=?,repeat_floor=?,wash_hours=?,unrelated=?,daily=? WHERE id=1 AND started=0',...vals),audit(env,a.id,'protocol_update',b)]);return json({ok:true})
 }
 if(path==='/api/admin/start'&&method==='POST'){
  const core=await first(env,"SELECT COUNT(*) n FROM pairs WHERE cohort='core' AND retired=0");const pair=await first(env,"SELECT COUNT(*) n FROM pairs WHERE retired=0");
  await requirePublishedCalibration(env);if(core.n!==a.st.core_target)fail('Upload exactly '+a.st.core_target+' core pairs before starting.');if(pair.n<=core.n)fail('Upload general cohort pairs first.');
  await env.DB.batch([db(env,'UPDATE settings SET started=1 WHERE id=1 AND started=0'),audit(env,a.id,'study_started',{pairs:pair.n,scheduler_policy:a.st.scheduler_policy,anticipated:a.st.anticipated})]);return json({ok:true})
 }
 if(path==='/api/admin/upload'&&method==='POST'){
  if(a.st.started)fail('Library is frozen. Finish uploads before formal launch.');
  const f=await req.formData();const patient=field(f.get('patient'),50),timepoint=field(f.get('timepoint'),50),cohort=f.get('cohort');
  if(!/^[A-Za-z0-9_-]+$/.test(patient))fail('Use a study code such as P001, not a name.');
  if(!['core','general'].includes(cohort)||f.get('deidentified')!=='yes')fail('Confirm de-identification and cohort.');
  const ap=f.get('ap'),lat=f.get('lat');if(!ap?.arrayBuffer||!lat?.arrayBuffer||ap.size>12000000||lat.size>12000000)fail('Upload two images (12 MB max each).');
  const p=uid(),ak=p+'/ap',lk=p+'/lat',ab=await ap.arrayBuffer(),lb=await lat.arrayBuffer(),at=imageType(ab),lt=imageType(lb);if(!at||!lt)fail('Only JPEG, PNG or WebP images are accepted.');
  if(await first(env,'SELECT id FROM pairs WHERE patient=? AND timepoint=? AND retired=0',patient,timepoint))fail('This patient/timepoint already exists.',409);
  await checkFormalPatient(env,patient);
  if(cohort==='core'&&(await first(env,"SELECT COUNT(*) n FROM pairs WHERE cohort='core' AND retired=0")).n>=a.st.core_target)fail('Core cohort is full.');
  try{await env.BUCKET.put(ak,ab,{httpMetadata:{contentType:at}});await env.BUCKET.put(lk,lb,{httpMetadata:{contentType:lt}});await env.DB.batch([db(env,'INSERT INTO pairs(id,patient,timepoint,cohort,ap_key,lat_key,created) VALUES(?,?,?,?,?,?,?)',p,patient,timepoint,cohort,ak,lk,now()),audit(env,a.id,'pair_uploaded',{p,patient,timepoint,cohort})])}catch(e){await env.BUCKET.delete([ak,lk]);throw e}
  return json({id:p},201)
 }
 if(path==='/api/admin/pair'&&method==='POST'){
  if(a.st.started)fail('Library is frozen.');
  const b=await req.json(),p=await first(env,'SELECT * FROM pairs WHERE id=?',b.id);if(!p)fail('Pair not found.',404);
  if(await first(env,'SELECT id FROM assignments WHERE pair=? LIMIT 1',p.id))fail('Assigned cases cannot be edited or deleted.');
  if(b.action==='delete'){await env.DB.batch([db(env,'DELETE FROM pairs WHERE id=?',p.id),audit(env,a.id,'pair_deleted',{id:p.id})]);await env.BUCKET.delete([p.ap_key,p.lat_key]);return json({ok:true})}
  const patient=field(b.patient,50),time=field(b.timepoint,50);if(!/^[A-Za-z0-9_-]+$/.test(patient)||!['core','general'].includes(b.cohort))fail('Invalid case details.');
  await checkFormalPatient(env,patient);if(b.cohort==='core'&&p.cohort!=='core'&&(await first(env,"SELECT COUNT(*) n FROM pairs WHERE cohort='core'")).n>=a.st.core_target)fail('Core cohort is full.');
  await env.DB.batch([db(env,'UPDATE pairs SET patient=?,timepoint=?,cohort=? WHERE id=?',patient,time,b.cohort,p.id),audit(env,a.id,'pair_edited',{id:p.id})]);return json({ok:true})
 }
 if(path==='/api/admin/image'){const p=await first(env,'SELECT * FROM pairs WHERE id=?',u.searchParams.get('id'));if(!p)fail('Pair not found.',404);const view=u.searchParams.get('view');if(!['ap','lat'].includes(view))fail('Invalid projection.');return imageResponse(env,view==='ap'?p.ap_key:p.lat_key)}
 if(path==='/api/admin/reviewer'&&method==='POST'){
  const b=await req.json(),id=uid(),name=field(b.name),code=uid().replaceAll('-','')+uid().slice(0,8);await env.DB.batch([db(env,'INSERT INTO reviewers(id,name,invite_hash,created) VALUES(?,?,?,?)',id,name,await hash(code),now()),audit(env,a.id,'reviewer_added',{id})]);return json({id,code},201)
 }
 if(path==='/api/admin/reviewer-status'&&method==='POST'){
  const b=await req.json();if(!['active','paused','withdrawn'].includes(b.status))fail('Invalid status.');await env.DB.batch([db(env,'UPDATE reviewers SET status=? WHERE id=?',b.status,b.id),audit(env,a.id,'reviewer_status',{id:b.id,status:b.status})]);return json({ok:true})
 }
 if(path==='/api/admin/invite'&&method==='POST'){
  const b=await req.json(),code=uid().replaceAll('-','')+uid().slice(0,8);const r=await first(env,'SELECT identity FROM reviewers WHERE id=?',b.id);if(!r||r.identity)fail('Reviewer already linked.');await run(env,'UPDATE reviewers SET invite_hash=? WHERE id=?',await hash(code),b.id);return json({code})
 }
 if(path==='/api/admin/allocate'&&method==='POST'){const b=await req.json();if(b.repair)fail('Use the coverage recovery preview and approval workflow.');if(b.expand&&b.approved!==true)fail('Explicit approval is required to add coverage beyond the protocol target.');return json(await allocation(env,b.id,clamp(b.limit??300,1,300),a.st,false,b.expand===true))}
 if(path==='/api/admin/repeat-topup'&&method==='POST')return json(await topupRepeats(env,a,await req.json()));
 if(path==='/api/admin/export')return exportData(env,u.searchParams.get('format'));
 fail('Not found.',404)
 }
 const rid=needReviewer(a);
 if(path.startsWith('/api/reviewer/calibration'))return await calibrationReviewer(req,env,rid,path.slice(5),u);
 if(['/api/reviewer/next','/api/reviewer/image','/api/reviewer/submit'].includes(path))await requireCalibration(env,rid);
 const clock=reviewerNow(a),offset=a.st.pilot_mode?a.reviewer.pilot_offset_days:0;
 if(path==='/api/reviewer/progress')return json({calibration:await calibrationStatus(env,rid),...await progress(env,rid,a.st,clock,clamp(u.searchParams.get('tz_offset')??0,-840,840)),pilot_mode:!!a.st.pilot_mode,developer_tools:Boolean(env.PILOT_MODE&&a.st.pilot_mode&&a.admin),clock: a.st.pilot_mode?clock:undefined,pilot_offset_days:offset});
 if(path==='/api/reviewer/advance-time'&&method==='POST'){
  if(!env.PILOT_MODE||!a.st.pilot_mode||!a.admin)fail('Developer tools are restricted to the pilot administrator.',403);
  const b=await req.json(),days=clamp(b.days,1,3650),next=offset+days;
  if(next>3650)fail('Maximum simulated offset is 3650 days. Create a fresh pilot to restart.');
  await env.DB.batch([db(env,'UPDATE reviewers SET pilot_offset_days=? WHERE id=?',next,rid),audit(env,a.id,'pilot_clock_advanced',{reviewer:rid,days,before:offset,after:next,simulatedTime:now()+next*DAY})]);
  return json({ok:true,pilot_offset_days:next,clock:now()+next*DAY});
 }
 if(path==='/api/reviewer/next'&&method==='POST')return json(await nextTask(env,rid,a.st,clock,offset));
 if(path==='/api/reviewer/image'){const t=await first(env,"SELECT t.kind,p.ap_key,p.lat_key FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.id=? AND t.reviewer=? AND t.status='open' AND p.retired=0",u.searchParams.get('task'),rid);if(!t)fail('Image not available.',403);const v=u.searchParams.get('view');if(!present(t).views.includes(v))fail('Projection not permitted.',403);return imageResponse(env,v==='ap'?t.ap_key:t.lat_key)}
 if(path==='/api/reviewer/submit'&&method==='POST'){
  const b=await req.json(),t=await first(env,'SELECT t.* FROM tasks t JOIN pairs p ON p.id=t.pair WHERE t.id=? AND t.reviewer=? AND p.retired=0',b.id,rid);if(!t)fail('Assessment not found.',404);if(t.status==='done')return json({ok:true,duplicate:true});if(t.status!=='open')fail('Assessment not open.',409);
  const scores=b.scores||{},cs=cortices(t.kind);if(Object.keys(scores).length!==cs.length||!cs.every(k=>[1,2,3,4,'NA'].includes(scores[k])))fail('Score every requested cortex.');
  const note=String(b.note||'').trim().slice(0,1000);if(cs.some(k=>scores[k]==='NA')&&!note)fail('Please explain why the cortex cannot be scored.');
  const recognition=['yes','no','unsure','not_answered'].includes(b.recognition)?b.recognition:'not_answered';
  const result=await run(env,"UPDATE tasks SET status='done',completed=?,scores=?,note=?,recognition=? WHERE id=? AND status='open'",clock,JSON.stringify(scores),note,recognition,t.id);return json({ok:true,duplicate:!result.meta.changes})
 }
 fail('Not found.',404)
 }catch(e){console.error(e.status?e.message:'FractureScore API error',e.status||'');return json({error:e.status?e.message:'Something went wrong. Please retry or contact the coordinator.'},e.status||500)}
}
