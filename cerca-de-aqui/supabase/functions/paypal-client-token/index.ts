import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const base=Deno.env.get("PAYPAL_ENV")==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com";
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  if(req.method!=="POST")return new Response(JSON.stringify({error:"Método no permitido"}),{status:405,headers:cors});
  const client=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user)return new Response(JSON.stringify({error:"Inicia sesión para pagar con tarjeta."}),{status:401,headers:cors});
  const id=Deno.env.get("PAYPAL_CLIENT_ID"),secret=Deno.env.get("PAYPAL_CLIENT_SECRET");
  if(!id||!secret)throw new Error("Faltan las credenciales de PayPal en Supabase.");
  const response=await fetch(base+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(id+":"+secret),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials&response_type=client_token&intent=sdk_init"});
  const data=await response.json();
  if(!response.ok||!data.access_token)throw new Error(data.error_description||"PayPal no pudo generar el token seguro de tarjeta.");
  return new Response(JSON.stringify({accessToken:data.access_token}),{headers:cors});
 }catch(error){return new Response(JSON.stringify({error:error.message||"Error al preparar el pago con tarjeta."}),{status:500,headers:cors});}
});
