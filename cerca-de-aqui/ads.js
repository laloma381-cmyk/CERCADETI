import { ADS_CONFIG } from "./ads-config.js";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function adsFree(){return window.cercaHasNoAds===true;}
function adCard(a){
 const img=/^https:\/\//.test(String(a.image||""))?'<img class="business-photo" src="'+esc(a.image)+'" alt="" loading="lazy" style="height:120px;object-fit:cover">':"";
 return '<article class="business-card" style="border:1px dashed #cfd3ea;background:#fafaff"><div class="business-card-content"><span class="business-tag" style="background:#eef;color:#5548e8">Publicidad'+(a.advertiser?' · '+esc(a.advertiser):"")+'</span>'+img+'<h3>'+esc(a.title)+'</h3>'+(a.text?'<p class="business-meta">'+esc(a.text)+'</p>':"")+'</div><div class="business-actions" style="grid-template-columns:1fr"><a href="'+esc(a.url)+'" target="_blank" rel="sponsored noopener noreferrer">Ver oferta →</a></div></article>';
}
export function withAds(cards){
 const ads=(ADS_CONFIG.ads||[]).filter(a=>a&&a.title&&/^https:\/\//.test(String(a.url||"")));
 const every=Math.max(2,Number(ADS_CONFIG.every)||5);
 if(!ADS_CONFIG.enabled||adsFree()||!ads.length)return cards.join("");
 const out=[];cards.forEach((card,i)=>{out.push(card);if((i+1)%every===0&&i<cards.length-1)out.push(adCard(ads[Math.floor(i/every)%ads.length]));});
 if(cards.length<=every&&cards.length>=2)out.push(adCard(ads[0]));
 return out.join("");
}
export function mountAdBanner(target="#adBanner"){
 const host=typeof target==="string"?document.querySelector(target):target;if(!host)return;
 if(adsFree()||!ADS_CONFIG.enabled){host.replaceChildren();host.hidden=true;return;}
 host.hidden=false;
 if(ADS_CONFIG.adsenseClient&&ADS_CONFIG.adsenseSlot){
  host.innerHTML='<ins class="adsbygoogle" style="display:block" data-ad-client="'+esc(ADS_CONFIG.adsenseClient)+'" data-ad-slot="'+esc(ADS_CONFIG.adsenseSlot)+'" data-ad-format="auto" data-full-width-responsive="true"></ins>';
  if(!document.querySelector("script[data-cerca-adsense]")){const s=document.createElement("script");s.async=true;s.crossOrigin="anonymous";s.dataset.cercaAdsense="true";s.src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client="+encodeURIComponent(ADS_CONFIG.adsenseClient);document.head.appendChild(s);}
  try{(window.adsbygoogle=window.adsbygoogle||[]).push({});}catch(e){console.warn("AdSense pendiente",e);}return;
 }
 host.innerHTML='<a class="cerca-ad-fallback" href="'+esc(ADS_CONFIG.plansUrl)+'"><span>PUBLICIDAD</span><strong>'+esc(ADS_CONFIG.fallbackText)+'</strong><span>Ver planes →</span></a>';
}
export function refreshAdBanner(){mountAdBanner("#adBanner");}
