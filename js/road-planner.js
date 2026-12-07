/**
 * road-planner.js - FlightBot Escapadas y Rutas Viales
 * Motor unificado de peajes oficiales (Opción 2: geometría OSRM × cabinas GPS oficiales de
 * AUBASA y Vialidad Nacional; Opción 1 fallback: tarifario sincronizado sin números hardcodeados).
 */

// ============================================================================
// MOTOR DE PEAJES OFICIALES (GPS × OSRM + FALLBACK TARIFARIO SIN HARDCODEO)
// ============================================================================
window.FB_TOLL_ENGINE = (function () {
  const _osrmMemCache = new Map();
  const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/driving/';
  const DEFAULT_SCOPE =
    'Solo incluye cabinas oficiales de AUBASA y Vialidad Nacional (TelePASE Cat. Auto). ' +
    'Peajes provinciales/municipales de otras jurisdicciones no están incluidos.';

  function _getKb() {
    return (typeof window !== 'undefined' && window.FB_ROAD_KB) ? window.FB_ROAD_KB : {};
  }

  function getTarifario() {
    const kb = _getKb();
    return (kb && kb.peajes_tarifario && typeof kb.peajes_tarifario === 'object') ? kb.peajes_tarifario : {};
  }

  function getCabinasGps() {
    const kb = _getKb();
    return (kb && Array.isArray(kb.peajes_cabinas_gps)) ? kb.peajes_cabinas_gps : [];
  }

  function getScopeDisclaimer() {
    const kb = _getKb();
    return (kb && kb.peajes_meta && kb.peajes_meta.alcance) ? String(kb.peajes_meta.alcance) : DEFAULT_SCOPE;
  }

  function _rate(tarifario, key) {
    const v = Number(tarifario && tarifario[key]);
    if (Number.isFinite(v) && v > 0) return Math.round(v);
    const ref = Number(tarifario && tarifario.cabina_nacional_ref);
    return (Number.isFinite(ref) && ref > 0) ? Math.round(ref) : 0;
  }

  function _sumKeys(tarifario, keys) {
    if (!Array.isArray(keys) || keys.length === 0) return 0;
    let total = 0;
    for (let i = 0; i < keys.length; i++) {
      total += _rate(tarifario, keys[i]);
    }
    return total;
  }

  function _fmt(n) {
    return '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
  }

  // Distancia perpendicular en km de un punto (lat, lon) a un segmento [p1, p2]
  function pointToSegmentKm(lat, lon, lat1, lon1, lat2, lon2) {
    const cosLat = Math.cos((lat * Math.PI) / 180);
    const kx = 111.32 * cosLat;
    const ky = 111.32;
    const px = lon * kx;
    const py = lat * ky;
    const x1 = lon1 * kx;
    const y1 = lat1 * ky;
    const x2 = lon2 * kx;
    const y2 = lat2 * ky;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const segLen2 = dx * dx + dy * dy;
    if (segLen2 <= 1e-12) {
      return Math.hypot(px - x1, py - y1);
    }
    let t = ((px - x1) * dx + (py - y1) * dy) / segLen2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  // Cruza polilínea GeoJSON [[lon, lat], ...] contra las 49 cabinas oficiales GPS
  function detectarPeajesEnPolilinea(coords) {
    const cabinas = getCabinasGps();
    if (!Array.isArray(coords) || coords.length < 2 || cabinas.length === 0) {
      return null;
    }

    // Bounding box rápido de la polilínea para descartar cabinas lejanas en O(1)
    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    for (let i = 0; i < coords.length; i++) {
      const lon = coords[i][0];
      const lat = coords[i][1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
    const padDeg = 0.05;
    const hits = [];

    for (let b = 0; b < cabinas.length; b++) {
      const cab = cabinas[b];
      const cLat = Number(cab.lat);
      const cLon = Number(cab.lon);
      const radio = Number(cab.radio_km) || 1.5;
      if (
        cLat < minLat - padDeg || cLat > maxLat + padDeg ||
        cLon < minLon - padDeg || cLon > maxLon + padDeg
      ) {
        continue;
      }

      let minDist = Infinity;
      let hitIdx = -1;
      for (let i = 0; i < coords.length - 1; i++) {
        const c1 = coords[i];
        const c2 = coords[i + 1];
        const d = pointToSegmentKm(cLat, cLon, c1[1], c1[0], c2[1], c2[0]);
        if (d < minDist) {
          minDist = d;
          hitIdx = i;
          if (d < 0.08) break;
        }
      }
      if (minDist <= radio) {
        hits.push({
          idx: hitIdx,
          id: cab.id,
          nombre: cab.nombre,
          ruta: cab.ruta,
          operador: cab.operador,
          tarifa_ars: Math.round(Number(cab.tarifa_ars) || 0)
        });
      }
    }

    hits.sort((a, b) => a.idx - b.idx);

    const totalIda = hits.reduce((acc, h) => acc + h.tarifa_ars, 0);
    const scope = getScopeDisclaimer();
    let detalle;
    if (hits.length > 0) {
      const partes = hits.map(h => `${h.nombre} (${h.ruta}: ${_fmt(h.tarifa_ars)})`);
      detalle =
        `Peajes oficiales detectados en tu traza GPS (AUBASA / Vialidad Nacional · TelePASE auto): ` +
        `${partes.join(' + ')}. Total por tramo: ${_fmt(totalIda)}. ${scope}`;
    } else {
      detalle =
        `Sin cabinas oficiales de AUBASA ni Vialidad Nacional sobre esta traza ($0). ${scope}`;
    }

    return {
      peajesIda: totalIda,
      peajesDetalle: detalle,
      cabinas: hits,
      modo: 'gps_osrm'
    };
  }

  // Consulta OSRM (con caché en memoria + sessionStorage y timeout defensivo)
  async function consultarOsrmRuta(origLat, origLon, destLat, destLon, timeoutMs) {
    if (!Number.isFinite(origLat) || !Number.isFinite(origLon) || !Number.isFinite(destLat) || !Number.isFinite(destLon)) {
      return null;
    }
    const key = `fb_osrm_${origLat.toFixed(3)}_${origLon.toFixed(3)}_${destLat.toFixed(3)}_${destLon.toFixed(3)}`;
    if (_osrmMemCache.has(key)) {
      return _osrmMemCache.get(key);
    }
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.coords) && parsed.coords.length >= 2) {
          _osrmMemCache.set(key, parsed);
          return parsed;
        }
      }
    } catch (_) {}

    const url = `${OSRM_BASE_URL}${origLon.toFixed(5)},${origLat.toFixed(5)};${destLon.toFixed(5)},${destLat.toFixed(5)}?overview=full&geometries=geojson`;
    const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 3500) : null;

    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !Array.isArray(data.routes) || !data.routes[0] || !data.routes[0].geometry) {
        return null;
      }
      const route = data.routes[0];
      const rawCoords = route.geometry.coordinates || [];
      if (rawCoords.length < 2) return null;

      // Reducir ligeramente densidad extrema (>1200 puntos) preservando fidelidad < 100 m para caché ágil
      let coords = rawCoords;
      if (rawCoords.length > 1200) {
        const step = Math.ceil(rawCoords.length / 900);
        coords = [];
        for (let i = 0; i < rawCoords.length; i += step) coords.push(rawCoords[i]);
        if (coords[coords.length - 1] !== rawCoords[rawCoords.length - 1]) {
          coords.push(rawCoords[rawCoords.length - 1]);
        }
      }

      const result = {
        distanciaKm: Math.max(1, Math.round((Number(route.distance) || 0) / 1000)),
        duracionHoras: Math.max(0.25, (Number(route.duration) || 0) / 3600),
        coords: coords
      };
      _osrmMemCache.set(key, result);
      try {
        sessionStorage.setItem(key, JSON.stringify(result));
      } catch (_) {}
      return result;
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Fallback Opción 1: cálculo 100% derivado del tarifario oficial sincronizado (cero hardcodeo)
  function estimarPeajesFallback(opts) {
    const t = getTarifario();
    const scope = getScopeDisclaimer();
    const distIda = Math.max(1, Number(opts && opts.distIda) || 350);
    const cKey = (opts && opts.cKey) || '';
    const esSantaFe = Boolean(opts && opts.esSantaFe);
    const esCordoba = Boolean(opts && opts.esCordoba);
    const origEsPata = Boolean(opts && opts.origEsPata);
    const destEsPata = Boolean(opts && opts.destEsPata);

    if (origEsPata && destEsPata) {
      return {
        peajesIda: 0,
        peajesDetalle: `Sin cabinas nacionales de Vialidad Nacional en rutas patagónicas ($0). ${scope}`,
        modo: 'fallback_tarifario'
      };
    }

    if (esSantaFe) {
      if (cKey === 'cordillera_sur') {
        const r8 = _rate(t, 'rn8_corredor');
        const r5 = _rate(t, 'rn5_cabina');
        const total = r8 + r5;
        return {
          peajesIda: total,
          peajesDetalle: `Vialidad Nacional (TelePASE auto): RN 8 Venado Tuerto (${_fmt(r8)}) + RN 5 Trenque Lauquen (${_fmt(r5)}). Total ida: ${_fmt(total)}. ${scope}`,
          modo: 'fallback_tarifario'
        };
      }
      if (cKey === 'centro_norte') {
        const au = _rate(t, 'au_ros_cba');
        const total = 2 * au;
        return {
          peajesIda: total,
          peajesDetalle: `Vialidad Nacional (TelePASE auto): Au. Rosario-Córdoba (Carcarañá + James Craik: 2 × ${_fmt(au)} = ${_fmt(total)}). ${scope}`,
          modo: 'fallback_tarifario'
        };
      }
      if (cKey === 'cuyo') {
        const r8 = _rate(t, 'rn8_corredor');
        const r7m = _rate(t, 'rn7_mediterraneo');
        const r7c = _rate(t, 'rn7_cuyo');
        const total = r8 + r7m + r7c;
        return {
          peajesIda: total,
          peajesDetalle: `Vialidad Nacional (TelePASE auto): RN 8 Venado Tuerto (${_fmt(r8)}) + RN 7 Vicuña Mackenna (${_fmt(r7m)}) + La Paz (${_fmt(r7c)}). Total ida: ${_fmt(total)}. ${scope}`,
          modo: 'fallback_tarifario'
        };
      }
      if (cKey === 'litoral_brasil') {
        const rv = _rate(t, 'rn174_rosario_victoria');
        const ce = _rate(t, 'rn14_colonia_elia');
        const ye = _rate(t, 'rn14_yerua');
        const total = rv + ce + ye;
        return {
          peajesIda: total,
          peajesDetalle: `Vialidad Nacional (TelePASE auto): Puente Rosario-Victoria (${_fmt(rv)}) + RN 14 Colonia Elía (${_fmt(ce)}) + Yeruá (${_fmt(ye)}). Total ida: ${_fmt(total)}. ${scope}`,
          modo: 'fallback_tarifario'
        };
      }
    }

    if (esCordoba) {
      if (cKey === 'cordillera_sur') {
        const r7 = _rate(t, 'rn7_mediterraneo');
        return {
          peajesIda: r7,
          peajesDetalle: `Vialidad Nacional (TelePASE auto): cruce RN 7 Vicuña Mackenna (${_fmt(r7)}). ${scope} (No incluye Caminos de las Sierras RAC).`,
          modo: 'fallback_tarifario'
        };
      }
      if (cKey === 'cuyo') {
        const r7c = _rate(t, 'rn7_cuyo');
        return {
          peajesIda: r7c,
          peajesDetalle: `Vialidad Nacional (TelePASE auto): RN 7 La Paz (${_fmt(r7c)}). ${scope} (No incluye peajes provinciales de Córdoba ni San Luis).`,
          modo: 'fallback_tarifario'
        };
      }
    }

    // Estimación proporcional dinámica usando la mediana vigente de cabinas de Vialidad Nacional
    const refCabina = _rate(t, 'cabina_nacional_ref');
    const cabinasEst = distIda < 90 ? 0 : Math.max(1, Math.round(distIda / 240));
    const total = cabinasEst * refCabina;
    return {
      peajesIda: total,
      peajesDetalle:
        cabinasEst > 0
          ? `Estimación dinámica Vialidad Nacional (sin conexión OSRM · ${cabinasEst} cabina${cabinasEst > 1 ? 's' : ''} ref. × ${_fmt(refCabina)} = ${_fmt(total)} por tramo). ${scope}`
          : `Tramo corto sin cabinas troncales estimadas ($0). ${scope}`,
      modo: 'fallback_tarifario'
    };
  }

  // Orquestador unificado: Opción 2 (OSRM + GPS) con Fallback automático a Opción 1 (tarifario oficial)
  async function resolverPeajesParaRuta(opts) {
    const esAmba = Boolean(opts && opts.esAmba);
    const esPlantillaExacta = Boolean(opts && opts.esPlantillaExacta);
    const plantilla = opts && opts.plantilla;

    // Para las 14 rutas insignia curadas desde AMBA (donde recomendamos traza segura ej. RP 20 o RN 12 AR),
    // respetamos el desglose oficial sincronizado de esa traza recomendada.
    if (esAmba && esPlantillaExacta && plantilla && Number.isFinite(Number(plantilla.peajes_ida_ars))) {
      return {
        peajesIda: Math.round(Number(plantilla.peajes_ida_ars)),
        peajesDetalle: String(plantilla.peajes_detalle || getScopeDisclaimer()),
        distanciaOsrmKm: null,
        modo: 'corredor_oficial'
      };
    }

    // Opción 2: cualquier ruta nueva, destino intermedio o salida desde el interior -> GPS × OSRM real
    const nOrig = opts && opts.nOrig;
    const nDest = opts && opts.nDest;
    if (
      nOrig && nDest &&
      Number.isFinite(Number(nOrig.lat)) && Number.isFinite(Number(nOrig.lon)) &&
      Number.isFinite(Number(nDest.lat)) && Number.isFinite(Number(nDest.lon))
    ) {
      const osrm = await consultarOsrmRuta(
        Number(nOrig.lat), Number(nOrig.lon),
        Number(nDest.lat), Number(nDest.lon),
        3500
      );
      if (osrm && osrm.coords) {
        const resGps = detectarPeajesEnPolilinea(osrm.coords);
        if (resGps) {
          return {
            peajesIda: resGps.peajesIda,
            peajesDetalle: resGps.peajesDetalle,
            cabinas: resGps.cabinas,
            distanciaOsrmKm: osrm.distanciaKm,
            modo: 'gps_osrm'
          };
        }
      }
    }

    // Fallback Opción 1: tarifario oficial sincronizado sin ningún valor hardcodeado
    const fb = estimarPeajesFallback(opts || {});
    return {
      peajesIda: fb.peajesIda,
      peajesDetalle: fb.peajesDetalle,
      distanciaOsrmKm: null,
      modo: fb.modo
    };
  }

  return {
    getTarifario,
    getCabinasGps,
    getScopeDisclaimer,
    sumBoothKeys: (keys) => _sumKeys(getTarifario(), keys),
    pointToSegmentKm,
    detectarPeajesEnPolilinea,
    consultarOsrmRuta,
    estimarPeajesFallback,
    resolverPeajesParaRuta
  };
})();

