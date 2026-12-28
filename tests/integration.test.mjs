import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {createHandler,routeFromUrl} from '../supabase/functions/fracturescore/handler.js';
import {eligibility,cortices,SEQUENCES,priorityPool} from '../supabase/functions/fracturescore/backend.js';
import {coverageSnapshot,planRecovery} from '../supabase/functions/fracturescore/coverage.js';
import {parameterize} from '../supabase/functions/fracturescore/postgres-adapter.js';
const origin='https://research.example.github.io';
const confirmed=email=>({email,id:'id-'+email,email_confirmed_at:'2026-01-01'});
const users={owner:confirmed('owner@example.com'),reader:confirmed('surgeon@example.com'),intruder:confirmed('other@example.com'),unconfirmed:{id:'unconfirmed',email:'owner@example.com',email_confirmed_at:null}};
const pairs=new Map();
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
const upload=(patient,cohort='general',timepoint='6 weeks')=>{const f=new FormData();f.set('patient',patient);f.set('timepoint',timepoint);f.set('cohort',cohort);f.set('deidentified','yes');f.set('ap',new Blob([png],{type:'image/png'}),'ap.png');f.set('lat',new Blob([png],{type:'image/png'}),'lat.png');return f;};

// Synthetic setup for pre-existing scheduler tests only; end-to-end calibration is tested separately.
async function seedCalibration(pg){
 await pg.exec("UPDATE fracturescore_v3.calibration_versions SET target=1,published=1000,published_by='test-fixture' WHERE version=1; INSERT INTO fracturescore_v3.calibration_cases(id,version,position,patient,ap_key,lat_key,reference_scores,explanations) VALUES('fixture-cal',1,1,'CAL_FIXTURE','fixture-ap','fixture-lat','{}','{}')");
}
async function finishFixtureCalibration(pg,rid){
 await pg.query("INSERT INTO fracturescore_v3.calibration_completion(reviewer,version,completed) VALUES($1,1,1000)",[rid]);
}
test('Postgres migration and entire study workflow with mocked Supabase Auth and Storage',async()=>{
 const db=new PGlite();
 try{
  // Stand-ins for Supabase platform-created schema/roles; the migration itself is not altered.
  await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id text primary key,bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;");
  await db.exec(readFileSync(new URL('../supabase/migrations/20261223000100_fracturescore.sql',import.meta.url),'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261224000100_coverage_recovery.sql',import.meta.url),'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261224000200_backend_hardening.sql',import.meta.url),'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261224000300_primary_first.sql',import.meta.url),'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261224000400_pilot_clock.sql',import.meta.url),'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261228000100_calibration.sql',import.meta.url),'utf8'));
  await seedCalibration(db);
  const schemas=await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='fracturescore_v3' ORDER BY table_name");
  assert.equal(schemas.rows.length,11);assert.equal((await db.query("SELECT public FROM storage.buckets")).rows[0].public,false);
  const bucket={
   put:async(k,b,o)=>{pairs.set(k,{body:b,httpMetadata:o.httpMetadata});},
   get:async k=>pairs.get(k),
   delete:async keys=>{for(const k of [].concat(keys))pairs.delete(k)}
  };
  const transaction=async fn=>{let rejected;try{return await db.transaction(async tx=>{const r=await fn(async(sql,args)=>{const q=await tx.query(sql,args);return {rows:q.rows,count:q.affectedRows??0}});if(r.status>=400){rejected=r;throw Error('rollback');}return r;})}catch(e){if(rejected)return rejected;throw e;}};
  const handler=createHandler({getUser:async token=>users[token],transaction,bucket,adminEmail:'owner@example.com',origins:[origin]});
  async function call(path,body,token='owner',customOrigin=origin,extra={}){const headers={origin:customOrigin,'authorization':'Bearer '+token,...extra};if(body!==undefined&&!(body instanceof FormData))headers['Content-Type']='application/json';const r=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)}));const type=r.headers.get('Content-Type')||'';return {status:r.status,body:type.includes('json')?await r.json():await r.arrayBuffer(),headers:r.headers};}
  const ok=async(...args)=>{const r=await call(...args);assert(r.status<300,JSON.stringify(r));return r.body;};
  assert.equal((await call('me',undefined,'bad')).status,401);
  assert.equal((await call('me',undefined,'unconfirmed')).status,401);
  assert.equal((await call('me',undefined,'intruder')).status,403);
  assert.equal((await call('me',undefined,'owner','https://evil.com')).status,403);
  assert.equal((await ok('me')).admin,true);
  assert.equal((await ok('admin/overview')).settings.anticipated,10);
  assert.equal((await ok('admin/overview')).settings.scheduler_policy,'seed_first');
  const intruder=await call('admin/overview',undefined,'intruder',origin,{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.com'});assert.equal(intruder.status,403);
  const options=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/me',{method:'OPTIONS',headers:{origin}}));assert.equal(options.status,204);assert.equal(options.headers.get('Access-Control-Allow-Origin'),origin);
  await ok('admin/settings',{core_target:1,anticipated:4,coverage:2,repeat_target:4,repeat_max:8,repeat_floor:3,wash_hours:1,unrelated:2,daily:15});
  await ok('admin/upload',upload('P001','core'));for(let i=2;i<=7;i++)await ok('admin/upload',upload('P00'+i));
  assert.equal((await call('admin/upload',upload('P002'))).status,409);
  assert.equal((await call('admin/upload',upload('P999','core'))).status,400);
  const reviewer=await ok('admin/reviewer',{name:'Pilot surgeon'});
  await ok('redeem',{code:reviewer.code},'reader');assert.equal((await call('redeem',{code:reviewer.code},'intruder')).status,404);
  await finishFixtureCalibration(db,reviewer.id);
  assert.equal((await ok('reviewer/next',{},'reader')).state,'not_started');
  await ok('admin/start',{});
  assert.equal((await call('admin/upload',upload('P008'))).status,400);
  const assigned=await ok('admin/allocate',{id:reviewer.id,limit:300});assert(assigned.assigned>0);
  await ok('admin/allocate',{id:reviewer.id,limit:300});
  const overview=await ok('admin/overview');assert.equal(overview.pairs.length,7);assert.equal(overview.reviewers[0].pairs,4);
  const t=(await ok('reviewer/next',{},'reader')).task;assert(t);
  assert.equal((await ok('reviewer/next',{},'reader')).task.id,t.id);
  assert.equal((await call('reviewer/image?task='+t.id+'&view='+t.views[0],undefined,'intruder')).status,403);
  assert.equal((await call('reviewer/image?task='+t.id+'&view='+t.views[0],undefined,'reader')).status,200);
  if(t.views.length===1)assert.equal((await call('reviewer/image?task='+t.id+'&view='+(t.views[0]==='ap'?'lat':'ap'),undefined,'reader')).status,403);
  assert.equal((await call('reviewer/submit',{id:t.id,scores:{}},'reader')).status,400);
  const score=Object.fromEntries(t.cortices.map(c=>[c,3]));
  assert.equal((await call('reviewer/submit',{id:t.id,scores:{...score,[t.cortices[0]]:'NA'}},'reader')).status,400);
  await ok('reviewer/submit',{id:t.id,scores:score,recognition:'no'},'reader');
  assert.equal((await ok('reviewer/submit',{id:t.id,scores:score},'reader')).duplicate,true);
  assert.equal((await call('reviewer/image?task='+t.id+'&view='+t.views[0],undefined,'reader')).status,403);
  for(let i=0;i<3;i++){const t=(await ok('reviewer/next',{},'reader')).task;assert(t);await ok('reviewer/submit',{id:t.id,scores:Object.fromEntries(t.cortices.map(c=>[c,2]))},'reader')}
  assert.equal((await ok('reviewer/next',{},'reader')).state,'wait');
  await db.exec("UPDATE fracturescore_v3.tasks SET completed=completed-7200000,opened=opened-7200000 WHERE status='done'");
  assert.equal((await ok('reviewer/next',{},'reader')).state,'task');
  await ok('admin/reviewer-status',{id:reviewer.id,status:'paused'});assert.equal((await call('reviewer/next',{},'reader')).status,403);
  await ok('admin/reviewer-status',{id:reviewer.id,status:'active'});
  assert.equal((await call('admin/export?format=csv')).status,200);
  assert.equal((await ok('admin/export?format=json')).pairs.length,7);
  // A second linked surgeon can receive a reviewed recovery plan.
  const second=await ok('admin/reviewer',{name:'Replacement surgeon'});
  await ok('redeem',{code:second.code},'intruder');await finishFixtureCalibration(db,second.id);
  const coverage=await ok('admin/coverage');
  assert.equal(coverage.summary.total,7);
  assert.equal(coverage.summary.zero+coverage.summary.one+coverage.summary.two_plus,7);
  assert.equal((await call('admin/coverage',undefined,'intruder')).status,403);
  assert.equal((await call('admin/allocate',{id:second.id,repair:true})).status,400);
  await ok('admin/reviewer-status',{id:reviewer.id,status:'paused'});
  const before=(await ok('admin/overview')).counts.total;
  const plan=await ok('admin/recovery-preview',{mode:'target',maxPerReviewer:2});
  assert(plan.id);assert.equal(plan.items.length,2);assert(plan.items.every(x=>x.reviewer===second.id));
  assert.equal((await ok('admin/overview')).counts.total,before);
  assert.equal((await call('admin/recovery-approve',{id:plan.id})).status,400);
  assert.equal((await call('admin/recovery-approve',{id:plan.id,approved:true},'intruder')).status,403);
  await ok('admin/reviewer-status',{id:second.id,status:'paused'});
  assert.equal((await call('admin/recovery-approve',{id:plan.id,approved:true})).status,409);
  assert.equal((await ok('admin/overview')).counts.total,before);
  await ok('admin/reviewer-status',{id:second.id,status:'active'});
  const fresh=await ok('admin/recovery-preview',{mode:'target',maxPerReviewer:2});
  assert.equal(fresh.items.length,2);
  const approved=await ok('admin/recovery-approve',{id:fresh.id,approved:true});
  assert.equal(approved.assigned,2);assert.equal(approved.tasks,6);
  assert.equal((await ok('admin/overview')).counts.total,before+6);
  assert.equal((await ok('admin/recovery-approve',{id:fresh.id,approved:true})).alreadyApproved,true);
  assert.equal((await ok('admin/overview')).counts.total,before+6);
  const exported=await ok('admin/export?format=json');
  assert.equal(exported.assignments.filter(a=>a.recovery_proposal_id===fresh.id).length,2);
  assert(exported.audit.some(a=>a.action==='coverage_recovery_approved'));
  assert.equal(exported.tasks.filter(t=>t.recovery_proposal_id===fresh.id).length,6);
  const grant=await db.query("SELECT has_schema_privilege('anon','fracturescore_v3','USAGE') as anon,has_schema_privilege('authenticated','fracturescore_v3','USAGE') as auth");assert.equal(grant.rows[0].anon,false);assert.equal(grant.rows[0].auth,false);
 }finally{await db.close();}
});
test('washout uses both minimum time and independent other-patient count',()=>{
 const T=1000000000,cfg={wash_hours:168,unrelated:20},prev={pair:'p1',patient:'pt1',completed:T};
 const history=[prev,...Array.from({length:20},(_,i)=>({pair:'p'+(i+2),patient:'other',completed:T+i+1}))];
 assert.equal(eligibility({pair:'p1',patient:'pt1'},history,cfg,T+168*3600000-1).ready,false);
 assert.equal(eligibility({pair:'p1',patient:'pt1'},history,cfg,T+168*3600000).ready,true);
 history[1].patient='pt1';assert.equal(eligibility({pair:'p1',patient:'pt1'},history,cfg,T+168*3600000).ready,false);
 assert.deepEqual(cortices('R3_LAT'),['anterior','posterior']);assert.equal(SEQUENCES.length,4);
});
test('routes and safe positional parameters',()=>{
 assert.equal(routeFromUrl('https://x/functions/v1/fracturescore/api/admin/overview'),'/api/admin/overview');
 assert.equal(routeFromUrl('https://x/fracturescore/api/reviewer/next'),'/api/reviewer/next');
 assert.equal(routeFromUrl('https://x/api/me'),'/api/me');
 assert.equal(routeFromUrl('https://x/api/admin/../../me'),null);
 assert.equal(parameterize('SELECT ? WHERE id=?'),'SELECT $1 WHERE id=$2');
});

