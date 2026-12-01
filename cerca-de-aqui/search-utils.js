export const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export const CATEGORY_KEYWORDS={
 'Hostelería':['hosteleria','restaurante','cafeteria','bar','panaderia','comida'],
 'Belleza':['belleza','peluqueria','barberia','estetica'],
 'Salud':['salud','farmacia','clinica','medico','dentista'],
 'Tiendas':['tiendas','comercios','comercio','tienda','supermercado'],
 'Hogar':['hogar','fontanero','electricista','reformas'],
 'Motor':['motor','taller','automovil','mecanico','gasolinera'],
 'Servicios':['servicios','otros','profesional']
};
export function catMatch(x,cat){if(cat==='Todos')return true;const c=norm(x.category),t=norm((x.title||'')+' '+(x.description||''));return(CATEGORY_KEYWORDS[cat]||[]).some(k=>c.includes(k)||t.includes(k))}
export function catStrict(x,cat){return(CATEGORY_KEYWORDS[cat]||[]).some(k=>norm(x.category).includes(k))}
const SYNONYMS={
'Hogar':'fontanero fontaneria fuga fugas grifo tuberia tuberias agua atasco electricista luz enchufe reforma reformas obra obras albanil pintor cerrajero cerradura carpintero persiana persianas climatizacion calefaccion humedad goteras gotera',
'Hostelería':'cenar cena comer comida almorzar almuerzo desayuno desayunar restaurante restaurantes bar bares cafe cafeteria tapas pizza pizzeria paella menu copa heladeria helado panaderia pan hamburguesa kebab marisco arroz',
'Belleza':'pelo peluqueria peluquero corte barba barberia unas manicura estetica depilacion masaje maquillaje tinte cejas',
'Salud':'medico doctor dentista muela dolor farmacia medicina medicamento clinica urgencias fisio fisioterapeuta optica gafas psicologo veterinario',
'Tiendas':'comprar tienda tiendas supermercado ropa zapatos regalo regalos flores floristeria ferreteria papeleria libreria fruta fruteria verduleria carniceria pescaderia estanco',
'Motor':'coche coches taller mecanico neumaticos ruedas itv gasolinera gasolina moto bateria aceite grua lavadero averia',
'Servicios':'abogado gestoria gestor asesor asesoria seguros seguro inmobiliaria banco traductor informatico ordenador limpieza mudanza mudanzas academia clases'
};
const STOP=new Set('tengo tiene una uno unos unas para con por que los las del hay necesito busco quiero cerca cercano barato barata baratos economico bueno buena buenos mejor donde como algo mas muy mis mio esta estoy aqui'.split(' '));
function lev(a,b){const p=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let prev=p[0];p[0]=i;for(let j=1;j<=b.length;j++){const old=p[j];p[j]=Math.min(p[j]+1,p[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));prev=old}}return p[b.length]}
function close(a,b){const m=a.length>=7?2:a.length>=4?1:0;return a===b||(m>0&&Math.abs(a.length-b.length)<=m&&lev(a,b)<=m)}
export function parseSearch(query){const tokens=norm(query).replace(/[^a-z0-9ñ\s]/g,' ').split(/\s+/).filter(t=>t.length>=3&&!STOP.has(t)),groups=new Set();for(const t of tokens)for(const[g,list]of Object.entries(SYNONYMS))if(list.split(' ').some(w=>w===t||(t.length>=5&&w.length>=5&&close(t,w))))groups.add(g);return{raw:String(query||''),tokens,groups:[...groups]}}
export function scoreListing(x,p){if(!p.tokens.length)return 2;const hay=norm([x.title,x.category,x.locality,x.address,x.description].join(' ')),words=hay.split(/[^a-z0-9ñ]+/).filter(Boolean);if(p.tokens.every(t=>hay.includes(t)||words.some(w=>close(t,w))))return 2;return p.groups.some(g=>catStrict(x,g))?1:0}
const DAYS=[['lunes','l'],['martes','m'],['miercoles','x'],['jueves','j'],['viernes','v'],['sabado','s'],['domingo','d']],NUM={l:1,m:2,x:3,j:4,v:5,s:6,d:0},ORDER=['l','m','x','j','v','s','d'];
function daysFrom(part){if(/todos|diario|siempre/.test(part))return new Set([0,1,2,3,4,5,6]);const days=new Set();let m;const re=/\b([lmxjvsd])\s*(?:-|a)\s*([lmxjvsd])\b/g;while((m=re.exec(part))){let i=ORDER.indexOf(m[1]),end=ORDER.indexOf(m[2]);for(let k=0;k<7;k++){days.add(NUM[ORDER[i]]);if(i===end)break;i=(i+1)%7}}const rest=part.replace(re,' ');for(const d of rest.match(/\b[lmxjvsd]\b/g)||[])days.add(NUM[d]);return days.size?days:new Set([0,1,2,3,4,5,6])}
export function parseHours(text){let t=norm(text).replace(/[–—]/g,'-');if(!t)return null;if(/24 ?h\b|24 horas|abierto 24|24\/7/.test(t))return[{days:new Set([0,1,2,3,4,5,6]),start:0,end:1440}];for(const[n,l]of DAYS)t=t.replace(new RegExp('\\b'+n+'\\b','g'),l);const slots=[];let understood=false;const split=/[;|\n]|,(?=\s*(?:[lmxjvsd]\b(?:\s*(?:-|a)\s*[lmxjvsd]\b)?)\s*\d)/;for(const seg of t.split(split)){const at=seg.search(/\d/),dayPart=at>=0?seg.slice(0,at):seg,timePart=at>=0?seg.slice(at):'',days=daysFrom(dayPart);if(/cerrad/.test(seg)&&!timePart){understood=true;continue}const re=/(\d{1,2})(?:[:.h](\d{2}))?\s*(?:-|a|hasta)\s*(\d{1,2})(?:[:.h](\d{2}))?/g;let m;while((m=re.exec(timePart))){const start=+m[1]*60+ +(m[2]||0),end=+m[3]*60+ +(m[4]||0);if(+m[1]>24||+m[3]>24)continue;slots.push({days,start,end});understood=true}}return understood?slots:null}
export function isOpenNow(text,date=new Date()){const slots=parseHours(text);if(!slots)return null;const day=date.getDay(),prev=(day+6)%7,mins=date.getHours()*60+date.getMinutes();return slots.some(({days,start,end})=>end>start?(days.has(day)&&mins>=start&&mins<end):((days.has(day)&&mins>=start)||(days.has(prev)&&mins<end)))}
export function distanceKm(a,b,c,d){const r=Math.PI/180,x=(c-a)*r,y=(d-b)*r,z=Math.sin(x/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin(y/2)**2;return 6371*2*Math.atan2(Math.sqrt(z),Math.sqrt(1-z))}
export function fmtDistance(km){const m=km*1000;return m<50?'a menos de 50 m':m<1000?'a '+Math.round(m/10)*10+' m':'a '+km.toFixed(1).replace('.',',')+' km'}