// Base de conocimiento de escapadas (peajes calculados dinámicamente desde FB_ROAD_KB.peajes_tarifario)
const CORREDORES_VIALES_KB = {
  bariloche: {
    nombre: "Bariloche & Región de los Lagos",
    km: 1580,
    cabinasIda: ["acceso_oeste", "acceso_oeste", "rn5_cabina", "rn5_cabina", "rn5_cabina"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Oeste + RN 5 (Olivera, 9 de Julio, Trenque Lauquen)",
    traza: "RN 5 ➔ RP 20 (Ruta del Desierto) ➔ RN 151 ➔ RN 237",
    esPata: true,
    semaforo: {
      nivel: "amarillo",
      icono: "🟡",
      titulo: "Precaución · Tramos Largos y Viento en La Pampa",
      desc: "RN 5 con tránsito de camiones. RP 20 (Ruta del Desierto) son 205 km rectos sin estaciones intermedias ni sombra: tanque lleno obligatorio en Chacharramendi o Colonia 25 de Mayo. Cuidado con somnolencia y animales sueltos."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Chacharramendi (km 650) · Colonia 25 de Mayo (km 850) · Neuquén Capital (km 1.150) · Piedra del Águila (km 1.380)."
  },
  costa: {
    nombre: "Partido de La Costa (San Bernardo / Mar de Ajó / Mar del Tuyú)",
    km: 345,
    cabinasIda: ["aubasa_dock_sud_hudson", "aubasa_dock_sud_hudson", "aubasa_rp2_samborombon_maipu", "aubasa_rp11_la_huella"],
    peajesDesc: "AUBASA (TelePASE auto): AU La Plata + Samborombón + La Huella (RP 11)",
    traza: "Autovía 2 (Dolores) ➔ RP 63 ➔ RP 11 Interbalnearia",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Doble Mano y Asfalto en Buen Estado",
      desc: "Autovía 2 y RP 11 con calzada doble mano y servicios 24 hs continuos. Precaución con radares de velocidad en zonas urbanas (Chascomús, Castelli, Dolores)."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Parador Atalaya (km 113 Chascomús) · YPF Full Dolores (km 204)."
  },
  mardel: {
    nombre: "Mar del Plata & Chapadmalal",
    km: 415,
    cabinasIda: ["aubasa_dock_sud_hudson", "aubasa_dock_sud_hudson", "aubasa_rp2_samborombon_maipu", "aubasa_rp2_samborombon_maipu"],
    peajesDesc: "AUBASA (TelePASE auto): AU La Plata + Samborombón + Maipú (Autovía 2)",
    traza: "Autovía 2 directa a Mar del Plata ➔ RP 11 a Chapadmalal",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autovía 2 100% Doble Mano",
      desc: "Calzada rápida y paradores continuos cada 40 km. Controles de velocidad en Lezama, Castelli y Dolores."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Atalaya (km 113 Chascomús) · Minotauro Castelli (km 184) · YPF Maipú (km 274)."
  },
  pinamar: {
    nombre: "Pinamar, Cariló & Villa Gesell",
    km: 365,
    cabinasIda: ["aubasa_dock_sud_hudson", "aubasa_dock_sud_hudson", "aubasa_rp2_samborombon_maipu", "aubasa_rp11_la_huella"],
    peajesDesc: "AUBASA (TelePASE auto): AU La Plata + Samborombón + La Huella (RP 11)",
    traza: "Autovía 2 ➔ RP 63 ➔ RP 11 ➔ RP 56 (Autovía) ➔ RP 74",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autovía 2 y RP 56 Doble Mano",
      desc: "RP 56 y RP 11 transformadas en autovía. Tránsito fluido con precaución en rotonda de Gral. Conesa y acceso a Pinamar RP 74."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Atalaya Chascomús (km 113) · Dolores (km 204) · Parador Conesa (km 270)."
  },
  tandil: {
    nombre: "Tandil & Sierras del Tandil",
    km: 360,
    cabinasIda: ["acceso_riccheri", "rn3_canuelas", "rn226_dorado"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Riccheri + RN 3 Cañuelas + RN 226 Vasconia",
    traza: "RN 3 ➔ RP 30 / RN 226 (o Autovía 2 hasta Las Armas ➔ RP 74)",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autovía 2 hasta Las Armas y RP 74",
      desc: "Ruta 74 asfaltada y señalizada. Alternativa por RN 3 con tráfico pesado de camiones hacia Cañuelas y Azul."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Atalaya Chascomús (km 113) · YPF Las Armas (km 299) · Azul YPF (si vas por RN 3)."
  },
  ventana: {
    nombre: "Sierra de la Ventana & Villa Ventana",
    km: 560,
    cabinasIda: ["acceso_riccheri", "rn3_canuelas", "rn226_hinojo"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Riccheri + RN 3 Cañuelas + RN 226 Hinojo",
    traza: "RN 3 (Azul / Olavarría) ➔ RP 76 (Tornquist / Ventana)",
    esPata: false,
    semaforo: {
      nivel: "amarillo",
      icono: "🟡",
      titulo: "Precaución · RN 3 y RP 76 con Baches y Curvas Serranas",
      desc: "RN 3 tiene intenso tráfico de camiones cerealeros. RP 76 hacia Tornquist y Villa Ventana tiene curvas pronunciadas y cruce de fauna."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> San Miguel del Monte (km 110) · Azul YPF cruce RP 226 (km 300) · Gral. La Madrid (km 450)."
  },
  colon: {
    nombre: "Colón & Parque Nacional El Palmar",
    km: 330,
    cabinasIda: ["acceso_norte", "rn12_zarate", "rn14_colonia_elia"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Norte + Zárate-Brazo Largo + Colonia Elía (RN 14)",
    traza: "RN 9 ➔ Zárate-Brazo Largo ➔ RN 12 ➔ RN 14 (Autovía)",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autovía RN 14 100% Doble Mano",
      desc: "Autovía del Mercosur en excelente estado. Atención a controles de Gendarmería en Ceibas y radares en Entre Ríos."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Zárate (km 85) · Ceibas (km 160) · Gualeguaychú YPF Full (km 230)."
  },
  calamuchita: {
    nombre: "Córdoba: Valle de Calamuchita (VGB / Cumbrecita)",
    km: 720,
    cabinasIda: ["acceso_norte", "rn9_zarate", "rn9_lagos", "au_ros_cba", "au_ros_cba"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Panamericana + RN 9 Zárate + Gral. Lagos + Carcarañá + James Craik (no incluye RAC Córdoba)",
    traza: "Autopista RN 9 (Rosario ➔ Córdoba) ➔ RP C45 ➔ RP 5",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autopista RN 9 Doble Mano + RP 5",
      desc: "Autopista Panamericana y RN 9 Rosario-Córdoba impecable. RP 5 de montaña con curvas escénicas hacia Dique Los Molinos."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Shell Alvear / Rosario (km 280) · Villa María (km 500) · Alta Gracia (km 680)."
  },
  traslasierra: {
    nombre: "Córdoba: Valle de Traslasierra (Mina Clavero / Nono)",
    km: 830,
    cabinasIda: ["acceso_norte", "rn9_zarate", "rn9_lagos", "au_ros_cba", "au_ros_cba"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Autopista RN 9 + Au. Rosario-Córdoba (no incluye RAC Córdoba)",
    traza: "RN 9 ➔ Córdoba ➔ RP 34 (Camino de las Altas Cumbres a 2.200 m)",
    esPata: false,
    semaforo: {
      nivel: "amarillo",
      icono: "🟡",
      titulo: "Precaución · Camino de las Altas Cumbres (2.200 m)",
      desc: "Subida imponente con curvas cerradas, bancos de niebla repentinos y vientos fuertes. Frenar con caja en bajadas."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Rosario (km 300) · Villa María (km 550) · Parador El Cóndor Altas Cumbres (km 760)."
  },
  montehermoso: {
    nombre: "Monte Hermoso & Pehuen Có",
    km: 630,
    cabinasIda: ["acceso_riccheri", "rn3_canuelas", "rn226_hinojo"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Riccheri + RN 3 Cañuelas + RN 226 Hinojo",
    traza: "RN 3 (Azul ➔ Coronel Dorrego) ➔ RP 78",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · RN 3 directo y acceso por RP 78",
      desc: "Ruta 3 con pavimento firme y señalización clara. RP 78 en excelente estado hasta la costa."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> San Miguel del Monte (km 110) · Azul (km 300) · Tres Arroyos YPF (km 495)."
  },
  merlo: {
    nombre: "Villa de Merlo (San Luis)",
    km: 780,
    cabinasIda: ["acceso_norte", "rn8_corredor", "rn8_corredor", "rn8_corredor"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Norte + RN 8 Larena, Solís y Venado Tuerto (no incluye peajes provinciales de San Luis)",
    traza: "RN 8 / RN 7 ➔ Río Cuarto ➔ RP 1 / Autopista de los Comechingones",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autopistas de San Luis Iluminadas",
      desc: "San Luis cuenta con autopistas provinciales iluminadas y señalizadas con Wi-Fi en cabinas y asfalto impecable."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Pergamino (km 220) · Venado Tuerto (km 360) · Río Cuarto (km 610)."
  },
  mendoza: {
    nombre: "Mendoza & Valle de Uco",
    km: 1050,
    cabinasIda: ["acceso_oeste", "acceso_oeste", "rn7_mediterraneo", "rn7_mediterraneo", "rn7_mediterraneo", "rn7_cuyo"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Oeste + RN 7 Villa Espil, Junín, Vicuña Mackenna y La Paz (no incluye San Luis)",
    traza: "RN 7 directa a Mendoza ➔ RP 86 al Valle de Uco",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · RN 7 Doble Vía en gran parte",
      desc: "Tramos de autopista y doble vía continuos. Mucho tránsito de camiones internacionales hacia Chile. Desvío por RP 86 a Tupungato."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Junín (km 260) · Laboulaye (km 490) · Villa Mercedes (km 700) · San Luis (km 790)."
  },
  areco: {
    nombre: "San Antonio de Areco",
    km: 120,
    cabinasIda: ["acceso_norte", "rn8_corredor", "rn8_corredor"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Norte + RN 8 Larena y Solís",
    traza: "RN 8 (Autopista Panamericana Ramal Pilar ➔ Solís)",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autopista RN 8 Rápida",
      desc: "Autovía rápida sin baches a menos de 2 horas de Capital."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Pilar (km 50) · Solís (km 100)."
  },
  chascomus: {
    nombre: "Chascomús y Laguna",
    km: 125,
    cabinasIda: ["aubasa_dock_sud_hudson", "aubasa_dock_sud_hudson", "aubasa_rp2_samborombon_maipu"],
    peajesDesc: "AUBASA (TelePASE auto): AU La Plata + Samborombón (Autovía 2)",
    traza: "Autovía 2 directa hasta el acceso norte de Chascomús",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autovía 2 Calzada Doble Mano",
      desc: "Autovía rápida doble mano con servicios continuos y radares en zonas urbanas."
    },
    paradas: "💡 <b>Parada Clásica:</b> Parador Atalaya Chascomús (km 113)."
  },
  jofre: {
    nombre: "Tomás Jofré & Mercedes",
    km: 100,
    cabinasIda: ["acceso_oeste", "acceso_oeste", "rn5_cabina"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Oeste + RN 5 Olivera",
    traza: "Acceso Oeste ➔ RN 5 hasta Mercedes ➔ RP 42 a Jofré",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Acceso Oeste y RN 5 en Excelente Estado",
      desc: "Autopista rápida y segura hasta Luján y RN 5 hasta Mercedes."
    },
    paradas: "💡 <b>Parada Clásica:</b> Luján (km 65) · Pulperías de Jofré."
  },
  sanpedro: {
    nombre: "San Pedro & Vuelta de Obligado",
    km: 170,
    cabinasIda: ["acceso_norte", "rn9_zarate"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Norte + RN 9 Zárate/Lima",
    traza: "RN 9 (Panamericana Ramal Campana ➔ San Pedro)",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autopista Panamericana RN 9",
      desc: "Ruta troncal rápida doble mano hasta el acceso a San Pedro."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> Campana (km 75) · Baradero (km 145)."
  },
  vicentelopez: {
    nombre: "Costanera Vicente López & Olivos",
    km: 18,
    cabinasIda: [],
    peajesDesc: "Sin cabinas de AUBASA ni Vialidad Nacional (peajes urbanos AUSA no incluidos)",
    traza: "Av. Lugones / Av. del Libertador ➔ Av. Gral Paz ➔ Paseo de la Costa",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Acceso Ribereño Ágil",
      desc: "Vialidad urbana fluida los domingos por la mañana. Se aconseja llegar antes de las 14:00 hs para conseguir estacionamiento fácil frente al río."
    },
    paradas: "💡 <b>Puntos Clave:</b> Paseo de la Costa (Av. San Martín y Río) · Puerto de Olivos (Av. Corrientes y Río)."
  },
  carloskeen: {
    nombre: "Carlos Keen & Luján",
    km: 80,
    cabinasIda: ["acceso_oeste", "acceso_oeste"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Oeste (Ituzaingó + Luján)",
    traza: "Acceso Oeste (RN 7) ➔ Empalme camino asfaltado a Carlos Keen",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autopista Acceso Oeste Doble Mano",
      desc: "Autopista rápida con múltiples carriles hasta Luján. El camino de acceso a Carlos Keen está pavimentado. Tránsito cargado al regreso los domingos después de las 18 hs."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> km 65 Luján (YPF Full) · Puestos rurales de pastelitos en el acceso."
  },
  lobos: {
    nombre: "Lobos & Laguna de Lobos",
    km: 100,
    cabinasIda: ["acceso_riccheri", "rn205_uribelarrea"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Riccheri + RN 205 Uribelarrea",
    traza: "Autopista Ezeiza-Cañuelas ➔ RN 205 directo a Lobos",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Corredor Sur RN 205",
      desc: "Autopista hasta Cañuelas y luego RN 205 de mano única con buen asfalto. Respetar velocidades máximas en cruces urbanos de Cañuelas y Uribelarrea."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> km 64 Cañuelas · Paradores de artículos de pesca y carnada en RP 41."
  },
  uribelarrea: {
    nombre: "Uribelarrea (Cañuelas)",
    km: 85,
    cabinasIda: ["acceso_riccheri", "rn205_uribelarrea"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Riccheri + RN 205 Uribelarrea",
    traza: "Autopista Ezeiza-Cañuelas ➔ RN 205 (km 82.5)",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Acceso Directo por Autopista",
      desc: "Autopista fluida hasta Cañuelas. Acceso asfaltado flanqueado por eucaliptos. Calles internas de tierra consolidadas transitables para cualquier vehículo."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> km 64 Cañuelas · Escuela Agrotécnica Don Bosco."
  },
  gualeguaychu: {
    nombre: "Gualeguaychú & Playas de Río",
    km: 230,
    cabinasIda: ["acceso_norte", "rn12_zarate"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Norte + Zárate-Brazo Largo (RN 12)",
    traza: "RN 9 Panamericana ➔ Complejo Zárate-Brazo Largo ➔ RN 12 ➔ RN 14",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autovía Mercosur Doble Vía",
      desc: "Excelente corredor autovía 100% doble carril. Precaución con viento lateral sobre los puentes del complejo Zárate-Brazo Largo."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> km 85 Zárate (YPF Full) · km 145 Ceibas (parador de nueces y cítricos)."
  },
  rosario: {
    nombre: "Rosario & Costanera del Paraná",
    km: 300,
    cabinasIda: ["acceso_norte", "rn9_zarate", "rn9_lagos"],
    peajesDesc: "Vialidad Nacional (TelePASE auto): Acceso Norte + RN 9 Zárate/Lima + Gral. Lagos",
    traza: "Autopista Panamericana RN 9 directa Buenos Aires - Rosario",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Autopista Doble Mano Rápida",
      desc: "Autopista troncal nacional en buen estado con estaciones y servicios cada 30-40 km. Tránsito fluido con camiones por carril derecho."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> km 153 San Pedro (ensaimadas) · km 225 San Nicolás (Santuario de la Virgen)."
  },
  necochea: {
    nombre: "Necochea & Quequén",
    km: 510,
    cabinasIda: ["aubasa_dock_sud_hudson", "aubasa_dock_sud_hudson", "aubasa_rp2_samborombon_maipu", "aubasa_rp2_samborombon_maipu"],
    peajesDesc: "AUBASA (TelePASE auto): AU La Plata + Samborombón + Maipú (Autovía 2)",
    traza: "Autovía 2 hasta Las Armas ➔ RP 74 (Tandil/Juárez) ➔ RP 86 hasta Necochea",
    esPata: false,
    semaforo: {
      nivel: "amarillo",
      icono: "🟡",
      titulo: "Precaución · Tramo de Ruta Provincial Simple",
      desc: "Autovía 2 excelente hasta km 299. La RP 74 y RP 86 son de mano única: circular de día con luces bajas encendidas y adelantarse con precaución."
    },
    paradas: "💡 <b>Paradas Clásicas:</b> km 113 Chascomús (Atalaya) · km 299 Las Armas · Benito Juárez."
  }
};

// Función para obtener los datos del corredor con peajes hidratados en vivo desde FB_ROAD_KB
function _hidratarCorredor(item) {
  const peajesIda = window.FB_TOLL_ENGINE.sumBoothKeys(item.cabinasIda || []);
  const scope = window.FB_TOLL_ENGINE.getScopeDisclaimer();
  return Object.assign({}, item, {
    peajesIda: peajesIda,
    peajes: peajesIda * 2,
    peajesDesc: `${item.peajesDesc}. ${scope}`
  });
}

function obtenerCorredorVial(destinoTexto) {
  if (!destinoTexto) return _hidratarCorredor(CORREDORES_VIALES_KB.costa);
  const d = destinoTexto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  if (d.includes('bariloche') || d.includes('angostura') || d.includes('san martin') || d.includes('lagos')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.bariloche);
  } else if (d.includes('tuyu') || d.includes('bernardo') || d.includes('ajo') || d.includes('costa') || d.includes('teresita')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.costa);
  } else if (d.includes('plata') || d.includes('chapadmalal') || d.includes('miramar')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.mardel);
  } else if (d.includes('pinamar') || d.includes('gesell') || d.includes('carilo') || d.includes('pampas')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.pinamar);
  } else if (d.includes('tandil')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.tandil);
  } else if (d.includes('ventana') || d.includes('tornquist')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.ventana);
  } else if (d.includes('colon') || d.includes('palmar')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.colon);
  } else if (d.includes('calamuchita') || d.includes('belgrano') || d.includes('cumbrecita') || d.includes('santa rosa')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.calamuchita);
  } else if (d.includes('traslasierra') || d.includes('mina clavero') || d.includes('nono') || d.includes('san javier')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.traslasierra);
  } else if (d.includes('monte hermoso') || d.includes('pehuen')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.montehermoso);
  } else if (d.includes('merlo') || d.includes('san luis')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.merlo);
  } else if (d.includes('mendoza') || d.includes('uco') || d.includes('san rafael')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.mendoza);
  } else if (d.includes('areco') || d.includes('vagues')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.areco);
  } else if (d.includes('chascomus')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.chascomus);
  } else if (d.includes('jofre') || d.includes('mercedes')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.jofre);
  } else if (d.includes('san pedro') || d.includes('obligado')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.sanpedro);
  } else if (d.includes('vicente lopez') || d.includes('olivos')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.vicentelopez);
  } else if (d.includes('carlos keen') || d.includes('keen')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.carloskeen);
  } else if (d.includes('lobos')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.lobos);
  } else if (d.includes('uribelarrea') || d.includes('uribe')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.uribelarrea);
  } else if (d.includes('gualeguaychu') || d.includes('nandubaysal')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.gualeguaychu);
  } else if (d.includes('rosario')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.rosario);
  } else if (d.includes('necochea') || d.includes('quequen')) {
    return _hidratarCorredor(CORREDORES_VIALES_KB.necochea);
  }

  // Fallback dinámico sin números fijos (derivado de tarifa promedio oficial de Vialidad Nacional)
  const fb = window.FB_TOLL_ENGINE.estimarPeajesFallback({ distIda: 380 });
  return {
    nombre: destinoTexto,
    km: 380,
    peajesIda: fb.peajesIda,
    peajes: fb.peajesIda * 2,
    peajesDesc: fb.peajesDetalle,
    traza: "Ruta Nacional según corredor de viaje",
    esPata: false,
    semaforo: {
      nivel: "verde",
      icono: "🟢",
      titulo: "Verde · Corredor Transitable",
      desc: "Ruta pavimentada. Manejá con luces bajas encendidas, velocidad moderada y descansá cada 2 horas."
    },
    paradas: "💡 <b>Recomendación:</b> Cargar combustible en estaciones de servicio de bandera antes de salir."
  };
}

