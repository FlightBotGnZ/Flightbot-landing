/**
 * FlightBot - API Endpoint Serverless en Vercel: /api/ruta/feedback
 * Termómetro de asfalto comunitario y reseñas de conductores en tiempo real.
 * Soporta persistencia distribuida vía Upstash Redis / Vercel KV (con fallback seguro en memoria).
 */

const { extractClientIp, isSafeRemoteHttpsUrl, pruneRateLimitMap } = require('../_security');

const ALLOWED_ORIGINS = new Set([
  'https://flightbot.com.ar',
  'https://www.flightbot.com.ar',
  'https://flightbot-landing.vercel.app',
  'http://localhost:8000',
  'http://127.0.0.1:8000'
]);

const RATE_LIMIT_RUTA_FEEDBACK = new Map();
const VALID_CALIFICACIONES = new Set(['billar', 'buena', 'precaucion', 'destruida']);

// Almacenamiento en memoria por destino (fallback cuando no hay Upstash Redis / Vercel KV configurado)
const MEM_STORE_BY_DEST = new Map();

function verificarRateLimitRuta(ip) {
  const ahora = Date.now();
  const ventanaMs = 120000; // 2 minutos
  const maxEnvios = 5;

  let registro = RATE_LIMIT_RUTA_FEEDBACK.get(ip) || [];
  registro = registro.filter(t => ahora - t < ventanaMs);
  registro.push(ahora);
  RATE_LIMIT_RUTA_FEEDBACK.set(ip, registro);
  pruneRateLimitMap(RATE_LIMIT_RUTA_FEEDBACK, ventanaMs);

  return registro.length <= maxEnvios;
}

function normalizar(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim();
}

function limpiarTextoPlano(str, maxLen) {
  // Limpiar caracteres de control sin escapar entidades HTML (el cliente renderiza con .textContent)
  return String(str || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

function getKvConfig() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token || !isSafeRemoteHttpsUrl(url)) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

async function kvGetJson(key) {
  const cfg = getKvConfig();
  if (!cfg) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.result) return null;
    return typeof data.result === 'string' ? JSON.parse(data.result) : data.result;
  } catch (_e) {
    return null;
  }
}

