/* Supabase Auth transport, using the official Auth REST endpoints.
   Tokens live in sessionStorage (tab-scoped); they never appear in API URLs. */
window.FSAuth=(()=>{
  const c=window.FRACTURESCORE_CONFIG||{};
  const url=String(c.SUPABASE_URL||'').replace(/\/$/,'');
  const key=String(c.SUPABASE_ANON_KEY||'');
  const base=new URL('./',location.href);
  const storageKey='fracturescore.session.v3:'+url;
  const inviteKey='fracturescore.invite.v3:'+url;
  function isSafeKey(k){
    if(k.startsWith('sb_secret_')||!k||k.includes('YOUR_'))return false;
    if(k.startsWith('sb_publishable_'))return true;
    try{const part=k.split('.')[1].replaceAll('-','+').replaceAll('_','/');return JSON.parse(atob(part)).role==='anon'}catch{return false}
  }
  function configured(){return /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)&&!url.includes('YOUR_')&&isSafeKey(key);}
  let session=null,resetMode=false,refreshing=null;
  try{session=JSON.parse(sessionStorage.getItem(storageKey)||'null')}catch{}
  function save(data){
    if(!data?.access_token||!data?.refresh_token)throw Error('No session returned. Confirm your email and sign in.');
    session={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:data.expires_at||Math.floor(Date.now()/1000)+(Number(data.expires_in)||3600)};
    sessionStorage.setItem(storageKey,JSON.stringify(session));return session
  }
  function clear(){session=null;sessionStorage.removeItem(storageKey);}
  // Email confirmation and password recovery use an Auth callback fragment.
  const hash=new URLSearchParams(location.hash.slice(1));
  if(hash.has('invite'))sessionStorage.setItem(inviteKey,hash.get('invite'));
  if(hash.has('access_token')&&hash.has('refresh_token')){
    try{save(Object.fromEntries(hash));resetMode=hash.get('type')==='recovery'}catch{clear()}
    history.replaceState(null,'',location.pathname+location.search);
  }
  async function auth(path,body,method='POST',token=null){
    const headers={apikey:key,'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
    const r=await fetch(url+'/auth/v1/'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
    let data={};try{data=await r.json()}catch{}
    if(!r.ok)throw Error(data.msg||data.message||data.error_description||data.error||'Authentication failed.');
    return data;
  }
  async function signIn(email,password){save(await auth('token?grant_type=password',{email,password}));}
  function redirect(){const target=new URL(base.href);if(new URLSearchParams(location.search).has('reviewer')||sessionStorage.getItem(inviteKey))target.searchParams.set('reviewer','1');return target.href;}
  async function signUp(email,password){
    const response=await auth('signup?redirect_to='+encodeURIComponent(redirect()),{email,password});
    if(response.access_token){save(response);return true}
    return false;
  }
  async function recover(email){await auth('recover?redirect_to='+encodeURIComponent(redirect()),{email});}
  async function changePassword(password){const token=await accessToken();await auth('user',{password},'PUT',token);resetMode=false;}
  async function accessToken(force=false){
    if(!session)throw Error('Sign in required.');
    if(!force&&session.expires_at>Date.now()/1000+60)return session.access_token;
    if(!refreshing)refreshing=(async()=>{try{save(await auth('token?grant_type=refresh_token',{refresh_token:session.refresh_token}));return session.access_token}catch(e){clear();throw Error('Your session expired. Please sign in again.')}finally{refreshing=null}})();
    return refreshing;
  }
  async function authorizedFetch(path,options={}){
    if(!configured())throw Error('Configure the public Supabase project URL and publishable key in docs/config.js.');
    const make=async(force)=>{const headers=new Headers(options.headers||{});headers.set('apikey',key);headers.set('Authorization','Bearer '+await accessToken(force));return fetch(url+'/functions/v1/fracturescore/api/'+path,{...options,headers})};
    let response=await make(false);if(response.status===401&&session)response=await make(true);
    return response;
  }
  async function signOut(){try{if(session)await auth('logout?scope=local',undefined,'POST',session.access_token)}catch{}finally{clear();sessionStorage.removeItem(inviteKey);location.href=base.href}}
  return {configured,base,hasSession:()=>!!session,resetMode:()=>resetMode,signIn,signUp,recover,changePassword,signOut,authorizedFetch,clear,invite:()=>hash.get('invite')||sessionStorage.getItem(inviteKey)||'',clearInvite:()=>sessionStorage.removeItem(inviteKey)};
})();
