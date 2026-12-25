import postgres from 'npm:postgres@3.4.7';
import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { createHandler } from './handler.js';
const get=k=>Deno.env.get(k);
const url=get('SUPABASE_URL');
const secretKeys=()=>{try{return Object.values(JSON.parse(get('SUPABASE_SECRET_KEYS')||'{}'))[0]}catch{return undefined}};
const serviceKey=get('SUPABASE_SERVICE_ROLE_KEY')||secretKeys();
const databaseUrl=get('FRACTURESCORE_DATABASE_URL')||get('SUPABASE_DB_URL');
const adminEmail=get('ADMIN_EMAIL');
const siteOrigin=get('SITE_ORIGIN');
if(!url||!serviceKey||!databaseUrl||!adminEmail||!siteOrigin)throw new Error('Configure ADMIN_EMAIL, SITE_ORIGIN and Supabase server environment.');
const client=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const sql=postgres(databaseUrl,{prepare:false,max:2,idle_timeout:20,connect_timeout:10});
const storage=client.storage.from('fracturescore-radiographs-v3');
const bucket={
  async put(key,body,options){const {error}=await storage.upload(key,body,{contentType:options.httpMetadata.contentType,upsert:false});if(error)throw error;},
  async get(key){const {data,error}=await storage.download(key);if(error||!data)return null;return {body:data,httpMetadata:{contentType:data.type||'image/jpeg'}};},
  async delete(keys){const {error}=await storage.remove([].concat(keys));if(error)throw error;}
};
const transaction=async fn=>{
  let rejectedResponse;
  try{
    return await sql.begin(async tx=>{
      const query=async(text,args)=>{const rows=await tx.unsafe(text,args);return {rows:Array.from(rows),count:rows.count};};
      const response=await fn(query);
      if(response.status>=400){rejectedResponse=response;throw new Error('ROLLBACK_RESPONSE');}
      return response;
    });
  }catch(e){if(rejectedResponse)return rejectedResponse;throw e;}
};
Deno.serve(createHandler({
  getUser:async token=>{const {data,error}=await client.auth.getUser(token);if(error||!data.user)return null;return data.user;},
  transaction,bucket,adminEmail,pilotMode:get('FRACTURESCORE_PILOT_MODE')==='true',origins:[siteOrigin,get('LOCAL_ORIGIN')].filter(Boolean)
}));