async function kvSetJson(key, value) {
  const cfg = getKvConfig();
  if (!cfg) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const payload = JSON.stringify(value);
    const res = await fetch(`${cfg.url}/set/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    return res.ok;
  } catch (_e) {
    return false;
  }
}

function crearEstadoInicialRuta(destNorm) {
  // Referencia base transparente cuando aún no hay votos reales guardados en el corredor
  if (destNorm.includes('bariloche') || destNorm.includes('neuquen') || destNorm.includes('pampa')) {
    return {
      votos: { billar: 0, buena: 0, precaucion: 0, destruida: 0 },
      comentarios: [
        {
          icono: '⚠️',
          autor: 'Referencia Vial FlightBot',
          fecha_relativa: 'guía vial',
          comentario: 'RN 152 con baches profundos entre Gral. Acha y Casa de Piedra. Desvío recomendado por RN 143 y RP 20 (Ruta del Desierto).'
        }
      ]
    };
  }
  return {
    votos: { billar: 0, buena: 0, precaucion: 0, destruida: 0 },
    comentarios: []
  };
}

async function cargarEstadoRuta(destNorm) {
  const key = `fb:ruta:feedback:${destNorm || 'general'}`;
  const fromKv = await kvGetJson(key);
  if (fromKv && fromKv.votos) return fromKv;
  if (MEM_STORE_BY_DEST.has(key)) return MEM_STORE_BY_DEST.get(key);
  const init = crearEstadoInicialRuta(destNorm);
  MEM_STORE_BY_DEST.set(key, init);
  return init;
}

async function guardarEstadoRuta(destNorm, state) {
  const key = `fb:ruta:feedback:${destNorm || 'general'}`;
  MEM_STORE_BY_DEST.set(key, state);
  await kvSetJson(key, state);
}

function construirResumenTermometro(destRaw, destNorm, state) {
  const v = state.votos || { billar: 0, buena: 0, precaucion: 0, destruida: 0 };
  const totalVotos = (v.billar || 0) + (v.buena || 0) + (v.precaucion || 0) + (v.destruida || 0);

  let pct = { billar: 0, buena: 0, precaucion: 0, destruida: 0 };
  let icono = '🛣️';
  let etiqueta = 'Sin reportes recientes aún';
  let descripcion = 'Sé el primero en reportar el estado del asfalto en esta ruta para ayudar a otros viajeros.';
  let colorHex = '#38bdf8';

  if (totalVotos > 0) {
    pct = {
      billar: Math.round(((v.billar || 0) / totalVotos) * 100),
      buena: Math.round(((v.buena || 0) / totalVotos) * 100),
      precaucion: Math.round(((v.precaucion || 0) / totalVotos) * 100),
      destruida: Math.round(((v.destruida || 0) / totalVotos) * 100)
    };
    const scoreBueno = pct.billar + pct.buena;
    if (pct.destruida >= 35) {
      icono = '🔴';
      etiqueta = 'Comunidad: Calzada Deteriorada';
      descripcion = 'Varios conductores reportaron tramos rotos o pozos profundos. Circular de día y con precaución.';
      colorHex = '#f43f5e';
    } else if (pct.precaucion + pct.destruida >= 40) {
      icono = '⚠️';
      etiqueta = 'Comunidad: Transitar con Precaución';
      descripcion = 'Reportes comunitarios indican obras, banquinas descalzadas o sectores con baches.';
      colorHex = '#f59e0b';
    } else if (pct.billar >= 50) {
      icono = '🎱';
      etiqueta = 'Comunidad: ¡Un Billar!';
      descripcion = 'La mayoría de los conductores reporta asfalto en óptimas condiciones.';
      colorHex = '#10b981';
    } else if (scoreBueno >= 60) {
      icono = '🟢';
      etiqueta = 'Comunidad: Buena Calzada';
      descripcion = 'Ruta transitable y en buen estado según los últimos reportes.';
      colorHex = '#10b981';
    }
  } else if (destNorm.includes('bariloche') || destNorm.includes('neuquen') || destNorm.includes('pampa')) {
    icono = '⚠️';
    etiqueta = 'Referencia Vial: Precaución RN 152 / RN 151';
    descripcion = 'Aún sin votos comunitarios hoy. Recomendamos desvío por RP 20 y circular de día en RN 151.';
    colorHex = '#f59e0b';
  }

  const comentarios = Array.isArray(state.comentarios) && state.comentarios.length > 0
    ? state.comentarios
    : [
        {
          icono: '💬',
          autor: 'Comunidad FlightBot',
          fecha_relativa: 'activo',
          comentario: `Todavía no hay reportes recientes para ${limpiarTextoPlano(destRaw || 'esta ruta', 60)}. ¡Sumá tu experiencia en el volante!`
        }
      ];

  return {
    ok: true,
    total_votos: totalVotos,
    porcentajes: pct,
    semaforo_comunitario: {
      icono,
      etiqueta,
      descripcion,
      color_hex: colorHex
    },
    comentarios
  };
}

module.exports = async function handler(req, res) {
  const origin = req.headers && req.headers.origin ? String(req.headers.origin) : '';
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://www.flightbot.com.ar');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // 1. OBTENER RESEÑAS Y TERMÓMETRO REAL (GET)
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const destRaw = String((req.query && req.query.destino) || 'Bariloche').slice(0, 60);
    const destNorm = normalizar(destRaw);
    const state = await cargarEstadoRuta(destNorm);
    return res.status(200).json(construirResumenTermometro(destRaw, destNorm, state));
  }

  // 2. REGISTRAR VOTO O RESEÑA REAL (POST)
  if (req.method === 'POST') {
    const clientIp = extractClientIp(req);
    if (!verificarRateLimitRuta(clientIp)) {
      const msg = 'Demasiados reportes recientes desde tu IP. Por favor aguardá unos minutos.';
      return res.status(429).json({ ok: false, error: msg, mensaje: msg });
    }

    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (_e) {
        body = {};
      }
    }
    body = body || {};

    const destRaw = limpiarTextoPlano(body.destino || 'Destino', 60);
    const destNorm = normalizar(destRaw);
    const calif = normalizar(body.calificacion || 'buena');
    if (!VALID_CALIFICACIONES.has(calif)) {
      const msg = 'Calificación de ruta inválida.';
      return res.status(400).json({ ok: false, error: msg, mensaje: msg });
    }

    const comentario = limpiarTextoPlano(body.comentario || '', 300);
    const autor = limpiarTextoPlano(body.autor || 'Conductor', 50) || 'Conductor';
    const iconoMap = { billar: '🎱', buena: '🟢', precaucion: '🟡', destruida: '🔴' };

    const state = await cargarEstadoRuta(destNorm);
    state.votos = state.votos || { billar: 0, buena: 0, precaucion: 0, destruida: 0 };
    state.votos[calif] = (Number(state.votos[calif]) || 0) + 1;

    if (comentario) {
      state.comentarios = Array.isArray(state.comentarios) ? state.comentarios : [];
      state.comentarios.unshift({
        icono: iconoMap[calif] || '🚗',
        autor,
        fecha_relativa: 'recién',
        comentario
      });
      if (state.comentarios.length > 30) {
        state.comentarios = state.comentarios.slice(0, 30);
      }
    }

    await guardarEstadoRuta(destNorm, state);
    const resumenActualizado = construirResumenTermometro(destRaw, destNorm, state);

    return res.status(200).json({
      ...resumenActualizado,
      mensaje: '¡Voto registrado con éxito en el termómetro comunitario!'
    });
  }

  return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
};

module.exports.default = module.exports;
