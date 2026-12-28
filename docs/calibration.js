// Shared app.js helpers provide authentication, panels, viewer, scoring controls and toasts.
const calibrationCortices=['medial','lateral','anterior','posterior'];
const calibrationViews=['ap','lat','annotated_ap','annotated_lat'];
const calViewLabel=v=>(v.startsWith('annotated_')?'Annotated ':'')+(v.endsWith('ap')?'AP':'Lateral');
const calScoreLabel=v=>v==='NA'?'N/A':E(v);
const calTotal=s=>s&&calibrationCortices.every(k=>typeof s[k]==='number')?calibrationCortices.reduce((a,k)=>a+s[k],0):'N/A';
function calibrationHeader(action='<button id="logout" class="small">Sign out</button>'){
 return '<header class="review-top">'+brand()+'<div class="actions">'+(me.admin?'<a href="./">Admin</a>':'')+action+'</div></header>';
}
function calibrationGuide(){
 return '<section class="panel"><h2>Scoring guide</h2><div class="legend"><span><strong>1</strong> No callus</span><span><strong>2</strong> Callus, no bridging</span><span><strong>3</strong> Bridging callus</span><span><strong>4</strong> Remodeled cortex</span></div><p class="muted smalltext">AP: medial and lateral cortices. Lateral: anterior and posterior cortices. Select N/A for a cortex that cannot be assessed and provide a brief reason. Do not use information outside the displayed radiographs.</p></section>';
}
function calibrationHome(s,pilot){
 const unavailable=s.state==='unpublished',finish=s.state==='finish';
 app.innerHTML=calibrationHeader()+'<main class="review-shell"><div class="review-home">'+(pilot?'<div class="notice">Pilot only · Test data, not for research.</div>':'')+'<section class="panel"><h1>mRUST Scoring Calibration</h1><p class="muted">'+(unavailable?'The coordinator has not published the calibration yet. Please check back later.':'Before formal study assessments, independently score the radiographs using the scoring criteria, then review the consensus reference interpretations. This is not a competency examination.')+'</p>'+(unavailable?'': '<div class="progress-line"><div class="split"><span>Cases assessed</span><strong>'+s.scored+' / '+s.target+'</strong></div>'+bar(s.scored,s.target)+'</div><div class="progress-line"><div class="split"><span>References reviewed</span><strong>'+s.reviewed+' / '+s.target+'</strong></div>'+bar(s.reviewed,s.target)+'</div><p class="muted smalltext">Your submissions are saved separately from study assessments. Reference scores are revealed only after all cases are submitted. You can return later.</p>'+(finish?'<label class="check cal-ack"><input type="checkbox" id="cal-ack"> I have reviewed the reference interpretations and scoring conventions.</label>':'')+'<button id="cal-continue" class="primary big" '+(finish?'disabled':'')+'>'+(finish?'Complete calibration':s.state==='review'?'Review reference scores':s.scored?'Continue calibration':'Begin calibration')+'</button>')+'<div class="cal-locked muted smalltext">Formal study assessments unlock after calibration is complete.</div></section>'+calibrationGuide()+'</div></main>';
 bind('#logout',FSAuth.signOut);
 if(finish){$('#cal-ack').onchange=e=>$('#cal-continue').disabled=!e.target.checked;bind('#cal-continue',async()=>{const b=$('#cal-continue');b.disabled=true;try{await api('reviewer/calibration-finish',{acknowledged:true,version:s.version});toast('Calibration complete');await reviewerHome()}finally{if(b.isConnected)b.disabled=false}})}
 else bind('#cal-continue',calibrationContinue);
}
async function calibrationContinue(){
 if(busy)return;busy=true;
 try{
  const s=await api('reviewer/calibration');
  if(s.state==='score'){
   task={id:s.next.id,calibration:true,position:s.scored+1,target:s.target,views:['ap','lat'],cortices:calibrationCortices};
   scores={};note='';recognition='not_answered';busy=false;showTask();return;
  }
  if(s.state==='review'){
   task=null;const feedback=await api('reviewer/calibration-feedback?id='+encodeURIComponent(s.next.id));showCalibrationFeedback(feedback,s);return;
  }
  await reviewerHome();
 }finally{busy=false}
}
function comparisonPanel(c,includeOwn=true){
 return '<section class="panel cal-comparison"><h2>Reference interpretation</h2><p class="muted smalltext">Consensus reference scores reflect the reference reviewers’ interpretation; reasonable differences may occur.</p><div class="cal-totals">'+(includeOwn?'<div><span class="muted smalltext">Your mRUST</span><div class="review-progress">'+calTotal(c.scores)+'</div></div>':'')+'<div><span class="muted smalltext">Reference mRUST</span><div class="review-progress">'+calTotal(c.reference_scores)+'</div></div></div><div class="table-wrap"><table><thead><tr><th>Cortex</th>'+(includeOwn?'<th>Yours</th>':'')+'<th>Reference</th></tr></thead><tbody>'+calibrationCortices.map(k=>'<tr><td><strong>'+titleCase(k)+'</strong></td>'+(includeOwn?'<td class="'+(c.scores[k]!==c.reference_scores[k]?'cal-difference':'')+'">'+calScoreLabel(c.scores[k])+'</td>':'')+'<td>'+calScoreLabel(c.reference_scores[k])+'</td></tr><tr><td colspan="'+(includeOwn?3:2)+'" class="cal-explanation">'+E(c.explanations[k])+'</td></tr>').join('')+'</tbody></table></div>'+(c.teaching_notes?'<div class="cal-teaching"><h3>Teaching notes</h3><p>'+E(c.teaching_notes)+'</p></div>':'')+'</section>';
}
function showCalibrationFeedback(c,s,preview=false){
 app.innerHTML=calibrationHeader('<button id="review-home" class="small">'+(preview?'Exit review':'Save & exit')+'</button>')+'<main class="review-shell review-task">'+(preview?previewNotice():'')+'<div class="heading"><div><h1>Calibration review</h1><p>Case '+(s.reviewed+1)+' of '+s.target+' · Reference comparison</p></div></div>'+bar(s.reviewed,s.target)+radiographViewer(['ap','lat',...c.annotations],v=>(preview?'admin':'reviewer')+'/calibration-image?id='+encodeURIComponent(c.id)+'&view='+v)+comparisonPanel(c)+'<div id="cal-feedback-error"></div><button class="primary big" id="cal-reviewed" disabled>Continue</button></main>';
 bind('#review-home',preview?previewHome:reviewerHome);bindRadiographViewer();
 const btn=$('#cal-reviewed');loadImages(app).then(()=>{if(btn.isConnected)btn.disabled=false}).catch(e=>{if(btn.isConnected)$('#cal-feedback-error').textContent=e.message+' Return to calibration to retry.'});
 bind('#cal-reviewed',async()=>{btn.disabled=true;try{if(preview){markPreviewReviewed(c.id);previewContinue();return}await api('reviewer/calibration-reviewed',{id:c.id});await calibrationContinue()}finally{if(btn.isConnected)btn.disabled=false}});
}
async function calibrationAdminPage(){
 const root=$('#content');root.innerHTML=head('Calibration','Prepare the common scoring exercise.')+'<p>Loading…</p>';
 try{
  const d=await api('admin/calibration');if(!root.isConnected||page!=='calibration')return;
  const v=d.version,locked=!!v.published,ready=d.cases.length===v.target;
  root.innerHTML=head('Calibration','Prepare the common scoring exercise and monitor reviewer completion.',badge(locked?'Published · v'+v.version:'Draft · v'+v.version,locked?'green':'amber')+'<button id="cal-surgeon-preview" '+(!d.cases.length?'disabled':'')+'>Preview as Surgeon</button>')+
   '<section class="panel"><div class="panel-head"><h2>Calibration cases</h2>'+(!locked?'<button class="primary" id="cal-add" '+(ready?'disabled':'')+'>Add pair</button>':'')+'</div><div class="progress-line"><div class="split"><span>Cases prepared</span><strong>'+d.cases.length+' / '+v.target+'</strong></div>'+bar(d.cases.length,v.target)+'</div>'+
   (!locked?'<form id="cal-target" class="cal-target"><label>Required cases<input type="number" name="target" min="1" max="50" value="'+v.target+'" required></label><button>Save target</button></form><p class="muted smalltext">Use coded patients outside the entire formal cohort. Enter consensus scores and explanations approved by your reference reviewers. Published cases cannot be edited directly.</p>':'<p class="muted smalltext">This version is frozen for all reviewers. Published '+E(new Date(Number(v.published)).toLocaleString())+'.</p>')+
   (d.cases.length?'<div class="table-wrap"><table><thead><tr><th>Case</th><th>Patient code</th><th>Reference total</th><th>Actions</th></tr></thead><tbody>'+d.cases.map((c,i)=>'<tr><td>Case '+(i+1)+'</td><td>'+E(c.patient)+'</td><td>'+calTotal(c.reference_scores)+'</td><td><div class="actions"><button class="small" data-cal-preview="'+E(c.id)+'">Preview</button>'+(!locked?'<button class="small" data-cal-edit="'+E(c.id)+'">Edit</button><button class="small danger" data-cal-delete="'+E(c.id)+'">Delete</button>':'')+'</div></td></tr>').join('')+'</tbody></table></div>':empty('No calibration cases','Upload original AP and lateral images and enter reference interpretations.'))+
   (!locked?'<div class="cal-publish"><button class="primary" id="cal-publish" '+(!ready?'disabled':'')+'>Publish calibration</button><span class="muted smalltext">Publication locks the images, explanations and reference scores.</span></div>': '<div class="cal-publish"><button id="cal-unpublish" class="danger" '+(!d.can_unpublish?'disabled':'')+'>Unpublish calibration</button><span class="muted smalltext">'+(d.can_unpublish?'Reopen as a new draft; previous reviewer progress is archived and must be repeated.':'The formal study has launched. Calibration is permanently locked.')+'</span></div>')+'</section>'+
   '<section class="panel"><div class="panel-head"><h2>Reviewer progress</h2>'+badge(d.reviewers.filter(r=>r.completed!=null).length+' complete','green')+'</div><div class="table-wrap"><table><thead><tr><th>Reviewer</th><th>Assessed</th><th>Reviewed</th><th>Status</th></tr></thead><tbody>'+d.reviewers.map(r=>'<tr><td>'+E(r.name)+'</td><td>'+num(r.scored)+' / '+v.target+'</td><td>'+num(r.reviewed)+' / '+v.target+'</td><td>'+badge(r.completed!=null?'Complete':Number(r.scored)?'In progress':'Not started',r.completed!=null?'green':'')+'</td></tr>').join('')+'</tbody></table></div></section>'+
   '<section class="panel"><div class="panel-head"><h2>Calibration exports</h2></div><p class="muted">Current-version responses are separate from study and ColX exports. JSON also contains archived calibration editions.</p><div class="actions cal-publish"><button id="cal-csv">Download CSV</button><button id="cal-json">Download JSON</button></div></section>';
  bind('#cal-add',()=>calibrationEdit(null));
  bind('#cal-surgeon-preview',()=>startSurgeonPreview(d.cases,v.target));
  bind('#cal-unpublish',async()=>{
   if(!confirm('Unpublish this calibration and create an editable new draft? All reviewers will need to complete the new version. Prior responses and completion records are archived in the calibration JSON export. No formal assessments will be changed.'))return;
   const b=$('#cal-unpublish');b.disabled=true;
   try{await api('admin/calibration-unpublish',{confirmed:true,version:v.version});await calibrationAdminPage();toast('Calibration reopened as a new draft')}finally{if(b.isConnected)b.disabled=false}
  });
  const target=$('#cal-target');if(target)target.onsubmit=handle(async e=>{e.preventDefault();await api('admin/calibration-settings',{target:Number(new FormData(target).get('target'))});await calibrationAdminPage()});
  bind('#cal-publish',async()=>{if(!confirm('Publish this calibration version? Confirm all images and reference interpretations have been approved. It becomes permanently locked at formal study launch.'))return;const b=$('#cal-publish');b.disabled=true;try{await api('admin/calibration-publish',{approved:true});await calibrationAdminPage();toast('Calibration published')}finally{if(b.isConnected)b.disabled=false}});
  root.querySelectorAll('[data-cal-preview]').forEach(b=>b.onclick=handle(()=>calibrationPreview(d.cases.find(c=>c.id===b.dataset.calPreview))));
  root.querySelectorAll('[data-cal-edit]').forEach(b=>b.onclick=handle(()=>calibrationEdit(d.cases.find(c=>c.id===b.dataset.calEdit))));
  root.querySelectorAll('[data-cal-delete]').forEach(b=>b.onclick=handle(async()=>{if(!confirm('Delete this draft calibration case?'))return;await api('admin/calibration-delete',{id:b.dataset.calDelete});await calibrationAdminPage()}));
  for(const format of ['csv','json'])bind('#cal-'+format,async()=>{const r=await FSAuth.authorizedFetch('admin/calibration-export?format='+format);if(!r.ok)throw Error('Export failed.');const url=URL.createObjectURL(await r.blob()),link=document.createElement('a');link.href=url;link.download='fracturescore-'+(me.pilot_mode?'PILOT-':'')+'calibration.'+format;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)});
 }catch(e){if(root.isConnected)root.innerHTML=head('Calibration','Could not load calibration.')+'<div class="error">'+E(e.message)+'</div><button id="cal-retry">Retry</button>';bind('#cal-retry',calibrationAdminPage)}
}
function calibrationPreview(c){
 modal('Calibration preview', '<p class="muted smalltext">Reference review preview · original and optional annotated views</p>'+radiographViewer(['ap','lat',...c.annotations],v=>'admin/calibration-image?id='+encodeURIComponent(c.id)+'&view='+v)+comparisonPanel(c,false));
 bindRadiographViewer();loadImages(dlg).catch(e=>toast(e.message));
}
function calibrationEdit(c){
 modal(c?'Edit calibration case':'Add calibration case','<form id="cal-form"><label>Patient code<input name="patient" required maxlength="50" pattern="[A-Za-z0-9_-]+" value="'+E(c?.patient||'')+'" placeholder="CAL001"><span class="fieldhelp">Use the same coded identifier system as the study (never a patient name).</span></label><div class="form-grid">'+calibrationViews.map(v=>{const annotated=v.startsWith('annotated_'),exists=c&&(!annotated||c.annotations.includes(v));return '<div><label>'+calViewLabel(v)+(annotated?' (optional)':'')+'<div class="drop cal-drop"><input type="file" name="'+v+'" accept="image/jpeg,image/png,image/webp" '+(!exists&&!annotated?'required':'')+'><div id="cal-img-'+v+'">'+(exists?'<img data-image="admin/calibration-image?id='+E(c.id)+'&view='+v+'" alt="'+calViewLabel(v)+'">':'<span class="muted">Choose or drop image</span>')+'</div></div></label>'+(exists&&annotated?'<label class="check"><input type="checkbox" name="remove_'+v+'" value="yes"> Remove annotation</label>':'')+'</div>'}).join('')+'</div><h2>Consensus reference scores</h2><p class="muted smalltext">Enter a score and rationale for every cortex. These are not shown until all independent assessments are submitted.</p>'+calibrationCortices.map(k=>'<div class="score-row"><label>'+titleCase(k)+'<select name="score_'+k+'" required><option value="">Choose score</option>'+[1,2,3,4,'NA'].map(x=>'<option value="'+x+'" '+(c?.reference_scores[k]===x?'selected':'')+'>'+calScoreLabel(x)+'</option>').join('')+'</select></label><label>Reference explanation<textarea required name="explain_'+k+'" maxlength="1000" rows="2">'+E(c?.explanations[k]||'')+'</textarea></label></div>').join('')+'<label>Teaching notes (optional)<textarea maxlength="2000" name="teaching_notes" rows="3">'+E(c?.teaching_notes||'')+'</textarea></label><label class="check"><input type="checkbox" required name="deidentified" value="yes"> I verified both original projections and any annotations are de-identified and this patient is outside the formal study cohort.</label><button class="primary">Save case</button></form>');
 const f=$('#cal-form');loadImages(dlg).catch(e=>toast(e.message));
 for(const v of calibrationViews)f.elements[v].onchange=handle(async()=>{const file=f.elements[v].files[0];if(!file)return;const png=await decodeFile(file);if(!f.isConnected||f.elements[v].files[0]!==file)return;const im=document.createElement('img'),url=URL.createObjectURL(png);im.onload=im.onerror=()=>URL.revokeObjectURL(url);im.src=url;im.alt=calViewLabel(v);$('#cal-img-'+v).replaceChildren(im)});
 f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;try{
  const data=new FormData(f);if(c)data.set('id',c.id);
  for(const v of calibrationViews){const file=f.elements[v].files[0];if(file)data.set(v,await decodeFile(file),v+'.png');else data.delete(v)}
  data.set('reference_scores',JSON.stringify(Object.fromEntries(calibrationCortices.map(k=>[k,data.get('score_'+k)==='NA'?'NA':Number(data.get('score_'+k))]))));
  data.set('explanations',JSON.stringify(Object.fromEntries(calibrationCortices.map(k=>[k,data.get('explain_'+k)]))));
  await api('admin/calibration-save',data);dlg.close();await calibrationAdminPage();toast('Calibration case saved');
 }catch(err){alertIn(f,err.message)}finally{b.disabled=false}};
}

