export const DAY=86400000;
export const DEFAULTS={reviewers:12,coverage:2,experimental:20,repeats:6,washMin:7,washMax:10,daily:5,recognition:true,recognitionNew:4,recognitionSeen:4,prospective:true,retrospective:true,mix:true,maxOpen:10,cutoff:null};
export const SEQUENCES=[['AP','LAT','BOTH'],['LAT','AP','BOTH'],['AP','BOTH','LAT'],['LAT','BOTH','AP'],['BOTH','AP','LAT'],['BOTH','LAT','AP']];
export const views=k=>k==='BOTH'?['ap','lat']:[k.toLowerCase()];
export const cortices=k=>k==='BOTH'?['medial','lateral','anterior','posterior']:k==='AP'?['medial','lateral']:['anterior','posterior'];
const pick=(a,r)=>a[Math.floor(r()*a.length)];
const rngInt=(a,b,r)=>a+Math.floor(r()*(b-a+1));
const uid=()=>crypto.randomUUID();
export function validateSettings(input){
 const s={...DEFAULTS,...input};for(const [k,lo,hi] of [['reviewers',2,100],['coverage',2,10],['experimental',0,100],['repeats',0,50],['washMin',1,60],['washMax',1,60],['daily',1,100],['recognitionNew',0,10],['recognitionSeen',0,10],['maxOpen',1,50]]){s[k]=Number(s[k]);if(!Number.isInteger(s[k])||s[k]<lo||s[k]>hi)throw Error('Invalid '+k);}
 if(s.coverage>s.reviewers||s.washMin>s.washMax)throw Error('Invalid coverage or washout range.');
 for(const k of ['recognition','prospective','retrospective','mix'])s[k]=s[k]===true;
 if(s.cutoff){s.cutoff=Date.parse(s.cutoff);if(!Number.isFinite(s.cutoff))throw Error('Invalid deadline.');s.cutoff=new Date(s.cutoff).toISOString()}else s.cutoff=null;
 return Object.fromEntries(Object.keys(DEFAULTS).map(k=>[k,s[k]]));
}
export function fresh(name,pilot=false,settings=DEFAULTS){return {version:1,name,pilot,status:'draft',settings:validateSettings(settings),pairs:[],reviewers:[],paths:[],tasks:[],audit:[], expansion:true};}
export function log(s,actor,event,details={},now=Date.now()){s.audit.push({at:now,actor,event,details})}
export function lock(s,now=Date.now(),random=Math.random){
 if(s.status!=='draft'||!s.pairs.length)throw Error('Add radiographs before locking.');
 if(!s.settings.cutoff||Date.parse(s.settings.cutoff)<=now)throw Error('Choose a future data collection cutoff.');
 if(s.settings.experimental>0&&Date.parse(s.settings.cutoff)-now<2*s.settings.washMax*DAY)throw Error('Allow enough time for two washouts.');
 // Random permutation within bone/timepoint strata, proportional allocation by fractional remainder.
 const groups=new Map();for(const p of s.pairs){const key=p.bone+'|'+p.timepoint;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);}
 let quota=Math.round(s.pairs.length*s.settings.experimental/100), allocations=[];
 for(const [key,list] of groups){const exact=list.length*s.settings.experimental/100;allocations.push({key,list,n:Math.floor(exact),fraction:exact%1,tie:random()})}
 allocations.sort((a,b)=>b.fraction-a.fraction||a.tie-b.tie);let left=quota-allocations.reduce((n,x)=>n+x.n,0);for(const g of allocations){if(left>0&&g.n<g.list.length){g.n++;left--}const shuffled=g.list.map(p=>({p,r:random()})).sort((a,b)=>a.r-b.r);shuffled.forEach(({p},i)=>{p.core=i<g.n;p.reserveRank=random()})}
 s.status='active';s.lockedAt=now;s.protocol=structuredClone(s.settings);log(s,'admin','locked',{core:s.pairs.filter(p=>p.core).length,settings:s.protocol},now);
}
const valid=t=>t?.status==='done'&&Object.values(t.scores||{}).length===cortices(t.kind).length&&Object.values(t.scores).every(v=>Number.isInteger(v)&&v>=1&&v<=4);
const end=s=>s.settings.cutoff?Date.parse(s.settings.cutoff):Infinity;
const pathTasks=(s,p)=>s.tasks.filter(t=>t.path===p.id).sort((a,b)=>a.position-b.position);
const isExperiment=p=>p.cohort!=='conventional';
const donePath=(s,p)=>isExperiment(p)&&['AP','LAT','BOTH'].every(k=>pathTasks(s,p).some(t=>t.kind===k&&!t.repeat&&valid(t)));
const assigned=(s,rid)=>s.paths.filter(p=>p.reviewer===rid);
const taskDone=(s,rid)=>s.tasks.filter(t=>t.reviewer===rid&&t.status==='done').sort((a,b)=>a.completed-b.completed);
function recent(s,p,now){
 const r=s.reviewers.find(r=>r.id===p.reviewer);if(!r||r.status!=='active')return false;
 const ts=pathTasks(s,p),last=ts.filter(t=>t.status==='done').at(-1);
 const next=ts.find(t=>t.status==='pending');const due=last&&next?last.completed+next.washDays*DAY:0;
 return now<=Math.max(r.lastActive||p.created,due)+7*DAY;
}
export function coverage(s,now=Date.now()){
 return s.pairs.filter(p=>!p.retired).map(p=>{
  const paths=s.paths.filter(x=>x.pair===p.id);
  const completed=new Set(),reserved=new Set(),matched=new Set(),experimentalReserved=new Set();
  for(const q of paths){const ts=pathTasks(s,q);const c=ts.find(t=>t.kind==='BOTH'&&!t.repeat);
   if(valid(c))completed.add(q.reviewer);else if(c&&['pending','open'].includes(c.status)&&recent(s,q,now))reserved.add(q.reviewer);
   if(donePath(s,q))matched.add(q.reviewer);else if(isExperiment(q)&&ts.some(t=>['pending','open'].includes(t.status))&&recent(s,q,now))experimentalReserved.add(q.reviewer);
  }
  for(const r of completed)reserved.delete(r);for(const r of matched)experimentalReserved.delete(r);
  return {...p,completed:completed.size,reserved:reserved.size,matched:matched.size,experimentalReserved:experimentalReserved.size};
 })
}
function sequence(s,rid,retrospective,rng){
 const inds=retrospective?[4,5]:[0,1,2,3,4,5];const counts=inds.map(i=>({i,weight:1/(1+s.paths.filter(p=>p.sequence===i&&p.cohort!=='retrospective').length+4*s.paths.filter(p=>p.reviewer===rid&&p.sequence===i).length)}));
 return weighted(counts.map(x=>({value:x.i,weight:x.weight})),rng)
}
function weighted(list,r){let n=r()*list.reduce((a,x)=>a+x.weight,0);for(const x of list){n-=x.weight;if(n<0)return x.value}return list.at(-1)?.value;}
function addTask(s,p,kind,pos,repeat,washDays){const t={id:uid(),path:p.id,pair:p.pair,reviewer:p.reviewer,kind,position:pos,repeat,washDays,status:'pending',served:[],recognition:null};s.tasks.push(t);return t}
function create(s,rid,pair,cohort,now,rng,optional=false){
 const seq=cohort==='conventional'?null:sequence(s,rid,false,rng);
 const p={id:uid(),reviewer:rid,pair:pair.id,cohort,sequence:seq,created:now,optional,promotionWash:rngInt(s.settings.washMin,s.settings.washMax,rng)};
 s.paths.push(p);const kinds=seq===null?['BOTH']:SEQUENCES[seq];kinds.forEach((k,i)=>addTask(s,p,k,i,false,i?rngInt(s.settings.washMin,s.settings.washMax,rng):0));
 const baseline=targets(s,rid);
 // Randomly plan repeat on initial nonexperimental pairs; ensure enough opportunities as quota approaches.
 const repeatCount=s.tasks.filter(t=>t.reviewer===rid&&t.repeat).length;
 const ordinary=assigned(s,rid).filter(p=>p.cohort==='conventional'&&!p.optional).length;
 if(!optional&&cohort==='conventional'&&repeatCount<s.settings.repeats&&now+s.settings.washMax*DAY<=end(s)&&rng()<Math.min(1,(s.settings.repeats-repeatCount)/Math.max(1,baseline.conventional-baseline.experimental-ordinary+1))){
  addTask(s,p,'BOTH',1,true,rngInt(s.settings.washMin,s.settings.washMax,rng));
 }
 log(s,rid,'path_created',{id:p.id,pair:p.pair,cohort,sequence:seq,optional},now);return p;
}
export function targets(s,rid){return {conventional:Math.ceil(s.pairs.length*s.settings.coverage/s.settings.reviewers),experimental:Math.ceil(s.pairs.filter(p=>p.core).length*s.settings.coverage/s.settings.reviewers),repeats:s.settings.repeats}}
function eligible(s,p,now){const ts=pathTasks(s,p);const t=ts.find(t=>t.status==='pending');if(!t)return null;const previous=ts[t.position-1];if(t.position>0&&previous?.status!=='done')return null;const due=previous?Math.max(previous.completed,previous.lastServed||0)+t.washDays*DAY:0;return {t,due}}
function exposure(s,t){const prior=s.tasks.filter(x=>x.reviewer===t.reviewer&&x.id!==t.id&&x.served.length&&x.opened<=t.opened);
 const pair=s.pairs.find(x=>x.id===t.pair),same=prior.filter(x=>x.pair===t.pair), patient=prior.filter(x=>s.pairs.find(p=>p.id===x.pair)?.patient===pair.patient);
 const seen=[...new Set(same.flatMap(x=>x.served))];return {exactSeen:views(t.kind).filter(v=>seen.includes(v)),samePair:same.length>0,samePatient:patient.length>0,previousExposure:same.length?Math.max(...same.map(x=>x.lastServed||x.opened)):null,unrelated:same.length?prior.filter(x=>x.completed>Math.max(...same.map(x=>x.completed||x.opened))&&s.pairs.find(p=>p.id===x.pair)?.patient!==pair.patient).length:null};
}
function open(s,t,now){t.status='open';t.opened=now;t.exposure=exposure(s,t);t.positionInStudy=taskDone(s,t.reviewer).length+1;log(s,t.reviewer,'presented',{task:t.id,kind:t.kind,exposure:t.exposure},now);return t;}
export function next(s,rid,now=Date.now(),optional=false,rng=Math.random){
 if(s.status!=='active'||now>=end(s))return {state:'closed'};
 const r=s.reviewers.find(x=>x.id===rid);if(!r||r.status!=='active')return {state:'closed'};r.lastActive=now;
 const pendingProbe=s.tasks.find(t=>t.reviewer===rid&&t.recognition?.asked&&!t.recognition.answer);if(pendingProbe)return {state:'recognition',task:pendingProbe};
 const availablePairs=s.pairs.filter(p=>!p.retired), ids=new Set(availablePairs.map(p=>p.id));
 const prior=assigned(s,rid),openTask=s.tasks.find(t=>t.reviewer===rid&&t.status==='open'&&ids.has(t.pair));if(openTask)return {state:'task',task:openTask};
 const tar=targets(s,rid),base=prior.filter(p=>!p.optional),baseExp=base.filter(p=>p.cohort==='core').length;
 const allDue=prior.filter(p=>ids.has(p.pair)).map(p=>({p,e:eligible(s,p,now)})).filter(x=>x.e);
 const due=allDue.filter(x=>x.e.due<=now), wait=allDue.filter(x=>x.e.due>now).map(x=>x.e.due);
 const cov=coverage(s,now), unseen=cov.filter(p=>!prior.some(q=>q.pair===p.id));
 const canStart=now+2*s.settings.washMax*DAY<=end(s), needBase=base.length<tar.conventional, needExp=baseExp<tar.experimental;
 const recentTasks=taskDone(s,rid).slice(-5),repeatRatio=recentTasks.filter(t=>t.exposure?.samePair).length/Math.max(1,recentTasks.length);
 const candidates=[];
 const add=(type,weight,value)=>{if(weight>0)candidates.push({value:{type,value},weight})};
 const dueBase=due.filter(x=>!x.p.optional&&!x.p.supplemental),dueExtra=due.filter(x=>x.p.optional||x.p.supplemental);
 const follow=dueBase.length?dueBase:optional?dueExtra:[];
 if(follow.length)add('follow',s.settings.mix&&repeatRatio>=.4?1:4,follow);
 const overdueCore=unseen.filter(p=>p.core&&p.matched+p.experimentalReserved<s.settings.coverage);
 const normal=unseen.filter(p=>p.completed+p.reserved<s.settings.coverage&&(!p.core||!canStart));
 const ordinary=normal.filter(p=>!p.core), coreFallback=normal.filter(p=>p.core);
 if(needBase){
  if(canStart&&overdueCore.length&&(needExp||!ordinary.length))add('core',Math.max(.5,2*(tar.experimental-baseExp)/Math.max(1,tar.conventional-base.length)),overdueCore);
  if((ordinary.length||coreFallback.length)&&(!needExp||!canStart||!overdueCore.length||tar.conventional-base.length>tar.experimental-baseExp))add('ordinary',3,ordinary.length?ordinary:coreFallback);
  // If fast peers already covered all images, offers a prospective paired pathway or useful unscored assignment.
  if(!ordinary.length&&!coreFallback.length&&canStart&&overdueCore.length)add('core',3,overdueCore);
 }
 if(optional){
  if(dueExtra.length&&!dueBase.length&&!follow.length)add('follow',4,dueExtra);
  if(normal.length&&!needBase)add('ordinary',6,normal);
  if(canStart&&overdueCore.length&&!needBase&&prior.filter(p=>(p.optional||p.supplemental)&&isExperiment(p)&&eligible(s,p,now)).length<s.settings.maxOpen)add('core',5,overdueCore);
  const unfinished=prior.filter(p=>(p.optional||p.supplemental)&&isExperiment(p)&&eligible(s,p,now)).length;
  if(s.expansion&&unfinished<s.settings.maxOpen&&!normal.length&&!overdueCore.length){
   if(s.settings.prospective&&canStart){const u=unseen.filter(p=>p.matched+p.experimentalReserved<s.settings.coverage);if(u.length)add('prospective',3,u)}
   if(s.settings.retrospective){const u=prior.filter(p=>p.cohort==='conventional'&&ids.has(p.pair)&&!pathTasks(s,p).some(t=>t.repeat||t.recognition?.asked)&&valid(pathTasks(s,p)[0])&&now>=Math.max(pathTasks(s,p)[0].completed,pathTasks(s,p)[0].lastServed||0)+p.promotionWash*DAY&&now+s.settings.washMax*DAY<=end(s)&&cov.find(x=>x.id===p.pair)?.matched+cov.find(x=>x.id===p.pair)?.experimentalReserved<s.settings.coverage);if(u.length)add('retro',1,u)}
  }
 }
 // Recover unfilled repeat quota when ordinary first encounters were exhausted.
 const repeatCount=s.tasks.filter(t=>t.reviewer===rid&&t.repeat).length;
 if(repeatCount<tar.repeats&&now<=end(s)){const u=prior.filter(p=>p.cohort==='conventional'&&ids.has(p.pair)&&pathTasks(s,p).length===1&&valid(pathTasks(s,p)[0])&&now>=Math.max(pathTasks(s,p)[0].completed,pathTasks(s,p)[0].lastServed||0)+p.promotionWash*DAY);if(u.length)add('repeat',1,u)}
 if(!candidates.length)return {state:wait.length?'wait':'complete',nextAt:wait.length?Math.min(...wait):null,optionalAvailable:!optional};
 const chosen=weighted(candidates,rng);let t;
 if(chosen.type==='follow'){t=pick(chosen.value,rng).e.t}
 else if(chosen.type==='retro'){const p=pick(chosen.value,rng);p.cohort='retrospective';p.sequence=sequence(s,rid,true,rng);p.promotedAt=now;p.supplemental=true;const seq=SEQUENCES[p.sequence];t=addTask(s,p,seq[1],1,false,p.promotionWash);addTask(s,p,seq[2],2,false,rngInt(s.settings.washMin,s.settings.washMax,rng));log(s,rid,'retrospective_promotion',{path:p.id},now)}
 else if(chosen.type==='repeat'){const p=pick(chosen.value,rng);t=addTask(s,p,'BOTH',1,true,p.promotionWash)}
 else {
  // Favor missing coverage, matching an already partially covered experiment and a diverse co-reviewer graph.
  const latest=recentTasks.slice(-3).map(t=>s.pairs.find(p=>p.id===t.pair)?.patient);
  const overlaps=new Map();for(const q of prior)for(const y of s.paths)if(y.pair===q.pair&&y.reviewer!==rid)overlaps.set(y.reviewer,(overlaps.get(y.reviewer)||0)+1);const options=chosen.value.map(p=>{let weight=p.completed===0?3:p.completed===1?2:1;if(chosen.type==='prospective'&&p.matched===1)weight*=2;if(latest.includes(p.patient))weight*=.2;const peers=s.paths.filter(q=>q.pair===p.id&&q.reviewer!==rid).map(q=>q.reviewer);for(const peer of peers){const overlap=overlaps.get(peer)||0;weight/=1+overlap*.15}return {value:p,weight}});
  const pair=weighted(options,rng),cohort=chosen.type==='ordinary'?'conventional':chosen.type;
  const p=create(s,rid,pair,cohort,now,rng,!needBase||cohort==='prospective');t=pathTasks(s,p)[0];
 }
 return {state:'task',task:open(s,t,now)};
}
export function submit(s,rid,id,scores,note,now=Date.now(),rng=Math.random){
 const t=s.tasks.find(t=>t.id===id&&t.reviewer===rid);if(!t)throw Error('Assessment not found.');
 if(t.status==='done')return t;
 if(s.status!=='active'||now>=end(s)||t.status!=='open'||s.pairs.find(p=>p.id===t.pair)?.retired)throw Error('Assessment unavailable.');
 const cs=cortices(t.kind);if(Object.keys(scores||{}).length!==cs.length||!cs.every(c=>[1,2,3,4,'NA'].includes(scores[c])))throw Error('Score every cortex.');
 if(!views(t.kind).every(v=>t.served.includes(v)))throw Error('Load all radiographs before submitting.');
 if(Object.values(scores).includes('NA')&&!String(note||'').trim())throw Error('Explain any N/A score.');
 t.scores=scores;t.note=String(note||'').trim().slice(0,1000);t.status='done';t.completed=now;s.reviewers.find(r=>r.id===rid).lastActive=now;
 const old=s.tasks.filter(x=>x.reviewer===rid&&x.recognition?.asked),p=s.paths.find(p=>p.id===t.path),terminal=pathTasks(s,p).every(t=>t.status==='done'),exp=t.exposure;
 const category=exp?.exactSeen.length===views(t.kind).length?'seen':!exp?.samePatient&&!exp?.samePair?'new':null;
 const target=category==='seen'?s.settings.recognitionSeen:s.settings.recognitionNew;const count=old.filter(x=>x.recognition.category===category).length;
 if(s.settings.recognition&&t.positionInStudy>15&&terminal&&category&&count<target&&!old.some(x=>x.pair===t.pair)&&!old.some(x=>t.positionInStudy-x.positionInStudy<4)){
  const remaining=category==='new'?Math.max(1,targets(s,rid).conventional-assigned(s,rid).length):Math.max(1,targets(s,rid).experimental+targets(s,rid).repeats-taskDone(s,rid).filter(x=>x.exposure?.samePair).length);
  if(rng()<Math.min(1,Math.max(.18,(target-count)/remaining*2)))t.recognition={asked:true,category,answer:null};
 }
 log(s,rid,'submitted',{task:id},now);return t;
}
export function answer(s,rid,id,answer){const t=s.tasks.find(t=>t.id===id&&t.reviewer===rid);if(!t?.recognition?.asked||!['yes','no','unsure','skipped'].includes(answer))throw Error('Invalid response.');if(!t.recognition.answer){t.recognition.answer=answer;t.recognition.answeredAt=Date.now();log(s,rid,'recognition_answered',{task:id});}return t}
export function progress(s,rid,now=Date.now()){
 const t=targets(s,rid),done=taskDone(s,rid),p=assigned(s,rid);return {done:done.length,planned:t.conventional+2*t.experimental+t.repeats,today:done.filter(x=>now-x.completed<DAY).length,daily:s.settings.daily,waiting:p.map(p=>eligible(s,p,now)?.due).filter(x=>x>now).sort((a,b)=>a-b)[0]||null,status:s.status,pilot:s.pilot};
}
