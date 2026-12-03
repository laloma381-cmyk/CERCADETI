import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { buildProjectZip } from './lib/zip.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT =
  process.env.NODE_ENV === 'production'
    ? Number(process.env.PORT) || 3000
    : 3000;
const HOST = '0.0.0.0';
const publicDir = path.join(__dirname, 'cerca-de-aqui');

const SUPABASE_URL = 'https://cxdfejzmeqrjhzupdhdb.supabase.co';
const SUPABASE_KEY = 'sb_publishable_ehPHgUjPgr89ECFdmcTufw_aoOPPx9R';
const GEMINI_MODEL = 'gemini-4-hydrogen';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Simple sliding-window rate limiter per IP + route bucket
const rateBuckets = new Map();
function checkRateLimit(req, bucket, maxHits, windowMs) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxHits) {
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (!v.length || now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
    }
  }
  return true;
}

// RGPD PII scrubbing before any text is sent to Gemini
export function scrubPII(rawText) {
  let text = String(rawText ?? '');
  // Spanish DNI / NIE
  text = text.replace(/\b[XYZxyz]?\d{7,8}[-\s]?[A-Za-z]\b/g, '[DNI/NIE_OCULTO]');
  // Email addresses
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_OCULTO]');
  // Spanish & international phone numbers (9+ digits)
  text = text.replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\d[\s.-]?){8,11}\d/g, '[TELEFONO_OCULTO]');
  // IBAN / Bank account patterns
  text = text.replace(/\bES\d{2}[\s-]?(?:\d{4}[\s-]?){5}\b/gi, '[CUENTA_OCULTA]');
  return text.trim();
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Health endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    service: 'cerca-de-ti',
    model: GEMINI_MODEL,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    supabaseConfigured: Boolean(SUPABASE_URL && SUPABASE_KEY),
    paymentsEnabled: false,
    timestamp: new Date().toISOString(),
  });
});

// Diagnostics endpoint for Gestor Total
app.get('/api/diagnostics', async (_req, res) => {
  const checks = {
    server: { ok: true, port: PORT, node: process.version },
    ai: {
      ok: Boolean(process.env.GEMINI_API_KEY),
      configured: Boolean(process.env.GEMINI_API_KEY),
      model: GEMINI_MODEL,
    },
    supabase: { ok: false, status: null },
    overpass: { ok: false, status: null },
    nominatim: { ok: false, status: null },
  };

  try {
    const sbRes = await fetch(
      `${SUPABASE_URL}/rest/v1/cerca_listings?select=id&limit=1`,
      {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
        },
        signal: AbortSignal.timeout(4500),
      }
    );
    checks.supabase = { ok: sbRes.ok, status: sbRes.status };
  } catch (err) {
    checks.supabase = { ok: false, error: err.message };
  }

  try {
    const ovRes = await fetch('https://overpass-api.de/api/status', {
      signal: AbortSignal.timeout(4500),
    });
    checks.overpass = { ok: ovRes.ok, status: ovRes.status };
  } catch (err) {
    checks.overpass = { ok: false, error: err.message };
  }

  try {
    const nomRes = await fetch(
      'https://nominatim.openstreetmap.org/status.php?format=json',
      {
        headers: { 'User-Agent': 'CercaDeTi/1.0 (+https://cercadeti.es)' },
        signal: AbortSignal.timeout(4500),
      }
    );
    checks.nominatim = { ok: nomRes.ok, status: nomRes.status };
  } catch (err) {
    checks.nominatim = { ok: false, error: err.message };
  }

  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    checks,
  });
});

