import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const base=Deno.env.get("PAYPAL_ENV")==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com";
async function token(){const id=Deno.env.get("PAYPAL_CLIENT_ID"),secret=Deno.env.get("PAYPAL_CLIENT_SECRET");if(!id||!secret)throw new Error("PayPal credentials are not configured.");const r=await fetch(base+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(id+":"+secret),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});const d=await r.json();if(!r.ok)throw new Error("PayPal authentication failed.");return d.access_token as string;}
Deno.serve(async req=>{
 try{
  if(req.method!=="POST")return new Response("Method not allowed",{status:405});
  const webhookId=Deno.env.get("PAYPAL_WEBHOOK_ID");if(!webhookId)throw new Error("PAYPAL_WEBHOOK_ID is not configured.");
  const event=await req.json(),access=await token();
  const verification={auth_algo:req.headers.get("paypal-auth-algo"),cert_url:req.headers.get("paypal-cert-url"),transmission_id:req.headers.get("paypal-transmission-id"),transmission_sig:req.headers.get("paypal-transmission-sig"),transmission_time:req.headers.get("paypal-transmission-time"),webhook_id:webhookId,webhook_event:event};
  const verified=await fetch(base+"/v1/notifications/verify-webhook-signature",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify(verification)}),result=await verified.json();
  if(!verified.ok||result.verification_status!=="SUCCESS")return new Response("Invalid webhook signature",{status:401});
  const resource=event.resource||{},isSale=String(event.event_type||"").startsWith("PAYMENT.SALE."),subscriptionId=isSale?(resource.billing_agreement_id||resource.supplementary_data?.related_ids?.subscription_id||resource.supplementary_data?.related_ids?.billing_agreement_id):resource.id;
  if(!subscriptionId)return new Response(JSON.stringify({received:true,ignored:true}),{status:200,headers:{"Content-Type":"application/json"}});
  const url=Deno.env.get("SUPABASE_URL")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,admin=createClient(url,service);
  const {data:existing,error}=await admin.from("cerca_subscriptions").select("id,status").eq("paypal_subscription_id",subscriptionId).maybeSingle();
  if(error)throw error;if(!existing)return new Response(JSON.stringify({received:true,unknownSubscription:true}),{status:200,headers:{"Content-Type":"application/json"}});
  const types:Record<string,string>={"BILLING.SUBSCRIPTION.ACTIVATED":"active","BILLING.SUBSCRIPTION.CANCELLED":"cancelled","BILLING.SUBSCRIPTION.SUSPENDED":"suspended","BILLING.SUBSCRIPTION.EXPIRED":"expired","PAYMENT.SALE.COMPLETED":"active"};
  let nextStatus=types[event.event_type];if(!nextStatus)return new Response(JSON.stringify({received:true,ignored:true}),{status:200,headers:{"Content-Type":"application/json"}});if(event.event_type==="PAYMENT.SALE.COMPLETED"&&existing.status==="cancelled")nextStatus="cancelled";
  let expiresAt: string|null=null;
  if(nextStatus==="active"){
   const detail=await fetch(base+"/v1/billing/subscriptions/"+encodeURIComponent(subscriptionId),{headers:{Authorization:"Bearer "+access}}),sub=await detail.json();
   if(detail.ok)expiresAt=sub.billing_info?.next_billing_time||null;
  }
  const update:Record<string,unknown>={status:nextStatus,updated_at:new Date().toISOString()};
  if(expiresAt)update.expires_at=expiresAt;
  const {error:updateError}=await admin.from("cerca_subscriptions").update(update).eq("id",existing.id);
  if(updateError)throw updateError;
  return new Response(JSON.stringify({received:true}),{status:200,headers:{"Content-Type":"application/json"}});
 }catch(e){return new Response(JSON.stringify({error:e.message||"Webhook processing failed"}),{status:500,headers:{"Content-Type":"application/json"}});}
});
