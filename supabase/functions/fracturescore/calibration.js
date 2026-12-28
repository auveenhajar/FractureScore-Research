// Calibration has its own tables and image namespace; never inserts formal tasks.
const db=(e,s,...a)=>e.DB.prepare(s).bind(...a);
const all=async(e,s,...a)=>(await db(e,s,...a).all()).results;
const first=(e,s,...a)=>db(e,s,...a).first();
const run=(e,s,...a)=>db(e,s,...a).run();
const json=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const cs=['medial','lateral','anterior','posterior'];
const views=['ap','lat','annotated_ap','annotated_lat'];
const fields=s=>JSON.parse(s);
const version=e=>first(e,'SELECT * FROM calibration_versions ORDER BY version DESC LIMIT 1');
const cases=(e,v)=>all(e,'SELECT * FROM calibration_cases WHERE version=? ORDER BY position',v.version);
const clean=(s,max=1000)=>{if(typeof s!=='string'||s.length>max)fail('Check text fields.');return s.trim()};
function scoreSet(s){if(!s||Object.keys(s).length!==4||!cs.every(k=>[1,2,3,4,'NA'].includes(s[k])))fail('Score all four cortices.');return s}
const reference=c=>({id:c.id,position:c.position,reference_scores:fields(c.reference_scores),explanations:fields(c.explanations),teaching_notes:c.teaching_notes,annotations:views.slice(2).filter(x=>c[x+'_key'])});
export async function calibrationStatus(e,rid){
 const v=await version(e);
 if(!v?.published)return {state:'unpublished',target:v?.target??10};
 const rows=await all(e,'SELECT c.id,c.position,r.submitted,r.reviewed FROM calibration_cases c LEFT JOIN calibration_responses r ON r.case_id=c.id AND r.reviewer=? WHERE c.version=? ORDER BY c.position',rid,v.version);
 const scored=rows.filter(r=>r.submitted!=null).length,reviewed=rows.filter(r=>r.reviewed!=null).length;
 const complete=await first(e,'SELECT completed FROM calibration_completion WHERE reviewer=? AND version=?',rid,v.version);
 const state=complete?'complete':scored<rows.length?'score':reviewed<rows.length?'review':'finish';
 const next=rows.find(r=>state==='score'?r.submitted==null:r.reviewed==null);
 return {state,version:v.version,target:v.target,scored,reviewed,next:next?{id:next.id,position:next.position}:null};
}
export async function requireCalibration(e,rid){if((await calibrationStatus(e,rid)).state!=='complete')fail('Complete scoring calibration before accessing study assessments.',403)}
export async function requirePublishedCalibration(e){if(!(await version(e))?.published)fail('Publish the scoring calibration before starting the study.')}
export async function checkFormalPatient(e,patient){if(await first(e,'SELECT id FROM calibration_cases WHERE lower(patient)=lower(?) LIMIT 1',patient))fail('This coded patient is reserved for calibration and cannot enter the formal study.',409)}
function imageMime(bytes){const a=new Uint8Array(bytes);return a[0]===255&&a[1]===216&&a[2]===255?'image/jpeg':a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71?'image/png':a[0]===82&&a[1]===73&&a[2]===70&&a[3]===70&&a[8]===87&&a[9]===69&&a[10]===66&&a[11]===80?'image/webp':null}
async function image(e,c,view){
 if(!views.includes(view)||!c[view+'_key'])fail('Image unavailable.',404);
 const o=await e.BUCKET.get(c[view+'_key']);if(!o)fail('Image unavailable.',404);
 return new Response(o.body,{headers:{'Content-Type':o.httpMetadata?.contentType||'image/png','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
// Reopening is allowed only before formal launch. An archived edition remains immutable.
async function canReopen(e,a){
 return !a.st.started&&!await first(e,"SELECT id FROM tasks WHERE status IN ('open','done') LIMIT 1");
}
function csvCell(x){let s=String(x??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
export async function calibrationAdmin(req,e,a,path,u){
 const v=await version(e),method=req.method;
 if(path==='admin/calibration'&&method==='GET'){
  const list=await cases(e,v);
  const reviewers=await all(e,`SELECT r.id,r.name,r.status,
  (SELECT count(*) FROM calibration_responses x JOIN calibration_cases c ON c.id=x.case_id WHERE x.reviewer=r.id AND c.version=?) scored,
  (SELECT count(*) FROM calibration_responses x JOIN calibration_cases c ON c.id=x.case_id WHERE x.reviewer=r.id AND c.version=? AND x.reviewed IS NOT NULL) reviewed,
  (SELECT completed FROM calibration_completion x WHERE x.reviewer=r.id AND x.version=?) completed FROM reviewers r ORDER BY r.created`,v.version,v.version,v.version);
  return json({version:v,cases:list.map(c=>({...reference(c),patient:c.patient})),reviewers,can_unpublish:!!v.published&&await canReopen(e,a)});
 }
 if(path==='admin/calibration-image'&&method==='GET'){
  const c=await first(e,'SELECT * FROM calibration_cases WHERE id=? AND version=?',u.searchParams.get('id'),v.version);if(!c)fail('Case not found.',404);
  return image(e,c,u.searchParams.get('view'));
 }
 if(path==='admin/calibration-export'&&method==='GET'){
  const list=await cases(e,v);
  const rows=await all(e,'SELECT r.*,c.position,c.version,c.reference_scores,c.explanations,c.teaching_notes FROM calibration_responses r JOIN calibration_cases c ON c.id=r.case_id WHERE c.version=? ORDER BY r.reviewer,c.position',v.version);
  const completions=await all(e,'SELECT * FROM calibration_completion WHERE version=?',v.version);
  if(u.searchParams.get('format')==='json'){
   const archived_versions=await all(e,'SELECT * FROM calibration_versions WHERE version<? ORDER BY version',v.version);
   const archived_cases=await all(e,'SELECT * FROM calibration_cases WHERE version<? ORDER BY version,position',v.version);
   const archived_responses=await all(e,'SELECT r.*,c.version,c.position FROM calibration_responses r JOIN calibration_cases c ON c.id=r.case_id WHERE c.version<? ORDER BY c.version,r.reviewer,c.position',v.version);
   const archived_completions=await all(e,'SELECT * FROM calibration_completion WHERE version<?',v.version);
   return json({dataset:'calibration',pilot_mode:!!a.st.pilot_mode,version:v,cases:list.map(reference),responses:rows,completions,archive:{versions:archived_versions,cases:archived_cases.map(c=>({...reference(c),version:c.version})),responses:archived_responses,completions:archived_completions}});
  }
  const cols=['dataset','pilot_mode','version','case_id','position','reviewer','medial','lateral','anterior','posterior','reference_medial','reference_lateral','reference_anterior','reference_posterior','note','submitted','reviewed','completed'];
  const lines=rows.map(r=>{const s=fields(r.scores),refs=fields(r.reference_scores);return {...r,...s,...Object.fromEntries(cs.map(k=>['reference_'+k,refs[k]])),dataset:'calibration',pilot_mode:!!a.st.pilot_mode,completed:completions.find(x=>x.reviewer===r.reviewer&&x.version===r.version)?.completed}});
  return new Response([cols.join(','),...lines.map(r=>cols.map(k=>csvCell(r[k])).join(','))].join('\r\n'),{headers:{'Content-Type':'text/csv','Content-Disposition':'attachment; filename="fracturescore-calibration.csv"','Cache-Control':'no-store'}});
 }
 if(method!=='POST')fail('Not found.',404);
 if(path==='admin/calibration-unpublish'){
  if(!v.published)fail('Calibration is already a draft.',409);
  if(!await canReopen(e,a))fail('Calibration cannot be unpublished once the formal study has launched.',409);
  const b=await req.json();
  if(b.confirmed!==true||b.version!==v.version)fail('Confirm reopening the current calibration version.',409);
  const next=v.version+1;
  // A new version gets fresh case IDs; no old response or completion can carry forward.
  await run(e,'INSERT INTO calibration_versions(version,target) VALUES(?,?)',next,v.target);
  for(const c of await cases(e,v)){
   await run(e,'INSERT INTO calibration_cases(id,version,position,patient,ap_key,lat_key,annotated_ap_key,annotated_lat_key,reference_scores,explanations,teaching_notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)',crypto.randomUUID(),next,c.position,c.patient,c.ap_key,c.lat_key,c.annotated_ap_key,c.annotated_lat_key,c.reference_scores,c.explanations,c.teaching_notes);
  }
  return json({ok:true,version:next});
 }
 if(v.published)fail('Published calibration is locked.',409);
 if(path==='admin/calibration-settings'){
  const {target}=await req.json();if(!Number.isInteger(target)||target<1||target>50||(await cases(e,v)).length>target)fail('Choose a target of 1–50, not below the current case count.');
  await run(e,'UPDATE calibration_versions SET target=? WHERE version=?',target,v.version);return json({ok:true});
 }
 if(path==='admin/calibration-publish'){
  const b=await req.json();if(b.approved!==true)fail('Confirm publication.');
  const list=await cases(e,v);if(list.length!==v.target)fail('Prepare exactly '+v.target+' cases first.');
  for(const c of list){if(await first(e,'SELECT id FROM pairs WHERE lower(patient)=lower(?) LIMIT 1',c.patient))fail('Calibration overlaps a formal patient.',409);for(const k of views)if(c[k+'_key']&&!await e.BUCKET.get(c[k+'_key']))fail('A calibration image is missing.')}
  await run(e,'UPDATE calibration_versions SET published=?,published_by=? WHERE version=?',Date.now(),a.id,v.version);return json({ok:true,version:v.version});
 }
 if(path==='admin/calibration-delete'){
  const {id}=await req.json();const c=await first(e,'SELECT * FROM calibration_cases WHERE id=? AND version=?',id,v.version);if(!c)fail('Case not found.',404);
  await run(e,'DELETE FROM calibration_cases WHERE id=?',id);return json({ok:true}); // inaccessible orphan keys can be cleaned by coordinator
 }
 if(path==='admin/calibration-save'){
  const f=await req.formData(),id=f.get('id'),old=id?await first(e,'SELECT * FROM calibration_cases WHERE id=? AND version=?',id,v.version):null;
  if(id&&!old)fail('Case not found.',404);
  if(f.get('deidentified')!=='yes')fail('Confirm image de-identification and non-study patient.');
  const patient=clean(f.get('patient'),50);if(!/^[a-zA-Z0-9_-]+$/.test(patient))fail('Use a coded patient ID.');
  if(await first(e,'SELECT id FROM pairs WHERE lower(patient)=lower(?) LIMIT 1',patient))fail('Patient is in the formal study.',409);
  const list=await cases(e,v);if(list.some(c=>c.id!==id&&c.patient.toLowerCase()===patient.toLowerCase()))fail('Choose a distinct calibration patient.',409);
  if(!old&&list.length>=v.target)fail('Calibration is full.');
  let refs,exps;try{refs=JSON.parse(f.get('reference_scores'));exps=JSON.parse(f.get('explanations'))}catch{fail('Invalid reference scores or explanations.')}
  scoreSet(refs);if(!exps||!cs.every(k=>typeof exps[k]==='string'&&exps[k].trim()&&exps[k].length<=1000))fail('Enter an explanation for each cortex.');
  exps=Object.fromEntries(cs.map(k=>[k,exps[k].trim()]));
  const notes=clean(f.get('teaching_notes')||'',2000),caseId=old?.id||crypto.randomUUID(),keys={},uploads=[];
  for(const k of views){
   const file=f.get(k);if(file?.size){if(file.size>12000000)fail('Image exceeds 12 MB.');const bytes=await file.arrayBuffer(),type=imageMime(bytes);if(!type)fail('Choose JPEG, PNG or WebP.');const key='calibration/v'+v.version+'/'+caseId+'/'+crypto.randomUUID()+'/'+k;keys[k]=key;uploads.push({key,bytes,type});}
   else keys[k]=k.startsWith('annotated_')&&f.get('remove_'+k)==='yes'?null:old?.[k+'_key']??null;
  }
  if(!keys.ap||!keys.lat)fail('Upload both original projections.');
  const position=old?.position??Math.max(0,...list.map(c=>c.position))+1;
  try{
    for(const x of uploads)await e.BUCKET.put(x.key,x.bytes,{httpMetadata:{contentType:x.type}});
    if(old)await run(e,'UPDATE calibration_cases SET patient=?,ap_key=?,lat_key=?,annotated_ap_key=?,annotated_lat_key=?,reference_scores=?,explanations=?,teaching_notes=? WHERE id=?',patient,keys.ap,keys.lat,keys.annotated_ap,keys.annotated_lat,JSON.stringify(refs),JSON.stringify(exps),notes,caseId);
    else await run(e,'INSERT INTO calibration_cases(id,version,position,patient,ap_key,lat_key,annotated_ap_key,annotated_lat_key,reference_scores,explanations,teaching_notes) VALUES(?,?,?,?,?,?,?,?,?,?,?)',caseId,v.version,position,patient,keys.ap,keys.lat,keys.annotated_ap,keys.annotated_lat,JSON.stringify(refs),JSON.stringify(exps),notes);
  }catch(err){if(uploads.length)try{await e.BUCKET.delete(uploads.map(x=>x.key))}catch{}throw err}
  return json({id:caseId},old?200:201);
 }
 fail('Not found.',404);
}
export async function calibrationReviewer(req,e,rid,path,u){
 const s=await calibrationStatus(e,rid),method=req.method;
 if(path==='reviewer/calibration'&&method==='GET')return json(s);
 if(s.state==='unpublished')fail('Calibration is not available yet.',403);
 const cId=u.searchParams.get('id');
 if(path==='reviewer/calibration-image'&&method==='GET'){
  const c=await first(e,'SELECT * FROM calibration_cases WHERE id=? AND version=?',cId,s.version);if(!c)fail('Case not found.',404);
  const v=u.searchParams.get('view');
  if(s.state==='score'&&(s.next.id!==cId||!['ap','lat'].includes(v)))fail('Image not available.',403);
  return image(e,c,v);
 }
 if(path==='reviewer/calibration-feedback'&&method==='GET'){
  if(s.state==='score')fail('Submit every calibration case before reviewing reference scores.',403);
  const c=await first(e,'SELECT * FROM calibration_cases WHERE id=? AND version=?',cId,s.version);
  const r=await first(e,'SELECT * FROM calibration_responses WHERE reviewer=? AND case_id=?',rid,cId);
  if(!c||!r)fail('Case not found.',404);
  return json({...reference(c),scores:fields(r.scores),note:r.note});
 }
 if(method!=='POST')fail('Not found.',404);
 const b=await req.json();
 if(path==='reviewer/calibration-submit'){
  const c=await first(e,'SELECT id FROM calibration_cases WHERE id=? AND version=?',b.id,s.version);if(!c)fail('Case not found.',404);
  if(await first(e,'SELECT case_id FROM calibration_responses WHERE reviewer=? AND case_id=?',rid,b.id))return json({ok:true,duplicate:true});
  if(s.state!=='score'||s.next.id!==b.id)fail('Score the current calibration case first.',409);
  const scores=scoreSet(b.scores),note=clean(b.note||'');if(cs.some(k=>scores[k]==='NA')&&!note)fail('Explain non-assessable cortices.');
  await run(e,'INSERT INTO calibration_responses(reviewer,case_id,scores,note,submitted) VALUES(?,?,?,?,?)',rid,b.id,JSON.stringify(scores),note,Date.now());return json({ok:true});
 }
 if(path==='reviewer/calibration-reviewed'){
  if(s.state==='score')fail('Submit all cases first.',403);
  const r=await first(e,'SELECT r.reviewed FROM calibration_responses r JOIN calibration_cases c ON c.id=r.case_id WHERE r.reviewer=? AND c.id=? AND c.version=?',rid,b.id,s.version);
  if(!r)fail('Case not found.',404);if(r.reviewed!=null)return json({ok:true,duplicate:true});
  if(s.state!=='review'||s.next.id!==b.id)fail('Review the current reference first.',409);
  await run(e,'UPDATE calibration_responses SET reviewed=? WHERE reviewer=? AND case_id=?',Date.now(),rid,b.id);return json({ok:true});
 }
 if(path==='reviewer/calibration-finish'){
  if(b.version!==undefined&&b.version!==s.version)fail('Calibration version changed. Reopen calibration.',409);
  if(s.state==='complete')return json({ok:true,duplicate:true});
  if(s.state!=='finish'||b.acknowledged!==true)fail('Review all reference cases and acknowledge completion.',409);
  await run(e,'INSERT INTO calibration_completion(reviewer,version,completed) VALUES(?,?,?)',rid,s.version,Date.now());return json({ok:true});
 }
 fail('Not found.',404);
}