// Automatización dinámica de contadores de escapadas
window.actualizarContadoresEscapadas = function() {
  const cards = document.querySelectorAll('.esc-card');
  const total = cards.length;
  if (!total) return;

  const counts = { todas: total };
  cards.forEach(card => {
    const cat = card.getAttribute('data-cat');
    if (cat) {
      counts[cat] = (counts[cat] || 0) + 1;
    }
  });

  const countBadge = document.getElementById('escapadas-total-count');
  if (countBadge) {
    countBadge.textContent = total;
  }
  const naftaRef = (window.FB_ROAD_KB && window.FB_ROAD_KB.combustibles && window.FB_ROAD_KB.combustibles.nafta && Number(window.FB_ROAD_KB.combustibles.nafta.precio_unidad)) || 2240;
  const heroNaftaEl = document.getElementById('escapadas-hero-nafta-label');
  if (heroNaftaEl) {
    heroNaftaEl.textContent = `nafta actualizada ($${naftaRef.toLocaleString('es-AR')}/L)`;
  }
  const subtitleEl = document.getElementById('escapadas-header-subtitle');
  if (subtitleEl && !countBadge) {
    subtitleEl.innerHTML = `Explorá las <b>${total} guías</b> organizadas en 4 anillos con base en Buenos Aires. Calculá presupuesto real con <b>nafta actualizada ($${naftaRef.toLocaleString('es-AR')}/L)</b>, peajes oficiales de <b>AUBASA y Vialidad Nacional</b>, tramos rotos y <b>ahorro por Ley Patagónica</b>.`;
  }

  const titulosBase = {
    todas: '🌟 Todas las Guías',
    finde_corto: '🟢 Finde Corto (< 3.5 hs · hasta 250 km)',
    finde_largo: '🟡 Finde Largo (4 a 6.5 hs · 350-550 km)',
    vacaciones_semana: '🔵 Vacaciones 1 Semana (7 a 11 hs · 600-950 km)',
    gran_ruta: '🟣 Grandes Rutas (+1000 km)'
  };

  document.querySelectorAll('.esc-filtro-btn').forEach(btn => {
    const cat = btn.getAttribute('data-cat') || (btn.id ? btn.id.replace('btn-filtro-', '') : null);
    if (cat && counts[cat] !== undefined) {
      const base = titulosBase[cat] || btn.textContent.replace(/\s*\(\d+\)/, '').trim();
      btn.textContent = `${base} (${counts[cat]})`;
    }
  });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', window.actualizarContadoresEscapadas);
} else {
  window.actualizarContadoresEscapadas();
}

