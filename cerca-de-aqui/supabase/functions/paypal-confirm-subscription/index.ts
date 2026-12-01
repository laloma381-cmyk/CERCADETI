import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const prices:Record<string,Record<number,number>>={business_profile:{1:6,3:15,6:27,12:48},ad_free:{1:1.99,3:4.99,6:8.99,12:14.99}};
const base=Deno.env.get("PAYPAL_ENV")==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com";
async function token(){const id=Deno.env.get("PAYPAL_CLIENT_ID"),secret=Deno.env.get("PAYPAL_CLIENT_SECRET");if(!id||!secret)throw new Error("Faltan las credenciales de PayPal en Supabase.");const r=await fetch(base+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(id+":"+secret),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});const d=await r.json();if(!r.ok)throw new Error(d.error_description||"Error de autenticación PayPal.");return d.access_token as string;}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  if(req.method!=="POST")return new Response(JSON.stringify({error:"Método no permitido"}),{status:405,headers:cors});
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const client=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}}),{data:{user},error}=await client.auth.getUser();
  if(error||!user)return new Response(JSON.stringify({error:"Sesión no válida."}),{status:401,headers:cors});
  const {subscriptionId,product,months}=await req.json(),period=Number(months),amount=prices[product]?.[period];
  if(!subscriptionId||!amount)return new Response(JSON.stringify({error:"Suscripción o plan no válido."}),{status:400,headers:cors});
  const admin=createClient(url,service),{data:catalog,error:catalogError}=await admin.from("cerca_paypal_catalog").select("paypal_plan_id").eq("product_code",product).eq("period_months",period).single();
  if(catalogError)throw catalogError;
  const access=await token(),response=await fetch(base+"/v1/billing/subscriptions/"+encodeURIComponent(subscriptionId),{headers:{Authorization:"Bearer "+access}});
  const details=await response.json();
  if(!response.ok)throw new Error(details.message||"No se pudo verificar la suscripción en PayPal.");
  if(details.custom_id!==user.id||details.plan_id!==catalog.paypal_plan_id||details.status!=="ACTIVE")return new Response(JSON.stringify({error:"PayPal todavía no confirma una suscripción activa para esta cuenta y este plan."}),{status:409,headers:cors});
  const starts=details.start_time||new Date().toISOString();
  const fallbackNext=new Date(starts);fallbackNext.setMonth(fallbackNext.getMonth()+period);
  const next=details.billing_info?.next_billing_time||fallbackNext.toISOString();
  const {data:subscription,error:saveError}=await admin.from("cerca_subscriptions").upsert({user_id:user.id,product_code:product,period_months:period,amount_eur:amount,currency:"EUR",paypal_subscription_id:subscriptionId,paypal_plan_id:catalog.paypal_plan_id,payer_id:details.subscriber?.payer_id||null,status:"active",starts_at:starts,expires_at:next,updated_at:new Date().toISOString()},{onConflict:"paypal_subscription_id"}).select("id,product_code,period_months,expires_at,status").single();
  if(saveError)throw saveError;
  return new Response(JSON.stringify({success:true,subscription}),{headers:cors});
 }catch(e){return new Response(JSON.stringify({error:e.message||"No se pudo confirmar la suscripción."}),{status:500,headers:cors});}
});
