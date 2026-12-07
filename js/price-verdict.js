/**
 * FlightBot - Módulo de Semáforo "¿Conviene comprar hoy?", Sparkline SVG Histórico y URLs Compartibles.
 * Cero dependencias externas, 100% compatible con CSP estricta y modo offline.
 */
(function (globalScope) {
  'use strict';

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function parseRangeNumeric(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    const digits = String(raw || '').replace(/[^0-9]/g, '');
    return digits ? parseInt(digits, 10) : 0;
  }

  // Extrae un precio numérico comparable (USD si existe, o ARS en cabotaje) sin fabricar series sintéticas
  function extractPriceMetrics(dest) {
    if (!dest) return null;
    const vuelos = Array.isArray(dest.vuelos) ? dest.vuelos : [];
    const isCabotaje = dest.es_cabotaje === true || dest.categoria_region === 'cabotaje';

    const prices = vuelos
      .map(function (v) {
        if (!v) return 0;
        const val = isCabotaje ? Number(v.precio_ars || v.precio_usd || 0) : Number(v.precio_usd || 0);
        return Number.isFinite(val) && val > 0 ? val : 0;
      })
      .filter(function (n) { return n > 0; });

    const op = dest.oportunidad_relampago || {};
    const opPrice = isCabotaje ? Number(op.precio_ars || 0) : Number(op.precio_usd_num || 0);
    const currentPrice = (Number.isFinite(opPrice) && opPrice > 0)
      ? opPrice
      : (prices.length > 0 ? Math.min.apply(null, prices) : 0);

    if (currentPrice <= 0) return null;

    // 1. Priorizar serie histórica real si existen al menos 3 observaciones verificadas
    const histSeries = Array.isArray(dest.historial_precios) && dest.historial_precios.length >= 3
      ? dest.historial_precios.map(Number).filter(function (n) { return Number.isFinite(n) && n > 0; })
      : null;

    if (histSeries && histSeries.length >= 3) {
      const minPrice = Math.min.apply(null, histSeries);
      const maxPrice = Math.max.apply(null, histSeries);
      const avgPrice = histSeries.reduce(function (acc, n) { return acc + n; }, 0) / histSeries.length;
      return {
        isCabotaje: isCabotaje,
        currencyLabel: isCabotaje ? 'ARS' : 'USD',
        currentPrice: currentPrice,
        minPrice: minPrice,
        avgPrice: avgPrice,
        maxPrice: maxPrice,
        series: histSeries,
        hasRealHistory: true
      };
    }

    // 2. Fallback honesto: rango real del termómetro del destino (sin inventar curvas descendentes)
    const term = dest.termometro || {};
    const rMinRaw = String(term.rango_min || '');
    const rMaxRaw = String(term.rango_max || '');
    let rMin = parseRangeNumeric(rMinRaw);
    let rMax = parseRangeNumeric(rMaxRaw);

    if (!isCabotaje && (rMinRaw.indexOf('€') !== -1 || rMaxRaw.indexOf('€') !== -1)) {
      const fxEurUsd = (globalScope.getTiposCambioVivos && globalScope.getTiposCambioVivos().eurUsd) || 1.08;
      rMin = Math.round(rMin * fxEurUsd);
      rMax = Math.round(rMax * fxEurUsd);
    }

    const validRange = isCabotaje
      ? (rMin >= 10000 && rMax > rMin)
      : (rMin > 0 && rMin < 10000 && rMax > rMin);

    if (validRange) {
      const avgRef = (rMin + rMax) / 2;
      return {
        isCabotaje: isCabotaje,
        currencyLabel: isCabotaje ? 'ARS' : 'USD',
        currentPrice: currentPrice,
        minPrice: rMin,
        avgPrice: avgRef,
        maxPrice: rMax,
        series: [],
        hasRealHistory: false
      };
    }

    // 3. Si no hay historial ni rango de mercado válido, informar estado neutral sin sesgo verde
    return {
      isCabotaje: isCabotaje,
      currencyLabel: isCabotaje ? 'ARS' : 'USD',
      currentPrice: currentPrice,
      minPrice: 0,
      avgPrice: 0,
      maxPrice: 0,
      series: [],
      hasRealHistory: false
    };
  }

  function formatMoney(amount, isCabotaje) {
    const rounded = Math.round(Number(amount) || 0);
    if (isCabotaje) {
      return '$ ' + rounded.toLocaleString('es-AR') + ' ARS';
    }
    return 'US$ ' + rounded.toLocaleString('en-US');
  }

  // Semáforo "¿Conviene comprar hoy?" (alineado con historial_vuelos.evaluate_buy_verdict)
  function computeBuyVerdict(currentPrice, minPrice, avgPrice) {
    const curr = Number(currentPrice) || 0;
    const pMin = Number(minPrice) || 0;
    const pAvg = Number(avgPrice) || 0;

    if (curr <= 0 || pAvg <= 0) {
      return {
        status: 'watch',
        emoji: '🟡',
        label: 'Tarifa en observación',
        recommendation: 'Activá una alerta en Telegram para enterarte al instante si baja.',
        deltaPct: 0,
        badgeClass: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
        strokeColor: '#f59e0b'
      };
    }

    const deltaPct = Math.round(((curr - pAvg) / pAvg) * 1000) / 10;
    const nearFloor = pMin > 0 && curr <= pMin * 1.07;

    if (nearFloor || deltaPct <= -10) {
      return {
        status: 'buy',
        emoji: '🟢',
        label: 'Piso histórico — Comprá ya',
        recommendation: deltaPct < 0
          ? 'Está un ' + Math.abs(Math.round(deltaPct)) + '% por debajo del promedio reciente. Gran oportunidad para emitir.'
          : 'En zona de mínimo registrado para esta ruta. Conviene reservar ahora.',
        deltaPct: deltaPct,
        badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
        strokeColor: '#10b981'
      };
    }

    if (deltaPct >= 10) {
      return {
        status: 'wait',
        emoji: '🔴',
        label: 'Por encima del promedio — Esperá',
        recommendation: 'Está un +' + Math.round(deltaPct) + '% sobre el promedio. Conviene activar una alerta por precio objetivo.',
        deltaPct: deltaPct,
        badgeClass: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
        strokeColor: '#f43f5e'
      };
    }

    return {
      status: 'watch',
      emoji: '🟡',
      label: 'Precio habitual — Activá alerta',
      recommendation: 'Dentro del rango normal de mercado. Si tenés flexibilidad, activá una alerta gratuita.',
      deltaPct: deltaPct,
      badgeClass: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
      strokeColor: '#f59e0b'
    };
  }

  // Genera un Sparkline SVG puro mostrando la evolución de precios y el promedio punteado
  function buildPriceSparklineSvg(points, avgPrice, strokeColor) {
    if (!Array.isArray(points) || points.length < 2) return '';
    const width = 180;
    const height = 46;
    const padX = 6;
    const padY = 6;

    const minV = Math.min.apply(null, points);
    const maxV = Math.max.apply(null, points);
    const span = Math.max(1, maxV - minV);

    const coords = points.map(function (val, idx) {
      const x = padX + (idx * (width - padX * 2)) / (points.length - 1);
      const y = height - padY - ((val - minV) / span) * (height - padY * 2);
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });

    const polyPoints = coords.map(function (c) { return c[0] + ',' + c[1]; }).join(' ');
    const last = coords[coords.length - 1];
    const avgY = Number((height - padY - ((avgPrice - minV) / span) * (height - padY * 2)).toFixed(1));
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(strokeColor || '') ? strokeColor : '#10b981';

    return (
      '<svg viewBox="0 0 ' + width + ' ' + height + '" class="w-44 h-12 shrink-0 overflow-visible" role="img" aria-label="Evolución histórica de precios">' +
        '<line x1="' + padX + '" y1="' + avgY + '" x2="' + (width - padX) + '" y2="' + avgY + '" stroke="#94a3b8" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 3" />' +
        '<polyline fill="none" stroke="' + safeColor + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="' + polyPoints + '" />' +
        '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="3.5" fill="' + safeColor + '" stroke="#ffffff" stroke-width="1.5" />' +
      '</svg>'
    );
  }

  function buildShareDestinationUrl(destId) {
    const safeId = encodeURIComponent(String(destId || '').trim());
    const origin = (typeof window !== 'undefined' && window.location && window.location.origin)
      ? window.location.origin
      : 'https://www.flightbot.com.ar';
    return origin + '/vuelos?dest=' + safeId;
  }

  function copyShareUrl(url, btnEl) {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        if (btnEl) {
          const orig = btnEl.textContent;
          btnEl.textContent = '✓ Enlace copiado';
          setTimeout(function () { btnEl.textContent = orig; }, 1800);
        }
      }).catch(function () {});
    }
  }

  // Renderiza las píldoras compactas de compartir enlace y WhatsApp para la tarjeta superior del Termómetro
  function renderSharePillsHtml(dest) {
    if (!dest) return '';
    const metrics = extractPriceMetrics(dest);
    const verdict = metrics
      ? computeBuyVerdict(metrics.currentPrice, metrics.minPrice, metrics.avgPrice)
      : { label: 'Tarifa monitoreada' };
    const shareUrl = buildShareDestinationUrl(dest.id);
    const pricePart = metrics ? formatMoney(metrics.currentPrice, metrics.isCabotaje) + ' · ' : '';
    const waText = encodeURIComponent(
      '✈️ Mirá este análisis de vuelos a ' + (dest.ciudad || dest.iata || '') +
      ' (' + pricePart + verdict.label + '): ' + shareUrl
    );
    const waHref = 'https://wa.me/?text=' + waText;
    const safeShareAttr = escapeHtml(shareUrl).replace(/'/g, '&#39;');

    return (
      '<button type="button" onclick="window.FlightBotVerdict && window.FlightBotVerdict.copyShareUrl(\'' + safeShareAttr + '\', this)" ' +
              'class="px-3 py-1.5 rounded-full text-[11px] font-bold dark:bg-slate-800/90 bg-slate-100 dark:text-slate-200 text-slate-700 border dark:border-slate-700 border-slate-300 hover:border-blue-500 dark:hover:bg-slate-800 hover:bg-slate-200/70 transition-all cursor-pointer inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap">' +
        '🔗 Copiar enlace' +
      '</button>' +
      '<a href="' + waHref + '" target="_blank" rel="noopener noreferrer" ' +
         'class="px-3 py-1.5 rounded-full text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition-all inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap">' +
        '📲 WhatsApp' +
      '</a>'
    );
  }

  // Alias retrocompatible que delega en las píldoras de compartir (sin renderizar sparkline inferior)
  function renderVerdictWidgetHtml(dest) {
    return renderSharePillsHtml(dest);
  }

  const FlightBotVerdict = {
    extractPriceMetrics: extractPriceMetrics,
    computeBuyVerdict: computeBuyVerdict,
    buildPriceSparklineSvg: buildPriceSparklineSvg,
    buildShareDestinationUrl: buildShareDestinationUrl,
    copyShareUrl: copyShareUrl,
    renderSharePillsHtml: renderSharePillsHtml,
    renderVerdictWidgetHtml: renderVerdictWidgetHtml
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FlightBotVerdict;
  } else {
    globalScope.FlightBotVerdict = FlightBotVerdict;
  }
})(typeof window !== 'undefined' ? window : globalThis);
