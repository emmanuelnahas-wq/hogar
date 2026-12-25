/**
 * HOGAR — Módulo Agenda: Tareas entre usuarios y Eventos (js/modules/agenda.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var UI = window.HogarUI;
  var CAL = window.HogarCalendar;

  var getState = null;
  var onDataChanged = null;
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
    var pendingTareas = data.tareas.filter(function (t) {
      return t.estado !== 'hecha' && (!t.asignado_a || String(t.asignado_a).toLowerCase() === me);
    }).sort(function (a, b) {
      return String(a.fecha_limite || '9999').localeCompare(String(b.fecha_limite || '9999'));
    });

    var nextEventos = data.eventos.filter(function (ev) {
      return String(ev.fecha_inicio || '') >= today;
    }).sort(function (a, b) {
      return String(a.fecha_inicio + (a.hora_inicio || '')).localeCompare(String(b.fecha_inicio + (b.hora_inicio || '')));
    });

    return {
      totalPendientes: data.tareas.filter(function (t) { return t.estado !== 'hecha'; }).length,
      misTareas: pendingTareas.slice(0, 4),
      proximosEventos: nextEventos.slice(0, 4)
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
            '<button type="button" class="btn btn-sm btn-outline" data-agenda-action="ics-evento" data-id="' + U.escapeHtml(ev.id) + '">.ics</button>' +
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
      var payload = {
        id: U.byId('tarId').value || '',
        titulo: U.byId('tarTitulo').value.trim(),
        asignado_a: U.byId('tarAsignado').value,
        fecha_limite: U.byId('tarFecha').value,
        prioridad: U.byId('tarPrioridad').value,
        descripcion: U.byId('tarDesc').value.trim()
      };
      API.apiCall('tareas_save', payload).then(function () {
        UI.closeModal('tareaModal');
        UI.showToast(payload.id ? 'Tarea actualizada' : 'Tarea creada');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('eventoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var fi = U.byId('evtFechaInicio').value;
      var payload = {
        id: U.byId('evtId').value || '',
        titulo: U.byId('evtTitulo').value.trim(),
        fecha_inicio: fi,
        fecha_fin: fi,
        hora_inicio: U.byId('evtHoraInicio').value,
        hora_fin: U.byId('evtHoraFin').value,
        lugar: U.byId('evtLugar').value.trim(),
        participantes: U.byId('evtParticipantes').value.trim(),
        notas: U.byId('evtNotas').value.trim()
      };
      API.apiCall('eventos_save', payload).then(function () {
        UI.closeModal('eventoModal');
        UI.showToast(payload.id ? 'Evento actualizado' : 'Evento agendado');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-agenda-action]');
      if (!target) return;
      var act = target.dataset.agendaAction;
      var id = target.dataset.id;

      if (act === 'toggle-tarea') {
        API.apiCall('tareas_setEstado', { id: id, estado: target.dataset.state }).then(function () {
          UI.showToast(target.dataset.state === 'hecha' ? '¡Tarea completada!' : 'Tarea reabierta');
          if (onDataChanged) onDataChanged();
        }).catch(function (err) { UI.showToast(err.message); });
      } else if (act === 'edit-tarea') {
        openTareaModal(id);
      } else if (act === 'delete-tarea') {
        UI.openConfirm('Eliminar tarea', '<p>¿Eliminar esta tarea?</p>', 'Eliminar', function () {
          API.apiCall('tareas_delete', { id: id }).then(function () {
            UI.showToast('Tarea eliminada');
            if (onDataChanged) onDataChanged();
          }).catch(function (err) { UI.showToast(err.message); });
        });
      } else if (act === 'gcal-evento') {
        var ev = getAgendaData().eventos.find(function (x) { return x.id === id; });
        if (!ev) return;
        if (API.isDemoMode()) {
          CAL.downloadEventICS(ev);
          UI.showToast('Descargado .ics (en modo real se agrega directo a Calendar)');
          return;
        }
        UI.showToast('Agregando a Google Calendar...');
        CAL.syncEventToGoogleCalendar(ev, getUserEmail()).then(function () {
          UI.showToast('¡Evento agregado a tu Google Calendar!');
        }).catch(function (err) {
          UI.openConfirm('Error con Calendar', '<p>' + U.escapeHtml(err.message) + '</p><div class="text-muted mt-1">¿Descargar archivo .ics?</div>', 'Descargar .ics', function () {
            CAL.downloadEventICS(ev);
          });
        });
      } else if (act === 'ics-evento') {
        var evIcs = getAgendaData().eventos.find(function (x) { return x.id === id; });
        if (evIcs) {
          CAL.downloadEventICS(evIcs);
          UI.showToast('Evento descargado (.ics)');
        }
      } else if (act === 'edit-evento') {
        openEventoModal(id);
      } else if (act === 'delete-evento') {
        UI.openConfirm('Eliminar evento', '<p>¿Eliminar este evento?</p>', 'Eliminar', function () {
          API.apiCall('eventos_delete', { id: id }).then(function () {
            UI.showToast('Evento eliminado');
            if (onDataChanged) onDataChanged();
          }).catch(function (err) { UI.showToast(err.message); });
        });
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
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
