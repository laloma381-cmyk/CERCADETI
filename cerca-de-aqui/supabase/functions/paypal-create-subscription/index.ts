import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const prices:Record<string,Record<number,number>>={business_profile:{1:6,3:15,6:27,12:48},ad_free:{1:1.99,3:4.99,6:8.99,12:14.99}};
const labels:Record<string,string>={business_profile:"Perfil ampliado negocio",ad_free:"Navegación sin anuncios"};
const base=Deno.env.get("PAYPAL_ENV")==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com";
async function paypalToken(){const id=Deno.env.get("PAYPAL_CLIENT_ID"),secret=Deno.env.get("PAYPAL_CLIENT_SECRET");if(!id||!secret)throw new Error("Configura PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET en Supabase.");const r=await fetch(base+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(id+":"+secret),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});const d=await r.json();if(!r.ok)throw new Error(d.error_description||"No se pudo autenticar con PayPal.");return d.access_token as string;}
async function paypalRequest(path:string,token:string,body?:unknown){const r=await fetch(base+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","PayPal-Request-Id":crypto.randomUUID()},body:body?JSON.stringify(body):undefined});const data=r.status===204?{}:await r.json();if(!r.ok)throw new Error(data.message||data.name||"PayPal no pudo completar la operación.");return data;}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  if(req.method!=="POST")return new Response(JSON.stringify({error:"Método no permitido"}),{status:405,headers:cors});
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const client=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user)return new Response(JSON.stringify({error:"Inicia sesión antes de contratar."}),{status:401,headers:cors});
  const {product,months}=await req.json(),period=Number(months),amount=prices[product]?.[period];
  if(!amount)return new Response(JSON.stringify({error:"Plan o periodo no válido."}),{status:400,headers:cors});
  const admin=createClient(url,service);
  const {data:current,error:currentError}=await admin.from("cerca_subscriptions").select("id,expires_at").eq("user_id",user.id).eq("product_code",product).in("status",["active","cancelled"]).gt("expires_at",new Date().toISOString()).limit(1).maybeSingle();
  if(currentError)throw currentError;
  if(current)return new Response(JSON.stringify({error:"Ya tienes este plan activo. Cancela la renovación antes de contratar otro periodo."}),{status:409,headers:cors});
  const token=await paypalToken();
  let {data:productRow}=await admin.from("cerca_paypal_products").select("paypal_product_id").eq("product_code",product).maybeSingle();
  if(!productRow){
   const created=await paypalRequest("/v1/catalogs/products",token,{name:"Cerca de Ti · "+labels[product],description:labels[product]+" para la plataforma Cerca de Ti",type:"SERVICE",category:"SOFTWARE"});
   const inserted=await admin.from("cerca_paypal_products").insert({product_code:product,paypal_product_id:created.id});
   if(inserted.error){const retry=await admin.from("cerca_paypal_products").select("paypal_product_id").eq("product_code",product).single();if(retry.error)throw inserted.error;productRow=retry.data;}else productRow={paypal_product_id:created.id};
  }
  let {data:planRow}=await admin.from("cerca_paypal_catalog").select("paypal_plan_id,paypal_product_id").eq("product_code",product).eq("period_months",period).maybeSingle();
  if(!planRow){
   const created=await paypalRequest("/v1/billing/plans",token,{product_id:productRow.paypal_product_id,name:labels[product]+" · "+period+" meses",description:labels[product]+" · "+period+" meses · "+amount.toFixed(2)+" EUR por periodo",billing_cycles:[{frequency:{interval_unit:"MONTH",interval_count:period},tenure_type:"REGULAR",sequence:1,total_cycles:0,pricing_scheme:{fixed_price:{value:amount.toFixed(2),currency_code:"EUR"}}}],payment_preferences:{auto_bill_outstanding:true,payment_failure_threshold:1}});
   if(created.status==="CREATED")await paypalRequest("/v1/billing/plans/"+created.id+"/activate",token,{});
   const inserted=await admin.from("cerca_paypal_catalog").insert({product_code:product,period_months:period,amount_eur:amount,paypal_product_id:productRow.paypal_product_id,paypal_plan_id:created.id});
   if(inserted.error){const retry=await admin.from("cerca_paypal_catalog").select("paypal_plan_id,paypal_product_id").eq("product_code",product).eq("period_months",period).single();if(retry.error)throw inserted.error;planRow=retry.data;}else planRow={paypal_plan_id:created.id,paypal_product_id:productRow.paypal_product_id};
  }
  const origin=Deno.env.get("PUBLIC_SITE_URL")||"https://laloma381-cmyk.github.io/CERCADETI/";
  const safeOrigin=new URL(origin);if(safeOrigin.protocol!=="https:"&&Deno.env.get("PAYPAL_ENV")==="live")throw new Error("PUBLIC_SITE_URL debe usar HTTPS en producción.");
  const siteBase=safeOrigin.href.endsWith("/")?safeOrigin.href:safeOrigin.href+"/";
  const subscription=await paypalRequest("/v1/billing/subscriptions",token,{plan_id:planRow.paypal_plan_id,custom_id:user.id,subscriber:user.email?{email_address:user.email}:undefined,application_context:{brand_name:"Cerca de Ti",locale:"es-ES",shipping_preference:"NO_SHIPPING",user_action:"SUBSCRIBE_NOW",return_url:new URL("contrata.html?subscription=approved",siteBase).toString(),cancel_url:new URL("contrata.html?subscription=cancelled",siteBase).toString()}});
  const pending=await admin.from("cerca_subscriptions").upsert({user_id:user.id,product_code:product,period_months:period,amount_eur:amount,currency:"EUR",paypal_subscription_id:subscription.id,paypal_plan_id:planRow.paypal_plan_id,status:"pending",starts_at:new Date().toISOString(),expires_at:null,updated_at:new Date().toISOString()},{onConflict:"paypal_subscription_id"});
  if(pending.error)throw pending.error;
  return new Response(JSON.stringify({subscriptionId:subscription.id}),{headers:cors});
 }catch(e){return new Response(JSON.stringify({error:e.message||"No se pudo iniciar la suscripción PayPal."}),{status:500,headers:cors});}
});