test('coverage distinguishes actual conventional, matched, reserve, inactive and invalid scores',()=>{
 const stamp=Date.now(),pairs=[{id:'p',patient:'P1',timepoint:'6w',cohort:'general'},{id:'q',patient:'P2',timepoint:'3m',cohort:'core'},{id:'z',patient:'P3',timepoint:'6w',cohort:'general'}];
 const reviewers=['a','b','c','d','e','f'].map((id,i)=>({id,name:id,created:stamp,linked:true,status:i===1?'withdrawn':'active'}));
 reviewers.find(r=>r.id==='d').created=stamp-20*86400000;
 const assignments=[
  {id:'a1',reviewer:'a',pair:'p',sequence:0,reserve:0,created:stamp},
  {id:'b1',reviewer:'b',pair:'p',sequence:0,reserve:0,created:stamp},
  {id:'c1',reviewer:'c',pair:'p',sequence:0,reserve:1,created:stamp},
  {id:'d1',reviewer:'d',pair:'q',sequence:0,reserve:0,created:stamp-20*86400000}
 ];
 const make=(a,kind,phase='primary',status='done',invalid=false)=>({assignment:a.id,reviewer:a.reviewer,pair:a.pair,kind,phase,status,completed:status==='done'?a.created:null,scores:status==='done'?JSON.stringify(Object.fromEntries(cortices(kind).map(k=>[k,invalid?'NA':3]))):null});
 const tasks=[...SEQUENCES[0].map(k=>make(assignments[0],k)),...SEQUENCES[0].map((k,i)=>make(assignments[1],k,'primary','done',i===1)),make(assignments[2],'A1','reserve'),...SEQUENCES[0].map(k=>make(assignments[3],k,'primary','pending')),make(assignments[0],'R1','repeat')];
 const snap=coverageSnapshot(pairs,reviewers,assignments,tasks,{anticipated:6,coverage:3},cortices,stamp);
 const p=snap.rows.find(p=>p.id==='p'),q=snap.rows.find(p=>p.id==='q');
 assert.equal(p.conventional,3);assert.equal(p.primary_conventional,2);assert.equal(p.reserve_conventional,1);
 assert.equal(p.matched,1);assert.equal(p.projected,1);assert.equal(p.at_risk,1);
 assert.equal(q.target,6);assert.equal(q.conventional,0);assert.equal(q.projected,0);
 assert.equal(snap.reviewers.get('d').inactive,true);
 assert.deepEqual(snap.summary,{total:3,zero:2,one:0,two_plus:1,matched_target:0,matched_minimum:0});
 const plan=planRecovery(snap,assignments,'target',1,()=>.5);
 assert(plan.items.length>0);
 assert(plan.items.every(x=>!['b','d'].includes(x.reviewer)));
 assert(plan.items.every(x=>!assignments.some(a=>a.reviewer===x.reviewer&&a.pair===x.pair)));
 assert(plan.workload.every(r=>r.added_pairs<=1&&r.added_tasks===3));
 assert(plan.unresolved.length>0);
 assert.equal(snap.rows.find(p=>p.id==='p').projected,1); // preview does not mutate snapshot
});

