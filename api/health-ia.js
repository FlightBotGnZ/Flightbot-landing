/**
 * FlightBot - Endpoint de Auditoría y Salud de IA: /api/health-ia
 * Audita el Router Multi-Proveedor de Chat (Groq -> Cerebras -> Cloudflare Workers AI)
 * y el motor Gemini dedicado a OCR, con medición de latencia y alertas a Telegram.
 *
 * Directivas OWASP:
 * - Autorización Bearer CRON_SECRET en tiempo constante (crypto.timingSafeEqual).
 * - Sin exposición de claves, tokens ni account IDs en respuestas o logs.
 * - Cooldown de 60 s en memoria para evitar abuso de cuotas y spam.
 */

const crypto = require('crypto');

const CF_ACCOUNT_ID_REGEX = /^[a-fA-F0-9]{16,64}$/;
const GEMINI_OCR_MODEL = 'gemini-3.5-flash-lite';
const HEALTH_COOLDOWN_MS = 60000;
let ultimoChequeoTs = 0;
let ultimoPayloadCache = null;

function validarAutorizacionCron(req) {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const isProd = String(process.env.VERCEL_ENV || '').toLowerCase() === 'production';

  if (!cronSecret) {
    return { autorizado: !isProd, motivo: isProd ? 'CRON_SECRET no configurado en entorno productivo.' : 'ok' };
  }

  const authHeader = req && req.headers && req.headers.authorization ? String(req.headers.authorization).trim() : '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { autorizado: false, motivo: 'Cabecera Authorization Bearer requerida.' };
  }

  const digestEsperado = crypto.createHash('sha256').update(cronSecret).digest();
  const digestRecibido = crypto.createHash('sha256').update(match[1].trim()).digest();
  if (!crypto.timingSafeEqual(digestEsperado, digestRecibido)) {
    return { autorizado: false, motivo: 'Credencial de monitoreo inválida.' };
  }

  return { autorizado: true, motivo: 'ok' };
}

async function probeOpenAiProvider(name, url, apiKey, model, reasoningEffort) {
  const t0 = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const body = {
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 16,
      temperature: 0.0,
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {})
    };
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(timeout);
    return {
      proveedor: name,
      rol: 'chat',
      modelo: model,
      ok: response.ok,
      status: response.status,
      latenciaMs: Date.now() - t0
    };
  } catch (err) {
    return {
      proveedor: name,
      rol: 'chat',
      modelo: model,
      ok: false,
      status: (err && err.name === 'AbortError') ? 408 : 500,
      latenciaMs: Date.now() - t0
    };
  }
}

