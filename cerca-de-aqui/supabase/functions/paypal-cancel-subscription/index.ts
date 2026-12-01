import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const base=Deno.env.get("PAYPAL_ENV")==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com";
async function token(){const id=Deno.env.get("PAYPAL_CLIENT_ID"),secret=Deno.env.get("PAYPAL_CLIENT_SECRET");if(!id||!secret)throw new Error("Faltan las credenciales de PayPal en Supabase.");const r=await fetch(base+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(id+":"+secret),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});const d=await r.json();if(!r.ok)throw new Error("No se pudo autenticar con PayPal.");return d.access_token as string;}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  if(req.method!=="POST")return new Response(JSON.stringify({error:"Método no permitido"}),{status:405,headers:cors});
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const client=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}}),{data:{user},error}=await client.auth.getUser();
  if(error||!user)return new Response(JSON.stringify({error:"Inicia sesión para gestionar tu suscripción."}),{status:401,headers:cors});
  const {product}=await req.json();if(!["business_profile","ad_free"].includes(product))return new Response(JSON.stringify({error:"Plan no válido."}),{status:400,headers:cors});
  const admin=createClient(url,service),{data:sub,error:lookupError}=await admin.from("cerca_subscriptions").select("id,paypal_subscription_id,expires_at,status").eq("user_id",user.id).eq("product_code",product).eq("status","active").not("paypal_subscription_id","is",null).order("expires_at",{ascending:false}).limit(1).maybeSingle();
  if(lookupError)throw lookupError;if(!sub)return new Response(JSON.stringify({error:"No hay una suscripción activa que cancelar."}),{status:404,headers:cors});
  const access=await token(),response=await fetch(base+"/v1/billing/subscriptions/"+encodeURIComponent(sub.paypal_subscription_id)+"/cancel",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json","PayPal-Request-Id":crypto.randomUUID()},body:JSON.stringify({reason:"Cancelada por el cliente desde Cerca de Ti."})});
  if(!response.ok&&response.status!==204){const err=await response.json();throw new Error(err.message||"PayPal no pudo cancelar la renovación.");}
  const {error:updateError}=await admin.from("cerca_subscriptions").update({status:"cancelled",updated_at:new Date().toISOString()}).eq("id",sub.id);
  if(updateError)throw updateError;
  return new Response(JSON.stringify({success:true,accessUntil:sub.expires_at}),{headers:cors});
 }catch(e){return new Response(JSON.stringify({error:e.message||"No se pudo cancelar la suscripción."}),{status:500,headers:cors});}
});
