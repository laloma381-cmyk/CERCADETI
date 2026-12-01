import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { withAds } from './ads.js';
import { norm, catMatch, parseSearch, scoreListing, isOpenNow, distanceKm, fmtDistance } from './search-utils.js';
const db=createClient('https://cxdfejzmeqrjhzupdhdb.supabase.co','sb_publishable_ehPHgUjPgr89ECFdmcTufw_aoOPPx9R');
const $=id=>document.getElementById(id);
let listings=[],filtered=[],category='Todos',featured=false,page=0,layer=null,openNow=false,nearMe=false,userPos=null;
const pageSize=20;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isSponsored=x=>!!(x.is_featured||x.plan==='featured');
function icon(cat){const c=norm(cat);if(/hostel|rest|cafe|bar|panader/.test(c))return'🍽️';if(/belleza|pelu|estet/.test(c))return'💇';if(/salud|farm|med/.test(c))return'💊';if(/comerc|tiend/.test(c))return'🛍️';if(/hogar|repar/.test(c))return'🛠️';if(/motor|taller/.test(c))return'🚗';return'🧑‍💼'}
const categoryOK=x=>catMatch(x,category);

/* ---- Fichas visibles ----
   La base de datos (RLS) ya solo entrega al público fichas aprobadas: gratuitas sin caducidad
   y promociones de pago vigentes. Aquí solo se descartan las de pago que hayan caducado. */
function activeOK(x){
 const t=Date.now();
 if(x.starts_at&&new Date(x.starts_at).getTime()>t)return false;
 if(x.expires_at&&new Date(x.expires_at).getTime()<=t)return false;
 return true;
}

function applyDistances(){
 listings.forEach(x=>{x._d=(userPos&&x.latitude!=null&&x.longitude!=null)?distanceKm(userPos.lat,userPos.lon,Number(x.latitude),Number(x.longitude)):null});
}

function refreshFiltered(){
 const parsed=parseSearch($('q')?.value||'');
 const now=new Date();
 let rows=listings.map(x=>({x,s:scoreListing(x,parsed)}))
  .filter(r=>r.s>0&&categoryOK(r.x)&&(!featured||isSponsored(r.x))&&(!openNow||isOpenNow(r.x.opening_hours,now)===true));
 if(nearMe&&userPos){
  rows.sort((a,b)=>(a.x._d??Infinity)-(b.x._d??Infinity));
 }else{
  rows.sort((a,b)=>(isSponsored(b.x)-isSponsored(a.x))||(b.s-a.s));
 }
 filtered=rows.map(r=>r.x);
 page=Math.min(page,Math.max(0,Math.ceil(filtered.length/pageSize)-1));
 updateHint(parsed);
 render();
}

function updateHint(parsed){
 const el=$('searchHint');if(!el)return;
 if(parsed.raw.trim()&&parsed.groups.length&&category==='Todos'){
  el.innerHTML='💡 ¿Buscas '+parsed.groups.map(g=>'<button type="button" class="sort-btn" data-hint="'+esc(g)+'">'+esc(g)+'</button>').join(' ')+'?';
  el.hidden=false;
 }else{el.hidden=true;el.innerHTML=''}
}

