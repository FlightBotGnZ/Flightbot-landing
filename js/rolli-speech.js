/**
 * FlightBot - Rolli Speech & Flash Deals Engine
 * Brand Voice: First-person argentinian traveler tech copilot (friendly, sharp, data-driven)
 */

(function () {
  'use strict';

  // Escapa caracteres HTML para prevenir XSS en inserciones dinámicas
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Resuelve la foto oficial del destino desde el catálogo centralizado de guías (FB_GUIAS_KB)
  function resolveDestinationImage(destId, fallbackUrl) {
    const safeFallback = (typeof fallbackUrl === 'string' && fallbackUrl.startsWith('https://'))
      ? fallbackUrl
      : 'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=800&q=80';
    const guideKb = (typeof window !== 'undefined' && window.FB_GUIAS_KB && typeof window.FB_GUIAS_KB === 'object')
      ? window.FB_GUIAS_KB
      : null;
    if (!guideKb || !destId) return safeFallback;

    const entry = guideKb[destId];
    const rawImg = entry && typeof entry.imagen_unsplash === 'string' ? entry.imagen_unsplash.trim() : '';
    if (!rawImg || !rawImg.startsWith('https://')) return safeFallback;

    // Ajusta el ancho a 800px para las tarjetas de portada manteniendo la misma foto verificada
    return rawImg.replace(/([?&])w=\d+/i, '$1w=800');
  }

  // Catálogo de oportunidades destacadas detectadas por Rolli
  const ROLLI_DEALS = [
    {
      id: 'bariloche',
      ciudad: 'Bariloche',
      iata: 'BRC',
      pais: 'Argentina',
      flagCode: 'ar',
      aerolinea: 'JetSMART / AR',
      escalas: 'Vuelo Directo',
      precioOriginal: '$ 137.460 ARS',
      ahorroPct: '-32%',
      fechas: '14 May - 19 May (5 noches)',
      cupos: 4,
      tag: 'Detectado por Rolli',
      tiempoDeteccion: 'hace 18 min',
      speech: 'Tarifa mínima récord para Bariloche: $ 137.460 ARS final con tasas. Vuelo directo sin escalas.',
      img: 'https://images.unsplash.com/photo-1651640821812-6328be4b6994?auto=format&fit=crop&w=800&q=80'
    },
    {
      id: 'puntacana',
      ciudad: 'Punta Cana',
      iata: 'PUJ',
      pais: 'República Dominicana',
      flagCode: 'do',
      aerolinea: 'Arajet',
      escalas: 'Vuelo Directo',
      precioOriginal: 'US$ 621',
      ahorroPct: '-38%',
      fechas: '23 Abr - 01 May (8 noches)',
      cupos: 3,
      tag: 'Detectado por Rolli',
      tiempoDeteccion: 'hace 12 min',
      speech: 'Punta Cana directo a US$ 621 ida y vuelta. Un 38% por debajo del promedio histórico registrado.',
      img: 'https://images.unsplash.com/photo-1678816331175-a61a6835e889?auto=format&fit=crop&w=800&q=80'
    },
    {
      id: 'rio',
      ciudad: 'Río de Janeiro',
      iata: 'GIG',
      pais: 'Brasil',
      flagCode: 'br',
      aerolinea: 'Gol Linhas Aéreas',
      escalas: 'Vuelo Directo',
      precioOriginal: 'US$ 240',
      ahorroPct: '-29%',
      fechas: '08 Jun - 15 Jun (7 noches)',
      cupos: 2,
      tag: 'Detectado por Rolli',
      tiempoDeteccion: 'hace 24 min',
      speech: 'Río de Janeiro a US$ 240 ida y vuelta en vuelo directo desde Aeroparque. Piso histórico detectado.',
      img: 'https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=800&q=80'
    },
    {
      id: 'madrid',
      ciudad: 'Madrid',
      iata: 'MAD',
      pais: 'España',
      flagCode: 'es',
      aerolinea: 'Air Europa / Iberia',
      escalas: 'Vía Roma / Directo',
      precioOriginal: '€ 701',
      ahorroPct: '-24%',
      fechas: '18 Sep - 03 Oct (15 noches)',
      cupos: 2,
      tag: 'Detectado por Rolli',
      tiempoDeteccion: 'hace 35 min',
      speech: 'Madrid a € 701 ida y vuelta: oportunidad destacada del día para viajar en temporada media.',
      img: 'https://images.unsplash.com/photo-1539037116277-4db20889f2d4?auto=format&fit=crop&w=800&q=80'
    },
    {
      id: 'miami',
      ciudad: 'Miami',
      iata: 'MIA',
      pais: 'Estados Unidos',
      flagCode: 'us',
      aerolinea: 'American Airlines',
      escalas: 'Directo EZE-MIA',
      precioOriginal: 'US$ 638',
      ahorroPct: '-31%',
      fechas: '10 Ago - 22 Ago (12 noches)',
      cupos: 3,
      tag: 'Detectado por Rolli',
      tiempoDeteccion: 'hace 41 min',
      speech: 'Cupos confirmados en American Airlines para Miami a US$ 638 directo ida y vuelta.',
      img: 'https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&w=800&q=80'
    },
    {
      id: 'iguazu',
      ciudad: 'Puerto Iguazú',
      iata: 'IGR',
      pais: 'Argentina',
      flagCode: 'ar',
      aerolinea: 'JetSMART / AR',
      escalas: 'Vuelo Directo',
      precioOriginal: '$ 118.900 ARS',
      ahorroPct: '-27%',
      fechas: '04 Jun - 08 Jun (4 noches)',
      cupos: 5,
      tag: 'Detectado por Rolli',
      tiempoDeteccion: 'hace 52 min',
      speech: 'Cataratas del Iguazú a $ 118.900 ARS ida y vuelta final. Escapada directa sin pagar de más.',
      img: 'https://images.unsplash.com/photo-1545832063-74f2d924b61a?auto=format&fit=crop&w=800&q=80'
    }
  ];

  let currentDealIdx = 0;
  let intervalTimer = null;
  let isPaused = false;
  let countdownSeconds = 17295; // ~4h 48m

  function renderOferta(idx) {
    if (idx < 0) idx = ROLLI_DEALS.length - 1;
    if (idx >= ROLLI_DEALS.length) idx = 0;
    currentDealIdx = idx;

    const deal = ROLLI_DEALS[currentDealIdx];
    const nextDeal = ROLLI_DEALS[(currentDealIdx + 1) % ROLLI_DEALS.length];

    // 1. Burbuja de diálogo de Rolli en Hero (con moneda activa en vivo)
    const speechEl = document.getElementById('rolli-speech-text');
    if (speechEl) {
      const precioSpeechFmt = (typeof window.formatearPrecioMoneda === 'function')
        ? window.formatearPrecioMoneda(deal.precioOriginal, deal.id)
        : deal.precioOriginal;
      const speechVivo = `Tarifa destacada para ${deal.ciudad}: ${precioSpeechFmt} ida y vuelta (${deal.fechas}).`;
      speechEl.style.opacity = '0';
      setTimeout(() => {
        speechEl.textContent = `"${speechVivo}"`;
        speechEl.style.opacity = '1';
      }, 150);
    }
    const badgeTextEl = document.getElementById('rolli-bubble-badge-text');
    if (badgeTextEl) {
      badgeTextEl.textContent = `Oportunidad ${currentDealIdx + 1} de ${ROLLI_DEALS.length}`;
    } else {
      const badgeEl = document.getElementById('rolli-bubble-badge');
      if (badgeEl) {
        badgeEl.textContent = `Oportunidad ${currentDealIdx + 1} de ${ROLLI_DEALS.length}`;
      }
    }

    // 2. Tarjeta activa de Rolli
    const flagEl = document.getElementById('rolli-deal-flag');
    if (flagEl) {
      flagEl.innerHTML = `<img src="/img/flags/${deal.flagCode}.png" onerror="this.onerror=null; this.src='https://flagcdn.com/w80/${deal.flagCode}.png'" alt="${deal.pais}" class="w-6 h-4 object-cover rounded shadow-xs inline-block">`;
    }
    const cityEl = document.getElementById('rolli-deal-city');
    if (cityEl) cityEl.textContent = deal.ciudad;

    const iataEl = document.getElementById('rolli-deal-iata');
    if (iataEl) iataEl.textContent = `(${deal.iata})`;

    const airlineEl = document.getElementById('rolli-deal-airline');
    if (airlineEl) airlineEl.textContent = deal.aerolinea;

    const scalesEl = document.getElementById('rolli-deal-scales');
    if (scalesEl) scalesEl.textContent = deal.escalas;

    const priceEl = document.getElementById('rolli-deal-price');
    if (priceEl) {
      const formatted = (typeof window.formatearPrecioMoneda === 'function')
        ? window.formatearPrecioMoneda(deal.precioOriginal, deal.id)
        : deal.precioOriginal;
      priceEl.textContent = formatted;
    }

    const badgeStatusEl = document.getElementById('rolli-deal-status');
    if (badgeStatusEl) badgeStatusEl.textContent = deal.tag;

    const ahorroBadgeEl = document.getElementById('rolli-deal-badge');
    if (ahorroBadgeEl) ahorroBadgeEl.textContent = `${deal.ahorroPct} récord`;

    const fechasEl = document.getElementById('rolli-deal-fechas');
    if (fechasEl) fechasEl.textContent = `🗓️ ${deal.fechas}`;

    const cuposEl = document.getElementById('rolli-deal-cupos');
    if (cuposEl) cuposEl.textContent = `${deal.cupos} cupos`;

    const timeEl = document.getElementById('rolli-deal-time');
    if (timeEl) timeEl.textContent = deal.tiempoDeteccion;

    const indexEl = document.getElementById('rolli-deal-index');
    if (indexEl) indexEl.textContent = `${currentDealIdx + 1}/${ROLLI_DEALS.length}`;

    // Mini preview de la siguiente oferta
    const nextFlagEl = document.getElementById('rolli-next-flag');
    if (nextFlagEl) {
      nextFlagEl.innerHTML = `<img src="img/flags/${nextDeal.flagCode}.png" onerror="this.onerror=null; this.src='https://flagcdn.com/w80/${nextDeal.flagCode}.png'" alt="${nextDeal.pais}" class="w-4 h-3 object-cover rounded-xs inline-block">`;
    }
    const nextCityEl = document.getElementById('rolli-next-city');
    if (nextCityEl) nextCityEl.textContent = `${nextDeal.ciudad} (${nextDeal.iata})`;

    const nextPriceEl = document.getElementById('rolli-next-price');
    if (nextPriceEl) {
      const nextFormatted = (typeof window.formatearPrecioMoneda === 'function')
        ? window.formatearPrecioMoneda(nextDeal.precioOriginal, nextDeal.id)
        : nextDeal.precioOriginal;
      nextPriceEl.textContent = nextFormatted;
    }
  }

  // Renderizar la grilla de 3 tarjetas de Oportunidades Destacadas del Día
  function renderFlashDealsGrid() {
    const container = document.getElementById('flash-deals-container');
    if (!container) return;

    if (
      typeof window !== 'undefined' &&
      window.FlightBotFlashDeals &&
      typeof window.FlightBotFlashDeals.computeTopDiscountDeals === 'function' &&
      typeof window.FlightBotFlashDeals.renderTopDealsOnHome === 'function'
    ) {
      const dynamicDeals = window.FlightBotFlashDeals.computeTopDiscountDeals(window.RADAR_DATA, 3);
      if (Array.isArray(dynamicDeals) && dynamicDeals.length > 0) {
        window.FlightBotFlashDeals.renderTopDealsOnHome();
        return;
      }
    }

    let html = '';
    const topDeals = ROLLI_DEALS.slice(0, 3);
    topDeals.forEach((d) => {
      const priceFmt = (typeof window.formatearPrecioMoneda === 'function')
        ? window.formatearPrecioMoneda(d.precioOriginal, d.id)
        : d.precioOriginal;
      const cardImg = escapeHtml(resolveDestinationImage(d.id, d.img));
      const ciudadSafe = escapeHtml(d.ciudad);
      const ahorroSafe = escapeHtml(d.ahorroPct);
      const paisSafe = escapeHtml(d.pais);
      const iataSafe = escapeHtml(d.iata);
      const aeroSafe = escapeHtml(d.aerolinea);
      const escalasSafe = escapeHtml(d.escalas);
      const fechasSafe = escapeHtml(d.fechas);
      const cuposSafe = escapeHtml(d.cupos);
      const priceSafe = escapeHtml(priceFmt);
      const flagSafe = encodeURIComponent(String(d.flagCode || ''));
      const idSafe = encodeURIComponent(String(d.id || ''));

      html += `
        <div class="group relative rounded-3xl overflow-hidden bg-white dark:bg-[#111324] border border-slate-200 dark:border-indigo-950/40 shadow-md hover:shadow-xl transition-all flex flex-col justify-between aurora-card">
          <div class="relative h-48 w-full overflow-hidden">
            <img src="${cardImg}" alt="${ciudadSafe}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" loading="lazy" decoding="async" />
            <div class="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/25 to-transparent"></div>
            
            <div class="absolute top-3 left-3 flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] uppercase tracking-wider backdrop-blur-md aurora-deal-badge bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-extrabold shadow-sm">
              <span>⚡ ${ahorroSafe} piso histórico</span>
            </div>

            <div class="absolute top-3 right-3 flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#0b0c16]/80 backdrop-blur-md text-white border border-white/15">
              <img src="img/flags/${flagSafe}.png" onerror="this.onerror=null; this.src='https://flagcdn.com/w80/${flagSafe}.png'" alt="${paisSafe}" class="w-4 h-3 object-cover rounded-xs" loading="lazy" decoding="async" />
              <span>${iataSafe}</span>
            </div>

            <div class="absolute bottom-3 left-3 right-3 flex items-end justify-between text-white">
              <div class="text-left">
                <h3 class="text-xl font-black leading-tight drop-shadow-sm">${ciudadSafe}</h3>
                <span class="text-xs text-slate-200">${aeroSafe} · ${escalasSafe}</span>
              </div>
            </div>
          </div>

          <div class="p-5 flex-1 flex flex-col justify-between space-y-3">
            <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span class="font-medium">🗓️ ${fechasSafe}</span>
              <span class="font-bold text-emerald-400-aurora">${cuposSafe} cupos</span>
            </div>

            <div class="pt-3 border-t border-slate-100 dark:border-indigo-950/40 flex items-center justify-between">
              <div class="text-left">
                <span class="text-[9px] uppercase font-bold text-slate-400 block tracking-wider">Detectado por Rolli</span>
                <span class="text-xl font-black font-mono text-cyan-300-aurora">${priceSafe}</span>
              </div>

              <a href="/vuelos?dest=${idSafe}" class="px-4 py-2.5 rounded-xl text-xs font-extrabold aurora-cta-btn transition-all hover:scale-105 active:scale-95 flex items-center gap-1.5">
                <span>Ver Tarifa</span>
                <span>➔</span>
              </a>
            </div>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  window.cambiarOfertaRolli = function (dir) {
    renderOferta(currentDealIdx + dir);
  };

  window.pausarRotadorRolli = function (pausar) {
    isPaused = pausar;
  };

  window.irAOfertaActualEnRadar = function () {
    const deal = ROLLI_DEALS[currentDealIdx];
    window.location.href = `/vuelos?dest=${deal.id}`;
  };

  window.actualizarBurbujaYTarjetasRolli = function () {
    renderOferta(currentDealIdx);
    renderFlashDealsGrid();
  };

  // Temporizador de cuenta regresiva
  function tickCountdown() {
    countdownSeconds = Math.max(0, countdownSeconds - 1);
    const h = String(Math.floor(countdownSeconds / 3600)).padStart(2, '0');
    const m = String(Math.floor((countdownSeconds % 3600) / 60)).padStart(2, '0');
    const s = String(countdownSeconds % 60).padStart(2, '0');
    const timerEl = document.getElementById('rolli-countdown-timer');
    if (timerEl) {
      timerEl.textContent = `${h}:${m}:${s}`;
    }
  }

  function startRotation() {
    if (intervalTimer) clearInterval(intervalTimer);
    intervalTimer = setInterval(() => {
      if (!isPaused) {
        renderOferta(currentDealIdx + 1);
      }
    }, 6000);
    if (document.getElementById('rolli-countdown-timer')) {
      setInterval(tickCountdown, 1000);
    }
  }

  function sincronizarDealsConRadar(radarList) {
    if (!Array.isArray(radarList) || !radarList.length) return;
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const minDate = new Date(hoy.getTime() + 3 * 24 * 60 * 60 * 1000);
    const minIso = `${minDate.getFullYear()}-${String(minDate.getMonth() + 1).padStart(2, '0')}-${String(minDate.getDate()).padStart(2, '0')}`;

    ROLLI_DEALS.forEach((deal) => {
      const dest = radarList.find((d) => d && d.id === deal.id);
      if (!dest) return;

      // Elegir la mejor fuente vigente: salidas_reales -> salidas_reales_cazadas -> vuelos[0]
      let salida = null;
      if (Array.isArray(dest.salidas_reales)) {
        salida = dest.salidas_reales.find((s) => s && s.fecha_ida && s.fecha_ida >= minIso) || null;
      }
      if (!salida && dest.salidas_reales_cazadas && Array.isArray(dest.salidas_reales_cazadas.meses)) {
        for (const m of dest.salidas_reales_cazadas.meses) {
          const hit = (m.salidas || []).find((s) => s && s.fecha_ida && s.fecha_ida >= minIso);
          if (hit) { salida = hit; break; }
        }
      }

      const v0 = Array.isArray(dest.vuelos) && dest.vuelos[0] ? dest.vuelos[0] : null;
      const rel = dest.oportunidad_relampago || {};

      let precioStr = deal.precioOriginal;
      if (salida) {
        if (dest.es_cabotaje && Number(salida.precio_ars) > 0) {
          precioStr = `$ ${Number(salida.precio_ars).toLocaleString('es-AR')} ARS`;
        } else if (Number(salida.precio_usd) > 0) {
          precioStr = `US$ ${Math.round(Number(salida.precio_usd))}`;
        }
      } else if (v0) {
        if (dest.es_cabotaje && Number(v0.precio_ars) > 0) {
          precioStr = `$ ${Number(v0.precio_ars).toLocaleString('es-AR')} ARS`;
        } else if (Number(v0.precio_usd) > 0) {
          precioStr = `US$ ${Math.round(Number(v0.precio_usd))}`;
        }
      }

      const fechasStr = salida && salida.fechas_texto
        ? `${salida.fechas_texto} (${salida.noches || (v0 && v0.noches) || 5} noches)`
        : (v0 && v0.fechas ? `${v0.fechas}${v0.noches ? ` (${v0.noches} noches)` : ''}` : deal.fechas);

      if (v0 && v0.aerolinea) deal.aerolinea = v0.aerolinea;
      if (v0 && v0.escalas) deal.escalas = v0.escalas.split('(')[0].trim();

      const pctMatch = String(rel.ahorro_porcentaje || '').match(/\d+/);
      if (pctMatch) deal.ahorroPct = `-${pctMatch[0]}%`;

      // Calcular antigüedad real de detección desde found_at (sin tiempos ficticios)
      const foundRaw = (salida && salida.found_at) || (rel && rel.found_at) || null;
      if (foundRaw) {
        const isoUtc = /(?:Z|[+-]\d{2}:\d{2})$/.test(String(foundRaw).trim()) ? String(foundRaw).trim() : `${String(foundRaw).trim()}Z`;
        const parsedMs = Date.parse(isoUtc);
        if (Number.isFinite(parsedMs)) {
          const hs = Math.max(0, (Date.now() - parsedMs) / 3600000);
          if (hs < 1) deal.tiempoDeteccion = 'hace <1 h';
          else if (hs < 24) deal.tiempoDeteccion = `hace ${Math.round(hs)} hs`;
          else deal.tiempoDeteccion = `hace ${Math.max(1, Math.round(hs / 24))} d`;
        }
      }

      const dias = salida && Number(salida.dias_restantes) ? Number(salida.dias_restantes) : 14;
      deal.cupos = dias <= 10 ? 2 : (dias <= 25 ? 3 : 4);
      deal.precioOriginal = precioStr;
      deal.fechas = fechasStr;
      deal.img = resolveDestinationImage(deal.id, deal.img);
      deal.speech = `Tarifa destacada para ${deal.ciudad}: ${precioStr} ida y vuelta (${fechasStr}).`;
    });
  }

  window.sincronizarRolliConRadar = function (radarList) {
    sincronizarDealsConRadar(radarList || window.RADAR_DATA);
    renderOferta(currentDealIdx);
    renderFlashDealsGrid();
  };

  function bootRolliSpeech() {
    if (Array.isArray(window.RADAR_DATA)) {
      sincronizarDealsConRadar(window.RADAR_DATA);
    }
    renderOferta(0);
    renderFlashDealsGrid();
    startRotation();

    // Re-render al cambiar la moneda o al actualizarse DolarAPI en vivo
    window.addEventListener('flightbot:currencyChange', function () {
      renderOferta(currentDealIdx);
      renderFlashDealsGrid();
    });
    window.addEventListener('flightbot:fxUpdate', function () {
      renderOferta(currentDealIdx);
      renderFlashDealsGrid();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootRolliSpeech);
  } else {
    bootRolliSpeech();
  }
})();