// AI Assistant endpoint (Gemini)
app.post('/api/ai-assistant', async (req, res) => {
  if (!checkRateLimit(req, 'ai', 20, 60_000)) {
    return res.status(429).json({
      error: 'Has realizado demasiadas consultas seguidas. Espera un minuto.',
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      error:
        'El asistente de IA aún no tiene configurada la clave GEMINI_API_KEY en el servidor (Settings > Secrets).',
      aiConfigured: false,
    });
  }

  const body = req.body || {};
  const rawMessage = typeof body.message === 'string' ? body.message : '';
  const cleanMessage = scrubPII(rawMessage).slice(0, 1200);
  if (!cleanMessage) {
    return res.status(400).json({ error: 'Escribe una consulta válida.' });
  }

  const locality = scrubPII(String(body.locality || 'tu zona')).slice(0, 100);
  const activeCategory = scrubPII(String(body.category || 'Todos')).slice(0, 60);

  // Pull up to 25 safe listings from request or fallback to Supabase public listings
  let directoryListings = Array.isArray(body.listings) ? body.listings.slice(0, 25) : [];
  if (!directoryListings.length) {
    try {
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/cerca_listings?select=title,category,locality,address,opening_hours,description,is_featured&publication_status=eq.published&limit=25`,
        {
          headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
          },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (r.ok) {
        directoryListings = await r.json();
      }
    } catch {
      directoryListings = [];
    }
  }

  const safeDirectoryText = directoryListings.length
    ? directoryListings
        .map((item, idx) => {
          const title = scrubPII(String(item.title || 'Negocio')).slice(0, 80);
          const cat = scrubPII(String(item.category || '')).slice(0, 40);
          const loc = scrubPII(String(item.locality || '')).slice(0, 60);
          const addr = scrubPII(String(item.address || '')).slice(0, 100);
          const hrs = scrubPII(String(item.opening_hours || '')).slice(0, 80);
          const desc = scrubPII(String(item.description || '')).slice(0, 140);
          const tag = item.is_featured ? ' [Destacado]' : '';
          return `${idx + 1}. ${title}${tag} | Categoría: ${cat} | Localidad: ${loc}${addr ? ` | Dirección: ${addr}` : ''}${hrs ? ` | Horario: ${hrs}` : ''}${desc ? ` | Info: ${desc}` : ''}`;
        })
        .join('\n')
    : 'Actualmente no hay fichas propias cargadas en esta vista; los usuarios pueden ver comercios reales de OpenStreetMap en el mapa o registrar su negocio gratis.';

  const history = Array.isArray(body.history)
    ? body.history
        .slice(-8)
        .map((turn) => ({
          role: turn?.role === 'assistant' || turn?.role === 'model' ? 'model' : 'user',
          text: scrubPII(String(turn?.text || '')).slice(0, 900),
        }))
        .filter((turn) => turn.text.length > 0)
    : [];

  const contents = [
    ...history.map((h) => ({
      role: h.role,
      parts: [{ text: h.text }],
    })),
    {
      role: 'user',
      parts: [{ text: cleanMessage }],
    },
  ];

  const systemInstruction = `Eres el asistente local oficial de "Cerca de Ti, para Ti", un directorio gratuito de comercios, profesionales y servicios de España.
Reglas obligatorias:
- Responde siempre en español claro, amable y cercano, en párrafos breves o listas fáciles de leer.
- Zona activa del usuario: ${locality}. Categoría seleccionada: ${activeCategory}.
- Recomienda SOLO negocios que aparezcan en el contexto real proporcionado abajo. Nunca inventes nombres, direcciones ni teléfonos de negocios que no estén en la lista.
- Si no hay fichas propias que encajen exactamente, indícalo con honestidad, recomienda mirar los marcadores del mapa interactivo (OpenStreetMap) o usar el buscador, y recuerda que cualquier comercio puede publicar su ficha básica gratis.
- Nunca solicites ni repitas DNI, NIE, datos bancarios ni contraseñas.
- Cerca de Ti es 100% gratuito para los usuarios (buscar, mapa, IA y ficha básica gratuita).

Negocios reales disponibles en el directorio ahora mismo:
${safeDirectoryText}`;

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction,
      },
    });

    const reply = (response.text || '').trim();
    if (!reply) {
      return res.status(502).json({
        error: 'El asistente no pudo generar una respuesta en este momento.',
      });
    }

    res.json({
      ok: true,
      reply,
      model: GEMINI_MODEL,
      filteredPII: cleanMessage !== rawMessage.trim(),
    });
  } catch (err) {
    console.error('Error en /api/ai-assistant:', err?.message || err);
    const status = err?.status === 429 ? 429 : 502;
    res.status(status).json({
      error:
        status === 429
          ? 'El servicio de IA está ocupado ahora mismo. Inténtalo de nuevo en unos segundos.'
          : 'No se pudo conectar con el asistente de IA. Revisa la configuración en el servidor.',
    });
  }
});

// Overpass API proxy with server-side cache (5 min TTL)
const overpassCache = new Map();
const OVERPASS_TTL_MS = 5 * 60_000;

app.get('/api/overpass', async (req, res) => {
  if (!checkRateLimit(req, 'overpass', 30, 60_000)) {
    return res.status(429).json({ error: 'Demasiadas consultas al mapa. Espera unos segundos.' });
  }

  const south = Number(req.query.south);
  const west = Number(req.query.west);
  const north = Number(req.query.north);
  const east = Number(req.query.east);

  if (
    ![south, west, north, east].every(Number.isFinite) ||
    south >= north ||
    west >= east ||
    Math.abs(north - south) > 0.35 ||
    Math.abs(east - west) > 0.35
  ) {
    return res.status(400).json({ error: 'Área del mapa demasiado amplia o no válida. Haz zoom para ver comercios.' });
  }

  const key = [south, west, north, east].map((n) => n.toFixed(3)).join(',');
  const cached = overpassCache.get(key);
  if (cached && Date.now() - cached.ts < OVERPASS_TTL_MS) {
    res.setHeader('X-Cache', 'HIT');
    return res.json(cached.data);
  }

  const bbox = `${south},${west},${north},${east}`;
  const query = `[out:json][timeout:18];(
    node["name"]["shop"](${bbox});way["name"]["shop"](${bbox});
    node["name"]["amenity"~"restaurant|cafe|bar|fast_food|pub|ice_cream|pharmacy|doctors|dentist|clinic|hospital|fuel|atm|bank"](${bbox});
    way["name"]["amenity"~"restaurant|cafe|bar|fast_food|pub|ice_cream|pharmacy|doctors|dentist|clinic|hospital|fuel|atm|bank"](${bbox});
    node["highway"="bus_stop"]["name"](${bbox});
    node["name"]["craft"](${bbox});way["name"]["craft"](${bbox});
    node["name"]["office"](${bbox});way["name"]["office"](${bbox});
  );out center 220;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'CercaDeTi/1.0 (+https://cercadeti.es)',
        },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(14_000),
      });
      if (!response.ok) continue;
      const data = await response.json();
      const elements = Array.isArray(data?.elements) ? data.elements.slice(0, 220) : [];
      const payload = { elements };
      overpassCache.set(key, { ts: Date.now(), data: payload });
      if (overpassCache.size > 100) {
        const oldestKey = overpassCache.keys().next().value;
        overpassCache.delete(oldestKey);
      }
      res.setHeader('X-Cache', 'MISS');
      return res.json(payload);
    } catch {
      // try next mirror
    }
  }

  res.status(502).json({ error: 'No se pudieron obtener los puntos de OpenStreetMap ahora mismo.' });
});

