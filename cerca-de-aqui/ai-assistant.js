import { AI_ASSISTANT_ENABLED, AI_ASSISTANT_ENDPOINT } from './app-config.js';

const $ = (id) => document.getElementById(id);

const history = [];
let busy = false;

function scrubClientPII(text) {
  return String(text || '')
    .replace(/\b[XYZxyz]?\d{7,8}[-\s]?[A-Za-z]\b/g, '[DNI_OCULTO]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_OCULTO]')
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\d[\s.-]?){8,11}\d/g, '[TEL_OCULTO]');
}

function appendBubble(role, text) {
  const container = $('aiMessages');
  if (!container) return null;
  const el = document.createElement('div');
  el.className = 'ai-bubble ' + (role === 'user' ? 'user' : 'bot');
  el.textContent = text;
  container.appendChild(el);
  container.scrollTop = container.scrollHeight;
  return el;
}

export function openAIAssistant(prefill = '') {
  if (!AI_ASSISTANT_ENABLED) return;
  const panel = $('aiPanel');
  if (!panel) return;
  panel.classList.add('show');
  const input = $('aiInput');
  if (input) {
    if (prefill) input.value = prefill;
    setTimeout(() => input.focus(), 60);
  }
}

export function closeAIAssistant() {
  $('aiPanel')?.classList.remove('show');
}

async function sendMessage(rawPrompt) {
  if (busy) return;
  const input = $('aiInput');
  const sendBtn = $('aiSendBtn');
  const rawText = (rawPrompt ?? input?.value ?? '').trim();
  if (!rawText) return;

  const cleanText = scrubClientPII(rawText);
  if (input) input.value = '';
  appendBubble('user', cleanText);

  busy = true;
  if (sendBtn) sendBtn.disabled = true;
  const loadingEl = appendBubble('bot', 'Buscando entre los negocios de tu zona…');

  try {
    const contextListings = (window.cercaGetContextListings?.() || []).slice(0, 20);
    const locality = window.cercaGetActiveLocality?.() || 'Pilar de la Horadada';
    const category = window.cercaGetActiveCategory?.() || 'Todos';

    if (!AI_ASSISTANT_ENABLED || !AI_ASSISTANT_ENDPOINT) {
      throw new Error('El asistente de IA está temporalmente desactivado en el directorio estático.');
    }

    const res = await fetch(AI_ASSISTANT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: cleanText,
        history: history.slice(-8),
        locality,
        category,
        listings: contextListings,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'No se pudo obtener respuesta del asistente.');
    }

    if (loadingEl) loadingEl.textContent = data.reply;
    history.push({ role: 'user', text: cleanText });
    history.push({ role: 'assistant', text: data.reply });
  } catch (err) {
    if (loadingEl) {
      loadingEl.textContent = err.message || 'El asistente no está disponible en este momento.';
    }
  } finally {
    busy = false;
    if (sendBtn) sendBtn.disabled = false;
  }
}

export function initAIAssistant() {
  if (!AI_ASSISTANT_ENABLED) {
    document.querySelectorAll('[data-open-ai], [data-ai-prompt]').forEach((el) => {
      el.hidden = true;
    });
    const panel = $('aiPanel');
    if (panel) {
      panel.hidden = true;
      panel.classList.remove('show');
    }
    return;
  }

  const form = $('aiForm');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendMessage();
    });
  }

  document.querySelectorAll('[data-ai-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendMessage(btn.dataset.aiPrompt);
    });
  });

  document.querySelectorAll('[data-open-ai]').forEach((btn) => {
    btn.addEventListener('click', () => openAIAssistant());
  });

  $('aiCloseBtn')?.addEventListener('click', closeAIAssistant);
}
