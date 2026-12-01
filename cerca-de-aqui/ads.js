import { ADS_CONFIG } from "./ads-config.js";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function mountAdBanner(target="#adBanner"){
 const host=typeof target==="string"?document.querySelector(target):target;if(!host)return;
 if(window.cercaHasNoAds===true||!ADS_CONFIG.enabled){host.replaceChildren();host.hidden=true;return;}
 host.hidden=false;
 if(ADS_CONFIG.adsenseClient&&ADS_CONFIG.adsenseSlot){
  host.innerHTML='<ins class="adsbygoogle" style="display:block" data-ad-client="'+esc(ADS_CONFIG.adsenseClient)+'" data-ad-slot="'+esc(ADS_CONFIG.adsenseSlot)+'" data-ad-format="auto" data-full-width-responsive="true"></ins>';
  if(!document.querySelector("script[data-cerca-adsense]")){const s=document.createElement("script");s.async=true;s.crossOrigin="anonymous";s.dataset.cercaAdsense="true";s.src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client="+encodeURIComponent(ADS_CONFIG.adsenseClient);document.head.appendChild(s);}
  try{(window.adsbygoogle=window.adsbygoogle||[]).push({});}catch(e){console.warn("AdSense pendiente",e);}return;
 }
 host.innerHTML='<a class="cerca-ad-fallback" href="'+esc(ADS_CONFIG.plansUrl)+'"><span>PUBLICIDAD</span><strong>'+esc(ADS_CONFIG.fallbackText)+'</strong><span>Ver planes →</span></a>';
}
export function refreshAdBanner(){mountAdBanner("#adBanner");}

// Compatibilidad con directory.js: mantiene las fichas del directorio y deja el banner
// propio/AdSense en el punto de montaje independiente del diseño.
export function withAds(cards) {
  if (window.cercaHasNoAds === true) return cards.join("");
  return cards.join("");
}