test('300-pair six-reviewer rolling allocation and dropout recovery, real PostgreSQL semantics',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id text primary key,bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;");
  for(const f of ['20261223000100_fracturescore.sql','20261224000100_coverage_recovery.sql','20261224000200_backend_hardening.sql','20261224000300_primary_first.sql','20261224000400_pilot_clock.sql','20261228000100_calibration.sql'])await pg.exec(readFileSync(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
  await seedCalibration(pg);
  const transaction=async fn=>{let rejected;try{return await pg.transaction(async tx=>{const r=await fn(async(sql,args)=>{const q=await tx.query(sql,args);return {rows:q.rows,count:q.affectedRows??0}});if(r.status>=400){rejected=r;throw Error('rollback')}return r})}catch(e){if(rejected)return rejected;throw e}};
  const handler=createHandler({getUser:async token=>token==='scale-survivor'?{id:'identity-3',email:'synthetic@example.com',email_confirmed_at:'2026-01-01'}:users[token],transaction,bucket:{},adminEmail:'owner@example.com',origins:[origin]});
  const req=async(path,body,token='owner')=>{const r=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/'+path,{method:body===undefined?'GET':'POST',headers:{origin,authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}));const j=await r.json();assert(r.status<300,JSON.stringify(j));return j};
  await req('me');
  await pg.exec("UPDATE fracturescore_v3.settings SET anticipated=6 WHERE started=0");
  await pg.exec("INSERT INTO fracturescore_v3.pairs(id,patient,timepoint,cohort,ap_key,lat_key,created) SELECT 'p'||i, 'P'||(1+(i-1)%65), 'Visit '||(1+(i-1)/65), CASE WHEN i<=15 THEN 'core' ELSE 'general' END, 'ap'||i,'lat'||i, 1000 FROM generate_series(1,300) i");
  await req('admin/start',{});
  for(let i=1;i<=6;i++){
    await pg.query("INSERT INTO fracturescore_v3.reviewers(id,name,identity,created) VALUES($1,$2,$3,$4)",['r'+i,'Surgeon '+i,'identity-'+i,Date.now()]);await finishFixtureCalibration(pg,'r'+i);
    // Actual production allocation API uses batches of four until no more cases remain.
    for(let n=0;n<100;n++)if(!(await req('admin/allocate',{id:'r'+i,limit:300})).assigned)break;
  }
  const cov=await req('admin/coverage');
  assert.equal(cov.summary.total,300);assert.equal(cov.summary.zero,300);
  const core=cov.pairs.filter(p=>p.cohort==='core'),general=cov.pairs.filter(p=>p.cohort==='general');
  assert(core.every(p=>p.assigned===6));
  assert(general.every(p=>p.assigned>=3),'Not all general pairs have three assigned reviewers');
  let o=await req('admin/overview');assert.equal(o.settings.anticipated,6);
  assert.equal(o.counts.total,3435);assert.equal(o.repeats.planned,200);
  // Seventh surgeon can be allocated extra coverage by explicit approval without moving existing tasks.
  await pg.query("INSERT INTO fracturescore_v3.reviewers(id,name,identity,created) VALUES($1,$2,$3,$4)",['r7','Surgeon 7','identity-7',Date.now()]);await finishFixtureCalibration(pg,'r7');
  // Allocate core only first, then use the explicit expansion option.
  for(let j=0;j<5;j++)await req('admin/allocate',{id:'r7',limit:300,expand:true,approved:true});
  const extra=(await pg.query("SELECT COUNT(*) n FROM fracturescore_v3.assignments a JOIN fracturescore_v3.pairs p ON p.id=a.pair WHERE reviewer='r7' AND p.cohort='general'")).rows[0].n;
  assert(extra>0);
  assert.equal((await pg.query("SELECT COUNT(*) n FROM fracturescore_v3.tasks WHERE reviewer!='r7'")).rows[0].n,3435);
  await req('admin/reviewer-status',{id:'r7',status:'paused'});
  o=await req('admin/overview');
  await req('admin/reviewer-status',{id:'r1',status:'withdrawn'});
  await req('admin/reviewer-status',{id:'r2',status:'paused'});
  const before=o.counts.total;
  const preview=await req('admin/recovery-preview',{mode:'target',maxPerReviewer:12});
  assert(preview.items.length>0);assert(preview.items.every(x=>!['r1','r2'].includes(x.reviewer)));
  assert(preview.workload.every(r=>r.added_pairs<=12));
  assert(preview.unresolved.length>0); // limited by batch cap and core exposure restrictions
  assert.equal((await req('admin/overview')).counts.total,before);
  const approved=await req('admin/recovery-approve',{id:preview.id,approved:true});
  assert.equal(approved.tasks,preview.items.length*3);
  o=await req('admin/overview');assert.equal(o.counts.total,before+approved.tasks);
  assert.equal((await pg.query('SELECT COUNT(*) n FROM fracturescore_v3.assignments WHERE recovery_proposal_id=$1',[preview.id])).rows[0].n,preview.items.length);
  console.log('300-pair study: 945 initial matched assignments, 200 repeat allocations; recovery approved',approved.assigned,'pairs; unresolved pairs',preview.unresolved.length);
  // Opt-in full real-API accelerated trajectory (survivor after two participation losses).
  // The synthetic clock advances by days; all next/submit requests execute production code.
  if(process.env.FS_FULL_SCHED==='1'){
    const realNow=Date.now,base=realNow();let clock=base;Date.now=()=>clock;
    let n=0,done=false,elapsed=0;
    try{
     for(let day=0;day<180&&!done;day++){
       elapsed=day;clock=base+day*86400000;
       // Two 50-encounter sessions per week, beyond the optional daily goal.
       if(![0,3].includes(day%7))continue;
       for(let j=0;j<50;j++){
         const next=await req('reviewer/next',{},'scale-survivor');
         if(next.state==='complete'){done=true;break}
         if(next.state==='wait')break;
         assert.equal(next.state,'task');const t=next.task;
         await req('reviewer/submit',{id:t.id,scores:Object.fromEntries(t.cortices.map(k=>[k,3]))},'scale-survivor');n++;
       }
     }
    }finally{Date.now=realNow}
    assert(done,'Survivor did not complete full workload within 180 simulated days');assert(n>570);
    const violations=await pg.query("SELECT COUNT(*) n FROM fracturescore_v3.tasks WHERE reviewer='r3' AND washout_anchor IS NOT NULL AND (opened-washout_anchor<168*3600000 OR (washout_waived=0 AND washout_count<20))");
    assert.equal(violations.rows[0].n,0);
    console.log('Full real API survivor trajectory: '+n+' encounters, '+elapsed+' days, zero unauthorized washout violations.');
  }

 }finally{await pg.close()}
});

test('rescue, method-specific repeats, quarantine/replacement, auditable correction and reserve-exhaustion fallback',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id text primary key,bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;");
  for(const f of ['20261223000100_fracturescore.sql','20261224000100_coverage_recovery.sql','20261224000200_backend_hardening.sql','20261224000300_primary_first.sql','20261224000400_pilot_clock.sql','20261228000100_calibration.sql'])await pg.exec(readFileSync(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
  await seedCalibration(pg);
  const transaction=async fn=>{let rejected;try{return await pg.transaction(async tx=>{const r=await fn(async(sql,args)=>{const q=await tx.query(sql,args);return {rows:q.rows,count:q.affectedRows??0}});if(r.status>=400){rejected=r;throw Error('rollback')}return r})}catch(e){if(rejected)return rejected;throw e}};
  const storage=new Map(),bucket={put:async(k,b,o)=>storage.set(k,{body:b,httpMetadata:o.httpMetadata}),get:async k=>storage.get(k),delete:async keys=>{for(const k of [].concat(keys))storage.delete(k)}};
  const handler=createHandler({getUser:async token=>users[token],transaction,bucket,adminEmail:'owner@example.com',origins:[origin]});
  async function req(path,body,token='owner',status=200){const form=body instanceof FormData,headers={origin,authorization:'Bearer '+token};if(!form)headers['Content-Type']='application/json';const r=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:form?body:JSON.stringify(body)}));const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j}
  await req('me');
  await req('admin/settings',{core_target:1,anticipated:6,coverage:3,repeat_target:0,repeat_max:300,repeat_floor:0,wash_hours:168,unrelated:20,daily:15});
  // Set a nonzero repeat floor/target for testing topups without allocating initial repeats.
  await pg.exec("UPDATE fracturescore_v3.settings SET repeat_floor=150,repeat_target=200");
  await req('admin/start',{},'owner',400);
  await req('admin/upload',upload('P1','core'),'owner',201);
  await req('admin/upload',upload('P2'),'owner',201);
  await req('admin/upload',upload('P3'),'owner',201);
  await req('admin/upload',upload('P4'),'owner',201);
  const initial=await req('admin/overview');const p1=initial.pairs.find(p=>p.patient==='P1').id,p2=initial.pairs.find(p=>p.patient==='P2').id,p3=initial.pairs.find(p=>p.patient==='P3').id,p4=initial.pairs.find(p=>p.patient==='P4').id;
  const review=await req('admin/reviewer',{name:'Selected surgeon'},'owner',201);
  await req('redeem',{code:review.code},'reader');const rid=review.id;await finishFixtureCalibration(pg,rid);
  await req('admin/start',{});
  // Seed one regular pathway completed 8 days ago; next independent view awaiting count.
  const stamp=Date.now()-8*86400000;
  async function seed(id,pair,sequence=0){
   await pg.query("INSERT INTO fracturescore_v3.assignments(id,reviewer,pair,sequence,repeats,reserve,created) VALUES($1,$2,$3,$4,0,0,$5)",[id,rid,pair,sequence,stamp]);
   for(const [i,k] of SEQUENCES[sequence].entries())await pg.query("INSERT INTO fracturescore_v3.tasks(id,assignment,reviewer,pair,position,kind,phase) VALUES($1,$2,$3,$4,$5,$6,'primary')",[id+'-'+i,id,rid,pair,i,k]);
  }
  const score=k=>Object.fromEntries(cortices(k).map(c=>[c,3]));
  async function done(id,kind,when=stamp){await pg.query("UPDATE fracturescore_v3.tasks SET status='done',opened=$2,completed=$2,scores=$3 WHERE id=$1",[id,when,JSON.stringify(score(kind))])}
  await seed('a',p1);await done('a-0','A1');
  await seed('b',p2);for(const [i,k] of SEQUENCES[0].entries())await done('b-'+i,k,stamp-15*86400000+i*7*86400000);
  // manually selected rescue, no effect on matched coverage
  await req('admin/rescue',{reviewer:rid,pairs:[p3],reason:'Need standard score',approved:false},'owner',400);
  assert.equal((await req('admin/rescue',{reviewer:rid,pairs:[p3],reason:'Need standard score',approved:true})).tasks,1);
  const res=(await req('reviewer/next',{},'reader')).task;assert.equal(res.views.length,2);
  await req('reviewer/submit',{id:res.id,scores:score('A1')},'reader');
  let cov=await req('admin/coverage');assert.equal(cov.pairs.find(p=>p.id===p3).rescue_conventional,1);assert.equal(cov.pairs.find(p=>p.id===p3).matched,0);
  // With no eligible ordinary task, use the last helpful reserve before fallback.
  const reserve=(await req('reviewer/next',{},'reader')).task;
  const rr=(await pg.query("SELECT phase,pair FROM fracturescore_v3.tasks WHERE id=$1",[reserve.id])).rows[0];assert.equal(rr.phase,'reserve');assert.equal(rr.pair,p4);
  await req('reviewer/submit',{id:reserve.id,scores:score('A1')},'reader');
  const fallback=(await req('reviewer/next',{},'reader')).task;assert.equal(fallback.id,'a-1');
  const ft=(await req('admin/assessment?id=a-1'));assert.equal(ft.washout_waived,1);assert(ft.washout_count<20);assert(ft.opened-ft.washout_anchor>=168*3600000);
  await req('reviewer/submit',{id:fallback.id,scores:score('A2_AP')},'reader');
  assert.equal((await req('reviewer/next',{},'reader')).state,'wait');
  // A joint-only topup adds a single task; independent-only adds two later.
  assert.equal((await req('admin/repeat-topup',{mode:'joint',count:1})).tasks,1);
  assert.equal((await req('admin/repeat-topup',{mode:'independent',count:1})).tasks,2);
  const rstats=(await req('admin/overview')).repeats;assert.equal(rstats.joint.planned,1);assert.equal(rstats.independent.planned,1);
  // Correction uses original score expectation, preserves audit and completion time.
  const old=await req('admin/assessment?id=b-0');
  await req('admin/score-correction',{id:'b-0',approved:true,reason:'Reviewer reported accidental click',expectedScores:{},scores:score('A1')},'owner',409);
  await req('admin/score-correction',{id:'b-0',approved:true,reason:'Reviewer reported accidental click',expectedScores:JSON.parse(old.scores),scores:{...score('A1'),medial:4}});
  const corrected=await req('admin/assessment?id=b-0');assert.equal(JSON.parse(corrected.scores).medial,4);assert.equal(corrected.completed,old.completed);
  // Quarantine a core pair with completed data and pending task; preserve history.
  await req('admin/quarantine',{id:p1,reason:'Wrong lateral projection',approved:true});
  const audit=await req('admin/exceptions');assert.equal(audit.quarantined.length,1);assert.equal(audit.corrections.length,1);assert.equal(audit.waivers.length,1);
  assert.equal((await req('admin/assessment?id=a-2')).status,'cancelled');
  assert.equal((await req('admin/assessment?id=a-0')).pair_retired,1);
  const form=upload('P1','core');form.set('id',p1);form.set('approved','yes');form.set('reason','Corrected projection');
  const replacement=await req('admin/replace-pair',form);assert.equal(replacement.tasks,3);
  assert.notEqual(replacement.id,p1);
  cov=await req('admin/coverage');assert.equal(cov.pairs.length,4);assert.equal(cov.pairs.find(p=>p.id===replacement.id).conventional,0);
  // Replacement first encounter remains locked from prior exposure to the same coded visit.
  const next=await req('reviewer/next',{},'reader');if(next.state==='task'){const shown=await req('admin/assessment?id='+next.task.id);assert.notEqual(shown.pair,replacement.id)}else assert.equal(next.state,'wait');
  const exportData=await req('admin/export?format=json');
  assert(exportData.tasks.some(t=>t.id==='a-0'&&t.pair_retired===1&&t.status==='done'));
  assert(exportData.tasks.some(t=>t.phase==='rescue'&&t.rescue===1));
  assert(exportData.audit.some(t=>t.action==='score_corrected'));
 }finally{await pg.close()}
});

