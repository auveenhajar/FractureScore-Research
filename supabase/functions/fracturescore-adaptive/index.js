import postgres from 'npm:postgres@3.4.7';
import {createClient} from 'npm:@supabase/supabase-js@2.89.0';
import {fresh,validateSettings,lock,log,next,submit,answer,progress,coverage,cortices,views,DAY} from './scheduler.js';
const env=k=>Deno.env.get(k);
const url=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY')||Object.values(JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}'))[0],db=env('FRACTURESCORE_DATABASE_URL')||env('SUPABASE_DB_URL'),admin=env('ADMIN_EMAIL'),origin=env('SITE_ORIGIN');
if(!url||!key||!db||!admin||!origin)throw Error('Missing configuration');
const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}),sql=postgres(db,{prepare:false,max:2,idle_timeout:20,connect_timeout:10}),bucket=client.storage.from('fracturescore-radiographs-v3');
const uid=()=>crypto.randomUUID(), secret=()=>uid().replaceAll('-','')+uid().replaceAll('-',''), hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const ok=(v,status=200)=>Response.json(v,{status}),err=(m,status=400)=>{const e=Error(m);e.status=status;throw e};
const text=(v,max=100)=>{v=String(v??'').trim();if(!v||v.length>max)err('Check required fields.');return v};
const uuid=v=>{if(!/^[0-9a-f-]{36}$/i.test(v||''))err('Invalid identifier.');return v};
function publicTask(t){return {id:t.id,kind:t.kind,views:views(t.kind),cortices:cortices(t.kind)}}
function csv(s){const headers=['project','pilot','reviewer','pair','patient','timepoint','bone','cohort','sequence','path','task','position','kind','repeat','optional','status','opened','completed','assigned_wash_days','actual_gap_days','medial','lateral','anterior','posterior','note','recognition_category','recognition_answer','exact_seen','same_pair','same_patient','unrelated','served','retired'];const cell=v=>{v=v==null?'':typeof v==='object'?JSON.stringify(v):String(v);if(/^[=+@\-\t\r]/.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"'};return [headers.join(','),...s.tasks.map(t=>{const p=s.pairs.find(x=>x.id===t.pair),q=s.paths.find(x=>x.id===t.path);return [s.name,s.pilot,t.reviewer,t.pair,p.patient,p.timepoint,p.bone,q.cohort,q.sequence,q.id,t.id,t.position,t.kind,t.repeat,q.optional,t.status,t.opened,t.completed,t.washDays,t.exposure?.previousExposure!=null?(t.opened-t.exposure.previousExposure)/DAY:null,t.scores?.medial,t.scores?.lateral,t.scores?.anterior,t.scores?.posterior,t.note,t.recognition?.category,t.recognition?.answer,t.exposure?.exactSeen,t.exposure?.samePair,t.exposure?.samePatient,t.exposure?.unrelated,t.served,!!p.retired].map(cell).join(',')})].join('\r\n')}
function mime(a){return a[0]===255&&a[1]===216&&a[2]===255?'image/jpeg':a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71?'image/png':a[0]===82&&a[1]===73&&a[2]===70&&a[3]===70&&a[8]===87&&a[9]===69&&a[10]===66&&a[11]===80?'image/webp':null}
async function image(key){const {data,error}=await bucket.download(key);if(error||!data)err('Image unavailable.',404);return new Response(data,{headers:{'Content-Type':data.type||'image/png'}})}
async function upload(s,pid,f,prior=null){
 const patient=text(f.get('patient'),50),timepoint=text(f.get('timepoint'),50),bone=text(f.get('bone'),20);
 if(!/^[a-z0-9_-]+$/i.test(patient)||!['Tibia','Femur','Other'].includes(bone)||f.get('deidentified')!=='yes')err('Use a coded patient ID and confirm de-identification.');
 if(s.pairs.some(p=>p.patient===patient&&p.timepoint===timepoint&&p.bone===bone&&!p.retired&&p.id!==prior?.id))err('This pair already exists.',409);
 const id=uid(),keys=[pid+'/'+id+'/ap',pid+'/'+id+'/lat'],buffers=[];
 for(const v of ['ap','lat']){const file=f.get(v);if(!file?.arrayBuffer||file.size>12000000)err('Choose two images under 12 MB each.');const bytes=new Uint8Array(await file.arrayBuffer()),type=mime(bytes);if(!type)err('Only JPEG, PNG or WebP are accepted.');buffers.push({bytes,type})}
 try{for(let i=0;i<2;i++){const {error}=await bucket.upload(keys[i],buffers[i].bytes,{contentType:buffers[i].type,upsert:false});if(error)throw error}}catch(e){await bucket.remove(keys);throw e}
 const p={id,patient,timepoint,bone,ap:keys[0],lat:keys[1],core:prior?.core||false,reserveRank:prior?.reserveRank??Math.random(),created:Date.now(),replaces:prior?.id};s.pairs.push(p);return p;
}
Deno.serve(async req=>{
 const u=new URL(req.url),path=u.pathname.split('/api/').at(-1),requestOrigin=req.headers.get('origin');
 const allowed=new Set([origin,env('LOCAL_ORIGIN')].filter(Boolean));
 const finish=r=>{const h=new Headers(r.headers);if(requestOrigin&&allowed.has(requestOrigin))h.set('Access-Control-Allow-Origin',requestOrigin);h.set('Vary','Origin');h.set('Access-Control-Allow-Methods','GET,POST,OPTIONS');h.set('Access-Control-Allow-Headers','authorization, apikey, content-type, x-client-info');h.set('Access-Control-Expose-Headers','content-disposition');h.set('Cache-Control','no-store');h.set('X-Content-Type-Options','nosniff');return new Response(r.body,{status:r.status,headers:h})};
 if(requestOrigin&&!allowed.has(requestOrigin))return finish(ok({error:'Origin not allowed.'},403));
 if(req.method==='OPTIONS')return finish(new Response(null,{status:204}));
 if(!['POST','GET'].includes(req.method))return finish(ok({error:'Method not allowed.'},405));
 try{
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1],isPost=req.method==='POST';
  if(path==='health')return finish(ok({version:1,ready:!!(await sql`select to_regclass('fracturescore_adaptive.projects') as t`)[0].t}));
  if(path==='reviewer/login'&&isPost){
   const b=await req.json(),code=String(b.code||'').trim();if(!/^[a-f0-9]{64}$/i.test(code))err('Invalid name or invitation code.',401);
   const h=await hash(code),session=secret(),sessionHash=await hash(session);
   const resp=await sql.begin(async tx=>{
    const [c]=await tx`select reviewer,project from fracturescore_adaptive.credentials where code_hash=${h}`;if(!c)err('Invalid name or invitation code.',401);
    const [p]=await tx`select state from fracturescore_adaptive.projects where id=${c.project} for update`;
    const [current]=await tx`select code_hash from fracturescore_adaptive.credentials where reviewer=${c.reviewer}`;
    const r=p.state.reviewers.find(r=>r.id===c.reviewer);if(current?.code_hash!==h||!r||r.status!=='active'||r.name.trim().toLowerCase()!==String(b.name||'').trim().toLowerCase())err('Invalid name or invitation code.',401);
    await tx`update fracturescore_adaptive.credentials set session_hash=${sessionHash},session_expires=now()+interval '30 days' where reviewer=${c.reviewer}`;
    r.lastActive=Date.now();log(p.state,r.id,'signed_in');await tx`update fracturescore_adaptive.projects set state=${tx.json(p.state)} where id=${c.project}`;return ok({token:session,name:r.name});
   });return finish(resp);
  }
  let actor, adminMode=path.startsWith('admin/'), authHash;
  if(adminMode){if(!token)err('Sign in required.',401);const {data,error}=await client.auth.getUser(token);if(error||!data.user?.email_confirmed_at||data.user.email.toLowerCase()!==admin.toLowerCase())err('Administrator access required.',403);actor=data.user.id;}
  else {if(!token||!/^([a-f0-9]{64})$/i.test(token))err('Sign in required.',401);authHash=await hash(token)}
  const response=await sql.begin(async tx=>{
   if(adminMode&&path==='admin/projects'){
    if(!isPost){const rows=await tx`select id,state from fracturescore_adaptive.projects where owner=${actor} order by created_at desc`;return ok(rows.map(p=>({id:p.id,name:p.state.name,status:p.state.status,pilot:p.state.pilot,pairs:p.state.pairs.filter(x=>!x.retired).length,reviewers:p.state.reviewers.length})));}
    const b=await req.json();let settings;if(b.copy){const [p]=await tx`select state from fracturescore_adaptive.projects where id=${uuid(b.copy)} and owner=${actor}`;if(!p)err('Project not found.',404);settings={...p.state.settings,cutoff:null}}
    const id=uid(),state=fresh(text(b.name,100),b.pilot===true,settings);log(state,actor,'created');await tx`insert into fracturescore_adaptive.projects(id,owner,state) values(${id},${actor},${tx.json(state)})`;return ok({id},201);
   }
   let row,rid;
   if(adminMode){const pid=uuid(u.searchParams.get('project'));[row]=await tx`select id,state from fracturescore_adaptive.projects where id=${pid} and owner=${actor} for update`;}
   else{const [c]=await tx`select project,reviewer from fracturescore_adaptive.credentials where session_hash=${authHash} and session_expires>now()`;if(!c)err('Sign in again.',401);rid=c.reviewer;[row]=await tx`select id,state from fracturescore_adaptive.projects where id=${c.project} for update`;const [current]=await tx`select reviewer from fracturescore_adaptive.credentials where session_hash=${authHash} and session_expires>now()`;if(current?.reviewer!==rid)err('Sign in again.',401);actor=rid;}
   if(!row)err('Project not found.',404);const s=row.state, pid=row.id;
   const save=async()=>tx`update fracturescore_adaptive.projects set state=${tx.json(s)} where id=${pid}`;
   const getPair=id=>{const p=s.pairs.find(p=>p.id===id);if(!p)err('Pair not found.',404);return p};
   const getReviewer=id=>{const r=s.reviewers.find(r=>r.id===id);if(!r)err('Reviewer not found.',404);return r};
   if(adminMode){
    if(path==='admin/overview'&&!isPost)return ok({id:pid,name:s.name,pilot:s.pilot,status:s.status,settings:s.settings,expansion:s.expansion,pairs:coverage(s).map(({ap,lat,...p})=>p),retired:s.pairs.filter(p=>p.retired).map(({ap,lat,...p})=>p),reviewers:s.reviewers.map(r=>({...r,progress:progress(s,r.id,Date.now()+(r.offset||0)*DAY)})),tasks:s.tasks.length,done:s.tasks.filter(t=>t.status==='done').length,repeats:s.tasks.filter(t=>t.repeat&&t.status==='done').length,recognition:s.tasks.filter(t=>t.recognition?.answer).length});
    if(path==='admin/image'&&!isPost){const p=getPair(u.searchParams.get('id')),v=u.searchParams.get('view');if(!['ap','lat'].includes(v))err('Invalid view.');return image(p[v])}
    if(path==='admin/export'&&!isPost){const format=u.searchParams.get('format');return format==='csv'?new Response(csv(s),{headers:{'Content-Type':'text/csv;charset=utf-8','Content-Disposition':'attachment; filename="assessments.csv"'}}):ok(s)}
    if(!isPost)err('Not found.',404);
    if(path==='admin/settings'){if(s.status!=='draft')err('Protocol is locked.');s.settings=validateSettings(await req.json());log(s,actor,'settings_changed',s.settings);}
    else if(path==='admin/lock'){lock(s); }
    else if(path==='admin/close'){if(s.status!=='active')err('Study is not active.');s.status='completed';log(s,actor,'closed');}
    else if(path==='admin/expansion'){const b=await req.json();s.expansion=b.enabled===true;log(s,actor,'expansion',{enabled:s.expansion});}
    else if(path==='admin/upload'){if(s.status!=='draft')err('Library is locked.');const p=await upload(s,pid,await req.formData());log(s,actor,'uploaded',{pair:p.id});}
    else if(path==='admin/replace'){const f=await req.formData(),p=getPair(f.get('id'));if(!p.retired)err('Quarantine the original pair first.');const reason=text(f.get('reason'),1000);const q=await upload(s,pid,f,p);log(s,actor,'replaced',{old:p.id,new:q.id,reason});}
    else if(path==='admin/pair'){const b=await req.json(),p=getPair(b.id);
      if(b.action==='quarantine'){p.retired=true;p.reason=text(b.reason,1000);for(const t of s.tasks.filter(t=>t.pair===p.id&&['pending','open'].includes(t.status)))t.status='cancelled';log(s,actor,'quarantined',{pair:p.id,reason:p.reason});}
      else{if(s.status!=='draft')err('Library is locked.');if(b.action==='delete'){s.pairs=s.pairs.filter(q=>q.id!==p.id);log(s,actor,'deleted',{pair:p.id});await save();await bucket.remove([p.ap,p.lat]);return ok({ok:true});}else{const patient=text(b.patient,50),timepoint=text(b.timepoint,50),bone=text(b.bone,20);if(!/^[a-z0-9_-]+$/i.test(patient)||!['Tibia','Femur','Other'].includes(bone)||s.pairs.some(q=>q.id!==p.id&&!q.retired&&q.patient===patient&&q.timepoint===timepoint&&q.bone===bone))err('Invalid or duplicate details.');Object.assign(p,{patient,timepoint,bone});log(s,actor,'edited',{pair:p.id});}}
    }
    else if(path==='admin/reviewer'||path==='admin/reset'){
     if(s.status==='completed')err('Study closed.');const b=await req.json(),r=path==='admin/reviewer'?{id:uid(),name:text(b.name,80),status:'active',created:Date.now(),offset:0}:getReviewer(b.id);if(path==='admin/reviewer')s.reviewers.push(r);
     const code=secret(),h=await hash(code);await tx`insert into fracturescore_adaptive.credentials(reviewer,project,code_hash) values(${r.id},${pid},${h}) on conflict(reviewer) do update set code_hash=excluded.code_hash, session_hash=null,session_expires=null`;log(s,actor,path==='admin/reviewer'?'reviewer_added':'code_reset',{reviewer:r.id});await save();return ok({id:r.id,code});
    }
    else if(path==='admin/reviewer-status'){const b=await req.json(),r=getReviewer(b.id);if(!['active','paused','withdrawn'].includes(b.status))err('Invalid status.');r.status=b.status;log(s,actor,'reviewer_status',{id:r.id,status:r.status});if(r.status!=='active')await tx`update fracturescore_adaptive.credentials set session_hash=null,session_expires=null where reviewer=${r.id}`;}
    else if(path==='admin/advance'){if(!s.pilot)err('Pilot projects only.',403);const b=await req.json(),r=getReviewer(b.id),days=Number(b.days);if(!Number.isInteger(days)||days<1||days>365)err('Invalid days.');r.offset=(r.offset||0)+days;log(s,actor,'pilot_clock',{id:r.id,days});}
    else if(path==='admin/correct'){const b=await req.json(),t=s.tasks.find(t=>t.id===b.id&&t.status==='done');if(!t)err('Assessment not found.');if(JSON.stringify(t.scores)!==JSON.stringify(b.expected))err('Score changed; reload.',409);const cs=cortices(t.kind);if(Object.keys(b.scores||{}).length!==cs.length||!cs.every(c=>[1,2,3,4,'NA'].includes(b.scores[c])))err('Invalid scores.');const reason=text(b.reason,1000);log(s,actor,'score_corrected',{task:t.id,previous:t.scores,replacement:b.scores,reason});t.scores=b.scores;t.correctedAt=Date.now();}
    else err('Not found.',404);
    await save();return ok({ok:true});
   }
   const r=getReviewer(rid);if(r.status!=='active')err('Participation paused.',403);const now=Date.now()+(s.pilot?(r.offset||0)*DAY:0);
   if(path==='reviewer/progress'&&!isPost)return ok({...progress(s,rid,now),name:r.name});
   if(path==='reviewer/logout'&&isPost){await tx`update fracturescore_adaptive.credentials set session_hash=null,session_expires=null where reviewer=${rid}`;return ok({ok:true})}
   if(path==='reviewer/next'&&isPost){const b=await req.json();const x=next(s,rid,now,b.optional===true);await save();return ok(x.state==='task'||x.state==='recognition'?{state:x.state,task:publicTask(x.task)}:x);}
   if(path==='reviewer/image'&&!isPost){const t=s.tasks.find(t=>t.id===u.searchParams.get('task')&&t.reviewer===rid&&t.status==='open'),v=u.searchParams.get('view');if(!t||!views(t.kind).includes(v)||s.status!=='active'||now>=Date.parse(s.settings.cutoff))err('Image unavailable.',403);const p=getPair(t.pair);if(p.retired)err('Image unavailable.',403);const response=await image(p[v]);if(!t.served.includes(v))t.served.push(v);t.lastServed=now;await save();return response;}
   if(path==='reviewer/submit'&&isPost){const b=await req.json(),t=submit(s,rid,b.id,b.scores,b.note,now);await save();return ok({recognition:!!(t.recognition?.asked&&!t.recognition.answer)});}
   if(path==='reviewer/recognition'&&isPost){const b=await req.json();answer(s,rid,b.id,b.answer);await save();return ok({ok:true});}
   err('Not found.',404);
  });return finish(response);
 }catch(e){console.error('Adaptive request failed',e.status||e.code||e.name);return finish(ok({error:e.status?e.message:e.code?'Request could not be saved. Retry or contact coordinator.':e.message||'Request failed.'},e.status|| (e.code?500:400)))}
});