// Admin-only walkthrough. Never uses reviewer endpoints, storage, or a formal test identity.
// Only submitted scores survive within this open preview; exit/refresh discards them.
let surgeonPreview=null;
function startSurgeonPreview(cases,target){
 if(!me?.admin||!cases.length)return;
 surgeonPreview={cases:structuredClone(cases),configuredTarget:target,responses:new Map(),reviewed:new Set(),complete:false};
 previewHome();
}
function previewState(){
 const p=surgeonPreview;if(!p)throw Error('No active preview.');
 const scored=p.responses.size,reviewed=p.reviewed.size,target=p.cases.length;
 const state=p.complete?'complete':scored<target?'score':reviewed<target?'review':'finish';
 const next=p.cases.find(c=>state==='score'?!p.responses.has(c.id):state==='review'&&!p.reviewed.has(c.id));
 return {state,scored,reviewed,target,next};
}
function savePreviewScore(id,values,comment){
 const s=previewState();
 if(s.state!=='score'||s.next.id!==id||!calibrationCortices.every(k=>[1,2,3,4,'NA'].includes(values[k])))throw Error('Score the current case first.');
 if(calibrationCortices.some(k=>values[k]==='NA')&&!comment.trim())throw Error('Explain non-assessable cortices.');
 surgeonPreview.responses.set(id,{scores:{...values},note:comment});
}
function previewFeedback(id){
 const s=previewState();if(s.state==='score')throw Error('Submit every preview case before viewing reference scores.');
 const c=surgeonPreview.cases.find(c=>c.id===id),r=surgeonPreview.responses.get(id);
 if(!c||!r)throw Error('Preview case unavailable.');
 return {...c,...r};
}
function markPreviewReviewed(id){
 const s=previewState();if(s.state!=='review'||s.next.id!==id)throw Error('Review the current case first.');
 surgeonPreview.reviewed.add(id);
}
function completePreview(acknowledged){
 if(previewState().state!=='finish'||!acknowledged)throw Error('Review all cases and acknowledge completion.');
 surgeonPreview.complete=true;
}
function previewNotice(){
 return '<div class="notice"><strong>Surgeon preview · Not saved</strong> — Administrator walkthrough only. No research records or reviewer progress are created.</div>';
}
function exitSurgeonPreview(){
 surgeonPreview=null;task=null;scores={};note='';recognition='not_answered';busy=false;page='calibration';showAdmin();
}
function previewHome(){
 task=null;const s=previewState(),p=surgeonPreview,finish=s.state==='finish',complete=s.state==='complete';
 app.innerHTML='<header class="review-top">'+brand()+'<button id="exit-surgeon-preview" class="small">Return to admin</button></header><main class="review-shell"><div class="review-home">'+previewNotice()+'<section class="panel"><h1>'+ (complete?'Calibration complete':'mRUST Scoring Calibration')+'</h1><p class="muted">'+(complete?'You have completed the walkthrough. In the published study, formal assessments would now unlock. Nothing has been recorded.':'Before formal study assessments, independently score the radiographs using the scoring criteria, then review the consensus reference interpretations. This is not a competency examination.')+'</p>'+(p.configuredTarget!==s.target?'<p class="muted smalltext">Previewing '+s.target+' prepared cases out of '+p.configuredTarget+' required for publication.</p>':'')+'<div class="progress-line"><div class="split"><span>Cases assessed</span><strong>'+s.scored+' / '+s.target+'</strong></div>'+bar(s.scored,s.target)+'</div><div class="progress-line"><div class="split"><span>References reviewed</span><strong>'+s.reviewed+' / '+s.target+'</strong></div>'+bar(s.reviewed,s.target)+'</div><p class="muted smalltext">Reference scores are revealed only after all preview cases are independently submitted. Leaving the walkthrough discards your preview progress.</p>'+(finish?'<label class="check cal-ack"><input type="checkbox" id="preview-ack"> I have reviewed the reference interpretations and scoring conventions.</label>':'')+'<button id="preview-continue" class="primary big" '+(finish?'disabled':'')+'>'+(complete?'Return to admin':finish?'Complete calibration':s.state==='review'?'Review reference scores':s.scored?'Continue calibration':'Begin calibration')+'</button></section>'+calibrationGuide()+'</div></main>';
 bind('#exit-surgeon-preview',exitSurgeonPreview);
 if(finish)$('#preview-ack').onchange=e=>$('#preview-continue').disabled=!e.target.checked;
 bind('#preview-continue',()=>{if(complete)return exitSurgeonPreview();if(finish){completePreview($('#preview-ack').checked);return previewHome()}previewContinue()});
}
function previewContinue(){
 const s=previewState();
 if(s.state==='score'){
  task={id:s.next.id,calibration:true,preview:true,position:s.scored+1,target:s.target,views:['ap','lat'],cortices:calibrationCortices};
  scores={};note='';recognition='not_answered';showTask();return;
 }
 if(s.state==='review'){task=null;showCalibrationFeedback(previewFeedback(s.next.id),s,true);return}
 previewHome();
}
