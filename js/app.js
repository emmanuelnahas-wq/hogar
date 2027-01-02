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
  var hoyCalOpen = false;
  var hoyCalSelectedDate = U.getTodayISO();
  var hoyCalMonthDate = U.getTodayISO().slice(0, 7) + '-01';
  var backGuardInstalled = false;
  var allowExitBack = false;
  var SEEN_NOTIFS_KEY = 'hogar_seen_notifs_v1';
  var TRIGGERED_EVENTS_KEY = 'hogar_triggered_events_v1';
  var eventAlarmTimer = null;
  var pushInitialized = false;
  var pendingShortcut = '';

  function readInitialShortcut() {
    try {
      var params = new URLSearchParams(location.search || '');
      var sc = (params.get('shortcut') || '').toLowerCase();
      if (!sc) {
        var m = String(location.hash || '').match(/shortcut=([a-z]+)/i);
        if (m && m[1]) sc = m[1].toLowerCase();
      }
      if (sc === 'gasto' || sc === 'tarea' || sc === 'lista') {
        pendingShortcut = sc;
      }
    } catch (e) {}
  }

  function consumePendingShortcut() {
    if (!pendingShortcut) return;
    var sc = pendingShortcut;
    pendingShortcut = '';
    try {
      if (location.search && window.history && window.history.replaceState) {
        history.replaceState(history.state, '', location.pathname);
      }
    } catch (e) {}
    if (sc === 'gasto' && hasAccess('gastos') && window.GastosModule) {
      switchTab('hogar');
      switchHogarSubtab('gastos');
      window.GastosModule.openGastoModal();
    } else if (sc === 'tarea' && hasAccess('agenda') && window.AgendaModule) {
      switchTab('agenda');
      window.AgendaModule.switchSubtab('tareas');
      window.AgendaModule.openTareaModal();
    } else if (sc === 'lista' && hasAccess('listas')) {
      switchTab('listas');
      setTimeout(function () {
        if (window.ListasModule && window.ListasModule.focusQuickAdd) {
          window.ListasModule.focusQuickAdd();
        }
      }, 180);
    }
  }

  function initPushIfReady() {
    if (pushInitialized || !window.HogarPush) return;
    pushInitialized = true;
    window.HogarPush.init({
      onForegroundMessage: function (payload) {
        var notif = (payload && payload.notification) || {};
        var data = (payload && payload.data) || {};
        var title = notif.title || data.title || 'HOGAR';
        var body = notif.body || data.body || '';
        var mod = data.modulo || 'hoy';
        UI.showToast('🔔 ' + title + (body ? ' — ' + body : ''), 4500);
        UI.playGentleBeep();
        UI.vibrateDevice();
        UI.showLocalNotification(title, body, mod, data.notifId || ('fcm-' + Date.now()));
        syncFromServer(false);
      },
      onStatusChange: function () {
        if (window.UsuariosModule) window.UsuariosModule.render();
      }
    });
  }

  function navigateToModule(mod) {
    var m = String(mod || 'hoy').toLowerCase();
    if (m === 'comidas' || m === 'mantenimiento' || m === 'gastos' || m === 'familia') {
      switchTab('hogar');
      switchHogarSubtab(m);
    } else if (m === 'salud' || m === 'agenda' || m === 'listas' || m === 'hoy') {
      switchTab(m);
    } else {
      switchTab('hoy');
    }
  }

  function processIncomingNotifications(notifs) {
    if (!Array.isArray(notifs) || !appState || !appState.user) return;
    var raw = U.safeGet(SEEN_NOTIFS_KEY);
    var seen = null;
    try { seen = raw ? JSON.parse(raw) : null; } catch (e) { seen = null; }

    // Primera carga en este dispositivo: sembrar IDs actuales sin disparar alertas viejas
    if (!seen || typeof seen !== 'object') {
      var initMap = {};
      notifs.forEach(function (n) { if (n && n.id) initMap[n.id] = true; });
      U.safeSet(SEEN_NOTIFS_KEY, JSON.stringify(initMap));
      return;
    }

    var myEmail = String(appState.user.email || '').toLowerCase();
    var allowPush = U.toBool(appState.user.notif_push, true);
    var allowOtros = U.toBool(appState.user.notif_eventos_otros, true);
    var changed = false;
    var alerted = false;

    notifs.forEach(function (n) {
      if (!n || !n.id || seen[n.id]) return;
      seen[n.id] = true;
      changed = true;
      if (n.leida) return;
      if (n.creado_por && String(n.creado_por).toLowerCase() === myEmail) return;
      if (n.modulo === 'agenda' && !allowOtros) return;

      if (!alerted) {
        alerted = true;
        UI.showToast('🔔 ' + (n.titulo || 'Nueva novedad') + (n.cuerpo ? ' — ' + n.cuerpo : ''), 4500);
        if (allowPush) {
          UI.showLocalNotification(n.titulo || 'HOGAR', n.cuerpo || '', n.modulo || 'hoy', 'notif-' + n.id);
          UI.playGentleBeep();
          UI.vibrateDevice();
        }
      }
    });

    if (changed) {
      var keys = Object.keys(seen);
      if (keys.length > 200) {
        var trimmed = {};
        keys.slice(keys.length - 120).forEach(function (k) { trimmed[k] = true; });
        seen = trimmed;
      }
      U.safeSet(SEEN_NOTIFS_KEY, JSON.stringify(seen));
    }
  }

  function checkDueEventAlarms() {
    if (!appState || !appState.user || !hasAccess('agenda')) return;
    var activeAlarms = (window.SaludModule && window.SaludModule.isAlarmsEnabled && window.SaludModule.isAlarmsEnabled()) ||
      U.toBool(appState.user.notif_push, true);
    if (!activeAlarms) return;
    if (!appState.agenda || !Array.isArray(appState.agenda.eventos)) return;

    var today = U.getTodayISO();
    var nowMs = Date.now();
    var trig = {};
    try { trig = JSON.parse(U.safeGet(TRIGGERED_EVENTS_KEY) || '{}') || {}; } catch (e) { trig = {}; }

    var pruned = false;
    Object.keys(trig).forEach(function (k) {
      if (k.indexOf(today + '_') !== 0) { delete trig[k]; pruned = true; }
    });

    var fired = false;
    appState.agenda.eventos.forEach(function (ev) {
      if (!ev || !ev.id || String(ev.fecha_inicio || '').slice(0, 10) !== today) return;
      var m = String(ev.hora_inicio || '').match(/^(\d{1,2}):(\d{2})/);
      if (!m) return;
      var key = today + '_' + ev.id;
      if (trig[key]) return;
      var dp = today.split('-').map(Number);
      var evTime = new Date(dp[0], dp[1] - 1, dp[2], Number(m[1]), Number(m[2]), 0, 0).getTime();
      var diffMin = (evTime - nowMs) / 60000;
      if (diffMin <= 15 && diffMin >= -15) {
        trig[key] = true;
        fired = true;
        var body = (ev.hora_inicio ? ev.hora_inicio + ' hs' : '') + (ev.lugar ? ' · ' + ev.lugar : '');
        UI.showToast('📅 ' + ev.titulo + (body ? ' (' + body + ')' : ''), 4500);
        UI.showLocalNotification('📅 ' + ev.titulo, body || 'Evento próximo en HOGAR', 'agenda', 'evt-' + ev.id);
        UI.playGentleBeep();
        UI.vibrateDevice();
      }
    });

    if (pruned || fired) {
      U.safeSet(TRIGGERED_EVENTS_KEY, JSON.stringify(trig));
    }
  }

  function installBackGuard() {
    if (backGuardInstalled || !window.history || !window.history.pushState) return;
    backGuardInstalled = true;
    try {
      history.replaceState({ hogarRoot: true }, '');
      history.pushState({ hogarGuard: true }, '');
    } catch (e) {}
  }

  function updateUndoButton(canUndo, label) {
    var btn = U.byId('btnUndo');
    if (!btn) return;
    btn.disabled = !canUndo;
    btn.classList.toggle('undo-ready', Boolean(canUndo));
    btn.title = canUndo ? ('Deshacer: ' + (label || 'último cambio')) : 'Nada para deshacer';
  }

  function getState() {
    return appState;
  }

  function hasAccess(mod) {
    if (!appState || !appState.user) return false;
    if (appState.user.rol === 'admin') return true;
    return Array.isArray(appState.user.modulos) && appState.user.modulos.indexOf(mod) !== -1;
  }

  function updateSyncPill(status, label) {
    var txt = U.byId('headerSyncText');
    var dot = U.byId('syncDot');
    var cleanCls = status === 'pending' ? 'pending' : status === 'syncing' ? 'syncing' : status === 'offline' ? 'offline' : '';
    if (txt) {
      txt.classList.remove('pending', 'syncing', 'offline');
      if (cleanCls) txt.classList.add(cleanCls);
      txt.textContent = label || '● Al día';
    }
    if (dot) {
      dot.classList.remove('pending', 'syncing', 'offline');
      if (cleanCls) dot.classList.add(cleanCls);
    }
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
    consumePendingShortcut();
    installBackGuard();
    initPushIfReady();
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

  function collectMonthActivities(year, month) {
    var firstISO = U.toISO(new Date(year, month, 1));
    var lastISO = U.toISO(new Date(year, month + 1, 0));
    var map = {};
    function push(iso, type, label) {
      if (!iso || iso < firstISO || iso > lastISO) return;
      if (!map[iso]) map[iso] = [];
      map[iso].push({ type: type, label: label });
    }

    if (hasAccess('salud') && window.SaludModule && window.SaludModule.getAllPeopleDosesForRange) {
      window.SaludModule.getAllPeopleDosesForRange(firstISO, lastISO).forEach(function (d) {
        var stIcon = d.status === 'taken' ? '✓ ' : d.status === 'skipped' ? '✕ ' : '';
        push(d.date, 'med', stIcon + d.time + ' hs · ' + d.personName + ': ' + d.medName + ' (' + d.medDose + ')');
      });
    }
    if (hasAccess('salud') && appState && appState.salud) {
      var perfMap = {};
      (appState.salud.perfiles || []).forEach(function (p) { perfMap[p.id] = p.nombre; });
      var existingEvKeys = (appState.agenda && appState.agenda.eventos || []).map(function (ev) {
        return String(ev.fecha_inicio || '').slice(0, 10) + '|' + String(ev.titulo || '').toLowerCase();
      });
      (appState.salud.antecedentes || []).forEach(function (a) {
        if (a.tipo !== 'Cita médica' || !a.fecha) return;
        var f = String(a.fecha).slice(0, 10);
        var titLow = String(a.titulo || '').toLowerCase();
        var duplicated = existingEvKeys.some(function (k) {
          return k.indexOf(f + '|') === 0 && titLow && k.indexOf(titLow) !== -1;
        });
        if (!duplicated) {
          push(f, 'med', (a.hora ? a.hora + ' hs · ' : '') + '🩺 ' + (perfMap[a.perfil_id] ? perfMap[a.perfil_id] + ': ' : '') + a.titulo);
        }
      });
    }
    if (hasAccess('agenda') && appState && appState.agenda) {
      (appState.agenda.tareas || []).forEach(function (t) {
        if (t.fecha_limite) push(String(t.fecha_limite).slice(0, 10), 'task', (t.estado === 'hecha' ? '✓ ' : '') + 'Tarea: ' + t.titulo);
      });
      (appState.agenda.eventos || []).forEach(function (ev) {
        if (ev.fecha_inicio) push(String(ev.fecha_inicio).slice(0, 10), 'event', (ev.hora_inicio ? ev.hora_inicio + ' hs · ' : '') + 'Evento: ' + ev.titulo);
      });
    }
    if (hasAccess('gastos') && appState && appState.gastos) {
      (appState.gastos.gastos || []).forEach(function (g) {
        var tipo = String(g.tipo || 'Gasto');
        var f = String(g.fecha_vencimiento || g.fecha_pago || '').slice(0, 10);
        if (!f) return;
        var pfx = tipo === 'Ingreso' ? '📈 ' : tipo === 'Transferencia' ? '⇄ ' : tipo === 'PagoTarjeta' ? '💳 ' : tipo === 'PrestamoMov' ? '🤝 ' : (g.estado === 'pagado' ? '✓ Pagado: ' : 'Pago: ');
        push(f, 'pay', pfx + g.concepto + ' (' + U.formatCurrency(g.monto, g.moneda) + ')');
      });
    }
    if (hasAccess('mantenimiento') && appState && appState.mantenimiento) {
      var actById = {};
      (appState.mantenimiento.activos || []).forEach(function (a) {
        actById[a.id] = a.nombre;
        if (a.seguro_vence) push(String(a.seguro_vence).slice(0, 10), 'manto', 'Seguro vence · ' + a.nombre);
        if (a.vtv_vence) push(String(a.vtv_vence).slice(0, 10), 'manto', 'VTV vence · ' + a.nombre);
      });
      (appState.mantenimiento.mantenimientos || []).forEach(function (m) {
        if (m.prox_fecha) push(String(m.prox_fecha).slice(0, 10), 'manto', 'Service · ' + (actById[m.activo_id] || '') + ': ' + m.titulo);
      });
    }
    if (hasAccess('listas') && appState && appState.listas && Array.isArray(appState.listas.listas)) {
      appState.listas.listas.forEach(function (l) {
        if (!U.toBool(l.archivada, false) && l.fecha_limite) {
          push(String(l.fecha_limite).slice(0, 10), 'task', (l.icono || '📝') + ' Lista: ' + l.nombre);
        }
      });
    }
    return map;
  }

  function renderHoyCalendar() {
    var panel = U.byId('hoyCalendarPanel');
    var toggleBtn = U.byId('btnHoyDateToggle');
    if (!panel || !toggleBtn) return;

    panel.classList.toggle('hidden', !hoyCalOpen);
    toggleBtn.setAttribute('aria-expanded', hoyCalOpen ? 'true' : 'false');
    if (!hoyCalOpen) return;

    var base = U.fromISO(hoyCalMonthDate);
    var year = base.getFullYear();
    var month = base.getMonth();
    U.byId('hoyCalMonthLabel').textContent = base.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

    var actMap = collectMonthActivities(year, month);
    var todayISO = U.getTodayISO();
    var firstDay = new Date(year, month, 1);
    var lastDay = new Date(year, month + 1, 0);
    var offset = (firstDay.getDay() + 6) % 7;

    var html = '';
    for (var i = 0; i < offset; i++) html += '<div class="month-cell empty"></div>';
    for (var d = 1; d <= lastDay.getDate(); d++) {
      var iso = U.toISO(new Date(year, month, d));
      var items = actMap[iso] || [];
      var typesPresent = {};
      items.forEach(function (it) { typesPresent[it.type] = true; });
      var dots = ['med', 'task', 'event', 'pay', 'manto'].filter(function (t) { return typesPresent[t]; })
        .map(function (t) { return '<span class="dot dot-' + t + '"></span>'; }).join('');
      html +=
        '<div class="month-cell ' + (iso === todayISO ? 'today' : '') + ' ' + (iso === hoyCalSelectedDate ? 'selected' : '') + '" data-hoy-cal-day="' + iso + '">' +
          '<span class="month-day-num">' + d + '</span>' +
          '<div class="hoy-cal-day-dots">' + dots + '</div>' +
        '</div>';
    }
    U.byId('hoyCalGrid').innerHTML = html;

    // Detalle del día seleccionado
    U.byId('hoyCalDayTitle').textContent = U.formatDateLongEs(hoyCalSelectedDate);
    var dayItems = actMap[hoyCalSelectedDate] || [];
    var selDateObj = U.fromISO(hoyCalSelectedDate);
    var selMon = U.getMondayISO(selDateObj);
    var selDayIdx = selDateObj.getDay() === 0 ? 6 : selDateObj.getDay() - 1;
    var mealItems = [];
    if (hasAccess('comidas') && appState && appState.comidas) {
      (appState.comidas.plan || []).forEach(function (pl) {
        var mod = String(pl.modalidad || 'casa').toLowerCase();
        var hasContent = Boolean(pl.menu_nombre || mod === 'delivery' || mod === 'afuera');
        if (pl.semana_inicio === selMon && Number(pl.dia_semana) === selDayIdx && hasContent) {
          var prefix = mod === 'delivery' ? '🛵 Delivery' : (mod === 'afuera' ? '🍽️ Fuera' : '🍽️');
          var label = (mod === 'delivery' || mod === 'afuera')
            ? (pl.menu_nombre ? prefix + ' · ' + pl.menu_nombre : prefix)
            : ('🍽️ ' + pl.momento + ': ' + pl.menu_nombre);
          if (mod === 'delivery' || mod === 'afuera') {
            label = pl.momento + ': ' + label;
          }
          mealItems.push({ type: 'event', label: label });
        }
      });
    }
    var combined = mealItems.concat(dayItems);
    U.byId('hoyCalDayDetails').innerHTML = combined.length
      ? combined.map(function (it) {
          return '<div class="hoy-cal-detail-item"><span class="hoy-cal-detail-dot dot-' + it.type + '"></span><span>' + U.escapeHtml(it.label) + '</span></div>';
        }).join('')
      : '<div class="text-muted">Sin actividades registradas para este día.</div>';
  }

  function renderHoyDashboard() {
    if (!appState || !appState.user) return;
    var name = appState.user.apodo || (appState.user.nombre || '').split(' ')[0] || 'Hola';
    U.byId('hoyGreeting').textContent = 'Hola, ' + name;
    var compactDate = new Date().toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
    U.byId('hoyDateCompact').textContent = compactDate;

    var sSummary = hasAccess('salud') && window.SaludModule ? window.SaludModule.getTodaySummary() : { totalDoses: 0, takenDoses: 0, pendingCount: 0, nextDoses: [] };
    var aSummary = hasAccess('agenda') && window.AgendaModule ? window.AgendaModule.getHoySummary() : { totalPendientes: 0, misTareas: [], proximosEventos: [] };
    var mAlerts = hasAccess('mantenimiento') && window.MantenimientoModule ? window.MantenimientoModule.getUpcomingAlerts() : [];
    var gAlerts = hasAccess('gastos') && window.GastosModule ? window.GastosModule.getUpcomingPayments() : [];
    var lAlerts = hasAccess('listas') && window.ListasModule && window.ListasModule.getUpcomingLists ? window.ListasModule.getUpcomingLists() : [];

    renderHoyCalendar();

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
              '<button type="button" class="btn btn-xs btn-success-soft" data-salud-action="dose-status" data-patient="' + U.escapeHtml(d.patientId) + '" data-med="' + U.escapeHtml(d.medId) + '" data-key="' + U.escapeHtml(d.key) + '" data-status="taken">Tomada</button>' +
              '<button type="button" class="btn btn-xs btn-danger-soft" data-salud-action="dose-status" data-patient="' + U.escapeHtml(d.patientId) + '" data-med="' + U.escapeHtml(d.medId) + '" data-key="' + U.escapeHtml(d.key) + '" data-status="skipped">Omitir</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    // Helpers de agrupación sutil por días
    var todayISO = U.getTodayISO();
    function shiftISO(baseIso, deltaDays) {
      var d = U.fromISO(baseIso);
      d.setDate(d.getDate() + deltaDays);
      return U.toISO(d);
    }
    var tomorrowISO = shiftISO(todayISO, 1);
    var yesterdayISO = shiftISO(todayISO, -1);
    function formatHoyDayLabel(iso) {
      if (!iso) return 'Sin fecha';
      var dObj = U.fromISO(iso);
      var shortDate = dObj.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).replace(/\./g, '');
      if (iso === todayISO) return 'Hoy · ' + shortDate;
      if (iso === tomorrowISO) return 'Mañana · ' + shortDate;
      if (iso === yesterdayISO) return 'Ayer · ' + shortDate;
      return dObj.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
    }
    function renderHoyGroupedList(groups) {
      return groups.filter(function (g) { return g.items && g.items.length > 0; }).map(function (g) {
        return '<div class="hoy-day-divider' + (g.cls ? ' ' + g.cls : '') + '">' + U.escapeHtml(g.label) + '</div>' + g.items.join('');
      }).join('');
    }

    // Mis tareas y eventos (1 semana + todas las tareas no realizadas agrupadas por días)
    var agGroups = [];
    if (hasAccess('agenda')) {
      var weekEndISO = aSummary.weekEnd || shiftISO(todayISO, 7);
      var overdueTasks = [];
      var dayBuckets = {};
      var laterTasks = [];
      var noDateTasks = [];
      var doneTodayTasks = [];

      function pushBucket(key, html) {
        if (!dayBuckets[key]) dayBuckets[key] = [];
        dayBuckets[key].push(html);
      }

      aSummary.misTareas.forEach(function (t) {
        var isDone = t.estado === 'hecha';
        var nextState = isDone ? 'pendiente' : 'hecha';
        var fl = t.fecha_limite ? String(t.fecha_limite).slice(0, 10) : '';
        var overdue = !isDone && fl && fl < todayISO;
        var extraTag = (overdue || fl > weekEndISO) && fl
          ? ' <span class="' + (overdue ? 'status-dot-danger' : 'text-muted') + '">(' + U.formatDateEs(fl) + ')</span>'
          : '';
        var rowHtml =
          '<div class="hoy-agenda-row' + (isDone ? ' done' : '') + '">' +
            '<button type="button" class="hoy-check-btn' + (isDone ? ' checked' : '') + '" data-agenda-action="toggle-tarea" data-id="' + U.escapeHtml(t.id) + '" data-state="' + nextState + '" aria-label="' + (isDone ? 'Marcar pendiente' : 'Marcar realizada') + '">' + (isDone ? '✓' : '') + '</button>' +
            '<div class="hoy-agenda-text" data-agenda-action="toggle-tarea" data-id="' + U.escapeHtml(t.id) + '" data-state="' + nextState + '"><strong>' + U.escapeHtml(t.titulo) + '</strong>' + extraTag + '</div>' +
          '</div>';

        if (isDone) doneTodayTasks.push(rowHtml);
        else if (!fl) noDateTasks.push(rowHtml);
        else if (fl < todayISO) overdueTasks.push(rowHtml);
        else if (fl <= weekEndISO) pushBucket(fl, rowHtml);
        else laterTasks.push(rowHtml);
      });

      aSummary.proximosEventos.forEach(function (ev) {
        var fi = String(ev.fecha_inicio || '').slice(0, 10);
        var bucketKey = fi && fi < todayISO ? todayISO : fi;
        var meta = [ev.hora_inicio ? U.escapeHtml(ev.hora_inicio) + ' hs' : '', ev.lugar ? U.escapeHtml(ev.lugar) : ''].filter(Boolean).join(' · ');
        var rowHtml =
          '<div class="hoy-agenda-row">' +
            '<span class="hoy-row-icon">📅</span>' +
            '<div class="hoy-agenda-text"><strong>' + U.escapeHtml(ev.titulo) + '</strong>' + (meta ? ' <span class="text-muted">(' + meta + ')</span>' : '') + '</div>' +
          '</div>';
        pushBucket(bucketKey, rowHtml);
      });

      if (overdueTasks.length) agGroups.push({ label: 'Vencidas', cls: 'danger', items: overdueTasks });
      Object.keys(dayBuckets).sort().forEach(function (iso) {
        agGroups.push({ label: formatHoyDayLabel(iso), items: dayBuckets[iso] });
      });
      if (laterTasks.length) agGroups.push({ label: 'Próximas (> 7 días)', items: laterTasks });
      if (noDateTasks.length) agGroups.push({ label: 'Sin fecha límite', items: noDateTasks });
      if (doneTodayTasks.length) agGroups.push({ label: 'Realizadas hoy', items: doneTodayTasks });
    }
    U.byId('hoyAgendaBody').innerHTML = renderHoyGroupedList(agGroups) || '<div class="text-muted">Sin tareas ni eventos pendientes.</div>';

    // Vencimientos próximos (pagos + mantenimiento/seguro/VTV + listas con fecha límite agrupados por día)
    var vencOverdue = [];
    var vencByDay = {};
    var vencByKm = [];
    function pushVenc(item, icon) {
      var extraAttrs = item.listId
        ? ' data-hoy-open-lista-id="' + U.escapeHtml(item.listId) + '" data-hoy-open-lista-tipo="' + U.escapeHtml(item.tipoId || '') + '"'
        : '';
      var cls = 'hoy-list-row' + (item.listId ? ' clickable' : '');
      var html = '<div class="' + cls + '"' + extraAttrs + '>' + icon + ' <strong>' + U.escapeHtml(item.title) + '</strong> · <span class="' + (item.level === 'danger' ? 'status-dot-danger' : 'status-dot-warn') + '">' + U.escapeHtml(item.detail) + '</span></div>';
      var d = item.date ? String(item.date).slice(0, 10) : '';
      if (!d) vencByKm.push(html);
      else if (d < todayISO) vencOverdue.push(html);
      else {
        if (!vencByDay[d]) vencByDay[d] = [];
        vencByDay[d].push(html);
      }
    }
    gAlerts.forEach(function (g) { pushVenc(g, '💸'); });
    mAlerts.forEach(function (m) { pushVenc(m, '🚗'); });
    lAlerts.forEach(function (l) { pushVenc(l, U.escapeHtml(l.icon || '📝')); });
    var vencGroups = [];
    if (vencOverdue.length) vencGroups.push({ label: 'Vencidos', cls: 'danger', items: vencOverdue });
    Object.keys(vencByDay).sort().forEach(function (iso) {
      vencGroups.push({ label: formatHoyDayLabel(iso), items: vencByDay[iso] });
    });
    if (vencByKm.length) vencGroups.push({ label: 'Por kilometraje', items: vencByKm });
    U.byId('hoyVencimientosBody').innerHTML = renderHoyGroupedList(vencGroups) || '<div class="text-muted">Sin vencimientos cercanos.</div>';

    // Movimientos recientes (última semana agrupada por día)
    var movBox = U.byId('hoyMovimientosBody');
    if (movBox) {
      if (!hasAccess('gastos') || !window.GastosModule || !window.GastosModule.getRecentMovements) {
        movBox.innerHTML = '<div class="text-muted">Sin acceso al módulo Gastos.</div>';
      } else {
        var movs = window.GastosModule.getRecentMovements(7);
        var movByDay = {};
        movs.forEach(function (g) {
          var tipo = String(g.tipo || 'Gasto');
          var isIngreso = tipo === 'Ingreso';
          var isTransf = tipo === 'Transferencia';
          var isPagoTc = tipo === 'PagoTarjeta';
          var isPrest = tipo === 'PrestamoMov';
          var isPrestIn = isPrest && (g.tercero_sentido === 'entrada' || g.tercero_sentido === 'desembolso_entrada');
          var icon = isIngreso ? '📈 ' : isTransf ? '⇄ ' : isPagoTc ? '💳 ' : isPrest ? '🤝 ' : '💸 ';
          var sign = (isIngreso || isPrestIn) ? '+ ' : isTransf ? '⇄ ' : '− ';
          var amtCls = (isIngreso || isPrestIn) ? 'income' : (isTransf || isPagoTc || isPrest ? '' : 'expense');
          var fecha = String(g.fecha_pago || g.fecha_vencimiento || String(g.actualizado_en || '').slice(0, 10) || '').slice(0, 10);
          var key = fecha || '0000-00-00';
          if (!movByDay[key]) movByDay[key] = [];
          movByDay[key].push(
            '<div class="hoy-mov-row">' +
              '<div class="hoy-mov-left">' +
                '<div class="hoy-mov-title">' + icon + U.escapeHtml(g.concepto) + '</div>' +
                '<div class="text-muted" style="font-size:0.75rem">' +
                  U.escapeHtml(isTransf ? 'Transferencia' : isPagoTc ? 'Pago tarjeta' : isPrest ? 'Préstamo / Tercero' : (g.categoria || 'Hogar')) +
                  (!isIngreso && !isTransf && !isPagoTc && !isPrest && g.estado !== 'pagado' ? ' · <span class="badge badge-warning" style="font-size:0.65rem;padding:0.08rem 0.35rem">Pendiente</span>' : '') +
                '</div>' +
              '</div>' +
              '<div class="mov-amount ' + amtCls + '">' +
                sign + U.formatCurrency(g.monto, g.moneda) +
              '</div>' +
            '</div>'
          );
        });
        var movGroups = Object.keys(movByDay).sort().reverse().map(function (k) {
          return { label: k === '0000-00-00' ? 'Sin fecha' : formatHoyDayLabel(k), items: movByDay[k] };
        });
        movBox.innerHTML = renderHoyGroupedList(movGroups) || '<div class="text-muted">Sin movimientos registrados en la última semana.</div>';
      }
    }

    // Últimas novedades (scroll al superar 4, clickeables para ir al módulo)
    var recent = (appState.notificaciones || []).slice(0, 25);
    U.byId('hoyRecentNotifs').innerHTML = recent.length
      ? recent.map(function (n) {
          return (
            '<div class="notif-item clickable ' + (n.leida ? '' : 'unread') + '" data-notif-modulo="' + U.escapeHtml(n.modulo || 'hoy') + '">' +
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
    checkDueEventAlarms();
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
          UI.showToast('Iniciando sesión...');
          API.loginWithGoogle(resp.credential).then(function (loginRes) {
            if (loginRes && loginRes.bootstrap) {
              appState = loginRes.bootstrap;
              saveCache(appState);
              updateSyncPill('ok', '● Al día');
              showAppShell();
            } else {
              syncFromServer(false);
            }
          }).catch(function (err) {
            API.clearSession();
            setAuthError(err.message || 'No se pudo iniciar sesión.');
          });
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
    if (window.HogarSync && window.HogarSync.clearUndo) window.HogarSync.clearUndo();
    API.logoutSession();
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

    function openSettingsModal() {
      if (window.UsuariosModule) window.UsuariosModule.render();
      UI.openModal('settingsModal');
    }
    U.byId('btnOpenSettings').addEventListener('click', openSettingsModal);
    U.byId('btnOpenSettingsTitle').addEventListener('click', openSettingsModal);
    U.byId('btnUndo').addEventListener('click', function () {
      if (!window.HogarSync || !window.HogarSync.canUndo()) return;
      var res = window.HogarSync.undo();
      if (res && res.ok) UI.showToast('Deshecho: ' + (res.label || 'último cambio'));
    });
    U.byId('btnThemeToggle').addEventListener('click', UI.toggleTheme);
    U.byId('btnSync').addEventListener('click', function () { syncFromServer(true); });
    U.byId('headerSyncText').addEventListener('click', function () { syncFromServer(true); });

    // Guard del botón Atrás del celular
    window.addEventListener('popstate', function () {
      var shell = U.byId('appShell');
      if (allowExitBack || !shell || shell.classList.contains('hidden')) return;
      var confirmModal = U.byId('confirmModal');
      if (confirmModal && confirmModal.classList.contains('open')) {
        UI.closeConfirm();
        try { history.pushState({ hogarGuard: true }, ''); } catch (e) {}
        return;
      }
      var openModals = document.querySelectorAll('.modal-backdrop.open');
      if (openModals.length > 0) {
        UI.closeModal(openModals[openModals.length - 1].id);
        try { history.pushState({ hogarGuard: true }, ''); } catch (e) {}
        return;
      }
      try { history.pushState({ hogarGuard: true }, ''); } catch (e) {}
      UI.openConfirm(
        'Salir de HOGAR',
        '<p>¿Deseas salir de la aplicación?</p>',
        'Salir',
        function () {
          allowExitBack = true;
          history.go(-2);
          setTimeout(function () { allowExitBack = false; }, 1000);
        }
      );
    });

    // Calendario desplegable de la pantalla Hoy
    U.byId('btnHoyDateToggle').addEventListener('click', function () {
      hoyCalOpen = !hoyCalOpen;
      if (hoyCalOpen) hoyCalMonthDate = hoyCalSelectedDate.slice(0, 7) + '-01';
      renderHoyCalendar();
    });
    U.byId('btnHoyCalPrev').addEventListener('click', function () {
      var d = U.fromISO(hoyCalMonthDate); d.setMonth(d.getMonth() - 1);
      hoyCalMonthDate = U.toISO(d).slice(0, 7) + '-01';
      renderHoyCalendar();
    });
    U.byId('btnHoyCalNext').addEventListener('click', function () {
      var d = U.fromISO(hoyCalMonthDate); d.setMonth(d.getMonth() + 1);
      hoyCalMonthDate = U.toISO(d).slice(0, 7) + '-01';
      renderHoyCalendar();
    });
    U.byId('btnHoyCalToday').addEventListener('click', function () {
      hoyCalSelectedDate = U.getTodayISO();
      hoyCalMonthDate = hoyCalSelectedDate.slice(0, 7) + '-01';
      renderHoyCalendar();
    });
    U.byId('hoyCalGrid').addEventListener('click', function (e) {
      var cell = e.target.closest('[data-hoy-cal-day]');
      if (!cell) return;
      hoyCalSelectedDate = cell.dataset.hoyCalDay;
      renderHoyCalendar();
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
    var btnGoGastos = U.byId('btnHoyGoGastos');
    if (btnGoGastos) {
      btnGoGastos.addEventListener('click', function () {
        switchTab('hogar'); switchHogarSubtab('gastos');
      });
    }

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
          navigateToModule(ev.data.tab);
        }
      });
    }

    document.body.addEventListener('click', function (e) {
      var listaLink = e.target.closest('[data-hoy-open-lista-id]');
      if (listaLink) {
        var lid = listaLink.dataset.hoyOpenListaId;
        var tid = listaLink.dataset.hoyOpenListaTipo;
        switchTab('listas');
        if (window.ListasModule && window.ListasModule.openList) {
          window.ListasModule.openList(tid, lid);
        }
        return;
      }
      var notifEl = e.target.closest('.notif-item[data-notif-modulo]');
      if (!notifEl) return;
      var mod = notifEl.dataset.notifModulo || 'hoy';
      UI.closeModal('notifModal');
      navigateToModule(mod);
    });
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
      setState: function (nextState) {
        appState = nextState;
        if (nextState && nextState.notificaciones) {
          processIncomingNotifications(nextState.notificaciones);
        }
      },
      onLocalUpdate: function () {
        if (appState) {
          applyModulePermissions();
          renderAll();
        }
      },
      onStatusChange: function (mode, label) {
        updateSyncPill(mode, label);
      },
      onUndoChange: updateUndoButton,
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

    if (eventAlarmTimer) clearInterval(eventAlarmTimer);
    eventAlarmTimer = setInterval(checkDueEventAlarms, 30000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') checkDueEventAlarms();
    });
    window.addEventListener('focus', function () { checkDueEventAlarms(); });

    var hashMatch = location.hash.match(/tab=([a-z]+)/i);
    if (hashMatch && hashMatch[1]) activeTab = hashMatch[1].toLowerCase();
    readInitialShortcut();

    var session = API.getSession();
    if (session && session.mode === 'demo') {
      syncFromServer(false);
    } else if (session && session.mode === 'session' && session.sessionToken) {
      if (session.expiresAt && Number(session.expiresAt) < Date.now()) {
        API.clearSession();
        showAuthScreen('Tu sesión expiró tras 7 días sin uso. Vuelve a iniciar sesión.');
      } else {
        var cachedSes = loadCache();
        if (cachedSes) {
          appState = cachedSes;
          updateSyncPill('ok', '● Al día');
          showAppShell();
        }
        syncFromServer(false);
      }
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