async function probeGeminiOcr(apiKey) {
  const t0 = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_OCR_MODEL}:generateContent`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        generationConfig: { maxOutputTokens: 5, temperature: 0.0 }
      }),
      signal: controller.signal
    });
    clearTimeout(timeout);
    return {
      proveedor: 'gemini',
      rol: 'ocr',
      modelo: GEMINI_OCR_MODEL,
      ok: response.ok,
      status: response.status,
      latenciaMs: Date.now() - t0
    };
  } catch (err) {
    return {
      proveedor: 'gemini',
      rol: 'ocr',
      modelo: GEMINI_OCR_MODEL,
      ok: false,
      status: (err && err.name === 'AbortError') ? 408 : 500,
      latenciaMs: Date.now() - t0
    };
  }
}

async function notificarTelegramFalla(operativos, fallidos, resultados) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return;

  const chatOperativos = resultados.filter(r => r.rol === 'chat' && r.ok);
  const esCritico = chatOperativos.length === 0;
  const titulo = esCritico
    ? '🚨 <b>ALERTA CRÍTICA FLIGHTBOT WEB · CAÍDA TOTAL DE ROUTER IA</b>'
    : '⚠️ <b>GUARDIÁN IA FLIGHTBOT WEB · PROVEEDOR DEGRADADO</b>';

  const detalle = resultados.map(r => {
    const ic = r.ok ? '✅' : (r.status === 404 || r.status === 410 ? '⚠️' : '❌');
    return `• ${ic} <b>${r.proveedor}</b> (${r.rol}) · <code>${r.modelo}</code>: HTTP ${r.status} (${r.latenciaMs} ms)`;
  }).join('\n');

  const texto = `${titulo}\n\n` +
    `• <b>Operativos:</b> <code>${operativos.join(', ') || 'Ninguno'}</code>\n` +
    `• <b>Con Fallo:</b> <code>${fallidos.join(', ') || 'Ninguno'}</code>\n\n` +
    `<b>Diagnóstico Router Multi-Proveedor:</b>\n${detalle}\n\n` +
    `<i>Verificación automática: ${new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}</i>`;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: texto, parse_mode: 'HTML' })
    });
  } catch (_) {}
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const authCheck = validarAutorizacionCron(req);
  if (!authCheck.autorizado) {
    return res.status(401).json({
      status: 'unauthorized',
      mensaje: authCheck.motivo,
      timestamp: new Date().toISOString()
    });
  }

  const ahora = Date.now();
  if (ultimoPayloadCache && (ahora - ultimoChequeoTs) < HEALTH_COOLDOWN_MS) {
    return res.status(ultimoPayloadCache.statusCode).json({
      ...ultimoPayloadCache.body,
      cached: true
    });
  }

  const tasks = [];
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  if (groqKey) {
    tasks.push(probeOpenAiProvider(
      'groq',
      'https://api.groq.com/openai/v1/chat/completions',
      groqKey,
      (process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-20b').trim(),
      (process.env.GROQ_REASONING_EFFORT || 'low').trim()
    ));
  }

  const cerebrasKey = (process.env.CEREBRAS_API_KEY || '').trim();
  if (cerebrasKey) {
    tasks.push(probeOpenAiProvider(
      'cerebras',
      'https://api.cerebras.ai/v1/chat/completions',
      cerebrasKey,
      (process.env.CEREBRAS_CHAT_MODEL || 'llama3.1-8b').trim()
    ));
  }

  const cfAccount = (process.env.CF_ACCOUNT_ID || '').trim();
  const cfToken = (process.env.CF_AI_API_TOKEN || '').trim();
  if (cfAccount && cfToken && CF_ACCOUNT_ID_REGEX.test(cfAccount)) {
    tasks.push(probeOpenAiProvider(
      'cloudflare',
      `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1/chat/completions`,
      cfToken,
      (process.env.CF_CHAT_MODEL || '@cf/mistralai/mistral-small-3.1-24b-instruct').trim()
    ));
  }

  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (geminiKey) {
    tasks.push(probeGeminiOcr(geminiKey));
  }

  if (tasks.length === 0) {
    return res.status(503).json({
      status: 'error',
      mensaje: 'No hay proveedores de IA configurados en variables de entorno de Vercel.',
      modelos_operativos: [],
      timestamp: new Date().toISOString()
    });
  }

  const resultados = await Promise.all(tasks);
  const operativos = resultados.filter(r => r.ok).map(r => `${r.proveedor}:${r.modelo}`);
  const fallidos = resultados.filter(r => !r.ok).map(r => `${r.proveedor}:${r.modelo}`);
  const hayDeprecados = resultados.some(r => r.status === 404 || r.status === 410);
  const estadoGral = operativos.length > 0 ? (fallidos.length === 0 ? 'healthy' : 'degraded') : 'down';
  const statusCode = estadoGral === 'down' ? 503 : 200;

  if (estadoGral === 'down' || hayDeprecados) {
    await notificarTelegramFalla(operativos, fallidos, resultados);
  }

  const responseBody = {
    status: estadoGral,
    modelos_operativos: operativos,
    modelos_fallidos: fallidos,
    detalles: resultados,
    modelo_recomendado: operativos[0] || null,
    timestamp: new Date().toISOString()
  };

  ultimoChequeoTs = Date.now();
  ultimoPayloadCache = { statusCode, body: responseBody };

  return res.status(statusCode).json(responseBody);
};

module.exports.default = module.exports;