function render(){
 if(!$('cards'))return;
 const now=new Date();
 const rows=filtered.slice(page*pageSize,(page+1)*pageSize);
 $('resultCount').textContent=filtered.length+' negocios encontrados'+(nearMe&&userPos?' · ordenados por distancia':'');
 $('cards').innerHTML=rows.length?withAds(rows.map(x=>{
  const phone=String(x.contact_phone||'').replace(/[^0-9]/g,'');
  const tel=String(x.contact_phone||'').trim();
  const map='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent([x.address,x.locality].filter(Boolean).join(', '));
  const sponsored=isSponsored(x);
  const photo=x.photo_url
   ?'<img class="business-photo" src="'+esc(x.photo_url)+'" alt="Foto de '+esc(x.title)+'" loading="lazy">'
   :'<div class="business-photo business-fallback">'+icon(x.category)+'</div>';
  const ribbon=sponsored?'<span class="business-ribbon sponsored">⭐ PATROCINADO</span>':'<span class="business-ribbon">'+esc(x.category||'Negocio local')+'</span>';
  const st=isOpenNow(x.opening_hours,now);
  const badge=st===true?' <b style="color:#13856c">· 🟢 Abierto ahora</b>':st===false?' <b style="color:#c23d51">· 🔴 Cerrado</b>':'';
  const dist=x._d!=null?' · <b>'+fmtDistance(x._d)+'</b>':'';
  return '<article class="business-card"><div class="business-photo-wrap">'+photo+ribbon+'</div><div class="business-card-content"><h3>'+esc(x.title)+'</h3><span class="business-tag">'+esc(x.category)+'</span><p class="business-meta">📍 '+esc([x.locality,x.address].filter(Boolean).join(' · ')||'Dirección no facilitada')+dist+'</p><p class="business-meta">🕒 '+esc(x.opening_hours||'Horario no facilitado')+badge+'</p></div><div class="business-actions"><a href="tel:'+esc(tel)+'">📞 Llamar</a><a href="https://wa.me/'+phone+'" target="_blank" rel="noopener">💬 WhatsApp</a><a href="'+map+'" target="_blank" rel="noopener">📍 Cómo llegar</a></div></article>';
 })):'<div class="empty"><b>Aún no hay negocios en esta búsqueda</b>Prueba otra palabra o categoría'+(openNow?', o quita el filtro "Abierto ahora"':'')+'. ¿Conoces un comercio que debería aparecer?<br><a class="action" href="contrata.html">Registrar un comercio</a></div>';
 const pages=Math.max(1,Math.ceil(filtered.length/pageSize));
 $('pageInfo').textContent='Página '+(page+1)+' de '+pages;
 $('prevPage').disabled=page===0;$('nextPage').disabled=page>=pages-1;
 $('listingPagination').style.display=pages>1?'flex':'none';
 updateMarkers(filtered);
}
function updateMarkers(rows){
 const map=window.cercaMap;if(!map||!window.L)return;
 if(!layer){layer=window.L.layerGroup().addTo(map)}
 layer.clearLayers();
 rows.forEach(x=>{if(x.latitude==null||x.longitude==null)return;const m=window.L.marker([Number(x.latitude),Number(x.longitude)]);m.bindPopup('<b>'+esc(x.title)+'</b><br>'+esc(x.locality)+(x.address?'<br>'+esc(x.address):''));layer.addLayer(m)});
}
async function load(){
 $('cards').innerHTML='<div class="empty"><b>Cargando negocios…</b>Actualizando el directorio.</div>';
 const {data,error}=await db.from('cerca_listings').select('id,title,category,locality,address,description,contact_phone,plan,starts_at,expires_at,latitude,longitude,photo_url,opening_hours,is_featured,created_by_admin').order('is_featured',{ascending:false}).order('starts_at',{ascending:false}).range(0,499);
 if(error){console.error('Cerca de Ti:',error);$('resultCount').textContent='Directorio temporalmente no disponible';$('cards').innerHTML='<div class="empty"><b>Estamos actualizando el directorio</b>Inténtalo de nuevo en unos segundos.<br><button class="action" onclick="loadListings()">Reintentar</button></div>';return}
 listings=(data||[]).filter(activeOK);applyDistances();refreshFiltered();
}
window.loadListings=load;
window.searchListings=()=>{
 if($('q').value.trim()&&category!=='Todos'){category='Todos';document.querySelectorAll('.chip').forEach(b=>b.classList.toggle('active',b.dataset.cat==='Todos'));document.querySelectorAll('.category-option').forEach(b=>b.classList.toggle('active',b.dataset.cat==='Todos'))}
 page=0;refreshFiltered();
};
window.changePage=delta=>{const pages=Math.max(1,Math.ceil(filtered.length/pageSize));page=Math.max(0,Math.min(pages-1,page+delta));render()};
window.setTab=tab=>{document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active'));featured=tab==='featured';$('tabFeatured').classList.toggle('active',featured);$('tabExplore').classList.toggle('active',!featured);$('listingTitle').textContent=featured?'Negocios destacados':'Negocios cerca de ti';page=0;refreshFiltered()};

/* ---- Botones "Cerca de mí" y "Abierto ahora" ---- */
function setupFilters(){
 const host=$('quickCategories');if(!host||$('filterRow'))return;
 document.head.insertAdjacentHTML('beforeend','<style>.sort-btn[aria-pressed="true"]{background:#5548e8;color:#fff;border-color:#5548e8}#geoMsg,#searchHint{padding:0 16px 8px;font-size:12px;color:#4e5872}#filterRow{display:flex;gap:8px;flex-wrap:wrap;padding:0 15px 10px}</style>');
 host.insertAdjacentHTML('afterend','<div id="filterRow"><button type="button" class="sort-btn" id="btnNear" aria-pressed="false">📍 Cerca de mí</button><button type="button" class="sort-btn" id="btnOpen" aria-pressed="false">🟢 Abierto ahora</button></div><div id="geoMsg" hidden></div><div id="searchHint" hidden></div>');
 $('btnOpen').addEventListener('click',()=>{openNow=!openNow;$('btnOpen').setAttribute('aria-pressed',String(openNow));page=0;refreshFiltered()});
 $('btnNear').addEventListener('click',()=>{
  const msg=$('geoMsg');
  if(nearMe){nearMe=false;userPos=null;applyDistances();$('btnNear').setAttribute('aria-pressed','false');msg.hidden=true;page=0;refreshFiltered();return}
  if(!navigator.geolocation){msg.textContent='Este navegador no permite obtener la ubicación.';msg.hidden=false;return}
  msg.textContent='Buscando tu ubicación…';msg.hidden=false;
  navigator.geolocation.getCurrentPosition(pos=>{
   userPos={lat:pos.coords.latitude,lon:pos.coords.longitude};nearMe=true;applyDistances();
   $('btnNear').setAttribute('aria-pressed','true');
   msg.textContent='Mostrando primero lo más cercano a ti. Los negocios sin ubicación en el mapa aparecen al final.';
   if(window.cercaMap)window.cercaMap.setView([userPos.lat,userPos.lon],15);
   page=0;refreshFiltered();
  },()=>{msg.textContent='No se pudo acceder a tu ubicación. Revisa el permiso de ubicación del navegador.';msg.hidden=false},{enableHighAccuracy:true,timeout:12000});
 });
}
setupFilters();

document.addEventListener('click',e=>{
 const hint=e.target.closest('[data-hint]');
 if(hint){const chip=document.querySelector('.chip[data-cat="'+hint.dataset.hint+'"]');if(chip)chip.click();return}
 const chip=e.target.closest('.chip');
 if(chip){e.preventDefault();e.stopImmediatePropagation();category=chip.dataset.cat||'Todos';featured=false;page=0;document.querySelectorAll('.chip').forEach(b=>b.classList.toggle('active',b===chip));document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active'));$('tabExplore').classList.add('active');$('listingTitle').textContent=category==='Todos'?'Negocios cerca de ti':category+' cerca de ti';refreshFiltered();return}
 const option=e.target.closest('.category-option');
 if(option){e.preventDefault();e.stopImmediatePropagation();category=option.dataset.cat||'Todos';featured=false;page=0;document.querySelectorAll('.chip').forEach(b=>b.classList.toggle('active',b.dataset.cat===category));document.querySelectorAll('.category-option').forEach(b=>b.classList.toggle('active',b===option));$('listingTitle').textContent=category==='Todos'?'Negocios cerca de ti':category+' cerca de ti';refreshFiltered();closePanel('categoryPanel')}
},true);
db.auth.onAuthStateChange(()=>setTimeout(load,150));
load();
