/**
 * HOGAR — Controlador principal de la PWA (js/app.js v2.0)
 * Integra Salud, Agenda, Listas, Comidas, Vehículos/Mantenimiento, Gastos y Familia.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var UI = window.HogarUI;

  var appState = null;
  var activeTab = 'hoy';
  var activeHogarSubtab = 'comidas';
  var isSyncing = false;

  function getState() {
    return appState;
  }

  function hasAccess(mod) {
    if (!appState || !appState.user) return false;
    if (appState.user.rol === 'admin') return true;
    return Array.isArray(appState.user.modulos) && appState.user.modulos.indexOf(mod) !== -1;
  }

  function updateSyncPill(status, label) {
    var el = U.byId('syncIndicator');
    if (!el) return;
    el.classList.remove('demo', 'offline', 'pending', 'syncing');
    if (status === 'demo') el.classList.add('demo');
    if (status === 'offline') el.classList.add('offline');
    if (status === 'pending') el.classList.add('pending');
    if (status === 'syncing') el.classList.add('syncing');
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
    var connectBtn = U.byId('btnOpenConnectModal');
    if (cfg.APPS_SCRIPT_URL && cfg.GOOGLE_CLIENT_ID) {
      pill.textContent = '● Listo para ingresar';
      pill.classList.add('ready');
      if (connectBtn) connectBtn.classList.add('hidden');
      initGoogleSignInButton(cfg.GOOGLE_CLIENT_ID);
    } else {
      pill.textContent = '● Falta configurar servidor';
      pill.classList.remove('ready');
      if (connectBtn) connectBtn.classList.remove('hidden');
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
    ['salud', 'agenda', 'listas'].forEach(function (tab) {
      var allowed = hasAccess(tab);
      document.querySelectorAll('[data-tab="' + tab + '"]').forEach(function (btn) {
        btn.classList.toggle('hidden', !allowed);
      });
    });

    ['comidas', 'mantenimiento', 'gastos'].forEach(function (sub) {
      var allowed = hasAccess(sub);
      document.querySelectorAll('[data-hogar-tab="' + sub + '"]').forEach(function (btn) {
        btn.classList.toggle('hidden', !allowed);
      });
    });

    // Si el subtab activo de Hogar no está permitido, pasar al primero disponible
    if (activeHogarSubtab !== 'familia' && !hasAccess(activeHogarSubtab)) {
      var firstOk = ['comidas', 'mantenimiento', 'gastos'].find(hasAccess) || 'familia';
      switchHogarSubtab(firstOk, true);
    }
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

  function switchHogarSubtab(subName, skipRender) {
    activeHogarSubtab = subName;
    document.querySelectorAll('[data-hogar-tab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.hogarTab === subName);
    });
    document.querySelectorAll('.hogar-subview').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'hogar-sub-' + subName);
    });
    if (!skipRender) renderAll();
  }

  function renderHoyDashboard() {
    if (!appState || !appState.user) return;
    var name = appState.user.apodo || (appState.user.nombre || '').split(' ')[0] || 'Hola';
    U.byId('hoyGreeting').textContent = 'Hola, ' + name;
    U.byId('hoyDateSub').textContent = U.formatDateLongEs(U.getTodayISO());

    var sSummary = hasAccess('salud') && window.SaludModule ? window.SaludModule.getTodaySummary() : { totalDoses: 0, takenDoses: 0, pendingCount: 0, nextDoses: [] };
    var aSummary = hasAccess('agenda') && window.AgendaModule ? window.AgendaModule.getHoySummary() : { totalPendientes: 0, misTareas: [], proximosEventos: [] };
    var mAlerts = hasAccess('mantenimiento') && window.MantenimientoModule ? window.MantenimientoModule.getUpcomingAlerts() : [];
    var gAlerts = hasAccess('gastos') && window.GastosModule ? window.GastosModule.getUpcomingPayments() : [];

    U.byId('hoyStatsGrid').innerHTML =
      '<div class="stat-card"><div class="stat-value">' + sSummary.pendingCount + '</div><div class="stat-label">Tomas pend.</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + aSummary.totalPendientes + '</div><div class="stat-label">Tareas pend.</div></div>' +
      '<div class="stat-card"><div class="stat-value" style="color:' + ((mAlerts.length + gAlerts.length) ? 'var(--warning)' : 'var(--primary)') + '">' + (mAlerts.length + gAlerts.length) + '</div><div class="stat-label">Vencimientos</div></div>';

    // Comidas de hoy
    var comidasCard = U.byId('hoyComidasCard');
    if (hasAccess('comidas') && window.ComidasModule) {
      var meals = window.ComidasModule.getTodayMeals();
      var hasAnyMeal = Boolean(meals.almuerzo || meals.cena);
      comidasCard.classList.toggle('hidden', !hasAnyMeal);
      if (hasAnyMeal) {
        U.byId('hoyComidasBody').innerHTML =
          (meals.almuerzo ? '<div><strong>Almuerzo:</strong> ' + U.escapeHtml(meals.almuerzo) + '</div>' : '') +
          (meals.cena ? '<div><strong>Cena:</strong> ' + U.escapeHtml(meals.cena) + '</div>' : '');
      }
    } else {
      comidasCard.classList.add('hidden');
    }

    // Próximas tomas
    var nextBox = U.byId('hoyNextDosesList');
    if (!hasAccess('salud')) {
      nextBox.innerHTML = '<div class="text-muted">Sin acceso al módulo Salud.</div>';
    } else if (!sSummary.nextDoses.length) {
      nextBox.innerHTML = '<div class="empty-state" style="padding:0.9rem">¡Todo al día! Sin tomas pendientes por hoy.</div>';
    } else {
      nextBox.innerHTML = sSummary.nextDoses.map(function (d) {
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

    // Mis tareas y próximos eventos
    var agHtml = '';
    if (hasAccess('agenda')) {
      aSummary.misTareas.forEach(function (t) {
        agHtml += '<div style="margin-bottom:0.45rem;font-size:0.86rem">✅ <strong>' + U.escapeHtml(t.titulo) + '</strong>' + (t.fecha_limite ? ' <span class="text-muted">(' + U.formatDateEs(t.fecha_limite) + ')</span>' : '') + '</div>';
      });
      aSummary.proximosEventos.forEach(function (ev) {
        agHtml += '<div style="margin-bottom:0.45rem;font-size:0.86rem">📅 <strong>' + U.escapeHtml(ev.titulo) + '</strong> <span class="text-muted">(' + U.formatDateEs(ev.fecha_inicio) + (ev.hora_inicio ? ' ' + ev.hora_inicio : '') + ')</span></div>';
      });
    }
    U.byId('hoyAgendaBody').innerHTML = agHtml || '<div class="text-muted">Sin tareas ni eventos próximos.</div>';

    // Vencimientos próximos (pagos + mantenimiento/seguro/VTV)
    var vencHtml = '';
    gAlerts.slice(0, 4).forEach(function (g) {
      vencHtml += '<div style="margin-bottom:0.45rem;font-size:0.86rem">💸 <strong>' + U.escapeHtml(g.title) + '</strong> · <span class="' + (g.level === 'danger' ? 'status-dot-danger' : 'status-dot-warn') + '">' + U.escapeHtml(g.detail) + '</span></div>';
    });
    mAlerts.slice(0, 4).forEach(function (m) {
      vencHtml += '<div style="margin-bottom:0.45rem;font-size:0.86rem">🚗 <strong>' + U.escapeHtml(m.title) + '</strong> · <span class="' + (m.level === 'danger' ? 'status-dot-danger' : 'status-dot-warn') + '">' + U.escapeHtml(m.detail) + '</span></div>';
    });
    U.byId('hoyVencimientosBody').innerHTML = vencHtml || '<div class="text-muted">Sin vencimientos cercanos.</div>';

    // Últimas 3 novedades
    var recent = (appState.notificaciones || []).slice(0, 3);
    U.byId('hoyRecentNotifs').innerHTML = recent.length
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
    if (window.AgendaModule) window.AgendaModule.render();
    if (window.ListasModule) window.ListasModule.render();
    if (window.ComidasModule) window.ComidasModule.render();
    if (window.MantenimientoModule) window.MantenimientoModule.render();
    if (window.GastosModule) window.GastosModule.render();
    if (window.UsuariosModule) window.UsuariosModule.render();
    UI.updateNotifBadge(appState.notificaciones || []);
    UI.renderNotificationsList(appState.notificaciones || []);
  }

  function saveCache(data) {
    try { U.safeSet(U.CACHE_KEY, JSON.stringify(data)); } catch (e) {}
  }

  function loadCache() {
    try {
      var raw = U.safeGet(U.CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function syncFromServer(showFeedback) {
    if (isSyncing) return Promise.resolve();
    isSyncing = true;
    var btn = U.byId('btnSync');
    if (btn) btn.classList.add('spinning');

    var p = window.HogarSync
      ? window.HogarSync.flushNow(true)
      : API.apiCall('bootstrap', {}).then(function (data) {
          appState = data;
          saveCache(data);
          updateSyncPill('ok', '● Sincronizado ' + U.getNowHHMM());
          showAppShell();
        });

    return p.then(function () {
      if (appState) showAppShell();
      if (showFeedback) UI.showToast('Datos sincronizados');
    }).finally(function () {
      isSyncing = false;
      if (btn) btn.classList.remove('spinning');
    });
  }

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
        theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 280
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

  function bindEvents() {
    document.querySelectorAll('.bottom-nav-btn, .desktop-tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { switchTab(btn.dataset.tab); });
    });

    document.querySelectorAll('[data-hogar-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchHogarSubtab(btn.dataset.hogarTab); });
    });

    U.byId('btnThemeToggle').addEventListener('click', UI.toggleTheme);
    U.byId('btnSync').addEventListener('click', function () { syncFromServer(true); });
    U.byId('syncIndicator').addEventListener('click', function () {
      if (window.HogarSync && window.HogarSync.getPendingCount() > 0) syncFromServer(true);
    });

    U.byId('btnNotifBell').addEventListener('click', function () {
      UI.renderNotificationsList((appState && appState.notificaciones) || []);
      UI.openModal('notifModal');
    });

    U.byId('btnMarkAllNotifsRead').addEventListener('click', function () {
      window.HogarSync.mutate('notificaciones_markRead', {});
      UI.showToast('Novedades marcadas como leídas');
    });

    // Accesos rápidos de la pantalla Hoy
    U.byId('qaEventual').addEventListener('click', function () {
      switchTab('salud'); window.SaludModule.openEventualModal();
    });
    U.byId('qaSuper').addEventListener('click', function () {
      switchTab('listas');
    });
    U.byId('qaTarea').addEventListener('click', function () {
      switchTab('agenda'); window.AgendaModule.switchSubtab('tareas'); window.AgendaModule.openTareaModal();
    });
    U.byId('qaGasto').addEventListener('click', function () {
      switchTab('hogar'); switchHogarSubtab('gastos'); window.GastosModule.openGastoModal();
    });
    U.byId('qaComidas').addEventListener('click', function () {
      switchTab('hogar'); switchHogarSubtab('comidas');
    });
    U.byId('qaEstudio').addEventListener('click', function () {
      switchTab('salud'); window.SaludModule.switchSubtab('estudios'); window.SaludModule.openEstModal();
    });

    U.byId('btnOpenConnectModal').addEventListener('click', function () {
      var cfg = U.getRuntimeConfig();
      U.byId('cfgScriptUrl').value = cfg.APPS_SCRIPT_URL || '';
      U.byId('cfgClientId').value = cfg.GOOGLE_CLIENT_ID || '';
      UI.openModal('connectModal');
    });

    U.byId('connectForm').addEventListener('submit', function (e) {
      e.preventDefault();
      U.saveRuntimeConfigOverride(U.byId('cfgScriptUrl').value.trim(), U.byId('cfgClientId').value.trim());
      UI.closeModal('connectModal');
      UI.showToast('Configuración guardada');
      showAuthScreen('');
    });

    U.byId('btnClearConnectOverride').addEventListener('click', function () {
      U.clearRuntimeConfigOverride();
      UI.closeModal('connectModal');
      UI.showToast('Se restableció config.js');
      showAuthScreen('');
    });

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

    window.HogarSync.init({
      getState: getState,
      setState: function (nextState) { appState = nextState; },
      onLocalUpdate: function () {
        if (appState) {
          applyModulePermissions();
          renderAll();
        }
      },
      onStatusChange: function (mode, label) {
        updateSyncPill(mode, label);
      },
      onAuthError: function (msg) {
        if (!appState) {
          API.clearSession();
          showAuthScreen(msg);
        } else {
          updateSyncPill('offline', '● Sesión expirada');
          UI.showToast(msg || 'Vuelve a iniciar sesión para sincronizar.');
        }
      }
    });

    var commonOpts = {
      getState: getState,
      onDataChanged: function () { return syncFromServer(false); }
    };

    window.SaludModule.init(commonOpts);
    window.AgendaModule.init(commonOpts);
    window.ListasModule.init(commonOpts);
    window.ComidasModule.init(commonOpts);
    window.MantenimientoModule.init(commonOpts);
    window.GastosModule.init(commonOpts);
    window.UsuariosModule.init({
      getState: getState,
      onDataChanged: commonOpts.onDataChanged,
      onLogout: logout
    });

    bindEvents();

    var hashMatch = location.hash.match(/tab=([a-z]+)/i);
    if (hashMatch && hashMatch[1]) activeTab = hashMatch[1].toLowerCase();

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