// Filtro interactivo de tarjetas de escapadas
window.filtrarEscapadas = function(cat) {
  const cards = document.querySelectorAll('.esc-card');
  const btns = document.querySelectorAll('.esc-filtro-btn');
  
  btns.forEach(b => {
    b.style.backgroundColor = '';
    b.style.color = '';
    b.style.borderColor = '';
  });

  const activeBtn = document.getElementById(`btn-filtro-${cat}`);
  if (activeBtn) {
    activeBtn.style.backgroundColor = 'var(--brand-primary)';
    activeBtn.style.color = '#ffffff';
    activeBtn.style.borderColor = 'var(--brand-primary)';
  }

  cards.forEach(card => {
    if (cat === 'todas' || card.getAttribute('data-cat') === cat) {
      card.style.display = 'flex';
    } else {
      card.style.display = 'none';
    }
  });
};

// Carga rápida en el buscador de ruta (respeta el motor principal de escapadas.html si está presente)
window.cargarRutaEnBuscador = function(destino) {
  const input = document.getElementById('fb-road-dest') || document.getElementById('road-destino-input');
  if (input) {
    input.value = destino;
  }
  if (typeof window.setQuickDest === 'function') {
    window.setQuickDest(destino);
  } else if (typeof window.updateFlightBotRoadPlanner === 'function') {
    window.updateFlightBotRoadPlanner();
  } else if (typeof window.calcularRutaWeb === 'function') {
    window.calcularRutaWeb();
  }
  const sec = document.getElementById('rutas-auto') || document.getElementById('planificador-ruta');
  if (sec) sec.scrollIntoView({ behavior: 'smooth' });
};

