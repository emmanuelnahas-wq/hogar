/**
 * HOGAR — Módulo Usuarios, Familia y Ajustes (js/modules/usuarios.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var MODULE_LABELS = {
    salud: 'Salud',
    agenda: 'Agenda y Tareas',
    listas: 'Listas',
    comidas: 'Comidas',
    mantenimiento: 'Mantenimiento',
    gastos: 'Gastos y Pagos'
  };

  var getState = null;
  var onDataChanged = null;
  var onLogout = null;
  var deferredInstallPrompt = null;

  function renderModuleChips(modulosRaw, rol) {
    if (rol === 'admin' || String(modulosRaw || '').trim().toLowerCase() === 'todos') {
      return '<span class="badge badge-teal">Todos los módulos</span>';
    }
    var list = String(modulosRaw || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
    if (!list.length) return '<span class="badge badge-archived">Sin módulos</span>';
    return list.map(function (m) {
      return '<span class="badge badge-pending">' + U.escapeHtml(MODULE_LABELS[m] || m) + '</span>';
    }).join(' ');
  }

  function render() {
    var st = getState ? getState() : null;
    if (!st || !st.user) return;
    var me = st.user;
    var isAdmin = me.rol === 'admin';

    // Tarjeta de perfil / preferencias personales
    var perfiles = (st.salud && st.salud.perfiles) || [];
    var rawAlertas = me.alertas_personas !== undefined && me.alertas_personas !== '' ? String(me.alertas_personas).trim() : 'todas';
    var todasAlertas = rawAlertas === 'todas';
    var alertasList = rawAlertas === 'ninguna' ? [] : rawAlertas.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var myEmail = String(me.email || '').toLowerCase();
    var otrasPersonas = perfiles.filter(function (p) {
      return !p.usuario_email || String(p.usuario_email).toLowerCase() !== myEmail;
    });
    var alertasHtml = otrasPersonas.length
      ? '<div class="mt-1" style="font-size:0.84rem;font-weight:700;margin-bottom:0.35rem">Alertas de medicación de otras personas:</div>' +
        '<div class="checkbox-grid">' +
        otrasPersonas.map(function (p) {
          var checked = todasAlertas || alertasList.indexOf(p.id) !== -1;
          return '<label class="check-row"><input type="checkbox" name="prefAlertaPersona" value="' + U.escapeHtml(p.id) + '"' + (checked ? ' checked' : '') + ' /> ' + U.escapeHtml(p.nombre) + '</label>';
        }).join('') +
        '</div>'
      : '';

    var notifSupported = typeof window !== 'undefined' && 'Notification' in window;
    var notifPerm = notifSupported ? Notification.permission : 'unsupported';
    var permLabel = !notifSupported
      ? '⚠️ Navegador no compatible'
      : notifPerm === 'granted'
      ? '✅ Permitidas en este dispositivo'
      : notifPerm === 'denied'
      ? '❌ Bloqueadas (habilitar en ajustes del navegador)'
      : '⚠️ Sin activar aún';
    var appAlarmOn = window.SaludModule && window.SaludModule.isAlarmsEnabled && window.SaludModule.isAlarmsEnabled();
    var fcmBackendOn = Boolean(st.features && st.features.fcmPush);
    var fcmClientOn = Boolean(window.HogarPush && window.HogarPush.isClientConfigured());
    var fcmRegistered = Boolean(window.HogarPush && window.HogarPush.isRegistered());
    var fcmReady = fcmBackendOn && fcmClientOn && fcmRegistered;
    var fcmStatusLabel = fcmReady
      ? '✅ Push activo (funciona con la app cerrada)'
      : (fcmBackendOn && fcmClientOn)
      ? '⚠️ Firebase listo — falta vincular este celular'
      : '⏳ Pendiente de vincular proyecto Firebase';

    U.byId('myProfileCard').innerHTML =
      '<div style="display:flex;align-items:center;gap:0.75rem;margin-bottom:0.85rem">' +
        '<div class="user-avatar" style="background:' + U.escapeHtml(me.color || '#0284c7') + '">' +
          U.escapeHtml((me.nombre || me.email || 'U').slice(0, 1).toUpperCase()) +
        '</div>' +
        '<div style="min-width:0;flex:1">' +
          '<div style="font-weight:800;font-size:1.05rem">' + U.escapeHtml(me.nombre || me.email) + '</div>' +
          '<div class="text-muted" style="word-break:break-all">' + U.escapeHtml(me.email) + '</div>' +
        '</div>' +
        '<span class="badge ' + (isAdmin ? 'badge-teal' : 'badge-pending') + '">' + (isAdmin ? 'Admin' : 'Miembro') + '</span>' +
      '</div>' +
      '<div class="notif-diag-box">' +
        '<div><strong>Notificaciones del celular:</strong> ' + permLabel + '</div>' +
        '<div><strong>Alertas internas en la app:</strong> ' + (appAlarmOn ? '🔔 Activas' : '🔕 Desactivadas') + '</div>' +
        '<div><strong>Push (app cerrada):</strong> ' + fcmStatusLabel + '</div>' +
      '</div>' +
      '<div class="form-grid">' +
        '<label class="check-row"><input type="checkbox" id="prefNotifEmail"' + (me.notif_email ? ' checked' : '') + ' /> Resumen diario por email (8:00 hs)</label>' +
        '<label class="check-row"><input type="checkbox" id="prefNotifPush"' + (me.notif_push ? ' checked' : '') + ' /> Recibir alertas push</label>' +
        '<label class="check-row full" style="grid-column:1/-1"><input type="checkbox" id="prefNotifEventosOtros"' + (U.toBool(me.notif_eventos_otros, true) ? ' checked' : '') + ' /> Avisarme sobre eventos y tareas de otros integrantes</label>' +
      '</div>' +
      alertasHtml +
      '<div class="flex-wrap-gap mt-1">' +
        '<button type="button" class="btn btn-sm btn-primary" id="btnSaveMyPrefs">Guardar preferencias</button>' +
        (notifPerm === 'granted'
          ? '<button type="button" class="btn btn-sm btn-outline" id="btnTestDeviceNotif">🔔 Probar aviso</button>'
          : '<button type="button" class="btn btn-sm btn-outline" id="btnEnableDeviceNotif">🔔 Activar en este celular</button>') +
        (notifPerm === 'granted' && fcmClientOn && !fcmRegistered
          ? '<button type="button" class="btn btn-sm btn-teal" id="btnRegisterFcmDevice">📲 Vincular Push</button>'
          : '') +
        (fcmReady
          ? '<button type="button" class="btn btn-sm btn-teal" id="btnTestServerPush">📡 Probar Push</button>'
          : '') +
        (deferredInstallPrompt ? '<button type="button" class="btn btn-sm btn-teal" id="btnInstallPwa">📲 Instalar HOGAR</button>' : '') +
      '</div>';

    U.byId('btnSaveMyPrefs').addEventListener('click', function () {
      var checkedPersonas = [];
      var allBoxes = document.querySelectorAll('input[name="prefAlertaPersona"]');
      allBoxes.forEach(function (cb) { if (cb.checked) checkedPersonas.push(cb.value); });
      var alertasVal = allBoxes.length === 0
        ? 'todas'
        : (checkedPersonas.length === allBoxes.length ? 'todas' : (checkedPersonas.length === 0 ? 'ninguna' : checkedPersonas.join(',')));

      SYNC.mutate('config_updatePrefs', {
        notif_email: U.byId('prefNotifEmail').checked,
        notif_push: U.byId('prefNotifPush').checked,
        notif_eventos_otros: U.byId('prefNotifEventosOtros').checked,
        alertas_personas: alertasVal
      }, { immediate: true }).then(function () {
        UI.showToast('Preferencias guardadas');
      }).catch(function (err) { UI.showToast(err.message); });
    });

    var enableBtn = U.byId('btnEnableDeviceNotif');
    if (enableBtn) {
      enableBtn.addEventListener('click', function () {
        if (!notifSupported) {
          UI.showToast('Este navegador no admite notificaciones.');
          return;
        }
        var flow = (window.HogarPush && window.HogarPush.isClientConfigured())
          ? window.HogarPush.enableAndRegister()
          : Notification.requestPermission().then(function (perm) {
              if (perm !== 'granted') {
                var e = new Error(perm === 'denied' ? 'Permiso bloqueado. Habilítalo en los ajustes del navegador/sitio.' : 'No se otorgó el permiso de notificaciones');
                throw e;
              }
              return { ok: true, localOnly: true };
            });

        flow.then(function (res) {
          if (window.SaludModule && window.SaludModule.setAlarmsEnabled && !window.SaludModule.isAlarmsEnabled()) {
            window.SaludModule.setAlarmsEnabled(true);
          }
          UI.playGentleBeep();
          UI.vibrateDevice();
          UI.showLocalNotification('HOGAR', res && res.localOnly ? 'Alertas activadas en este dispositivo.' : '¡Push en segundo plano vinculado!', 'hoy', 'test-enable');
          UI.showToast(res && res.localOnly ? 'Notificaciones habilitadas en este dispositivo' : '¡Push FCM activado en este celular!');
        }).catch(function (err) {
          UI.showToast((err && err.message) || 'No se pudieron activar las notificaciones', 4200);
        }).finally(function () {
          render();
        });
      });
    }

    var regFcmBtn = U.byId('btnRegisterFcmDevice');
    if (regFcmBtn) {
      regFcmBtn.addEventListener('click', function () {
        regFcmBtn.disabled = true;
        UI.showToast('Vinculando dispositivo a Firebase...');
        window.HogarPush.registerToken().then(function () {
          UI.showToast('¡Dispositivo vinculado para Push con app cerrada!');
        }).catch(function (err) {
          UI.showToast((err && err.message) || 'No se pudo vincular Push', 4200);
        }).finally(function () {
          render();
        });
      });
    }

    var testPushBtn = U.byId('btnTestServerPush');
    if (testPushBtn) {
      testPushBtn.addEventListener('click', function () {
        testPushBtn.disabled = true;
        UI.showToast('Enviando push desde el servidor...');
        API.apiCall('push_test', {}).then(function (res) {
          if (res && res.ok) {
            UI.showToast('Push enviado a ' + res.sent + ' dispositivo(s)');
          } else {
            UI.showToast((res && res.error) || 'No se pudo enviar el push', 4500);
          }
        }).catch(function (err) {
          UI.showToast((err && err.message) || 'Error probando Push', 4500);
        }).finally(function () {
          testPushBtn.disabled = false;
        });
      });
    }

    var testBtn = U.byId('btnTestDeviceNotif');
    if (testBtn) {
      testBtn.addEventListener('click', function () {
        UI.playGentleBeep();
        UI.vibrateDevice();
        UI.showLocalNotification('HOGAR · Prueba', 'Las alertas internas y del celular funcionan correctamente.', 'hoy', 'test-' + Date.now()).then(function (ok) {
          UI.showToast(ok ? 'Aviso de prueba enviado' : 'Sonido probado (revisa permisos de notificación)');
        });
      });
    }

    var installBtn = U.byId('btnInstallPwa');
    if (installBtn) {
      installBtn.addEventListener('click', function () {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.finally(function () {
          deferredInstallPrompt = null;
          render();
        });
      });
    }

    // Gestión de familia (admin) o vista informativa (miembro)
    var adminWrap = U.byId('usuariosAdminWrap');
    var rosterWrap = U.byId('usuariosMemberRoster');
    adminWrap.classList.toggle('hidden', !isAdmin);
    if (rosterWrap) rosterWrap.classList.toggle('hidden', isAdmin);

    if (!isAdmin && rosterWrap) {
      var actives = (st.usuarios || []).filter(function (u) { return U.toBool(u.activo, true); });
      U.byId('usuariosRosterGrid').innerHTML = actives.length
        ? actives.map(function (u) {
            return (
              '<div class="card" style="padding:0.75rem">' +
                '<div style="display:flex;align-items:center;gap:0.65rem">' +
                  '<div class="user-avatar" style="background:' + U.escapeHtml(u.color || '#0284c7') + '">' +
                    U.escapeHtml((u.nombre || u.email || 'U').slice(0, 1).toUpperCase()) +
                  '</div>' +
                  '<div style="flex:1;min-width:0">' +
                    '<div style="font-weight:800">' + U.escapeHtml(u.nombre || u.email) + '</div>' +
                    '<div class="text-muted" style="font-size:0.78rem;word-break:break-all">' + U.escapeHtml(u.email) + '</div>' +
                  '</div>' +
                  '<span class="badge ' + (u.rol === 'admin' ? 'badge-teal' : 'badge-pending') + '">' + (u.rol === 'admin' ? 'Admin' : 'Miembro') + '</span>' +
                '</div>' +
              '</div>'
            );
          }).join('')
        : '<div class="text-muted">Sin integrantes cargados.</div>';
    }

    if (isAdmin) {
      var list = st.usuarios || [];
      U.byId('usuariosGrid').innerHTML = list.map(function (u) {
        var activo = U.toBool(u.activo, true);
        return (
          '<div class="card" style="' + (activo ? '' : 'opacity:0.65') + '">' +
            '<div style="display:flex;align-items:center;gap:0.65rem;margin-bottom:0.55rem">' +
              '<div class="user-avatar" style="background:' + U.escapeHtml(u.color || '#0284c7') + '">' +
                U.escapeHtml((u.nombre || u.email || 'U').slice(0, 1).toUpperCase()) +
              '</div>' +
              '<div style="flex:1;min-width:0">' +
                '<div style="font-weight:800">' + U.escapeHtml(u.nombre || u.email) + '</div>' +
                '<div class="text-muted" style="font-size:0.8rem;word-break:break-all">' + U.escapeHtml(u.email) + '</div>' +
              '</div>' +
              '<span class="badge ' + (activo ? 'badge-taken' : 'badge-archived') + '">' + (activo ? 'Activo' : 'Inactivo') + '</span>' +
            '</div>' +
            '<div class="flex-wrap-gap" style="margin-bottom:0.75rem">' +
              '<span class="badge ' + (u.rol === 'admin' ? 'badge-teal' : 'badge-archived') + '">' + (u.rol === 'admin' ? 'Admin' : 'Miembro') + '</span>' +
              renderModuleChips(u.modulos, u.rol) +
            '</div>' +
            '<div class="flex-wrap-gap">' +
              '<button type="button" class="btn btn-sm btn-outline" data-usr-action="edit" data-email="' + U.escapeHtml(u.email) + '">Editar</button>' +
              (u.email.toLowerCase() !== me.email.toLowerCase() && activo
                ? '<button type="button" class="btn btn-sm btn-danger-soft" data-usr-action="delete" data-email="' + U.escapeHtml(u.email) + '">Desactivar</button>'
                : '') +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    // Estado de conexión
    var cfg = U.getRuntimeConfig();
    var modeText = API.isDemoMode()
      ? 'Modo Demo local (sin servidor conectado)'
      : 'Conectado a Google Sheets';
    U.byId('connectionStatusText').innerHTML =
      '<div><strong>Estado:</strong> ' + U.escapeHtml(modeText) + '</div>' +
      (cfg.APPS_SCRIPT_URL ? '<div class="text-muted" style="word-break:break-all;margin-top:0.2rem">API: ' + U.escapeHtml(cfg.APPS_SCRIPT_URL) + '</div>' : '');
  }

  function openUsuarioModal(email) {
    U.byId('usuarioForm').reset();
    var st = getState();
    var existing = email ? (st.usuarios || []).find(function (u) { return u.email.toLowerCase() === email.toLowerCase(); }) : null;

    if (existing) {
      U.byId('usuarioModalTitle').textContent = 'Editar Usuario';
      U.byId('usrEmail').value = existing.email;
      U.byId('usrEmail').readOnly = true;
      U.byId('usrNombre').value = existing.nombre || '';
      U.byId('usrRol').value = existing.rol === 'admin' ? 'admin' : 'miembro';
      U.byId('usrColor').value = existing.color || '#0284c7';
      U.byId('usrActivo').checked = U.toBool(existing.activo, true);
      var rawMods = String(existing.modulos || 'todos').toLowerCase();
      var all = rawMods === 'todos' || existing.rol === 'admin';
      var list = rawMods.split(',').map(function (x) { return x.trim(); });
      document.querySelectorAll('input[name="usrModulo"]').forEach(function (cb) {
        cb.checked = all || list.indexOf(cb.value) !== -1;
      });
    } else {
      U.byId('usuarioModalTitle').textContent = 'Agregar Familiar';
      U.byId('usrEmail').readOnly = false;
      U.byId('usrColor').value = '#0d9488';
      U.byId('usrActivo').checked = true;
      U.byId('usrRol').value = 'miembro';
      document.querySelectorAll('input[name="usrModulo"]').forEach(function (cb) {
        cb.checked = ['salud', 'agenda', 'listas', 'comidas'].indexOf(cb.value) !== -1;
      });
    }
    syncRolModulesVisibility();
    UI.openModal('usuarioModal');
  }

  function syncRolModulesVisibility() {
    var wrap = U.byId('usrModulosWrap');
    if (!wrap) return;
    wrap.style.opacity = U.byId('usrRol').value === 'admin' ? '0.5' : '1';
  }

  function bindEvents() {
    U.byId('btnAddUsuario').addEventListener('click', function () { openUsuarioModal(); });
    U.byId('usrRol').addEventListener('change', syncRolModulesVisibility);

    U.byId('usuarioForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var rol = U.byId('usrRol').value;
      var checked = [];
      document.querySelectorAll('input[name="usrModulo"]:checked').forEach(function (cb) {
        checked.push(cb.value);
      });
      var modulos = rol === 'admin' || checked.length === API.ALL_MODULES.length
        ? 'todos'
        : checked.join(',');

      var payload = {
        email: U.byId('usrEmail').value.trim().toLowerCase(),
        nombre: U.byId('usrNombre').value.trim(),
        rol: rol,
        modulos: modulos || 'salud',
        color: U.byId('usrColor').value,
        activo: U.byId('usrActivo').checked
      };

      SYNC.mutate('usuarios_save', payload, { immediate: true }).then(function () {
        UI.closeModal('usuarioModal');
        UI.showToast('Usuario guardado');
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('btnLogout').addEventListener('click', function () {
      UI.openConfirm('Cerrar sesión', '<p>¿Deseas cerrar sesión en este dispositivo?</p>', 'Salir', function () {
        if (onLogout) onLogout();
      });
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-usr-action]');
      if (!target) return;
      var act = target.dataset.usrAction;
      var em = target.dataset.email;
      if (act === 'edit') {
        openUsuarioModal(em);
      } else if (act === 'delete') {
        UI.openConfirm('Desactivar usuario', '<p>¿Desactivar el acceso de <strong>' + U.escapeHtml(em) + '</strong>?</p>', 'Desactivar', function () {
          SYNC.mutate('usuarios_delete', { email: em }, { immediate: true }).then(function () {
            UI.showToast('Usuario desactivado');
          }).catch(function (err) { UI.showToast(err.message); });
        });
      }
    });

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      render();
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    onLogout = opts.onLogout;
    bindEvents();
  }

  window.UsuariosModule = {
    init: init,
    render: render
  };
})();
