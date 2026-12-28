import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync,readdirSync } from 'node:fs';
import { createHandler } from '../supabase/functions/fracturescore/handler.js';
const origin='https://research.example.github.io';
const score={medial:1,lateral:2,anterior:3,posterior:4};
// Only fake byte signatures and numeric fixtures; never clinical content.
const png=new Uint8Array([137,80,78,71,13,10,26,10]);
const blob=()=>new Blob([png],{type:'image/png'});
function makeCase(patient,edit={}){
 const form=new FormData();
 for(const [k,v] of Object.entries({patient,deidentified:'yes',reference_scores:JSON.stringify(score),explanations:JSON.stringify(Object.fromEntries(Object.keys(score).map(k=>[k,'Synthetic test explanation']))),teaching_notes:'Test fixture',...edit}))form.set(k,v);
 for(const k of ['ap','lat','annotated_ap'])form.set(k,blob(),k+'.png');
 return form;
}
function formal(patient,cohort){const f=new FormData();for(const [k,v] of Object.entries({patient,cohort,timepoint:'visit',deidentified:'yes'}))f.set(k,v);for(const k of ['ap','lat'])f.set(k,blob(),k+'.png');return f}
test('mandatory calibration: publication, delayed feedback, immutable submissions, isolation and per-reviewer gate',async()=>{
 const pg=new PGlite(),objects=new Map();
 try{
  await pg.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id text primary key,bucket_id text); ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;");
  const dir=new URL('../supabase/migrations/',import.meta.url);
  for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await pg.exec(readFileSync(new URL(f,dir),'utf8'));
  const transaction=async fn=>{let rejected;try{return await pg.transaction(async tx=>{const r=await fn(async(sql,args)=>{const q=await tx.query(sql,args);return {rows:q.rows,count:q.affectedRows??0}});if(r.status>=400){rejected=r;throw Error('rollback')}return r})}catch(e){if(rejected)return rejected;throw e}};
  const bucket={put:async(k,b,o)=>objects.set(k,{body:b,httpMetadata:o.httpMetadata}),get:async k=>objects.get(k),delete:async keys=>[].concat(keys).forEach(k=>objects.delete(k))};
  const handler=createHandler({transaction,bucket,getUser:async t=>t==='bad'?null:{id:t,email:t+'@example.com',email_confirmed_at:'2026-01-01'},adminEmail:'admin@example.com',origins:[origin]});
  async function call(path,body,token='admin',expected=200){
   const f=body instanceof FormData;
   const r=await handler(new Request('https://test.supabase.co/functions/v1/fracturescore/api/'+path,{method:body===undefined?'GET':'POST',headers:{origin,authorization:'Bearer '+token,...(f?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:f?body:JSON.stringify(body)}));
   const data=r.headers.get('content-type')?.includes('json')?await r.json():await r.text();
   assert.equal(r.status,expected,JSON.stringify({path,data}));return data;
  }
  await call('me');
  assert.equal((await call('admin/calibration')).version.target,10);
  await call('admin/settings',{core_target:1,anticipated:4,coverage:2,repeat_target:0,repeat_max:0,repeat_floor:0,wash_hours:168,unrelated:20,daily:15});
  await call('admin/upload',formal('P1','core'),'admin',201);
  await call('admin/upload',formal('P2','general'),'admin',201);
  const a=await call('admin/reviewer',{name:'Reviewer A'},'admin',201),b=await call('admin/reviewer',{name:'Reviewer B'},'admin',201);
  await call('redeem',{code:a.code},'a');await call('redeem',{code:b.code},'b');
  assert.equal((await call('reviewer/calibration',undefined,'a')).state,'unpublished');
  await call('reviewer/next',{},'a',403);await call('admin/start',{},'admin',400);
  await call('admin/calibration-settings',{target:2});
  await call('admin/calibration-publish',{approved:true},'admin',400);
  await call('admin/calibration-save',makeCase('P1'),'admin',409);
  await call('admin/calibration-save',makeCase('C1',{explanations:'{}'}),'admin',400);
  const c1=await call('admin/calibration-save',makeCase('C1'),'admin',201);
  const c2=await call('admin/calibration-save',makeCase('C2'),'admin',201);
  assert.equal(objects.size,10); // 4 formal images plus six calibration images
  await call('admin/calibration-settings',{target:1},'admin',400);
  await call('admin/upload',formal('c1','general'),'admin',409);
  await call('admin/calibration-image?id='+c1.id+'&view=annotated_ap',undefined);
  await call('admin/calibration',undefined,'a',403);
  await call('reviewer/calibration-image?id='+c1.id+'&view=ap',undefined,'a',403);
  await call('admin/calibration-publish',{approved:false},'admin',400);
  await call('admin/calibration-publish',{approved:true});
  await call('admin/calibration-delete',{id:c1.id},'admin',409);
  await call('admin/calibration-save',makeCase('C1',{id:c1.id}),'admin',409);
  await call('admin/calibration-settings',{target:3},'admin',409);
  await call('admin/start',{});
  await call('admin/allocate',{id:a.id,limit:300});await call('admin/allocate',{id:b.id,limit:300});
  const before=await call('admin/overview'),progress=await call('reviewer/progress',undefined,'a');
  let state=await call('reviewer/calibration',undefined,'a');assert.equal(state.state,'score');assert.equal(state.next.id,c1.id);assert(!JSON.stringify(state).includes('reference_scores'));
  await call('reviewer/calibration-feedback?id='+c1.id,undefined,'a',403);
  await call('reviewer/calibration-image?id='+c1.id+'&view=annotated_ap',undefined,'a',403);
  await call('reviewer/calibration-image?id='+c2.id+'&view=ap',undefined,'a',403);
  await call('reviewer/calibration-image?id='+c1.id+'&view=ap',undefined,'a');
  await call('reviewer/calibration-submit',{id:c2.id,scores:score},'a',409);
  await call('reviewer/calibration-submit',{id:c1.id,scores:{...score,medial:'NA'}},'a',400);
  await call('reviewer/calibration-submit',{id:c1.id,scores:score},'a');
  assert.equal((await call('reviewer/calibration-submit',{id:c1.id,scores:{...score,medial:4}},'a')).duplicate,true);
  assert.equal((await call('reviewer/calibration',undefined,'a')).next.id,c2.id);
  assert.equal((await call('reviewer/calibration',undefined,'b')).scored,0);
  await call('reviewer/calibration-feedback?id='+c1.id,undefined,'a',403);
  await call('reviewer/calibration-reviewed',{id:c1.id},'a',403);
  await call('reviewer/calibration-submit',{id:c2.id,scores:{...score,medial:'NA'},note:'Synthetic reason'},'a');
  assert.equal((await call('reviewer/calibration',undefined,'a')).state,'review');
  assert.deepEqual((await call('reviewer/calibration-feedback?id='+c1.id,undefined,'a')).scores,score);
  await call('reviewer/calibration-image?id='+c1.id+'&view=annotated_ap',undefined,'a');
  await call('reviewer/calibration-image?id='+c1.id+'&view=annotated_ap',undefined,'b',403);
  await call('reviewer/calibration-finish',{acknowledged:true},'a',409);
  await call('reviewer/calibration-reviewed',{id:c2.id},'a',409);
  await call('reviewer/calibration-reviewed',{id:c1.id},'a');await call('reviewer/calibration-reviewed',{id:c2.id},'a');
  await call('reviewer/next',{},'a',403);
  await call('reviewer/calibration-finish',{acknowledged:false},'a',409);
  await call('reviewer/calibration-finish',{acknowledged:true},'a');
  assert.equal((await call('reviewer/calibration-finish',{acknowledged:true},'a')).duplicate,true);
  assert.equal((await call('reviewer/calibration',undefined,'a')).state,'complete');
  const after=await call('admin/overview');assert.deepEqual(after.counts,before.counts);assert.deepEqual(after.pairs,before.pairs);
  const p=await call('reviewer/progress',undefined,'a');assert.equal(p.today,progress.today);assert.equal(p.done,progress.done);
  const study=await call('admin/export?format=json');assert.equal(study.pairs.length,2);assert(!JSON.stringify(study).includes(c1.id));
  const csv=await call('admin/export?format=csv');assert(!csv.includes(c1.id));
  const cal=await call('admin/calibration-export?format=json');assert.equal(cal.responses.length,2);assert.equal(cal.completions.length,1);
  assert((await call('admin/calibration-export?format=csv')).includes(c1.id));
  const t=(await call('reviewer/next',{},'a')).task;
  await call('reviewer/image?task='+t.id+'&view='+t.views[0],undefined,'a');
  await call('reviewer/image?task='+t.id+'&view='+t.views[0],undefined,'b',403);
  await call('reviewer/submit',{id:t.id,scores:score},'b',403);
  await call('reviewer/next',{},'b',403);
  await call('reviewer/submit',{id:t.id,scores:Object.fromEntries(t.cortices.map(k=>[k,3]))},'a');
  assert.equal((await call('reviewer/progress',undefined,'a')).today,1);
  assert.equal((await pg.query('SELECT count(*) n FROM fracturescore_v3.tasks WHERE status=\'done\'')).rows[0].n,1);
 }finally{await pg.close()}
});
