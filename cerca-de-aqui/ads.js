import { ADS_CONFIG } from './ads-config.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Cuando exista la compra "Quitar publicidad para siempre", aquí se comprobará el plan de la cuenta.
export function adsFree(){return false}
const valid=a=>a&&a.title&&/^https:\/\//.test(String(a.url||''));
function adCard(a){
 const img=/^https:\/\//.test(String(a.image||''))?'<img class="business-photo" src="'+esc(a.image)+'" alt="" loading="lazy" style="height:120px;object-fit:cover">':'';
 return '<article class="business-card" style="border:1px dashed #cfd3ea;background:#fafaff"><div class="business-card-content"><span class="business-tag" style="background:#eef;color:#5548e8">Publicidad'+(a.advertiser?' · '+esc(a.advertiser):'')+'</span>'+img+'<h3>'+esc(a.title)+'</h3>'+(a.text?'<p class="business-meta">'+esc(a.text)+'</p>':'')+'</div><div class="business-actions" style="grid-template-columns:1fr"><a href="'+esc(a.url)+'" target="_blank" rel="sponsored noopener noreferrer">Ver oferta →</a></div></article>';
}
export function withAds(cards){
 const ads=(ADS_CONFIG.ads||[]).filter(valid),every=Math.max(2,Number(ADS_CONFIG.every)||5);
 if(!ADS_CONFIG.enabled||adsFree()||!ads.length)return cards.join('');
 const out=[];
 cards.forEach((c,i)=>{out.push(c);if((i+1)%every===0&&i<cards.length-1)out.push(adCard(ads[Math.floor(i/every)%ads.length]))});
 if(cards.length<=every&&cards.length>=2)out.push(adCard(ads[0]));
 return out.join('');
}
