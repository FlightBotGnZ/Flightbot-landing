/**
 * FlightBot - API Endpoint Serverless en Vercel: /api/miniapp/alerta
 * Recibe solicitudes de "Alerta por Precio Objetivo en 1 Toque" desde la Telegram Mini App
 * (compatible con MenuButton e InlineKeyboardButton, donde tg.sendData() no aplica).
 *
 * Seguridad Defensiva (OWASP):
 * - Verificación criptográfica HMAC-SHA256 de Telegram WebApp initData en tiempo constante.
 * - Validación estricta de antigüedad (auth_date <= 24 h) contra replay attacks.
 * - Allowlist estricta de IATA (3 letras A-Z) y rango numérico de precio objetivo.
 * - Rate limiting por IP + Anti-SSRF al delegar hacia BACKEND_API_URL.
 */

const crypto = require('crypto');
const { extractClientIp, isSafeRemoteHttpsUrl, pruneRateLimitMap } = require('../_security');

const ALLOWED_ORIGINS = new Set([
  'https://flightbot.com.ar',
  'https://www.flightbot.com.ar',
  'https://flightbot-landing.vercel.app',
  'http://localhost:8000',
  'http://127.0.0.1:8000'
]);

const RATE_LIMIT_MAP = new Map();
const MAX_INIT_DATA_AGE_SEC = 86400; // 24 horas

function checkRateLimit(ip) {
  const now = Date.now();
  const windowMs = 60000;
  const list = (RATE_LIMIT_MAP.get(ip) || []).filter(ts => now - ts < windowMs);
  list.push(now);
  RATE_LIMIT_MAP.set(ip, list);
  pruneRateLimitMap(RATE_LIMIT_MAP, windowMs);
  return list.length <= 10;
}

// Valida la firma HMAC-SHA256 oficial de Telegram WebApp initData (CWE-347)
function validateTelegramInitData(rawInitData, botToken, maxAgeSec = MAX_INIT_DATA_AGE_SEC) {
  if (!rawInitData || typeof rawInitData !== 'string' || !botToken) return null;
  if (rawInitData.length > 4096) return null;

  let params;
  try {
    params = new URLSearchParams(rawInitData);
  } catch (_err) {
    return null;
  }

  const receivedHash = (params.get('hash') || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(receivedHash)) return null;

  const entries = [];
  for (const [k, v] of params.entries()) {
    if (k !== 'hash') entries.push([k, v]);
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHex = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const aBuf = Buffer.from(computedHex, 'hex');
  const bBuf = Buffer.from(receivedHash, 'hex');
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
    return null;
  }

  const authDate = parseInt(params.get('auth_date') || '0', 10);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0 || (nowSec - authDate) > maxAgeSec) {
    return null;
  }

  let userObj = null;
  try {
    const rawUser = params.get('user');
    if (rawUser) userObj = JSON.parse(rawUser);
  } catch (_e) {
    return null;
  }

  if (!userObj || typeof userObj.id !== 'number') return null;
  return { user: userObj, authDate };
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin ? String(req.headers.origin) : '';
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://www.flightbot.com.ar');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

  const ip = extractClientIp(req);
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ ok: false, error: 'Demasiadas solicitudes. Esperá unos segundos.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_e) { body = {}; }
  }
  body = body || {};

  const initData = String(body.initData || '').trim();
  const originIata = String(body.origin || 'BUE').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'BUE';
  const destIata = String(body.destination || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  const maxPriceUsd = Math.round(Number(body.max_price_usd || 0));

  if (!/^[A-Z]{3}$/.test(destIata) || !Number.isFinite(maxPriceUsd) || maxPriceUsd < 20 || maxPriceUsd > 20000) {
    return res.status(400).json({ ok: false, error: 'Parámetros de ruta o precio inválidos.' });
  }

  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!botToken) {
    return res.status(503).json({ ok: false, fallback_deep_link: true, error: 'Servicio de alertas directo no configurado.' });
  }

  const verified = validateTelegramInitData(initData, botToken);
  if (!verified) {
    return res.status(401).json({ ok: false, error: 'Sesión de Telegram inválida o expirada.' });
  }

  const telegramUserId = String(verified.user.id);

  // 1. Si hay backend VM conectado por HTTPS seguro (Cloudflare Tunnel), persistir la alerta directo en SQLite
  const rawBackendUrl = (process.env.BACKEND_API_URL || '').trim();
  const baseBackendUrl = rawBackendUrl.replace(/\/api\/vuelos\/?$/i, '').replace(/\/+$/, '');
  if (isSafeRemoteHttpsUrl(baseBackendUrl)) {
    try {
      const target = `${baseBackendUrl}/api/miniapp/alerta`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      const remoteRes = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData,
          origin: originIata,
          destination: destIata,
          max_price_usd: maxPriceUsd
        }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (remoteRes.ok) {
        const remoteData = await remoteRes.json();
        return res.status(200).json({ ok: true, mode: 'backend_direct', ...remoteData });
      }
    } catch (_err) {
      // Continuar al envío directo al chat autenticado de Telegram
    }
  }

  // 2. Fallback inteligente: enviar confirmación directa al chat verificado del usuario en Telegram
  try {
    const cmdText = `/alerta_precio ${originIata} ${destIata} ${maxPriceUsd}`;
    const msgHtml =
      `🎯 <b>Solicitud de Alerta desde la Mini App</b>\n\n` +
      `✈️ <b>Ruta:</b> <code>${escapeHtml(originIata)} ➔ ${escapeHtml(destIata)}</code>\n` +
      `💵 <b>Precio objetivo:</b> <b>US$ ${maxPriceUsd.toLocaleString('en-US')}</b>\n\n` +
      `Copiá o enviá este comando en este chat para activarla en el Radar 24/7:\n` +
      `<code>${escapeHtml(cmdText)}</code>`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramUserId,
        text: msgHtml,
        parse_mode: 'HTML'
      }),
      signal: ctrl.signal
    });
    clearTimeout(timer);

    if (tgRes.ok) {
      return res.status(200).json({
        ok: true,
        mode: 'telegram_direct',
        message: `Te enviamos el acceso directo de la alerta ${originIata} ➔ ${destIata} (US$ ${maxPriceUsd}) a tu chat de Telegram.`
      });
    }
  } catch (_err) {}

  return res.status(502).json({ ok: false, fallback_deep_link: true, error: 'No se pudo contactar a Telegram.' });
};

module.exports.validateTelegramInitData = validateTelegramInitData;
module.exports.default = module.exports;