// Nominatim proxy across all Spain with 15 min cache
const geocodeCache = new Map();
const GEOCODE_TTL_MS = 15 * 60_000;

app.get('/api/geocode', async (req, res) => {
  if (!checkRateLimit(req, 'geocode', 30, 60_000)) {
    return res.status(429).json({ error: 'Demasiadas búsquedas de ubicación. Espera un momento.' });
  }
  const q = String(req.query.q || '').trim().slice(0, 140);
  if (q.length < 2) {
    return res.status(400).json({ error: 'Escribe al menos 2 caracteres.' });
  }

  const key = q.toLowerCase();
  const cached = geocodeCache.get(key);
  if (cached && Date.now() - cached.ts < GEOCODE_TTL_MS) {
    return res.json(cached.data);
  }

  try {
    const url =
      'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=es&q=' +
      encodeURIComponent(q);
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'CercaDeTi/1.0 (+https://cercadeti.es)',
        'Accept-Language': 'es',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error('Nominatim error');
    const results = await r.json();
    const mapped = (Array.isArray(results) ? results : []).map((item) => ({
      display_name: item.display_name,
      lat: Number(item.lat),
      lon: Number(item.lon),
      type: item.type,
    }));
    geocodeCache.set(key, { ts: Date.now(), data: { results: mapped } });
    if (geocodeCache.size > 200) {
      const oldestKey = geocodeCache.keys().next().value;
      geocodeCache.delete(oldestKey);
    }
    res.json({ results: mapped });
  } catch {
    res.status(502).json({ error: 'No se pudo localizar la dirección en España.' });
  }
});

// Project ZIP download endpoint
app.get('/download/cerca-de-ti.zip', (_req, res) => {
  try {
    const zipBuffer = buildProjectZip(__dirname);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="cerca-de-ti-proyecto.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err) {
    console.error('Error generando ZIP:', err);
    res.status(500).json({ error: 'No se pudo empaquetar el proyecto.' });
  }
});

// Static frontend files
app.use(
  express.static(publicDir, {
    extensions: ['html'],
    setHeaders(res, filePath) {
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
      if (filePath.endsWith('service-worker.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

app.get('/', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Cerca de Ti listening on http://${HOST}:${PORT}`);
});