// Función universal de cálculo dinámico
window.calcularRutaWeb = function() {
  const origenInp = document.getElementById('fb-road-origin') || document.getElementById('road-origen-input') || document.getElementById('fb-road-orig');
  const destInp = document.getElementById('fb-road-dest') || document.getElementById('road-destino-input');
  const fuelSel = document.getElementById('fb-road-fuel') || document.getElementById('road-fuel-select');
  const vehSel = document.getElementById('fb-road-veh') || document.getElementById('road-veh-select');
  const paxSel = document.getElementById('fb-road-pax') || document.getElementById('road-pax-select');

  const origen = (origenInp ? origenInp.value : 'Buenos Aires') || 'Buenos Aires';
  const destino = (destInp ? destInp.value : 'San Bernardo') || 'San Bernardo';
  const fuel = (fuelSel ? fuelSel.value : 'nafta') || 'nafta';
  const veh = (vehSel ? vehSel.value : 'sedan') || 'sedan';
  const pax = parseInt((paxSel ? paxSel.value : '4') || '4', 10);

  const cData = obtenerCorredorVial(destino);

  const km = cData.km;
  const peajes = cData.peajes;
  const traza = cData.traza;
  const esPata = cData.esPata;

  // Fuente única de verdad para combustibles: window.FB_ROAD_KB (actualizado por sync_combustibles.py)
  const kbComb = (window.FB_ROAD_KB && window.FB_ROAD_KB.combustibles) ? window.FB_ROAD_KB.combustibles : {};
  const factorVeh = { compacto: 0.85, sedan: 1.0, suv: 1.18, pickup: 1.38 }[veh] || 1.0;
  const naftaPrecio = Number(kbComb.nafta && kbComb.nafta.precio_unidad) || 2240;
  let precioUnidad = naftaPrecio;
  let consumo100 = (Number(kbComb.nafta && kbComb.nafta.consumo_100) || 8.5) * factorVeh;
  let nombreComb = (kbComb.nafta && kbComb.nafta.nombre) || 'Nafta Súper';

  if (fuel === 'premium') {
    precioUnidad = Math.round(naftaPrecio * 1.15);
    consumo100 = 8.2 * factorVeh;
    nombreComb = 'Nafta Premium';
  } else if (fuel === 'diesel') {
    precioUnidad = Number(kbComb.diesel && kbComb.diesel.precio_unidad) || 2700;
    consumo100 = (Number(kbComb.diesel && kbComb.diesel.consumo_100) || 7.2) * factorVeh;
    nombreComb = (kbComb.diesel && kbComb.diesel.nombre) || 'Diésel';
  } else if (fuel === 'gnc') {
    precioUnidad = Number(kbComb.gnc && kbComb.gnc.precio_unidad) || 800;
    consumo100 = (Number(kbComb.gnc && kbComb.gnc.consumo_100) || 9.5) * factorVeh;
    nombreComb = (kbComb.gnc && kbComb.gnc.nombre) || 'GNC';
  } else if (fuel === 'electrico') {
    precioUnidad = Number(kbComb.electrico && kbComb.electrico.precio_unidad) || 420;
    consumo100 = (Number(kbComb.electrico && kbComb.electrico.consumo_100) || 18.0) * factorVeh;
    nombreComb = (kbComb.electrico && kbComb.electrico.nombre) || 'Eléctrico';
  }

  if (esPata && fuel !== 'gnc' && fuel !== 'electrico') {
    precioUnidad = Math.round(precioUnidad * 0.90); // Tarifa patagónica ponderada (Ley Patagónica)
  }

  const litrosIV = Math.round(((km * 2) / 100) * consumo100);
  const costoComb = litrosIV * precioUnidad;
  const totalViaje = costoComb + peajes;
  const costoPax = Math.round(totalViaje / pax);

  // 1. Textos principales de cabecera
  const elTitulo = document.getElementById('res-titulo-trayecto');
  if (elTitulo) elTitulo.innerText = `${origen} ➔ ${destino}`;

  const elCorredor = document.getElementById('res-corredor-badge');
  if (elCorredor) elCorredor.innerText = `🛣️ ${traza}`;

  const elSubtitulo = document.getElementById('res-subtitulo-vial');
  if (elSubtitulo) elSubtitulo.innerText = `Distancia: ~${km} km por tramo (${km*2} km Ida y Vuelta) · Manejo estimado: ~${Math.floor(km/85)}h ${Math.round((km%85)/85*60)}m`;

  const elTotal = document.getElementById('res-total-ars');
  if (elTotal) elTotal.innerText = `$ ${totalViaje.toLocaleString('es-AR')}`;

  const elPax = document.getElementById('res-pax-ars');
  if (elPax) elPax.innerText = `$ ${costoPax.toLocaleString('es-AR')} c/u (${pax} ${pax === 1 ? "persona" : "personas"})`;

  // 2. Semáforo vial dinámico
  const semaforoBox = document.getElementById('res-semaforo-box');
  const semaforoIcon = document.getElementById('res-semaforo-icon');
  const semaforoTitle = document.getElementById('res-semaforo-title');
  const semaforoDesc = document.getElementById('res-semaforo-desc');

  if (semaforoBox && cData.semaforo) {
    if (cData.semaforo.nivel === 'amarillo') {
      semaforoBox.className = "mt-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 transition-all";
      if (semaforoTitle) semaforoTitle.className = "text-sm font-extrabold text-amber-400";
    } else if (cData.semaforo.nivel === 'rojo') {
      semaforoBox.className = "mt-6 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3 transition-all";
      if (semaforoTitle) semaforoTitle.className = "text-sm font-extrabold text-rose-400";
    } else {
      semaforoBox.className = "mt-6 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-3 transition-all";
      if (semaforoTitle) semaforoTitle.className = "text-sm font-extrabold text-emerald-400";
    }
    if (semaforoIcon) semaforoIcon.innerText = cData.semaforo.icono;
    if (semaforoTitle) semaforoTitle.innerText = cData.semaforo.titulo;
    if (semaforoDesc) semaforoDesc.innerText = cData.semaforo.desc;
  }

  // 3. Desglose detallado de combustible y peajes
  const combDetalleEl = document.getElementById('res-comb-detalle');
  if (combDetalleEl) combDetalleEl.innerText = `~$ ${costoComb.toLocaleString('es-AR')} ARS`;

  const combLitrosEl = document.getElementById('res-comb-litros');
  if (combLitrosEl) {
    combLitrosEl.innerText = `~${litrosIV} ${fuel === 'gnc' ? 'm³' : 'Litros'} (${consumo100.toFixed(1)} ${fuel === 'gnc' ? 'm³' : 'L'}/100km a $${precioUnidad.toLocaleString('es-AR')} ${nombreComb})`;
  }

  const peajesDetalleEl = document.getElementById('res-peajes-detalle');
  if (peajesDetalleEl) peajesDetalleEl.innerText = `~$ ${peajes.toLocaleString('es-AR')} ARS`;

  const peajesDescEl = document.getElementById('res-peajes-desc');
  if (peajesDescEl) {
    peajesDescEl.innerText = cData.peajesDesc || "Peajes según cabinas de la traza";
  }

  // 4. Paradas clásicas
  const paradaEl = document.getElementById('res-parada-clasica');
  if (paradaEl) {
    paradaEl.innerHTML = cData.paradas;
  }

  // 5. Alerta patagónica y botón Google Maps
  const pataBox = document.getElementById('res-pata-box');
  if (pataBox) {
    pataBox.classList.toggle('hidden', !esPata);
  }

  const mapsBtn = document.getElementById('fb-road-maps-btn') || document.getElementById('res-maps-btn');
  if (mapsBtn) {
    if (mapsBtn.id === 'res-maps-btn') {
      mapsBtn.href = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origen)}&destination=${encodeURIComponent(destino)}&travelmode=driving`;
    }
    // Inyectar botón de compartir enlace de ruta junto a Google Maps una sola vez
    if (!document.getElementById('res-share-route-btn') && mapsBtn.parentElement) {
      const shareBtn = document.createElement('button');
      shareBtn.id = 'res-share-route-btn';
      shareBtn.type = 'button';
      shareBtn.className = 'px-4 py-2.5 rounded-xl text-xs font-bold dark:bg-slate-800 bg-slate-100 dark:text-slate-200 text-slate-800 border dark:border-slate-700 border-slate-200 hover:border-blue-500 transition-all cursor-pointer';
      shareBtn.textContent = '🔗 Copiar enlace de ruta';
      shareBtn.addEventListener('click', function () {
        if (typeof window.compartirRutaActual === 'function') {
          window.compartirRutaActual(shareBtn);
        }
      });
      mapsBtn.parentElement.appendChild(shareBtn);
    }
  }

  // Sincronizar parámetros compartibles en la barra de direcciones sin recargar
  if (window.history && typeof window.history.replaceState === 'function') {
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('origen', origen.slice(0, 60));
      nextUrl.searchParams.set('destino', destino.slice(0, 60));
      nextUrl.searchParams.set('combustible', fuel);
      nextUrl.searchParams.set('vehiculo', veh);
      nextUrl.searchParams.set('pax', String(pax));
      window.history.replaceState({}, '', nextUrl.toString());
    } catch (_e) {}
  }
};

// Construye y copia una URL compartible con los parámetros actuales del planificador vial
window.construirUrlRutaCompartible = function () {
  const origenInp = document.getElementById('fb-road-origin') || document.getElementById('road-origen-input') || document.getElementById('fb-road-orig');
  const destInp = document.getElementById('fb-road-dest') || document.getElementById('road-destino-input');
  const fuelSel = document.getElementById('fb-road-fuel') || document.getElementById('road-fuel-select');
  const vehSel = document.getElementById('fb-road-veh') || document.getElementById('road-veh-select');
  const paxSel = document.getElementById('fb-road-pax') || document.getElementById('road-pax-select');

  const url = new URL(window.location.origin + window.location.pathname);
  if (origenInp && origenInp.value) url.searchParams.set('origen', origenInp.value.trim().slice(0, 60));
  if (destInp && destInp.value) url.searchParams.set('destino', destInp.value.trim().slice(0, 60));
  if (fuelSel && fuelSel.value) url.searchParams.set('combustible', fuelSel.value);
  if (vehSel && vehSel.value) url.searchParams.set('vehiculo', vehSel.value);
  if (paxSel && paxSel.value) url.searchParams.set('pax', paxSel.value);
  return url.toString();
};

window.compartirRutaActual = function (btnEl) {
  const shareUrl = window.construirUrlRutaCompartible();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(shareUrl).then(() => {
      if (btnEl) {
        const prev = btnEl.textContent;
        btnEl.textContent = '✓ Enlace copiado';
        setTimeout(() => { btnEl.textContent = prev; }, 1800);
      }
    }).catch(() => {});
  }
};

// Aplica query params (?origen=...&destino=...&combustible=...&vehiculo=...&pax=...) con validación estricta
function aplicarParametrosUrlRuta() {
  try {
    const params = new URLSearchParams(window.location.search);
    const origenParam = (params.get('origen') || '').trim().slice(0, 60);
    const destinoParam = (params.get('destino') || '').trim().slice(0, 60);
    const fuelParam = (params.get('combustible') || '').trim().toLowerCase();
    const vehParam = (params.get('vehiculo') || '').trim().toLowerCase();
    const paxParam = parseInt(params.get('pax') || '', 10);

    const origenInp = document.getElementById('fb-road-origin') || document.getElementById('road-origen-input') || document.getElementById('fb-road-orig');
    const destInp = document.getElementById('fb-road-dest') || document.getElementById('road-destino-input');
    const fuelSel = document.getElementById('fb-road-fuel') || document.getElementById('road-fuel-select');
    const vehSel = document.getElementById('fb-road-veh') || document.getElementById('road-veh-select');
    const paxSel = document.getElementById('fb-road-pax') || document.getElementById('road-pax-select');

    if (origenInp && origenParam) origenInp.value = origenParam;
    if (destInp && destinoParam) destInp.value = destinoParam;
    if (fuelSel && ['nafta', 'premium', 'diesel', 'gnc', 'electrico'].includes(fuelParam)) fuelSel.value = fuelParam;
    if (vehSel && ['compacto', 'sedan', 'suv', 'pickup'].includes(vehParam)) vehSel.value = vehParam;
    if (paxSel && Number.isFinite(paxParam) && paxParam >= 1 && paxParam <= 8) paxSel.value = String(paxParam);
  } catch (_e) {}
}

// Inicialización automática
function _iniciarPlanificadorRuta() {
  aplicarParametrosUrlRuta();
  if (typeof window.actualizarContadoresEscapadas === 'function') window.actualizarContadoresEscapadas();
  if (typeof window.updateFlightBotRoadPlanner === 'function') {
    window.updateFlightBotRoadPlanner();
    // Asegurar botón de compartir ruta en escapadas.html
    const mapsBtn = document.getElementById('fb-road-maps-btn');
    if (mapsBtn && !document.getElementById('res-share-route-btn') && mapsBtn.parentElement) {
      const shareBtn = document.createElement('button');
      shareBtn.id = 'res-share-route-btn';
      shareBtn.type = 'button';
      shareBtn.className = 'px-4 py-2.5 rounded-xl text-xs font-bold dark:bg-slate-800 bg-slate-100 dark:text-slate-200 text-slate-800 border dark:border-slate-700 border-slate-200 hover:border-blue-500 transition-all cursor-pointer';
      shareBtn.textContent = '🔗 Copiar enlace de ruta';
      shareBtn.addEventListener('click', function () {
        if (typeof window.compartirRutaActual === 'function') window.compartirRutaActual(shareBtn);
      });
      mapsBtn.parentElement.appendChild(shareBtn);
    }
  } else if (typeof window.calcularRutaWeb === 'function') {
    window.calcularRutaWeb();
  }
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  _iniciarPlanificadorRuta();
} else {
  document.addEventListener('DOMContentLoaded', _iniciarPlanificadorRuta);
}
