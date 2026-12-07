/**
 * FlightBot Telegram Mini App Bridge (telegram-webapp.js)
 * Adapta automáticamente la interfaz web cuando se abre dentro de Telegram:
 * - Expande la ventana a pantalla completa y sincroniza tema claro/oscuro.
 * - Habilita botón Atrás nativo de Telegram y feedback háptico suave.
 * - Permite crear alertas de precio en 1 toque enviando datos seguros al bot.
 */
(function (globalScope) {
  'use strict';

  function getTelegramWebApp() {
    if (
      typeof globalScope !== 'undefined' &&
      globalScope.Telegram &&
      globalScope.Telegram.WebApp
    ) {
      return globalScope.Telegram.WebApp;
    }
    return null;
  }

  function isInsideTelegram() {
    const tg = getTelegramWebApp();
    if (!tg) return false;
    // initData no vacío o plataforma nativa de Telegram
    return Boolean((tg.initData && tg.initData.length > 0) || (tg.platform && tg.platform !== 'unknown'));
  }

  function applyTelegramTheme(tg) {
    if (!tg || !tg.colorScheme) return;
    const isDark = tg.colorScheme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem('fb_theme_mode', isDark ? 'dark' : 'light');
    } catch (_e) {}

    // Alinear colores de barra superior e inferior de Telegram con el diseño de FlightBot
    try {
      if (typeof tg.setHeaderColor === 'function') {
        tg.setHeaderColor(isDark ? '#0b0c16' : '#ffffff');
      }
      if (typeof tg.setBackgroundColor === 'function') {
        tg.setBackgroundColor(isDark ? '#0b0c16' : '#f8fafc');
      }
    } catch (_e) {}
  }

  function setupTelegramBackButton(tg) {
    if (!tg || !tg.BackButton) return;
    const path = (window.location && window.location.pathname) || '/';
    const isHome = path === '/' || path === '/index.html';
    if (!isHome) {
      tg.BackButton.show();
      tg.BackButton.onClick(function () {
        if (window.history.length > 1) {
          window.history.back();
        } else {
          window.location.href = '/vuelos?tg_app=1';
        }
      });
    } else {
      tg.BackButton.hide();
    }
  }

  // Envía una acción estructurada al bot desde la Mini App (ej. crear alerta de precio en 1 toque)
  function sendActionToBot(actionPayload) {
    const tg = getTelegramWebApp();
    if (!tg || !isInsideTelegram() || typeof tg.sendData !== 'function') {
      return false;
    }
    try {
      if (tg.HapticFeedback && typeof tg.HapticFeedback.impactOccurred === 'function') {
        tg.HapticFeedback.impactOccurred('light');
      }
      const serialized = JSON.stringify(actionPayload);
      if (serialized.length > 3500) return false;
      tg.sendData(serialized);
      return true;
    } catch (_err) {
      return false;
    }
  }

  // Crea una alerta de precio objetivo en 1 toque vía API autenticada (HMAC initData) o fallback deep link
  async function createPriceAlertInOneTap(destinationIata, maxPriceUsd, originIata) {
    const dest = String(destinationIata || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    const orig = String(originIata || 'BUE').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'BUE';
    const price = Math.round(Number(maxPriceUsd) || 0);
    if (!dest || dest.length !== 3 || price < 20 || price > 20000) return false;

    const tg = getTelegramWebApp();
    // 1. Dentro de Telegram Mini App: usar endpoint HTTPS autenticado con initData (funciona desde MenuButton e InlineKeyboard)
    if (tg && isInsideTelegram() && tg.initData && tg.initData.length > 0) {
      try {
        if (tg.HapticFeedback && typeof tg.HapticFeedback.impactOccurred === 'function') {
          tg.HapticFeedback.impactOccurred('light');
        }
        const response = await fetch('/api/miniapp/alerta', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            initData: tg.initData,
            origin: orig,
            destination: dest,
            max_price_usd: price
          })
        });
        if (response.ok) {
          const data = await response.json();
          if (data && data.ok) {
            if (tg.HapticFeedback && typeof tg.HapticFeedback.notificationOccurred === 'function') {
              tg.HapticFeedback.notificationOccurred('success');
            }
            if (typeof tg.showPopup === 'function') {
              tg.showPopup({
                title: '🎯 Alerta de Precio',
                message: data.message || ('Alerta ' + orig + ' ➔ ' + dest + ' (máx. US$ ' + price + ') enviada a tu Telegram.'),
                buttons: [{ type: 'ok' }]
              });
            }
            return true;
          }
        }
      } catch (_err) {
        // Degradar al deep link seguro de Telegram
      }
    }

    // 2. Fallback universal: deep link directo al bot con ruta y precio objetivo
    const deepUrl = 'https://t.me/GnZFlightBot?start=' + encodeURIComponent('alerta_' + dest.toLowerCase() + '_' + price);
    if (tg && isInsideTelegram() && typeof tg.openTelegramLink === 'function') {
      tg.openTelegramLink(deepUrl);
    } else {
      window.open(deepUrl, '_blank', 'noopener,noreferrer');
    }
    return false;
  }

  function initTelegramMiniApp() {
    const tg = getTelegramWebApp();
    if (!tg || !isInsideTelegram()) return;

    document.documentElement.classList.add('fb-tg-miniapp');
    try {
      tg.ready();
      tg.expand();
    } catch (_e) {}

    applyTelegramTheme(tg);
    setupTelegramBackButton(tg);

    if (typeof tg.onEvent === 'function') {
      tg.onEvent('themeChanged', function () {
        applyTelegramTheme(tg);
      });
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initTelegramMiniApp);
    } else {
      initTelegramMiniApp();
    }
  }

  const FlightBotTgApp = {
    isInsideTelegram: isInsideTelegram,
    sendActionToBot: sendActionToBot,
    createPriceAlertInOneTap: createPriceAlertInOneTap,
    initTelegramMiniApp: initTelegramMiniApp
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FlightBotTgApp;
  } else {
    globalScope.FlightBotTgApp = FlightBotTgApp;
  }
})(typeof window !== 'undefined' ? window : globalThis);
