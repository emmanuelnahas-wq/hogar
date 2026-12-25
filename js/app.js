/**
 * HOGAR — Controlador principal de la PWA (js/app.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var UI = window.HogarUI;

  var appState = null;
  var activeTab = 'hoy';
  var isSyncing = false;

  function getState() {
    return appState;
  }

  function updateSyncPill(status, label) {
    var el = U.byId('syncIndicator');
    if (!el) return;
    el.classList.remove('demo', 'offline');
    if (status === 'demo') el.classList.add('demo');
    if (status === 'offline') el.classList.add('offline');
    el.textContent = label;
  }

  function setAuthError(msg) {
    var el = U.byId('authErrorBox');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }

  function showAuthScreen(errorMsg) {
    U.byId('authScreen').classList.remove('hidden');
    U.byId('appShell').classList.add('hidden');
    document.body.classList.remove('app-active');
    setAuthError(errorMsg || '');

    var cfg = U.getRuntimeConfig();
    var pill = U.byId('authConfigStatus');
    if (cfg.APPS_SCRIPT_URL && cfg.GOOGLE_CLIENT_ID) {
      pill.textContent = '● Servidor conectado';
      pill.classList.add('ready');
      initGoogleSignInButton(cfg.GOOGLE_CLIENT_ID);
    } else {
      pill.textContent = '● Falta configurar servidor (puedes usar Demo)';
      pill.classList.remove('ready');
      U.byId('googleSignInBtn').innerHTML = '';
    }
  }

  function showAppShell() {
    U.byId('authScreen').classList.add('hidden');
    U.byId('appShell').classList.remove('hidden');
    document.body.classList.add('app-active');
    applyModulePermissions();
    renderAll();
  }

  function applyModulePermissions() {
    var mods = (appState && appState.user && appState.user.modulos) || [];
    var isAdmin = appState && appState.user && appState.user.rol === 'admin';
    ['salud', 'agenda', 'listas'].forEach(function (tab) {
      var allowed = isAdmin || mods.indexOf(tab) !== -1;
      document.querySelectorAll('[data-tab="' + tab + '"]').forEach(function (btn) {
        btn.classList.toggle('hidden', !allowed);
      });
    });
  }

  function switchTab(tabName) {
    activeTab = tabName;
    document.querySelectorAll('.bottom-nav-btn, .desktop-tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.view-section').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'view-' + tabName);
    });
    try { window.scrollTo(0, 0); } catch (e) {}
    renderAll();
  }

  function renderHoyDashboard() {
    if (!appState || !appState.user) return;
    var saludo = U.byId('hoyGreeting');
    var name = appState.user.apodo || (appState.user.nombre || '').split(' ')[0] || 'Hola';
    saludo.textContent = 'Hola, ' + name;
    U.byId('hoyDateSub').textContent = U.formatDateLongEs(U.getTodayISO());

    var hasSalud = appState.user.rol === 'admin' || (appState.user.modulos || []).indexOf('salud') !== -1;
    var summary = hasSalud && window.SaludModule ? window.SaludModule.getTodaySummary() : { totalDoses: 0, takenDoses: 0, pendingCount: 0, nextDoses: [] };

    U.byId('hoyStatsGrid').innerHTML =
      '<div class="stat-card"><div class="stat-value">' + summary.pendingCount + '</div><div class="stat-label">Tomas pend.</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + summary.takenDoses + '/' + summary.totalDoses + '</div><div class="stat-label">Tomadas hoy</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + ((appState.notificaciones || []).filter(function (n) { return !n.leida; }).length) + '</div><div class="stat-label">Novedades</div></div>';

    var nextBox = U.byId('hoyNextDosesList');
    if (!hasSalud) {
      nextBox.innerHTML = '<div class="text-muted">No tienes permiso al módulo Salud.</div>';
    } else if (!summary.nextDoses.length) {
      nextBox.innerHTML = '<div class="empty-state" style="padding:1rem">¡Todo al día! Sin tomas pendientes por hoy.</div>';
    } else {
      nextBox.innerHTML = summary.nextDoses.map(function (d) {
        return (
          '<div class="dose-item status-pending">' +
            '<div class="dose-top">' +
              '<div class="dose-time-box"><span class="dose-time">' + U.escapeHtml(d.time) + '</span><span class="dose-sub">hs</span></div>' +
              '<div class="dose-details">' +
                '<div class="dose-med-name">' + U.escapeHtml(d.medName) + ' · ' + U.escapeHtml(d.medDose) + '</div>' +
                '<div class="dose-med-meta">' + U.escapeHtml(d.patientName) + '</div>' +
              '</div>' +
            '</div>' +
            '<div class="dose-actions">' +
              '<button type="button" class="btn btn-sm btn-success-soft" data-salud-action="dose-status" data-patient="' + U.escapeHtml(d.patientId) + '" data-med="' + U.escapeHtml(d.medId) + '" data-key="' + U.escapeHtml(d.key) + '" data-status="taken">Tomada</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    // Últimas 3 novedades
    var nBox = U.byId('hoyRecentNotifs');
    var recent = (appState.notificaciones || []).slice(0, 3);
    nBox.innerHTML = recent.length
      ? recent.map(function (n) {
          return (
            '<div class="notif-item ' + (n.leida ? '' : 'unread') + '">' +
              '<div class="notif-item-head"><span>' + U.escapeHtml(n.titulo) + '</span><span class="text-muted" style="font-size:0.72rem">' + U.escapeHtml(U.formatDateTimeShort(n.fecha)) + '</span></div>' +
              '<div style="font-size:0.84rem;margin-top:0.15rem">' + U.escapeHtml(n.cuerpo) + '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="text-muted">Sin novedades por ahora.</div>';
  }

  function renderAll() {
    if (!appState) return;
    renderHoyDashboard();
    if (window.SaludModule) window.SaludModule.render();
    if (window.UsuariosModule) window.UsuariosModule.render();
    UI.updateNotifBadge(appState.notificaciones || []);
    UI.renderNotificationsList(appState.notificaciones || []);
  }

  function saveCache(data) {
    try {
      U.safeSet(U.CACHE_KEY, JSON.stringify(data));
    } catch (e) {}
  }

  function loadCache() {
    try {
      var raw = U.safeGet(U.CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function syncFromServer(showFeedback) {
    if (isSyncing) return Promise.resolve();
    isSyncing = true;
    var btn = U.byId('btnSync');
    if (btn) btn.classList.add('spinning');

    return API.apiCall('bootstrap', {}).then(function (data) {
      appState = data;
      saveCache(data);
      if (API.isDemoMode()) {
        updateSyncPill('demo', '● Modo Demo local');
      } else {
        updateSyncPill('ok', '● Sincronizado ' + U.getNowHHMM());
      }
      showAppShell();
      if (showFeedback) UI.showToast('Datos actualizados');
    }).catch(function (err) {
      if (err.code === 'TOKEN_EXPIRED' || err.code === 'TOKEN_MISSING' || err.code === 'UNAUTHORIZED') {
        API.clearSession();
        showAuthScreen(err.message);
        return;
      }
      if (!appState) {
        var cached = loadCache();
        if (cached) {
          appState = cached;
          updateSyncPill('offline', '● Sin conexión (caché)');
          showAppShell();
          return;
        }
        showAuthScreen(err.message || 'No se pudo conectar con el servidor.');
      } else {
        updateSyncPill('offline', '● Sin conexión');
        UI.showToast(err.message || 'No se pudo sincronizar');
      }
    }).finally(function () {
      isSyncing = false;
      if (btn) btn.classList.remove('spinning');
    });
  }

  /* =========================================
     GOOGLE IDENTITY SERVICES
     ========================================= */
  function initGoogleSignInButton(clientId) {
    var slot = U.byId('googleSignInBtn');
    if (!slot) return;

    function renderBtn() {
      if (!window.google || !window.google.accounts || !window.google.accounts.id) return false;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: function (resp) {
          if (!resp || !resp.credential) {
            setAuthError('No se recibió el token de Google.');
            return;
          }
          setAuthError('');
          API.saveSession({ mode: 'google', idToken: resp.credential });
          UI.showToast('Verificando acceso...');
          syncFromServer(false);
        }
      });
      slot.innerHTML = '';
      window.google.accounts.id.renderButton(slot, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        width: 280
      });
      return true;
    }

    if (!renderBtn()) {
      var tries = 0;
      var iv = setInterval(function () {
        tries++;
        if (renderBtn() || tries > 20) clearInterval(iv);
      }, 300);
    }
  }

  function logout() {
    API.clearSession();
    U.safeRemove(U.CACHE_KEY);
    appState = null;
    try {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
    } catch (e) {}
    showAuthScreen('');
  }

  /* =========================================
     ENLACE DE EVENTOS GLOBALES
     ========================================= */
  function bindEvents() {
    document.querySelectorAll('.bottom-nav-btn, .desktop-tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.dataset.tab);
      });
    });

    U.byId('btnThemeToggle').addEventListener('click', UI.toggleTheme);
    U.byId('btnSync').addEventListener('click', function () { syncFromServer(true); });

    // Notificaciones
    U.byId('btnNotifBell').addEventListener('click', function () {
      UI.renderNotificationsList((appState && appState.notificaciones) || []);
      UI.openModal('notifModal');
    });

    U.byId('btnMarkAllNotifsRead').addEventListener('click', function () {
      API.apiCall('notificaciones_markRead', {}).then(function () {
        UI.showToast('Novedades marcadas como leídas');
        syncFromServer(false);
      }).catch(function (err) { UI.showToast(err.message); });
    });

    // Accesos rápidos de la pantalla Hoy
    U.byId('qaEventual').addEventListener('click', function () {
      switchTab('salud');
      window.SaludModule.openEventualModal();
    });
    U.byId('qaEstudio').addEventListener('click', function () {
      switchTab('salud');
      window.SaludModule.switchSubtab('estudios');
      window.SaludModule.openEstModal();
    });
    U.byId('qaMed').addEventListener('click', function () {
      switchTab('salud');
      window.SaludModule.switchSubtab('medicacion');
      window.SaludModule.openMedModal();
    });

    // Botones de acceso en pantalla Login
    U.byId('btnEnterDemo').addEventListener('click', function () {
      API.saveSession({ mode: 'demo' });
      syncFromServer(false);
    });

    U.byId('btnOpenConnectModal').addEventListener('click', function () {
      var cfg = U.getRuntimeConfig();
      U.byId('cfgScriptUrl').value = cfg.APPS_SCRIPT_URL || '';
      U.byId('cfgClientId').value = cfg.GOOGLE_CLIENT_ID || '';
      UI.openModal('connectModal');
    });

    U.byId('connectForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var url = U.byId('cfgScriptUrl').value.trim();
      var cid = U.byId('cfgClientId').value.trim();
      U.saveRuntimeConfigOverride(url, cid);
      UI.closeModal('connectModal');
      UI.showToast('Configuración guardada en este dispositivo');
      showAuthScreen('');
    });

    U.byId('btnClearConnectOverride').addEventListener('click', function () {
      U.clearRuntimeConfigOverride();
      UI.closeModal('connectModal');
      UI.showToast('Se restableció la configuración de config.js');
      showAuthScreen('');
    });

    // Cerrar modales con botón [data-close-modal] o click en el backdrop
    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.dataset.closeModal;
        if (id === 'confirmModal') UI.closeConfirm();
        else UI.closeModal(id);
      });
    });

    U.byId('btnAcceptConfirm').addEventListener('click', UI.acceptConfirm);

    document.querySelectorAll('.modal-backdrop').forEach(function (bd) {
      bd.addEventListener('click', function (e) {
        if (e.target === bd) {
          if (bd.id === 'confirmModal') UI.closeConfirm();
          else UI.closeModal(bd.id);
        }
      });
    });

    // Navegación desde Service Worker (notificaciones push)
    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', function (ev) {
        if (ev.data && ev.data.type === 'NAVIGATE_TAB' && ev.data.tab) {
          switchTab(ev.data.tab);
        }
      });
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
  }

  function init() {
    UI.applyTheme(UI.getTheme());
    registerServiceWorker();

    window.SaludModule.init({
      getState: getState,
      onDataChanged: function () { return syncFromServer(false); }
    });
    window.UsuariosModule.init({
      getState: getState,
      onDataChanged: function () { return syncFromServer(false); },
      onLogout: logout
    });

    bindEvents();

    // Revisar si hay hash #tab=...
    var hashMatch = location.hash.match(/tab=([a-z]+)/i);
    if (hashMatch && hashMatch[1]) {
      activeTab = hashMatch[1].toLowerCase();
    }

    var session = API.getSession();
    if (session && session.mode === 'demo') {
      syncFromServer(false);
    } else if (session && session.idToken) {
      var exp = API.parseJwtExp(session.idToken);
      if (exp && exp < Date.now() + 5000) {
        API.clearSession();
        showAuthScreen('Tu sesión expiró. Vuelve a iniciar sesión con Google.');
      } else {
        var cached = loadCache();
        if (cached) {
          appState = cached;
          updateSyncPill('ok', '● Cargando...');
          showAppShell();
        }
        syncFromServer(false);
      }
    } else {
      showAuthScreen('');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
