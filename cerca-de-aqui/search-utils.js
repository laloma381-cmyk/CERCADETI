// Utilidades de Cerca de Ti: búsqueda inteligente, "abierto ahora" y distancias.
// Sin dependencias: se puede probar con Node y se importa desde directory.js.

export const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/* ---------- Categorías ---------- */
export const CATEGORY_KEYWORDS = {
  'Hostelería': ['hosteleria', 'restaurante', 'cafeteria', 'bar', 'panaderia', 'comida'],
  'Belleza': ['belleza', 'peluqueria', 'barberia', 'estetica'],
  'Salud': ['salud', 'farmacia', 'clinica', 'medico', 'dentista'],
  'Tiendas': ['tiendas', 'comercios', 'comercio', 'tienda', 'supermercado'],
  'Hogar': ['hogar', 'fontanero', 'electricista', 'reformas'],
  'Motor': ['motor', 'taller', 'automovil', 'mecanico', 'gasolinera'],
  'Servicios': ['servicios', 'otros', 'profesional']
};

// Coincidencia amplia (campo categoría + título + descripción): la usan los chips de categoría.
export function catMatch(x, cat) {
  if (cat === 'Todos') return true;
  const c = norm(x.category), t = norm((x.title || '') + ' ' + (x.description || ''));
  return (CATEGORY_KEYWORDS[cat] || []).some(k => c.includes(k) || t.includes(k));
}

// Coincidencia estricta (solo el campo categoría): la usa la búsqueda inteligente.
export function catStrict(x, cat) {
  const c = norm(x.category);
  return (CATEGORY_KEYWORDS[cat] || []).some(k => c.includes(k));
}

/* ---------- Búsqueda inteligente ---------- */
const SYNONYMS = {
  'Hogar': ['fontanero', 'fontaneria', 'fuga', 'fugas', 'grifo', 'tuberia', 'tuberias', 'agua', 'atasco', 'electricista', 'luz', 'enchufe', 'reforma', 'reformas', 'obra', 'obras', 'albanil', 'pintor', 'cerrajero', 'cerradura', 'carpintero', 'persiana', 'persianas', 'climatizacion', 'calefaccion', 'humedad', 'goteras', 'gotera'],
  'Hostelería': ['cenar', 'cena', 'comer', 'comida', 'almorzar', 'almuerzo', 'desayuno', 'desayunar', 'restaurante', 'restaurantes', 'bar', 'bares', 'cafe', 'cafeteria', 'tapas', 'pizza', 'pizzeria', 'paella', 'menu', 'copa', 'heladeria', 'helado', 'panaderia', 'pan', 'hamburguesa', 'kebab', 'marisco', 'arroz'],
  'Belleza': ['pelo', 'peluqueria', 'peluquero', 'corte', 'barba', 'barberia', 'unas', 'manicura', 'estetica', 'depilacion', 'masaje', 'maquillaje', 'tinte', 'cejas'],
  'Salud': ['medico', 'doctor', 'dentista', 'muela', 'dolor', 'farmacia', 'medicina', 'medicamento', 'clinica', 'urgencias', 'fisio', 'fisioterapeuta', 'optica', 'gafas', 'psicologo', 'veterinario'],
  'Tiendas': ['comprar', 'tienda', 'tiendas', 'supermercado', 'ropa', 'zapatos', 'regalo', 'regalos', 'flores', 'floristeria', 'ferreteria', 'papeleria', 'libreria', 'fruta', 'fruteria', 'verduleria', 'carniceria', 'pescaderia', 'estanco'],
  'Motor': ['coche', 'coches', 'taller', 'mecanico', 'neumaticos', 'ruedas', 'itv', 'gasolinera', 'gasolina', 'moto', 'bateria', 'aceite', 'grua', 'lavadero', 'averia'],
  'Servicios': ['abogado', 'gestoria', 'gestor', 'asesor', 'asesoria', 'seguros', 'seguro', 'inmobiliaria', 'banco', 'traductor', 'informatico', 'ordenador', 'limpieza', 'mudanza', 'mudanzas', 'academia', 'clases']
};

// Palabras que no aportan a la búsqueda ("tengo una fuga", "cenar barato"...).
const STOP = new Set(['tengo', 'tiene', 'una', 'uno', 'unos', 'unas', 'para', 'con', 'por', 'que', 'los', 'las', 'del', 'hay', 'necesito', 'busco', 'quiero', 'cerca', 'cercano', 'barato', 'barata', 'baratos', 'economico', 'bueno', 'buena', 'buenos', 'mejor', 'donde', 'como', 'algo', 'mas', 'muy', 'mis', 'mio', 'esta', 'estoy', 'aqui']);

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let p = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = p[0]; p[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = p[j];
      p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return p[n];
}

// Tolera erratas: 1 letra de diferencia en palabras de 4-6 letras, 2 en las de 7 o más.
function close(a, b) {
  if (a === b) return true;
  const max = a.length >= 7 ? 2 : a.length >= 4 ? 1 : 0;
  return max > 0 && Math.abs(a.length - b.length) <= max && lev(a, b) <= max;
}

