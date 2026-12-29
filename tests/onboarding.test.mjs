import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync,existsSync } from 'node:fs';
const read=name=>readFileSync(new URL('../docs/'+name,import.meta.url),'utf8');
const code='testinvitation0123456789';
const store=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
function client({href='https://example.github.io/FractureScore-Research/?reviewer=1&welcome=1#invite='+code,local=store(),session=store(),installed=false,ua='iPhone',reset=false}={}){
 const location=new URL(href),events={};
 const ctx=vm.createContext({URL,URLSearchParams,Date,JSON,atob,location,localStorage:local,sessionStorage:session,navigator:{userAgent:ua,standalone:installed},history:{replaceState:(_s,_t,u)=>{location.href=new URL(u,location).href}},matchMedia:q=>({matches:installed&&q.includes('standalone')}),addEventListener:(n,fn)=>{events[n]=fn},FRACTURESCORE_CONFIG:{SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'sb_publishable_test'}});
 ctx.window=ctx;vm.runInContext(read('auth.js'),ctx);vm.runInContext(read('install.js'),ctx);return {ctx,local,session,location,events,auth:ctx.FSAuth,install:ctx.FSInstall};
}
function mockContainer(){const elements=new Map();return {innerHTML:'',querySelector(id){if(!elements.has(id))elements.set(id,{value:'',textContent:'',focus(){},select(){}});return elements.get(id)}}}
test('new invitation shows a single four-step guide; device switching and continue persist dismissal',()=>{
 const c=client();assert.equal(c.auth.invite(),code);assert.equal(c.install.shouldShow(),true);
 const root=mockContainer();let next=0;c.install.show(root,()=>next++);
 assert.match(root.innerHTML,/Safari/);assert.equal(root.innerHTML.match(/class="install-number"/g).length,4);assert.match(root.innerHTML,/Copy code/);
 root.querySelector('#device-android').onclick();assert.match(root.innerHTML,/Chrome/);assert.match(root.innerHTML,/Confirm installation/);
 root.querySelector('#install-finish').onclick();assert.equal(next,1);
 assert.equal(client({local:c.local,session:store()}).install.shouldShow(),false);
});
test('installed launch and admin route skip guide even with separate storage',()=>{
 const c=client({href:'https://example.github.io/FractureScore-Research/?reviewer=1',installed:true});
 assert.equal(c.install.shouldShow(),false);assert.equal(c.auth.invite(),'');
 c.auth.setInvite(code);assert.equal(c.auth.invite(),code);c.auth.clearInvite();assert.equal(c.auth.invite(),'');
 const a=client({href:'https://example.github.io/FractureScore-Research/'});assert.equal(a.install.reviewerRoute(),false);assert.equal(a.install.shouldShow(),false);
});
test('one-time invite is retained across a new browser session and wiped on redemption',()=>{
 const c=client();const reopened=client({href:'https://example.github.io/FractureScore-Research/?reviewer=1',local:c.local});
 assert.equal(reopened.auth.invite(),code);assert.equal(c.location.hash,'#invite='+code);
 c.auth.clearInvite();assert.equal(c.location.hash,'');assert.equal(c.auth.invite(),'');
 assert.equal(client({href:reopened.location.href,local:c.local}).auth.invite(),'');
});
test('manifest is scoped to reviewer entry and service worker has no persistent cache',()=>{
 const m=JSON.parse(read('manifest.webmanifest'));assert.equal(m.start_url,'./?reviewer=1');assert.equal(m.scope,'./');assert.equal(m.display,'standalone');
 for(const icon of m.icons)assert(existsSync(new URL('../docs/'+icon.src,import.meta.url)));
 assert(!read('sw.js').includes('caches.'));assert.match(read('sw.js'),/cache:'no-store'/);
});
test('reviewer init automatically redeems only for an authenticated non-admin unlinked account',async()=>{
 const source=read('app.js'),start=source.indexOf('function reviewerUrl()'),end=source.indexOf('// Images are fetched',start);
 for(const mode of ['new','linked','admin','missing']){
  const calls=[],person={admin:mode==='admin',reviewer:mode==='linked'?{name:'Test'}:null};
  const ctx=vm.createContext({FSAuth:{base:{href:'https://example.github.io/FractureScore-Research/'},configured:()=>true,hasSession:()=>true,resetMode:()=>false,invite:()=>mode==='missing'?'':code,clearInvite:()=>calls.push('clear')},FSInstall:{shouldShow:()=>false,reviewerRoute:()=>true,markDone:()=>calls.push('done')},history:{replaceState:()=>{}},api:async(path,body)=>{calls.push(path);if(path==='redeem'){assert.equal(body.code,code);person.reviewer={name:'Test'}}return person},me:null,reviewerHome:async()=>calls.push('home')});
  vm.runInContext(source.slice(start,end),ctx);ctx.redeem=()=>calls.push('manual');
  await ctx.init();
  assert.equal(calls.includes('redeem'),mode==='new');
  assert.equal(calls.includes('home'),mode==='new'||mode==='linked');
  assert.equal(calls.includes('manual'),mode==='admin'||mode==='missing');
 }
});
