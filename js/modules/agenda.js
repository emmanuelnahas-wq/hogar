/**
 * HOGAR — Módulo Agenda: Tareas entre usuarios y Eventos (js/modules/agenda.js v2.1)
 * Local-First (0 ms) y sin botones .ics.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;
  var CAL = window.HogarCalendar;

  var getState = null;
  var activeSubtab = 'tareas';
  var tareaFilter = 'pendientes';

  function getAgendaData() {
    var st = getState ? getState() : null;
    return (st && st.agenda) || { tareas: [], eventos: [] };
  }

  function getUsuarios() {
    var st = getState ? getState() : null;
    return (st && st.usuarios) || [];
  }

  function getUserEmail() {
    var st = getState ? getState() : null;
    return st && st.user ? String(st.user.email || '').toLowerCase() : '';
  }

  function getUserLabel(email) {
    if (!email) return 'Todos';
    var found = getUsuarios().find(function (u) {
      return String(u.email || '').toLowerCase() === String(email).toLowerCase();
    });
    return found ? (found.apodo || found.nombre || email) : email;
  }

  function switchSubtab(name) {
    activeSubtab = name;
    document.querySelectorAll('[data-agenda-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.agendaTab === name);
    });
    document.querySelectorAll('.agenda-subview').forEach(function (s) {
      s.classList.toggle('active', s.id === 'agenda-sub-' + name);
    });
    render();
  }

  function populateAssigneeSelect() {
    var sel = U.byId('tarAsignado');
    if (!sel) return;
    var users = getUsuarios().filter(function (u) { return U.toBool(u.activo, true); });
    sel.innerHTML = '<option value="">Cualquiera / Todos</option>' + users.map(function (u) {
      return '<option value="' + U.escapeHtml(u.email) + '">' + U.escapeHtml(u.nombre || u.email) + '</option>';
    }).join('');
  }

  function getHoySummary() {
    var data = getAgendaData();
    var me = getUserEmail();
    var today = U.getTodayISO();
    var endObj = U.fromISO(today);
    endObj.setDate(endObj.getDate() + 7);
    var weekEnd = U.toISO(endObj);

    // Todas las tareas no realizadas siempre visibles + las realizadas hoy (para destildar)
    var misTareas = data.tareas.filter(function (t) {
      var assignedToMe = !t.asignado_a || String(t.asignado_a).toLowerCase() === me;
      if (!assignedToMe) return false;
      if (t.estado !== 'hecha') return true;
      var upd = String(t.actualizado_en || '').slice(0, 10);
      return upd === today;
    }).sort(function (a, b) {
      var aDone = a.estado === 'hecha' ? 1 : 0;
      var bDone = b.estado === 'hecha' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return String(a.fecha_limite || '9999').localeCompare(String(b.fecha_limite || '9999'));
    });

    // Eventos dentro de la próxima semana (incluyendo los que siguen vigentes hoy)
    var weekEventos = data.eventos.filter(function (ev) {
      var fi = String(ev.fecha_inicio || '').slice(0, 10);
      var ff = String(ev.fecha_fin || fi).slice(0, 10);
      return fi && fi <= weekEnd && ff >= today;
    }).sort(function (a, b) {
      var da = String(a.fecha_inicio || '').slice(0, 10) + (a.hora_inicio || '');
      var db = String(b.fecha_inicio || '').slice(0, 10) + (b.hora_inicio || '');
      return da.localeCompare(db);
    });

    return {
      totalPendientes: data.tareas.filter(function (t) { return t.estado !== 'hecha'; }).length,
      misTareas: misTareas,
      proximosEventos: weekEventos,
      weekEnd: weekEnd
    };
  }

  function renderTareas() {
    var me = getUserEmail();
    var today = U.getTodayISO();
    var list = getAgendaData().tareas.filter(function (t) {
      if (tareaFilter === 'pendientes') return t.estado !== 'hecha';
      if (tareaFilter === 'mias') return t.estado !== 'hecha' && (!t.asignado_a || String(t.asignado_a).toLowerCase() === me);
      if (tareaFilter === 'hechas') return t.estado === 'hecha';
      return true;
    }).sort(function (a, b) {
      return String(a.fecha_limite || '9999').localeCompare(String(b.fecha_limite || '9999'));
    });

    var grid = U.byId('agendaTareasGrid');
    if (!list.length) {
      grid.innerHTML = '<div class="card empty-state">No hay tareas en esta vista.</div>';
      return;
    }

    grid.innerHTML = list.map(function (t) {
      var overdue = t.estado !== 'hecha' && t.fecha_limite && String(t.fecha_limite) < today;
      var prioBadge = t.prioridad === 'alta'
        ? '<span class="badge badge-skipped">Alta</span>'
        : t.prioridad === 'baja'
        ? '<span class="badge badge-teal">Baja</span>'
        : '<span class="badge badge-pending">Media</span>';
      var nextState = t.estado === 'pendiente' ? 'hecha' : 'pendiente';
      var stateLabel = t.estado === 'hecha' ? 'Reabrir' : '✓ Hecha';

      return (
        '<div class="task-card prio-' + U.escapeHtml(t.prioridad || 'media') + ' state-' + U.escapeHtml(t.estado || 'pendiente') + '">' +
          '<div class="card-header" style="margin-bottom:0.35rem">' +
            '<div><div class="task-title">' + U.escapeHtml(t.titulo) + '</div>' +
            '<div class="text-muted">Para: <strong>' + U.escapeHtml(getUserLabel(t.asignado_a)) + '</strong>' +
              (t.fecha_limite ? ' · <span class="' + (overdue ? 'status-dot-danger' : '') + '">' + (overdue ? 'Vencida ' : 'Límite ') + U.formatDateEs(t.fecha_limite) + '</span>' : '') +
            '</div></div>' +
            prioBadge +
          '</div>' +
          (t.descripcion ? '<p style="font-size:0.86rem;margin-bottom:0.65rem">' + U.escapeHtml(t.descripcion) + '</p>' : '') +
          '<div class="flex-wrap-gap">' +
            '<button type="button" class="btn btn-sm ' + (t.estado === 'hecha' ? 'btn-outline' : 'btn-success-soft') + '" data-agenda-action="toggle-tarea" data-id="' + U.escapeHtml(t.id) + '" data-state="' + nextState + '">' + stateLabel + '</button>' +
            '<button type="button" class="btn btn-sm btn-teal" data-agenda-action="gtask-tarea" data-id="' + U.escapeHtml(t.id) + '">📅 A Calendar</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-agenda-action="edit-tarea" data-id="' + U.escapeHtml(t.id) + '">Editar</button>' +
            '<button type="button" class="btn btn-sm btn-danger-soft" data-agenda-action="delete-tarea" data-id="' + U.escapeHtml(t.id) + '">Eliminar</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderEventos() {
    var today = U.getTodayISO();
    var list = getAgendaData().eventos.slice().sort(function (a, b) {
      return String(a.fecha_inicio + (a.hora_inicio || '')).localeCompare(String(b.fecha_inicio + (b.hora_inicio || '')));
    });

    var grid = U.byId('agendaEventosGrid');
    if (!list.length) {
      grid.innerHTML = '<div class="card empty-state">Sin reuniones ni eventos agendados.</div>';
      return;
    }

    grid.innerHTML = list.map(function (ev) {
      var isPast = String(ev.fecha_inicio || '') < today;
      return (
        '<div class="card" style="' + (isPast ? 'opacity:0.65' : '') + '">' +
          '<div class="card-header" style="margin-bottom:0.35rem">' +
            '<div><div style="font-weight:800;font-size:1.02rem">' + U.escapeHtml(ev.titulo) + '</div>' +
            '<div class="text-muted">📅 ' + U.formatDateEs(ev.fecha_inicio) + (ev.hora_inicio ? ' · ' + U.escapeHtml(ev.hora_inicio) + ' hs' : '') + (ev.lugar ? ' · 📍 ' + U.escapeHtml(ev.lugar) : '') + '</div></div>' +
            (isPast ? '<span class="badge badge-archived">Pasado</span>' : '<span class="badge badge-teal">Próximo</span>') +
          '</div>' +
          (ev.participantes ? '<div style="font-size:0.84rem;margin-bottom:0.35rem"><strong>Participantes:</strong> ' + U.escapeHtml(ev.participantes) + '</div>' : '') +
          (ev.notas ? '<p style="font-size:0.86rem;margin-bottom:0.7rem">' + U.escapeHtml(ev.notas) + '</p>' : '') +
          '<div class="flex-wrap-gap">' +
            '<button type="button" class="btn btn-sm btn-teal" data-agenda-action="gcal-evento" data-id="' + U.escapeHtml(ev.id) + '">📅 Google Calendar</button>' +
            '<button type="button" class="btn btn-sm btn-outline" data-agenda-action="edit-evento" data-id="' + U.escapeHtml(ev.id) + '">Editar</button>' +
            '<button type="button" class="btn btn-sm btn-danger-soft" data-agenda-action="delete-evento" data-id="' + U.escapeHtml(ev.id) + '">Eliminar</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function render() {
    populateAssigneeSelect();
    renderTareas();
    renderEventos();
  }

  function openTareaModal(id) {
    populateAssigneeSelect();
    U.byId('tareaForm').reset();
    if (id) {
      var t = getAgendaData().tareas.find(function (x) { return x.id === id; });
      if (!t) return;
      U.byId('tareaModalTitle').textContent = 'Editar Tarea';
      U.byId('tarId').value = t.id;
      U.byId('tarTitulo').value = t.titulo;
      U.byId('tarAsignado').value = t.asignado_a || '';
      U.byId('tarFecha').value = t.fecha_limite || '';
      U.byId('tarPrioridad').value = t.prioridad || 'media';
      U.byId('tarDesc').value = t.descripcion || '';
    } else {
      U.byId('tareaModalTitle').textContent = 'Nueva Tarea';
      U.byId('tarId').value = '';
      U.byId('tarPrioridad').value = 'media';
    }
    UI.openModal('tareaModal');
  }

  function openEventoModal(id) {
    U.byId('eventoForm').reset();
    if (id) {
      var ev = getAgendaData().eventos.find(function (x) { return x.id === id; });
      if (!ev) return;
      U.byId('eventoModalTitle').textContent = 'Editar Evento';
      U.byId('evtId').value = ev.id;
      U.byId('evtTitulo').value = ev.titulo;
      U.byId('evtFechaInicio').value = ev.fecha_inicio || U.getTodayISO();
      U.byId('evtHoraInicio').value = ev.hora_inicio || '';
      U.byId('evtHoraFin').value = ev.hora_fin || '';
      U.byId('evtLugar').value = ev.lugar || '';
      U.byId('evtParticipantes').value = ev.participantes || '';
      U.byId('evtNotas').value = ev.notas || '';
    } else {
      U.byId('eventoModalTitle').textContent = 'Nuevo Evento';
      U.byId('evtId').value = '';
      U.byId('evtFechaInicio').value = U.getTodayISO();
    }
    UI.openModal('eventoModal');
  }

  function bindEvents() {
    document.querySelectorAll('[data-agenda-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchSubtab(btn.dataset.agendaTab); });
    });

    U.byId('agendaTareaFilter').addEventListener('change', function (e) {
      tareaFilter = e.target.value;
      renderTareas();
    });

    U.byId('btnAgendaAddTarea').addEventListener('click', function () { openTareaModal(); });
    U.byId('btnAgendaAddEvento').addEventListener('click', function () { openEventoModal(); });

    U.byId('tareaForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('tarId').value;
      var isNew = !idVal;
      var payload = {
        id: isNew ? U.uid('tar') : idVal,
        _isNew: isNew,
        titulo: U.byId('tarTitulo').value.trim(),
        asignado_a: U.byId('tarAsignado').value,
        fecha_limite: U.byId('tarFecha').value,
        prioridad: U.byId('tarPrioridad').value,
        descripcion: U.byId('tarDesc').value.trim()
      };
      UI.closeModal('tareaModal');
      SYNC.mutate('tareas_save', payload);
      UI.showToast(isNew ? 'Tarea creada' : 'Tarea actualizada');
    });

    U.byId('eventoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('evtId').value;
      var isNew = !idVal;
      var fi = U.byId('evtFechaInicio').value;
      var payload = {
        id: isNew ? U.uid('evt') : idVal,
        _isNew: isNew,
        titulo: U.byId('evtTitulo').value.trim(),
        fecha_inicio: fi,
        fecha_fin: fi,
        hora_inicio: U.byId('evtHoraInicio').value,
        hora_fin: U.byId('evtHoraFin').value,
        lugar: U.byId('evtLugar').value.trim(),
        participantes: U.byId('evtParticipantes').value.trim(),
        notas: U.byId('evtNotas').value.trim()
      };
      UI.closeModal('eventoModal');
      SYNC.mutate('eventos_save', payload);
      UI.showToast(isNew ? 'Evento agendado' : 'Evento actualizado');
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-agenda-action]');
      if (!target) return;
      var act = target.dataset.agendaAction;
      var id = target.dataset.id;

      if (act === 'toggle-tarea') {
        SYNC.mutate('tareas_setEstado', { id: id, estado: target.dataset.state });
        UI.showToast(target.dataset.state === 'hecha' ? '¡Tarea completada!' : 'Tarea reabierta');
      } else if (act === 'gtask-tarea') {
        var tObj = getAgendaData().tareas.find(function (x) { return x.id === id; });
        if (!tObj) return;
        UI.showToast('Agregando tarea a Google Calendar...');
        CAL.syncTaskToGoogleTasks(tObj, getUserEmail()).then(function () {
          UI.showToast('¡Tarea agregada a Google Tasks / Calendar!', 3200);
        }).catch(function (err) {
          var msg = String((err && err.message) || '');
          if (err && (err.code === 'TASKS_API_DISABLED' || msg.toLowerCase().indexOf('tasks') !== -1 || msg.indexOf('403') !== -1)) {
            UI.openConfirm(
              'Google Tasks no habilitado',
              '<p>Para agregarla como <strong>Tarea</strong> nativa en Google Calendar hay que habilitar <strong>Google Tasks API</strong> en Google Cloud Console.</p><p style="margin-top:0.45rem">¿Quieres agregarla ahora como evento de día completo en tu Google Calendar?</p>',
              'Agregar como evento',
              function () {
                CAL.syncTaskAsCalendarEvent(tObj, getUserEmail()).then(function () {
                  UI.showToast('¡Tarea agregada como evento en Google Calendar!');
                }).catch(function (err2) {
                  UI.showToast((err2 && err2.message) || 'No se pudo agregar a Google Calendar', 4000);
                });
              }
            );
          } else {
            UI.showToast(msg || 'No se pudo agregar a Google Calendar', 4000);
          }
        });
      } else if (act === 'edit-tarea') {
        openTareaModal(id);
      } else if (act === 'delete-tarea') {
        UI.openConfirm('Eliminar tarea', '<p>¿Eliminar esta tarea?</p>', 'Eliminar', function () {
          SYNC.mutate('tareas_delete', { id: id });
          UI.showToast('Tarea eliminada');
        });
      } else if (act === 'gcal-evento') {
        var ev = getAgendaData().eventos.find(function (x) { return x.id === id; });
        if (!ev) return;
        UI.showToast('Agregando a Google Calendar...');
        CAL.syncEventToGoogleCalendar(ev, getUserEmail()).then(function () {
          UI.showToast('¡Evento agregado a tu Google Calendar!');
        }).catch(function (err) {
          UI.showToast(err.message || 'No se pudo agregar a Google Calendar', 3800);
        });
      } else if (act === 'edit-evento') {
        openEventoModal(id);
      } else if (act === 'delete-evento') {
        UI.openConfirm('Eliminar evento', '<p>¿Eliminar este evento?</p>', 'Eliminar', function () {
          SYNC.mutate('eventos_delete', { id: id });
          UI.showToast('Evento eliminado');
        });
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    bindEvents();
  }

  window.AgendaModule = {
    init: init,
    render: render,
    switchSubtab: switchSubtab,
    openTareaModal: openTareaModal,
    openEventoModal: openEventoModal,
    getHoySummary: getHoySummary
  };
})();