export function parseSearch(query) {
  const tokens = norm(query).replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/).filter(t => t.length >= 3 && !STOP.has(t));
  const groups = new Set();
  tokens.forEach(t => {
    Object.entries(SYNONYMS).forEach(([g, words]) => {
      if (words.some(w => w === t || (t.length >= 5 && w.length >= 5 && close(t, w)))) groups.add(g);
    });
  });
  return { raw: String(query || ''), tokens, groups: [...groups] };
}

// 2 = coincide con el texto; 1 = coincide por significado (categoría); 0 = no coincide.
export function scoreListing(x, parsed) {
  if (!parsed.tokens.length) return 2;
  const hay = norm([x.title, x.category, x.locality, x.address, x.description].join(' '));
  const words = hay.split(/[^a-z0-9ñ]+/).filter(Boolean);
  const direct = parsed.tokens.every(t => hay.includes(t) || words.some(w => close(t, w)));
  if (direct) return 2;
  if (parsed.groups.some(g => catStrict(x, g))) return 1;
  return 0;
}

/* ---------- Horarios: "Abierto ahora" ---------- */
const DAY_NAMES = [['lunes', 'l'], ['martes', 'm'], ['miercoles', 'x'], ['jueves', 'j'], ['viernes', 'v'], ['sabado', 's'], ['domingo', 'd']];
const DAY_NUM = { l: 1, m: 2, x: 3, j: 4, v: 5, s: 6, d: 0 };
const ORDER = ['l', 'm', 'x', 'j', 'v', 's', 'd'];
const SEG_SPLIT = /[;|\n]|,(?=\s*(?:[lmxjvsd]\b(?:\s*(?:-|a)\s*[lmxjvsd]\b)?)\s*\d)/;

function daysFrom(part) {
  if (/todos|diario|siempre/.test(part)) return new Set([0, 1, 2, 3, 4, 5, 6]);
  const days = new Set();
  let rest = part;
  const range = /\b([lmxjvsd])\s*(?:-|a)\s*([lmxjvsd])\b/g;
  let m;
  while ((m = range.exec(part))) {
    let i = ORDER.indexOf(m[1]); const end = ORDER.indexOf(m[2]);
    for (let k = 0; k < 7; k++) { days.add(DAY_NUM[ORDER[i]]); if (i === end) break; i = (i + 1) % 7; }
  }
  rest = rest.replace(range, ' ');
  (rest.match(/\b[lmxjvsd]\b/g) || []).forEach(d => days.add(DAY_NUM[d]));
  return days.size ? days : new Set([0, 1, 2, 3, 4, 5, 6]);
}

// Devuelve una lista de franjas [{days:Set, start, end}] en minutos, o null si no se entiende el horario.
export function parseHours(text) {
  let t = norm(text).replace(/[–—]/g, '-');
  if (!t) return null;
  if (/24 ?h\b|24 horas|abierto 24|24\/7/.test(t)) return [{ days: new Set([0, 1, 2, 3, 4, 5, 6]), start: 0, end: 1440 }];
  DAY_NAMES.forEach(([name, letter]) => { t = t.replace(new RegExp('\\b' + name + '\\b', 'g'), letter); });
  const slots = [];
  let understood = false;
  t.split(SEG_SPLIT).forEach(seg => {
    const firstDigit = seg.search(/\d/);
    const dayPart = firstDigit >= 0 ? seg.slice(0, firstDigit) : seg;
    const timePart = firstDigit >= 0 ? seg.slice(firstDigit) : '';
    const days = daysFrom(dayPart);
    if (/cerrad/.test(seg) && !timePart) { understood = true; return; }
    const re = /(\d{1,2})(?:[:.h](\d{2}))?\s*(?:-|a|hasta)\s*(\d{1,2})(?:[:.h](\d{2}))?/g;
    let m;
    while ((m = re.exec(timePart))) {
      const s = Number(m[1]) * 60 + Number(m[2] || 0), e = Number(m[3]) * 60 + Number(m[4] || 0);
      if (Number(m[1]) > 24 || Number(m[3]) > 24) continue;
      slots.push({ days, start: s, end: e });
      understood = true;
    }
  });
  return understood ? slots : null;
}

// true = abierto, false = cerrado, null = horario desconocido o no entendible.
export function isOpenNow(text, date = new Date()) {
  const slots = parseHours(text);
  if (!slots) return null;
  const day = date.getDay(), prev = (day + 6) % 7, mins = date.getHours() * 60 + date.getMinutes();
  return slots.some(({ days, start, end }) => {
    if (end > start) return days.has(day) && mins >= start && mins < end;
    return (days.has(day) && mins >= start) || (days.has(prev) && mins < end); // cruza la medianoche
  });
}

/* ---------- Distancias ---------- */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function fmtDistance(km) {
  const m = km * 1000;
  if (m < 50) return 'a menos de 50 m';
  if (m < 1000) return 'a ' + Math.round(m / 10) * 10 + ' m';
  return 'a ' + km.toFixed(1).replace('.', ',') + ' km';
}