test('primary-first chooses highest eligible phase, preserves rescue, historical weighted policy, and fallback priorities',()=>{
 const r={t:{phase:'repeat',position:3}},n={t:{phase:'primary',position:0}},c={t:{phase:'primary',position:2}},rescue={t:{phase:'rescue',position:0}},reserve={t:{phase:'reserve',position:0}};
 assert.deepEqual(priorityPool([r,n,c,reserve]),[n]);
 assert.deepEqual(priorityPool([r,n,c,reserve],'primary_first'),[c]);
 assert.deepEqual(priorityPool([r,c,reserve]),[c]);
 assert.deepEqual(priorityPool([r,n,reserve]),[n]);
 assert.deepEqual(priorityPool([r,reserve]),[r]);
 assert.deepEqual(priorityPool([reserve]),[reserve]);
 assert.deepEqual(priorityPool([r,n,c,rescue]),[rescue]);
 assert.deepEqual(priorityPool([r,n,c],'weighted'),[r,n,c]);
 assert.deepEqual(priorityPool([]),[]);
});

test('ten-reviewer default allocates 300 pairs, 1,005 experimental pathways and 200 repeat samples without redistributing',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id text primary key,bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;");
  for(const f of ['20261223000100_fracturescore.sql','20261224000100_coverage_recovery.sql','20261224000200_backend_hardening.sql','20261224000300_primary_first.sql','20261224000400_pilot_clock.sql','20261228000100_calibration.sql'])await pg.exec(readFileSync(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
  await seedCalibration(pg);
  const transaction=async fn=>{let rejected;try{return await pg.transaction(async tx=>{const r=await fn(async(sql,args)=>{const q=await tx.query(sql,args);return {rows:q.rows,count:q.affectedRows??0}});if(r.status>=400){rejected=r;throw Error('rollback')}return r})}catch(e){if(rejected)return rejected;throw e}};
  const handler=createHandler({getUser:async token=>token==='ten-reviewer'?{id:'ten-identity-1',email:'synthetic@example.com',email_confirmed_at:'2026-01-01'}:users[token],transaction,bucket:{},adminEmail:'owner@example.com',origins:[origin]});
  const req=async(path,body,token='owner')=>{const r=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/'+path,{method:body===undefined?'GET':'POST',headers:{origin,authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}));const j=await r.json();assert(r.status<300,JSON.stringify(j));return j};
  await req('me');
  const settings=(await req('admin/overview')).settings;assert.equal(settings.anticipated,10);assert.equal(settings.scheduler_policy,'seed_first');assert.equal(settings.wash_hours,168);assert.equal(settings.unrelated,20);
  await pg.exec("INSERT INTO fracturescore_v3.pairs(id,patient,timepoint,cohort,ap_key,lat_key,created) SELECT 'p'||i, 'P'||(1+(i-1)%65), 'Visit '||(1+(i-1)/65), CASE WHEN i<=15 THEN 'core' ELSE 'general' END, 'ap'||i,'lat'||i, 1000 FROM generate_series(1,300) i");
  await req('admin/start',{});
  for(let i=1;i<=10;i++){
    await pg.query("INSERT INTO fracturescore_v3.reviewers(id,name,identity,created) VALUES($1,$2,$3,$4)",['ten-r'+i,'Surgeon '+i,'ten-identity-'+i,Date.now()]);await finishFixtureCalibration(pg,'ten-r'+i);
    for(let n=0;n<100;n++)if(!(await req('admin/allocate',{id:'ten-r'+i,limit:300})).assigned)break;
    if(i===5){const mid=await req('admin/overview');assert.equal(mid.reviewers.length,5);assert(mid.counts.total>0)}
  }
  const cov=await req('admin/coverage');
  assert.equal(cov.summary.total,300);assert(cov.pairs.filter(p=>p.cohort==='core').every(p=>p.assigned===10));
  assert(cov.pairs.filter(p=>p.cohort==='general').every(p=>p.assigned===3));
  const o=await req('admin/overview');assert.equal(o.counts.total,3615);assert.equal(o.repeats.planned,200);
  assert.equal(o.reviewers.reduce((a,r)=>a+r.pairs,0),1005);
  assert(o.reviewers.every(r=>r.pairs<=101&&r.total<=363));
  if(process.env.FS_FULL_SCHED==='1'){
    const realNow=Date.now,base=realNow();let clock=base;Date.now=()=>clock;let n=0,done=false,finalDay=0,primaryDay=null;
    try{for(let day=0;day<180&&!done;day++){
      finalDay=day;clock=base+day*86400000;
      if(day%7>=5)continue;
      for(let j=0;j<15;j++){
       const next=await req('reviewer/next',{},'ten-reviewer');
       if(next.state==='complete'){done=true;break}
       if(next.state==='wait')break;
       assert.equal(next.state,'task');const t=next.task;
       await req('reviewer/submit',{id:t.id,scores:Object.fromEntries(t.cortices.map(k=>[k,3]))},'ten-reviewer');n++;
       if(primaryDay==null&&!(await pg.query("SELECT COUNT(*) n FROM fracturescore_v3.tasks WHERE reviewer='ten-r1' AND phase='primary' AND status!='done'")).rows[0].n)primaryDay=day;
      }
    }}finally{Date.now=realNow}
    assert(done);assert(n>=360);assert(primaryDay!=null);
    const violations=await pg.query("SELECT COUNT(*) n FROM fracturescore_v3.tasks WHERE reviewer='ten-r1' AND washout_anchor IS NOT NULL AND (opened-washout_anchor<168*3600000 OR (washout_waived=0 AND washout_count<20))");
    assert.equal(violations.rows[0].n,0);
    console.log('Ten-reviewer real API trajectory:',n,'encounters, primary day',primaryDay,'full day',finalDay,'zero unauthorized washout violations');
  }
  console.log('Ten-reviewer allocation: 1,005 primary pathways / 3,615 assessments / 200 matched repeat allocations.');
 }finally{await pg.close()}
});

test('pilot clock is persistent, admin-only, scoped to own reviewer, and cannot convert a formal project',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id text primary key,bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;");
  for(const f of ['20261223000100_fracturescore.sql','20261224000100_coverage_recovery.sql','20261224000200_backend_hardening.sql','20261224000300_primary_first.sql','20261224000400_pilot_clock.sql','20261228000100_calibration.sql'])await pg.exec(readFileSync(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
  await seedCalibration(pg);
  const transaction=async fn=>{let rejected;try{return await pg.transaction(async tx=>{const r=await fn(async(sql,args)=>{const q=await tx.query(sql,args);return {rows:q.rows,count:q.affectedRows??0}});if(r.status>=400){rejected=r;throw Error('rollback')}return r})}catch(e){if(rejected)return rejected;throw e}};
  const storage=new Map(),bucket={put:async(k,b,o)=>storage.set(k,{body:b,httpMetadata:o.httpMetadata}),get:async k=>storage.get(k),delete:async keys=>{for(const k of [].concat(keys))storage.delete(k)}};
  const opts={getUser:async token=>users[token],transaction,bucket,adminEmail:'owner@example.com',origins:[origin]};
  let handler=createHandler({...opts,pilotMode:true});
  async function req(path,body,token='owner',status=200){
   const form=body instanceof FormData,headers={origin,authorization:'Bearer '+token};if(!form)headers['Content-Type']='application/json';
   const r=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:form?body:JSON.stringify(body)}));const j=r.headers.get('content-type')?.includes('json')?await r.json():await r.text();assert.equal(r.status,status,JSON.stringify(j));return j;
  }
  assert.equal((await req('me')).pilot_mode,true);
  await req('admin/settings',{core_target:1,anticipated:4,coverage:2,repeat_target:12,repeat_max:12,repeat_floor:4,wash_hours:168,unrelated:1,daily:15});
  await req('admin/upload',upload('P1','core'),'owner',201);
  for(let i=2;i<=4;i++)await req('admin/upload',upload('P'+i),'owner',201);
  const owner=await req('admin/reviewer',{name:'Pilot owner'},'owner',201),reader=await req('admin/reviewer',{name:'Pilot reader'},'owner',201);
  await req('redeem',{code:owner.code});await req('redeem',{code:reader.code},'reader');await finishFixtureCalibration(pg,owner.id);await finishFixtureCalibration(pg,reader.id);
  assert.equal((await req('reviewer/progress')).developer_tools,true);
  assert.equal((await req('reviewer/progress',undefined,'reader')).developer_tools,false);
  await req('reviewer/advance-time',{days:7},'reader',403);
  await req('reviewer/advance-time',{days:-7},'owner',400);
  await req('reviewer/advance-time',{days:1.5},'owner',400);
  await req('admin/start',{});await req('admin/allocate',{id:owner.id,limit:300});await req('admin/allocate',{id:reader.id,limit:300});
  const submit=async t=>req('reviewer/submit',{id:t.id,scores:Object.fromEntries(t.cortices.map(k=>[k,3]))});
  let n=0;
  for(let j=0;j<3;j++){const r=await req('reviewer/next',{});assert.equal(r.state,'task');await submit(r.task);n++;}
  assert.equal((await req('reviewer/next',{})).state,'wait');
  const before=await req('reviewer/progress');assert.equal(before.today,3);
  const advanced=await req('reviewer/advance-time',{days:6});assert.equal(advanced.pilot_offset_days,6);
  // Persisted across new handler instances; time advancement cannot affect another reviewer.
  handler=createHandler({...opts,pilotMode:true});
  assert.equal((await req('reviewer/progress')).pilot_offset_days,6);
  assert.equal((await req('reviewer/progress')).today,0);
  assert.equal((await req('reviewer/progress',undefined,'reader')).pilot_offset_days,0);
  assert.equal((await req('reviewer/next',{})).state,'wait');
  await req('reviewer/advance-time',{days:1});
  const r=await req('reviewer/next',{});assert.equal(r.state,'task');await submit(r.task);n++;
  let finished=false;
  for(let i=0;i<50;i++){
   const r=await req('reviewer/next',{});
   if(r.state==='complete'){finished=true;break}
   if(r.state==='wait'){await req('reviewer/advance-time',{days:7});continue}
   assert.equal(r.state,'task');await submit(r.task);n++;
  }
  assert(finished);assert(n>=18);
  const violations=await pg.query("SELECT COUNT(*) n FROM fracturescore_v3.tasks WHERE reviewer=$1 AND washout_anchor IS NOT NULL AND (opened-washout_anchor<168*3600000 OR (washout_waived=0 AND washout_count<1))",[owner.id]);assert.equal(violations.rows[0].n,0);
  const ex=await req('admin/export?format=json');assert.equal(ex.protocol.pilot_mode,1);assert(ex.tasks.some(t=>t.pilot_offset_days>0&&t.phase==='repeat'));assert(ex.audit.some(a=>a.action==='pilot_clock_advanced'));
  const csv=await req('admin/export?format=csv');assert(csv.startsWith('pilot_mode,pilot_offset_days,'));
  // No way to silently resume the pilot under formal mode.
  handler=createHandler(opts);await req('me',undefined,'owner',403);
  // Simulate a separate already-initialized formal study with a zero offset.
  await pg.exec("UPDATE fracturescore_v3.settings SET pilot_mode=0; UPDATE fracturescore_v3.reviewers SET pilot_offset_days=0;");
  assert.equal((await req('reviewer/progress')).developer_tools,false);
  await req('reviewer/advance-time',{days:7},'owner',403);
  handler=createHandler({...opts,pilotMode:true});await req('me',undefined,'owner',403);
  console.log('Pilot virtual clock:',n,'encounters, all repeats completed, no unauthorized washout violations');
 }finally{await pg.close()}
});
