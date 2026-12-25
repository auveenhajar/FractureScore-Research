import { api } from './backend.js';
import { databaseAdapter } from './postgres-adapter.js';

const error=(message,status)=>Response.json({error:message},{status});
function addCors(response,origin){
  const headers=new Headers(response.headers);
  if(origin)headers.set('Access-Control-Allow-Origin',origin);
  headers.set('Vary','Origin');
  headers.set('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  headers.set('Access-Control-Allow-Headers','authorization, apikey, content-type, x-client-info');
  headers.set('Access-Control-Max-Age','600');
  headers.set('Access-Control-Expose-Headers','content-disposition');
  headers.set('Cache-Control','no-store');
  headers.set('X-Content-Type-Options','nosniff');
  return new Response(response.body,{status:response.status,headers});
}
export function routeFromUrl(url){
  const m=new URL(url).pathname.match(/^(?:\/functions\/v1)?(?:\/fracturescore)?(\/api\/(?:admin|reviewer)\/[a-z-]+|\/api\/(?:me|redeem))\/?$/);
  return m?.[1]??null;
}
// Dependencies are injectable for tests. Only a verified Auth identity is passed to study logic.
export function createHandler({getUser,transaction,bucket,adminEmail,origins,pilotMode=false}){
  const allowed=new Set(origins.filter(Boolean));
  return async req=>{
    const origin=req.headers.get('origin');
    if(origin&&!allowed.has(origin))return error('Origin not allowed. Configure SITE_ORIGIN.',403);
    const finish=r=>addCors(r,origin);
    if(req.method==='OPTIONS')return finish(new Response(null,{status:204}));
    if(!['GET','POST'].includes(req.method))return finish(error('Method not allowed.',405));
    const route=routeFromUrl(req.url);
    if(!route)return finish(error('Not found.',404));
    // No browser-supplied identity headers are accepted.
    const match=(req.headers.get('authorization')||'').match(/^Bearer (\S+)$/i);
    if(!match)return finish(error('Sign in required.',401));
    let user;
    try{user=await getUser(match[1])}catch{return finish(error('Could not verify session.',401))}
    if(!user?.id||!user?.email||!user?.email_confirmed_at)return finish(error('Sign in with a confirmed email.',401));
    try{
      const response=await transaction(async query=>{
        // Single study-wide lock serializes mutations (including initialization).
        // For this small cohort, correctness is preferable to concurrent allocation.
        await query('SET LOCAL search_path TO fracturescore_v3, pg_catalog',[]);
        await query('SELECT pg_advisory_xact_lock(734728932)',[]);
        return api(req,{DB:databaseAdapter(query),BUCKET:bucket,ADMIN_EMAIL:adminEmail,PILOT_MODE:pilotMode===true},{id:user.id,email:user.email},route);
      });
      return finish(response);
    }catch(e){console.error('FractureScore transaction failed:',e?.code||e?.name||'error');return finish(error('The request could not be committed. Retry or contact the coordinator.',500));}
  };
}
