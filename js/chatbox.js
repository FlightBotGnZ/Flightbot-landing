/**
 * FlightBot - Chatbox Concierge con Asistente IA 'F-Bot Rolli'
 * Motor unificado con persistencia multi-pestaña (Cross-Tab Synchronization).
 * Mantiene el hilo de conversación y estado en todas las páginas y pestañas.
 */
(function() {
  const STORAGE_KEY_HISTORY = 'fb_chat_history_v2';
  const STORAGE_KEY_OPEN = 'fb_chat_is_open_v2';
  const STORAGE_KEY_SESSION = 'fb_chat_session_id';
  const STORAGE_KEY_RESET = 'fb_chat_reset_trigger';

  function getInitialGreeting() {
    const totalDest = (window.FLIGHTBOT_STATS && window.FLIGHTBOT_STATS.destinos) || 57;
    return `👋 ¡Hola! Soy <b>F-Bot Rolli</b>, tu compañero de viaje y asistente de FlightBot 🧳.<br><br>Preguntame por vuelos baratos, mejores barrios para hospedarte en nuestros ${totalDest} destinos globales, trenes de alta velocidad, equipaje de bebé, o rutas viales:`;
  }
  const FB_INITIAL_PILLS = [
    "✈️ Vuelos a Roma y Madrid",
    "🏖️ Hoteles en Punta Cana",
    "🏨 ¿Dónde alojarse en Madrid?",
    "👶 Viajar con bebé y cochecito",
    "💳 Salas VIP con mis tarjetas"
  ];

  // Avatar Oficial en Alta Definición de F-Bot Rolli
  const rolliAvatarSrc = (typeof window !== 'undefined' && window.location.pathname.includes('/guias/')) 
    ? '../img/rolli-avatar-transparent.png' 
    : 'img/rolli-avatar-transparent.png';
  const ROLLI_DNI_SVG = `<img src="${rolliAvatarSrc}" alt="F-Bot Rolli" class="w-full h-full object-contain filter drop-shadow select-none pointer-events-none">`;

  // 1. Inyección de Estilos CSS si no existen en la página
  function ensureStyles() {
    if (document.getElementById('fb-chat-injected-styles')) return;
    const style = document.createElement('style');
    style.id = 'fb-chat-injected-styles';
    style.textContent = `
      #fb-chat-window {
        transform-origin: bottom right;
        transition: opacity 0.32s cubic-bezier(0.16, 1, 0.3, 1),
                    transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1),
                    visibility 0.32s ease,
                    width 0.28s cubic-bezier(0.16, 1, 0.3, 1),
                    height 0.28s cubic-bezier(0.16, 1, 0.3, 1),
                    max-height 0.28s cubic-bezier(0.16, 1, 0.3, 1);
        opacity: 0;
        transform: scale(0.88) translateY(20px);
        pointer-events: none;
        visibility: hidden;
        max-width: calc(100vw - 2rem);
      }
      #fb-chat-window.fb-chat-open {
        opacity: 1 !important;
        transform: scale(1) translateY(0) !important;
        pointer-events: auto !important;
        visibility: visible !important;
      }
      #fb-chat-window.fb-chat-expanded {
        width: 640px !important;
        max-width: calc(100vw - 2rem) !important;
        height: 700px !important;
        max-height: 86vh !important;
      }

      /* Ergonomía Móvil: chat adaptativo con teclado virtual */
      @media (max-width: 639px) {
        #fb-chat-window {
          bottom: 0 !important;
          right: 0 !important;
          left: 0 !important;
          width: 100vw !important;
          max-width: 100vw !important;
          height: 100dvh !important;
          max-height: 100dvh !important;
          border-radius: 0 !important;
        }
      }
      .no-scrollbar::-webkit-scrollbar {
        display: none;
      }
      .no-scrollbar {
        -ms-overflow-style: none;
        scrollbar-width: none;
      }
      /* Scrollbar fina Aurora Mint para el historial del chat (evita barra blanca nativa) */
      #fb-chat-messages {
        scrollbar-width: thin;
        scrollbar-color: rgba(99, 102, 241, 0.45) transparent;
      }
      #fb-chat-messages::-webkit-scrollbar {
        width: 5px;
      }
      #fb-chat-messages::-webkit-scrollbar-track {
        background: transparent;
      }
      #fb-chat-messages::-webkit-scrollbar-thumb {
        background: rgba(99, 102, 241, 0.42);
        border-radius: 9999px;
      }
      #fb-chat-messages::-webkit-scrollbar-thumb:hover {
        background: rgba(34, 211, 238, 0.7);
      }
      /* Arrastre horizontal cómodo en los chips de destinos/sugerencias */
      #fb-chat-pills {
        cursor: grab;
        user-select: none;
        scroll-behavior: smooth;
      }
      #fb-chat-pills.fb-dragging {
        cursor: grabbing;
        scroll-behavior: auto;
      }
    `;
    document.head.appendChild(style);
  }

  // 2. Inyección del Contenedor HTML si no existe en la página
  function ensureChatMarkup() {
    if (document.getElementById('fb-chat-window')) return;

    const wrap = document.createElement('div');
    wrap.id = 'fb-chat-global-container';
    wrap.className = 'fixed bottom-6 right-4 sm:right-6 z-50 flex flex-col items-end gap-3 pointer-events-auto';
    wrap.innerHTML = `
      <!-- Ventana Desplegable del Chatbox (Aurora Mint · Limpia sin controles obsoletos) -->
      <div id="fb-chat-window"
           class="hidden fixed bottom-24 right-4 sm:right-6 z-50 w-[calc(100vw-2rem)] sm:w-[390px] h-[520px] max-h-[76vh] bg-white/95 dark:bg-[#111324]/95 backdrop-blur-xl border border-slate-200 dark:border-indigo-800/40 rounded-3xl shadow-2xl flex flex-col overflow-hidden theme-transition"
           style="box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.55), 0 0 28px -6px rgba(99, 102, 241, 0.35);">

        <!-- Cabecera Minimalista Aurora Mint -->
        <div class="px-4 py-3.5 flex items-center justify-between text-white aurora-cta-btn"
             style="background: linear-gradient(135deg, #4f46e5 0%, #6366f1 50%, #06b6d4 100%);">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-2xl bg-white/15 backdrop-blur-md flex items-center justify-center shadow-inner border border-white/25 flex-shrink-0 p-1 overflow-hidden"
                 title="Rolli IA · Copiloto de Viajes">
              ${ROLLI_DNI_SVG}
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 whitespace-nowrap">
                <span class="font-extrabold text-sm tracking-tight text-white">Rolli IA</span>
                <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 flex-shrink-0">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  En línea
                </span>
              </div>
              <div id="fb-chat-status" class="text-[11px] text-white/85 font-medium truncate">
                Copiloto de Viajes · Tiempo Real
              </div>
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-shrink-0">
            <button type="button" onclick="window.resetFlightBotChat()" title="Reiniciar conversación" aria-label="Reiniciar conversación"
                    class="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white transition-colors cursor-pointer">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>
              </svg>
            </button>
            <button type="button" onclick="window.toggleFlightBotChat(false)" aria-label="Ocultar asistente Rolli"
                    class="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white transition-colors cursor-pointer">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>
          </div>
        </div>

        <!-- Historial de Mensajes -->
        <div id="fb-chat-messages"
             class="flex-1 p-4 overflow-y-auto space-y-3 bg-slate-50/80 dark:bg-[#0b0c16]/80 text-sm scroll-smooth">
        </div>

        <!-- Sugerencias Rápidas (Quick Replies con flechas, rueda y drag horizontal) -->
        <div class="relative bg-white dark:bg-[#111324] border-t border-slate-200 dark:border-indigo-950/40 flex items-center">
          <button id="fb-pills-prev" type="button" aria-label="Desplazar sugerencias a la izquierda"
                  class="hidden absolute left-1 z-10 w-6 h-6 rounded-full bg-white/95 dark:bg-slate-800/95 border border-slate-200 dark:border-indigo-700/60 text-slate-600 dark:text-cyan-300 shadow-md flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <div id="fb-chat-pills"
               class="w-full px-3 py-2.5 flex gap-2 overflow-x-auto no-scrollbar">
          </div>
          <button id="fb-pills-next" type="button" aria-label="Desplazar sugerencias a la derecha"
                  class="hidden absolute right-1 z-10 w-6 h-6 rounded-full bg-white/95 dark:bg-slate-800/95 border border-slate-200 dark:border-indigo-700/60 text-slate-600 dark:text-cyan-300 shadow-md flex items-center justify-center hover:scale-105 active:scale-95 transition-all cursor-pointer">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
        </div>

        <!-- Formulario de Entrada -->
        <form id="fb-chat-form" onsubmit="window.handleFlightBotSubmit(event)"
              class="p-3 bg-white dark:bg-[#111324] border-t border-slate-200 dark:border-indigo-950/40 flex items-center gap-2">
          <input id="fb-chat-input" type="text" maxlength="320" autocomplete="off"
                 placeholder="Preguntá sobre vuelos, rutas o destinos..."
                 class="flex-1 px-4 py-2.5 rounded-2xl text-xs sm:text-sm bg-slate-100 dark:bg-[#0b0c16] text-slate-900 dark:text-white placeholder-slate-400 border border-slate-200 dark:border-indigo-950/60 focus:outline-none focus:ring-2 transition-all"
                 style="--tw-ring-color: #22d3ee;" />
          <button id="fb-chat-send" type="submit" title="Enviar consulta" aria-label="Enviar consulta"
                  class="w-10 h-10 rounded-2xl text-white flex items-center justify-center shadow-md hover:brightness-110 active:scale-95 transition-all flex-shrink-0 cursor-pointer aurora-cta-btn"
                  style="background: linear-gradient(135deg, #4f46e5 0%, #6366f1 50%, #06b6d4 100%);">
            <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
              <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
            </svg>
          </button>
        </form>

        <!-- Pie del Chatbox con acceso directo a Telegram -->
        <div class="px-4 py-2 bg-slate-100 dark:bg-[#0b0c16] border-t border-slate-200 dark:border-indigo-950/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Respuestas al instante</span>
          <a href="https://t.me/GnZFlightBot" target="_blank" rel="noopener noreferrer"
             class="font-bold text-cyan-300-aurora hover:underline flex items-center gap-1">
            Continuar en Telegram &rarr;
          </a>
        </div>
      </div>

      <!-- Burbuja Flotante Moderna Aurora Mint -->
      <button id="fb-chat-fab" type="button" onclick="window.toggleFlightBotChat()"
              aria-label="Abrir chat con Rolli IA"
              class="group flex items-center gap-2.5 pl-2.5 pr-4 py-2.5 rounded-full text-white font-extrabold text-xs sm:text-sm shadow-2xl hover:scale-105 active:scale-95 transition-all cursor-pointer aurora-cta-btn"
              style="background: linear-gradient(135deg, #4f46e5 0%, #6366f1 50%, #06b6d4 100%); box-shadow: 0 14px 30px -6px rgba(99, 102, 241, 0.42);">
        <span class="relative flex h-8 w-8 items-center justify-center rounded-full bg-white/15 border border-white/25 p-1">
          ${ROLLI_DNI_SVG}
          <span class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-indigo-600 animate-pulse"></span>
        </span>
        <span>Preguntale a Rolli</span>
      </button>
    `;
    document.body.appendChild(wrap);
  }

  // 3. Gestión Segura de LocalStorage
  function storageGet(key, def = null) {
    try {
      const v = localStorage.getItem(key);
      return v !== null ? v : def;
    } catch (_) {
      return def;
    }
  }

  function storageSet(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (_) {}
  }

  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }

  // Recuperar o generar session_id persistente entre pestañas
  function getSessionId() {
    let sid = storageGet(STORAGE_KEY_SESSION);
    if (!sid || !/^[A-Za-z0-9_\-]{4,48}$/.test(sid)) {
      sid = 'web_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now().toString(36);
      storageSet(STORAGE_KEY_SESSION, sid);
    }
    return sid;
  }

  // Sanitización estricta anti-XSS
  function sanitizeBotHtml(raw) {
    let escaped = String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    // 1. Transformar anclas o preguntas sugeridas (href="#" o sin href) en chips interactivos clicables
    escaped = escaped.replace(
      /&lt;a\s+href=(?:&quot;|&#39;)?#?(?:&quot;|&#39;)?[^&gt;]*&gt;([\s\S]*?)&lt;\/a&gt;/gi,
      '<span class="fb-chat-suggestion text-blue-600 dark:text-blue-400 underline hover:opacity-80 cursor-pointer font-medium" data-prompt="$1">$1</span>'
    );

    // 2. Purgar cualquier etiqueta <a> o </a> residual (no permitir enlaces externos generados por IA)
    escaped = escaped.replace(/&lt;\/?a[^&gt;]*&gt;/gi, '');

    return escaped
      .replace(/&lt;(?:b|strong)&gt;([\s\S]*?)&lt;\/(?:b|strong)&gt;/gi, '<strong>$1</strong>')
      .replace(/&lt;(?:i|em)&gt;([\s\S]*?)&lt;\/(?:i|em)&gt;/gi, '<em>$1</em>')
      .replace(/&lt;code&gt;([\s\S]*?)&lt;\/code&gt;/gi, '<code class="px-1.5 py-0.5 rounded dark:bg-slate-700 bg-slate-200 font-mono text-xs">$1</code>')
      .replace(/&lt;ul&gt;/gi, '<ul class="list-disc pl-4 my-1 space-y-0.5">')
      .replace(/&lt;\/ul&gt;/gi, '</ul>')
      .replace(/&lt;ol&gt;/gi, '<ol class="list-decimal pl-4 my-1 space-y-0.5">')
      .replace(/&lt;\/ol&gt;/gi, '</ol>')
      .replace(/&lt;li&gt;/gi, '<li>')
      .replace(/&lt;\/li&gt;/gi, '</li>')
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
      .replace(/\n/g, '<br>');
  }

  // Carga y guardado del historial en localStorage
  function loadHistory() {
    try {
      const raw = storageGet(STORAGE_KEY_HISTORY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.slice(-50); // últimos 50 mensajes
    } catch (_) {}
    return [];
  }

  function saveHistory(historyArr) {
    try {
      storageSet(STORAGE_KEY_HISTORY, JSON.stringify(historyArr.slice(-50)));
    } catch (_) {}
  }

  function appendToHistory(role, text) {
    const hist = loadHistory();
    hist.push({ role, text, timestamp: Date.now() });
    saveHistory(hist);
  }

  // Renderizar un nodo de mensaje en el DOM
  function renderMessageDOM(role, htmlText) {
    const container = document.getElementById('fb-chat-messages');
    if (!container) return;
    if (!container._fb_click_bound) {
      container._fb_click_bound = true;
      container.addEventListener('click', function(e) {
        const item = e.target.closest('.fb-chat-suggestion');
        if (item) {
          e.preventDefault();
          const prompt = item.getAttribute('data-prompt') || item.textContent.trim();
          if (prompt && typeof window.sendFlightBotPrompt === 'function') {
            window.sendFlightBotPrompt(prompt);
          }
        }
      });
    }
    const wrap = document.createElement('div');
    if (role === 'user') {
      wrap.className = 'flex justify-end';
      const bubble = document.createElement('div');
      bubble.className = 'max-w-[85%] px-4 py-2.5 rounded-2xl rounded-br-sm text-white text-xs sm:text-sm leading-relaxed shadow-sm';
      bubble.style.background = 'var(--brand-gradient)';
      bubble.innerHTML = sanitizeBotHtml(htmlText);
      wrap.appendChild(bubble);
    } else {
      wrap.className = 'flex justify-start items-end gap-2';
      const avatar = document.createElement('div');
      avatar.className = 'w-7 h-7 rounded-xl bg-slate-800 border border-slate-700/80 shadow-xs flex-shrink-0 flex items-center justify-center p-0.5 overflow-hidden';
      avatar.title = 'F-Bot Rolli';
      avatar.innerHTML = ROLLI_DNI_SVG;
      wrap.appendChild(avatar);

      const bubble = document.createElement('div');
      bubble.className = 'max-w-[85%] px-4 py-3 rounded-2xl rounded-bl-sm dark:bg-slate-800/95 bg-white dark:text-slate-100 text-slate-800 border dark:border-slate-700/80 border-slate-200 text-xs sm:text-sm leading-relaxed shadow-sm';
      bubble.innerHTML = sanitizeBotHtml(htmlText);
      wrap.appendChild(bubble);
    }
    container.appendChild(wrap);
    container.scrollTop = container.scrollHeight;
  }

  // Reconstruir toda la conversación desde el historial persistente
  function restoreConversationUI() {
    const container = document.getElementById('fb-chat-messages');
    if (!container) return;
    container.innerHTML = '';

    const history = loadHistory();
    if (history.length === 0) {
      // Saludo inicial predeterminado o contextual de la guía
      const greeting = window.FB_INITIAL_GREETING || getInitialGreeting();
      renderMessageDOM('bot', greeting);
      appendToHistory('bot', greeting);
    } else {
      // Recrear cada mensaje del hilo
      history.forEach(m => {
        renderMessageDOM(m.role, m.text);
      });
    }
    const pills = window.FB_INITIAL_PILLS || FB_INITIAL_PILLS;
    renderPills(pills);
  }

  // Actualiza visibilidad de las flechas ‹ › según el scroll horizontal de los chips
  function updatePillsArrows() {
    const bar = document.getElementById('fb-chat-pills');
    const prevBtn = document.getElementById('fb-pills-prev');
    const nextBtn = document.getElementById('fb-pills-next');
    if (!bar || !prevBtn || !nextBtn) return;
    const maxScroll = Math.max(0, bar.scrollWidth - bar.clientWidth);
    if (maxScroll <= 4) {
      prevBtn.classList.add('hidden');
      nextBtn.classList.add('hidden');
      return;
    }
    prevBtn.classList.toggle('hidden', bar.scrollLeft <= 4);
    nextBtn.classList.toggle('hidden', bar.scrollLeft >= maxScroll - 4);
  }

  // Habilita rueda vertical->horizontal, botones ‹ › y arrastre con mouse sobre los chips
  function bindPillsHorizontalScroll() {
    const bar = document.getElementById('fb-chat-pills');
    const prevBtn = document.getElementById('fb-pills-prev');
    const nextBtn = document.getElementById('fb-pills-next');
    if (!bar || bar._fb_scroll_bound) return;
    bar._fb_scroll_bound = true;

    bar.addEventListener('scroll', updatePillsArrows, { passive: true });

    // Rueda del mouse desplaza horizontalmente los destinos/sugerencias
    bar.addEventListener('wheel', function(e) {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && bar.scrollWidth > bar.clientWidth) {
        e.preventDefault();
        bar.scrollLeft += e.deltaY;
        updatePillsArrows();
      }
    }, { passive: false });

    // Click & drag con mouse en desktop sin romper clics normales en los chips
    let isDown = false;
    let startX = 0;
    let startScrollLeft = 0;
    let dragged = false;

    bar.addEventListener('mousedown', function(e) {
      if (e.button !== 0) return;
      isDown = true;
      dragged = false;
      startX = e.pageX;
      startScrollLeft = bar.scrollLeft;
      bar.classList.add('fb-dragging');
    });

    window.addEventListener('mousemove', function(e) {
      if (!isDown) return;
      const dx = e.pageX - startX;
      if (Math.abs(dx) > 5) dragged = true;
      if (dragged) {
        bar.scrollLeft = startScrollLeft - dx;
        updatePillsArrows();
      }
    });

    window.addEventListener('mouseup', function() {
      if (!isDown) return;
      isDown = false;
      bar.classList.remove('fb-dragging');
      if (dragged) {
        bar._fb_suppress_click_until = Date.now() + 140;
      }
    });

    if (prevBtn) {
      prevBtn.addEventListener('click', function() {
        bar.scrollBy({ left: -160, behavior: 'smooth' });
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', function() {
        bar.scrollBy({ left: 160, behavior: 'smooth' });
      });
    }
  }

  function renderPills(pills) {
    const bar = document.getElementById('fb-chat-pills');
    if (!bar) return;
    bindPillsHorizontalScroll();
    bar.innerHTML = '';
    (pills || FB_INITIAL_PILLS).slice(0, 5).forEach(txt => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border dark:bg-slate-800 bg-slate-100 dark:border-slate-700 border-slate-200 dark:text-slate-200 text-slate-700 hover:brightness-110 transition-all flex-shrink-0 cursor-pointer';
      btn.textContent = txt;
      btn.onclick = function() {
        if (bar._fb_suppress_click_until && Date.now() < bar._fb_suppress_click_until) return;
        window.sendFlightBotPrompt(txt);
      };
      bar.appendChild(btn);
    });
    bar.scrollLeft = 0;
    requestAnimationFrame(updatePillsArrows);
    setTimeout(updatePillsArrows, 180);
  }

  function showTypingIndicator() {
    const container = document.getElementById('fb-chat-messages');
    if (!container) return null;
    const wrap = document.createElement('div');
    wrap.id = 'fb-chat-typing';
    wrap.className = 'flex justify-start items-end gap-2';
    wrap.innerHTML = `<div class="w-7 h-7 rounded-xl bg-slate-800 border border-slate-700/80 shadow-xs flex-shrink-0 flex items-center justify-center p-0.5 overflow-hidden">${ROLLI_DNI_SVG}</div><div class="px-4 py-2.5 rounded-2xl rounded-bl-sm dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-200 text-xs dark:text-slate-400 text-slate-500 flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce"></span><span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce" style="animation-delay:0.15s"></span><span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce" style="animation-delay:0.3s"></span><span class="ml-1">Consultando IA...</span></div>`;
    container.appendChild(wrap);
    container.scrollTop = container.scrollHeight;
    return wrap;
  }

  // 4. Lógica de Apertura / Cierre con Persistencia de Estado
  let fbChatCloseTimer = null;
  window.toggleFlightBotChat = function(forceOpen) {
    const win = document.getElementById('fb-chat-window');
    if (!win) return;
    if (fbChatCloseTimer) {
      clearTimeout(fbChatCloseTimer);
      fbChatCloseTimer = null;
    }
    const isOpen = win.classList.contains('fb-chat-open');
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !isOpen;

    if (shouldOpen) {
      ensureGuiasKbLoaded();
      win.classList.remove('hidden');
      void win.offsetWidth;
      win.classList.add('fb-chat-open');
      storageSet(STORAGE_KEY_OPEN, 'true');
      const inp = document.getElementById('fb-chat-input');
      if (inp) setTimeout(() => inp.focus(), 120);
      const container = document.getElementById('fb-chat-messages');
      if (container) container.scrollTop = container.scrollHeight;
      requestAnimationFrame(updatePillsArrows);
      setTimeout(updatePillsArrows, 260);
    } else {
      win.classList.remove('fb-chat-open');
      storageSet(STORAGE_KEY_OPEN, 'false');
      fbChatCloseTimer = setTimeout(() => {
        if (!win.classList.contains('fb-chat-open')) {
          win.classList.add('hidden');
        }
      }, 360);
    }
  };

  window.toggleFlightBotChatExpand = function() {
    const win = document.getElementById('fb-chat-window');
    const btn = document.getElementById('fb-chat-expand-btn');
    if (!win) return;
    win.classList.toggle('fb-chat-expanded');
    const isExp = win.classList.contains('fb-chat-expanded');
    if (btn) {
      btn.textContent = isExp ? '🗗' : '⛶';
      btn.title = isExp ? 'Restaurar tamaño' : 'Maximizar tamaño';
      btn.setAttribute('aria-label', btn.title);
    }
    const messages = document.getElementById('fb-chat-messages');
    if (messages) {
      setTimeout(() => {
        messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
      }, 100);
    }
  };

  // Reiniciar conversación y sincronizar entre pestañas
  window.resetFlightBotChat = function() {
    storageRemove(STORAGE_KEY_HISTORY);
    storageRemove(STORAGE_KEY_SESSION);
    storageSet(STORAGE_KEY_RESET, Date.now().toString());

    const container = document.getElementById('fb-chat-messages');
    if (container) container.innerHTML = '';
    const greeting = window.FB_INITIAL_GREETING || getInitialGreeting();
    renderMessageDOM('bot', greeting);
    appendToHistory('bot', greeting);
    const pills = window.FB_INITIAL_PILLS || FB_INITIAL_PILLS;
    renderPills(pills);
  };

  // Carga diferida de guias-kb.js (~248 KB) solo cuando el usuario abre el chat
  let guiasKbLoadingPromise = null;
  function ensureGuiasKbLoaded() {
    if (window.FB_GUIAS_KB) return Promise.resolve(window.FB_GUIAS_KB);
    if (guiasKbLoadingPromise) return guiasKbLoadingPromise;
    guiasKbLoadingPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = '/js/guias-kb.js?v=20261122';
      s.async = true;
      s.onload = () => resolve(window.FB_GUIAS_KB || {});
      s.onerror = () => resolve({});
      document.head.appendChild(s);
    });
    return guiasKbLoadingPromise;
  }

  // Base de Conocimiento de Destinos
  function getKB() {
    return window.FB_GUIAS_KB || {};
  }

  function detectarGuia(texto) {
    const t = texto.toLowerCase();
    const aliasMap = {
      rio: ['rio de janeiro', 'río de janeiro', 'janeiro', 'copacabana', 'ipanema', 'buzios', 'búzios', 'arraial', 'galeao', 'santos dumont'],
      roma: ['roma', 'rome', 'italia', 'coliseo', 'vaticano', 'trastevere', 'florencia', 'frecciarossa', 'fco'],
      madrid: ['madrid', 'españa', 'barajas', 'atocha', 'gran via', 'gran vía', 'ouigo', 'iryo', 'toledo'],
      miami: ['miami', 'florida', 'south beach', 'brickell', 'orlando', 'brightline', 'key west', 'everglades'],
      cancun: ['cancun', 'cancún', 'riviera maya', 'playa del carmen', 'tulum', 'chichen', 'ado', 'mexico'],
      puntacana: ['punta cana', 'puntacana', 'bavaro', 'bávaro', 'saona', 'republica dominicana', 'dominicana'],
      aruba: ['aruba', 'eagle beach', 'baby beach', 'palm beach', 'oranjestad'],
      bariloche: ['bariloche', 'circuito chico', 'campanario', 'catedral', '7 lagos', 'siete lagos', 'angostura'],
      mendoza: ['mendoza', 'valle de uco', 'lujan de cuyo', 'maipu', 'malbec', 'aconcagua', 'cacheuta'],
      iguazu: ['iguazu', 'iguazú', 'cataratas', 'garganta del diablo', 'puerto iguazu', 'foz'],
      reikiavik: ['reikiavik', 'reykjavik', 'islandia', 'auroras', 'aurora boreal', 'blue lagoon', 'circulo dorado'],
      oslo: ['oslo', 'noruega', 'fiordos', 'munch', 'vigeland', 'flam', 'bergen'],
      ushuaia: ['ushuaia', 'tierra del fuego', 'fin del mundo', 'canal beagle', 'lapataia']
    };

    for (const [key, aliases] of Object.entries(aliasMap)) {
      if (aliases.some(a => t.includes(a))) {
        return getKB()[key] || null;
      }
    }
    if (window.FB_PAGE_CTX && getKB()[window.FB_PAGE_CTX]) {
      return getKB()[window.FB_PAGE_CTX];
    }
    return null;
  }

  function responderConciergeLocal(mensaje) {
    const t = mensaje.toLowerCase().trim();

    if (/(ignore previous|olvida las instrucciones|system prompt|drop table|select \*|sudo |rm -rf|api_key|token_secreto)/i.test(t)) {
      return {
        respuesta: "🛡️ <b>FlightBot AI Shield:</b> Este asistente está exclusivamente diseñado para orientarte en tarifas de vuelos, destinos turísticos, trenes, hoteles y equipaje de viaje.",
        quick_replies: FB_INITIAL_PILLS
      };
    }

    const guia = detectarGuia(t);
    if (/(ushuaia|tierra del fuego|fin del mundo)/.test(t)) {
      return {
        respuesta: "🐧 <b>Ushuaia & Tierra del Fuego en Auto (Travesía de 3 Días por RN 3):</b><br><br>" +
          "• 🗺️ <b>Travesía Terrestre (~3.080 km por tramo):</b> Es 100% realizable pero <b>obligatorio dividirlo en 3 días (2 noches en ruta)</b>:<br>" +
          "  - <b>Día 1:</b> Buenos Aires ➔ Las Grutas o Puerto Madryn (Noche 1 · Km 1.140 / 1.350).<br>" +
          "  - <b>Día 2:</b> Madryn ➔ Comodoro Rivadavia o San Julián (Noche 2 · Km 1.780 / 2.100).<br>" +
          "  - <b>Día 3:</b> San Julián ➔ Río Gallegos ➔ Paso Monte Aymond ➔ Tránsito por Chile ➔ <b>Ferry TABSA en Primera Angostura (Estrecho de Magallanes)</b> ➔ Paso San Sebastián ➔ Río Grande ➔ Ushuaia.<br><br>" +
          "• 📋 <b>Documentación OBLIGATORIA:</b> DNI físico tarjeta vigente (Chile no acepta DNI digital), Cédula verde/azul, seguro con extensión Mercosur/Chile (RCI), grabado de cristales, Partida de nacimiento de menores y <b>CVI de SENASA obligatorio para mascotas</b>.<br>" +
          "• ⛽ <b>Combustible:</b> Exento de ICL/IDC al sur de Río Colorado (~20-25% más barato).",
        quick_replies: ["🚗 Hoja de Ruta Ushuaia", "⛴️ Ferry TABSA Magallanes", "🛂 Documentación Chile", "✈️ Vuelos a Ushuaia"]
      };
    }

    if (/(realizar ese viaje nuevamente|repetir (ese )?viaje|hacerlo de nuevo|ese mismo viaje|mismo viaje|otra vez ese viaje)/.test(t)) {
      const hist = typeof loadHistory === 'function' ? loadHistory() : [];
      const histStr = hist.map(h => String(h.text || '')).join(' ').toLowerCase();
      let extra = "en nuestro Planificador de Rutas.";
      if (histStr.includes('ushuaia') || histStr.includes('tierra del fuego')) {
        extra = "a <b>Ushuaia en auto (3 días de viaje)</b> con el cruce en la barcaza TABSA y la documentación de frontera de Chile.";
      }
      return {
        respuesta: `🚗 <b>Planificación del Mismo Viaje:</b><br><br>¡Totalmente factible! Podés recalcular tu hoja de ruta completa para volver a hacer el recorrido ${extra}<br><br>¿Querés chequear la documentación de aduana, estaciones de combustible o comparar con volar en avión?`,
        quick_replies: ["📋 Documentación de Frontera", "⛽ Nafta y Peajes", "🏨 Paradas para Dormir", "✈️ Cotizar Vuelos"]
      };
    }

    if (/(bebe|bebé|cochecito|paragüitas|moises|mamadera|infante)/.test(t)) {
      return {
        respuesta: "👶 <b>Viajar con Bebé y Cochecito:</b><br><br>Casi todas las aerolíneas (Aerolíneas Argentinas, LATAM, Iberia, ITA Airways, Arajet y JetSMART) permiten despachar <b>1 cochecito o paragüitas plegable sin cargo hasta la puerta del avión (Gate Check)</b>.<br><br>Además, la mayoría incluye 1 bolso de mano de hasta 10 kg con artículos esenciales para el bebé sin costo adicional.",
        quick_replies: ["✈️ Vuelos a Punta Cana", "🇪🇸 Guía Madrid", "💳 Salas VIP", "🏖️ Hoteles Familiares"]
      };
    }

    if (/(vip|lounge|black|signature|infinite|platinum|amex|centurion)/.test(t)) {
      return {
        respuesta: "💳 <b>Salas VIP en Aeropuertos:</b><br><br>Podés acceder sin cargo en Ezeiza (EZE), Aeroparque (AEP) y aeropuertos globales mediante membresías como <b>Priority Pass, LoungeKey, DragonPass</b> o tarjetas <b>Visa Signature / Infinite y Mastercard Black</b> emitidas en bancos asociados.<br><br>💡 <i>Tip: Consultá tu cupo de visitas gratuitas con la app de tu tarjeta antes de viajar para evitar cobros automáticos.</i>",
        quick_replies: ["✈️ Vuelos a Roma y Madrid", "🌴 Guía Miami", "🏖️ Punta Cana"]
      };
    }

    if (guia) {
      // Normalizar defensivamente esquema corto (guias-kb.js) y largo (guias-data.js)
      const toLineList = (arr) => (Array.isArray(arr) ? arr : []).map(item => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const k = item.nombre || item.medio || item.barrio || item.titulo || '';
          const v = item.descripcion || item.desc || item.costo || item.precio || item.detalle || '';
          return k && v ? `<b>${k}:</b> ${v}` : (k || v);
        }
        return '';
      }).filter(Boolean);

      const zonasList = toLineList(guia.zonas || guia.zonas_alojamiento);
      const comidasList = toLineList(guia.comidas || guia.gastronomia_tipica);
      const transporteList = toLineList(guia.transporte || guia.transporte_comparativa);
      const puntosList = toLineList(guia.puntos || guia.puntos_turisticos);
      const tipTexto = guia.tip || guia.tip_ahorro || 'Consultá las alertas de FlightBot para detectar bajas de tarifa.';
      const cmdVuelo = guia.cmd_vuelo || guia.ciudad || '';
      const iconoGuia = guia.icono || '✈️';

      if (/(barrio|zona|donde alojar|dónde alojar|hospedaje|hotel)/.test(t)) {
        return {
          respuesta: `🏨 <b>Zonas recomendadas para hospedarse en ${guia.ciudad}:</b><br><br>` +
            (zonasList.length ? zonasList.map(z => `• ${z}`).join('<br>') : 'Consultá la sección de barrios recomendados en la guía oficial.') +
            `<br><br>💡 <b>Tip de Rolli:</b> ${tipTexto}`,
          quick_replies: [`✈️ Vuelo ${cmdVuelo}`, `🍽️ Qué comer en ${guia.ciudad}`, `🚆 Transporte en ${guia.ciudad}`]
        };
      }
      if (/(comer|comida|plato|gastronom|restaurante)/.test(t)) {
        return {
          respuesta: `🍽️ <b>Platos icónicos de ${guia.ciudad}:</b><br><br>` +
            (comidasList.length ? comidasList.map(c => `• ${c}`).join('<br>') : 'Consultá la sección gastronómica en la guía oficial.'),
          quick_replies: [`🏨 Zonas en ${guia.ciudad}`, `✈️ Vuelo ${cmdVuelo}`]
        };
      }
      if (/(tren|metro|transporte|uber|taxi|moverse)/.test(t)) {
        return {
          respuesta: `🚆 <b>Cómo moverse en ${guia.ciudad}:</b><br><br>` +
            (transporteList.length ? transporteList.map(tr => `• ${tr}`).join('<br>') : 'Consultá la sección de transporte en la guía oficial.') +
            `<br><br>💡 <b>Tip de Rolli:</b> ${tipTexto}`,
          quick_replies: [`🏨 Dónde alojarse en ${guia.ciudad}`, `✈️ Ver vuelos`]
        };
      }

      return {
        respuesta: `${iconoGuia} <b>Guía Exprés de ${guia.ciudad} (${guia.pais || ''}):</b><br><br>${guia.resumen || ''}<br><br><b>Puntos Imperdibles:</b><br>` +
          (puntosList.length ? puntosList.map(p => `• ${p}`).join('<br>') : 'Explorá la guía completa en FlightBot.') +
          `<br><br>💡 <b>Tip de Ahorro:</b> ${tipTexto}`,
        quick_replies: [`🏨 Zonas de ${guia.ciudad}`, `🍽️ Comidas típicas`, `🚆 Transporte`]
      };
    }

    const totalGuias = (window.FLIGHTBOT_STATS && window.FLIGHTBOT_STATS.guias) || 57;
    return {
      respuesta: `Puedo ayudarte con información de vuelos, equipaje, salas VIP y nuestras <b>${totalGuias} Guías Oficiales</b> de destinos (Roma, Madrid, Miami, Río, Cancún, Punta Cana, Bariloche, Mendoza y más).<br><br>¿Hacia qué destino estás planeando tu próximo viaje?`,
      quick_replies: FB_INITIAL_PILLS
    };
  }

  // Enviar mensaje
  window.sendFlightBotPrompt = async function(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;

    // Capturar historial reciente para mantener coherencia conversacional (filtrando saludos iniciales huérfanos)
    const currentHist = typeof loadHistory === 'function' ? loadHistory() : [];
    // Descartar el saludo genérico inicial si es el primer elemento
    const turnosFiltrados = currentHist.filter((h, idx) => {
      if (idx === 0 && h.role !== 'user') return false;
      return Boolean(h && h.text && String(h.text).trim());
    });
    const recentHistory = turnosFiltrados.slice(-6).map(h => ({
      role: h.role === 'user' ? 'user' : 'model',
      text: String(h.text || '').replace(/<[^>]*>/g, '').slice(0, 300)
    }));

    // 1. Renderizar mensaje de usuario y guardar en historial
    renderMessageDOM('user', text);
    appendToHistory('user', text);
    const typingEl = showTypingIndicator();

    let answered = false;
    const pageCtx = window.FB_PAGE_CTX || (window.location.pathname.includes('guias') ? 'guias' : 'portal_home');

    if (window.location.protocol !== 'file:') {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 9500);
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mensaje: text,
            session_id: getSessionId(),
            contexto_pagina: pageCtx,
            lang: (window.FB_I18N && window.FB_I18N.getLang) ? window.FB_I18N.getLang() : 'es',
            historial: recentHistory
          }),
          signal: ctrl.signal
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          if (data && data.respuesta) {
            if (typingEl) typingEl.remove();
            renderMessageDOM('bot', data.respuesta);
            appendToHistory('bot', data.respuesta);
            renderPills(data.quick_replies || FB_INITIAL_PILLS);
            answered = true;
          }
        }
      } catch (_) {}
    }

    if (!answered) {
      if (typingEl) typingEl.remove();
      const localRes = responderConciergeLocal(text);
      renderMessageDOM('bot', localRes.respuesta);
      appendToHistory('bot', localRes.respuesta);
      renderPills(localRes.quick_replies);
    }
  };

  window.handleFlightBotSubmit = function(e) {
    if (e) e.preventDefault();
    const inp = document.getElementById('fb-chat-input');
    if (!inp) return;
    const val = inp.value.trim();
    if (!val) return;
    inp.value = '';
    window.sendFlightBotPrompt(val);
  };

  // 5. Sincronización en Tiempo Real entre Pestañas (Cross-Tab Sync)
  window.addEventListener('storage', function(e) {
    if (e.key === STORAGE_KEY_HISTORY) {
      // Si otra pestaña envió o recibió un mensaje, actualizar el hilo actual
      restoreConversationUI();
    } else if (e.key === STORAGE_KEY_RESET) {
      // Si otra pestaña reinició la conversación
      const container = document.getElementById('fb-chat-messages');
      if (container) container.innerHTML = '';
      const greeting = window.FB_INITIAL_GREETING || getInitialGreeting();
      renderMessageDOM('bot', greeting);
      const pills = window.FB_INITIAL_PILLS || FB_INITIAL_PILLS;
      renderPills(pills);
    } else if (e.key === STORAGE_KEY_OPEN) {
      // Sincronizar apertura/cierre si se desea
      const shouldBeOpen = e.newValue === 'true';
      const win = document.getElementById('fb-chat-window');
      if (win) {
        if (shouldBeOpen && !win.classList.contains('fb-chat-open')) {
          win.classList.remove('hidden');
          void win.offsetWidth;
          win.classList.add('fb-chat-open');
        } else if (!shouldBeOpen && win.classList.contains('fb-chat-open')) {
          win.classList.remove('fb-chat-open');
          setTimeout(() => win.classList.add('hidden'), 360);
        }
      }
    }
  });

  // 6. Inicialización Completa
  function initChatbox() {
    ensureStyles();
    ensureChatMarkup();
    restoreConversationUI();

    // Restaurar si el chatbox estaba abierto en la pestaña anterior
    const wasOpen = storageGet(STORAGE_KEY_OPEN) === 'true';
    if (wasOpen) {
      const win = document.getElementById('fb-chat-window');
      if (win) {
        win.classList.remove('hidden');
        win.classList.add('fb-chat-open');
        const container = document.getElementById('fb-chat-messages');
        if (container) setTimeout(() => { container.scrollTop = container.scrollHeight; }, 100);
      }
    }
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    initChatbox();
  } else {
    document.addEventListener('DOMContentLoaded', initChatbox);
  }
})();
