import {createDeviceAccessHandler,createDeviceAccessStore} from '../_shared/device-access-handler.ts';
declare const Deno:{env:{get(name:string):string|undefined};serve(handler:(request:Request)=>Promise<Response>):void};
let handler:(request:Request)=>Promise<Response>;
try{
 const origins=new Set((Deno.env.get('MISE_ALLOWED_ORIGINS')||'').split(',').filter(Boolean));
 if(!origins.size||[...origins].some(origin=>new URL(origin).origin!==origin))throw Error('Origins required');
 const extensionOrigins=new Set((Deno.env.get('MISE_EXTENSION_ORIGINS')||'').split(',').map(s=>s.trim()).filter(Boolean));
 handler=createDeviceAccessHandler({store:createDeviceAccessStore(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('MISE_SERVICE_API_KEY')||''),origins,extensionOrigins,portalRecipes:Deno.env.get('MISE_PORTAL_RECIPES')});
}catch{handler=async()=>new Response(JSON.stringify({error:'Screen access is unavailable. Keep the original request and try again.'}),{status:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});}
Deno.serve(handler);
