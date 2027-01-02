/**
 * HOGAR — Módulo Salud (js/modules/salud.js)
 * Migra y amplía MediPlan: Pacientes, Toma de hoy + Toma eventual, Calendario (Día/Semana/Mes),
 * Medicación (con Google Calendar + .ics), Antecedentes, Estudios (Drive) y PDF/Backup.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;
  var CAL = window.HogarCalendar;

  var ACTIVE_PATIENT_KEY = 'hogar_active_perfil_v1';
  var ALARM_ENABLED_KEY = 'hogar_alarm_enabled_v1';
  var TRIGGERED_KEY = 'hogar_triggered_alarms_v1';
  var LEAD_TIME_KEY = 'hogar_alarm_lead_v1';

  var getState = null;
  var onDataChanged = null;

  var activeSubtab = 'calendario';
  var activePatientId = U.safeGet(ACTIVE_PATIENT_KEY) || '';
  var calMode = 'day';
  var calSelectedDate = U.getTodayISO();
  var antFilterTipo = 'Todos';
  var historiaMode = 'motivo';
  var expandedMotivos = {};
  var repMotivosPatientId = '';
  var repSelectedMotivos = {};
  var alarmsEnabled = U.safeGet(ALARM_ENABLED_KEY) === '1';
  var triggeredAlarms = {};
  var currentAlarmDose = null;
  var alarmTimer = null;
  var pendingEstudioFile = null;
  var personStripExpanded = false;

  try {
    var tRaw = U.safeGet(TRIGGERED_KEY);
    triggeredAlarms = tRaw ? JSON.parse(tRaw) : {};
  } catch (e) {
    triggeredAlarms = {};
  }

  function getSaludData() {
    var st = getState ? getState() : null;
    return (st && st.salud) || { perfiles: [], antecedentes: [], estudios: [], medicaciones: [], tomas: [] };
  }

  function getCurrentUserEmail() {
    var st = getState ? getState() : null;
    return st && st.user ? st.user.email : '';
  }

  function getActivePatient() {
    var s = getSaludData();
    if (!s.perfiles.length) return null;
    var found = s.perfiles.find(function (p) { return p.id === activePatientId; });
    if (!found) {
      found = s.perfiles[0];
      activePatientId = found.id;
      U.safeSet(ACTIVE_PATIENT_KEY, activePatientId);
    }
    return found;
  }

  function getTomaMap(medId) {
    var map = {};
    getSaludData().tomas.forEach(function (t) {
      if (!t.es_eventual && t.medicacion_id === medId) {
        if (t.clave_dosis) {
          var cleanClave = String(t.clave_dosis).replace(/^'/, '');
          map[cleanClave] = t;
        }
        var f = String(t.fecha || '').slice(0, 10);
        var h = String(t.hora_programada || '').slice(0, 5);
        if (f && h) {
          map[f + 'T' + h] = t;
        }
      }
    });
    return map;
  }

  function generateDoses(med) {
    var doses = [];
    var dParts = String(med.fecha_inicio || U.getTodayISO()).split('-').map(Number);
    var tParts = String(med.hora_inicio || '08:00').split(':').map(Number);
    if (dParts.length !== 3 || tParts.length < 2) return doses;

    var start = new Date(dParts[0], dParts[1] - 1, dParts[2], tParts[0], tParts[1], 0, 0);
    var days = Math.max(1, Number(med.dias) || 1);
    var freqHours = Math.max(1, Number(med.frecuencia_horas) || 8);
    var end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
    var freqMs = freqHours * 60 * 60 * 1000;
    var logs = getTomaMap(med.id);

    var cur = new Date(start.getTime());
    var safety = 0;
    while (cur < end && safety < 2500) {
      var isoDate = U.toISO(cur);
      var isoTime = String(cur.getHours()).padStart(2, '0') + ':' + String(cur.getMinutes()).padStart(2, '0');
      var key = isoDate + 'T' + isoTime;
      var log = logs[key] || null;
      doses.push({
        key: key,
        medId: med.id,
        medName: med.nombre,
        medDose: med.dosis,
        medRoute: med.via || '',
        medNotes: med.notas || '',
        date: isoDate,
        time: isoTime,
        timestamp: cur.getTime(),
        status: log ? log.estado : 'pending',
        actualTime: log ? log.hora_real : null
      });
      cur = new Date(cur.getTime() + freqMs);
      safety++;
    }
    return doses;
  }

  function getAllActiveDoses(patient) {
    if (!patient) return [];
    var all = [];
    getSaludData().medicaciones.forEach(function (m) {
      if (m.perfil_id === patient.id && !m.archivado) {
        all = all.concat(generateDoses(m));
      }
    });
    all.sort(function (a, b) { return a.timestamp - b.timestamp; });
    return all;
  }

  function getEventualTomas(patient, isoDate) {
    if (!patient) return [];
    return getSaludData().tomas.filter(function (t) {
      return t.es_eventual && t.perfil_id === patient.id && (!isoDate || t.fecha === isoDate);
    }).sort(function (a, b) {
      return String(a.hora_real || '').localeCompare(String(b.hora_real || ''));
    });
  }

  function getTodaySummary() {
    var s = getSaludData();
    var today = U.getTodayISO();
    var totalDoses = 0;
    var takenDoses = 0;
    var pendingList = [];

    s.perfiles.forEach(function (p) {
      if (!isPerfilFollowedByUser(p)) return;
      var ds = getAllActiveDoses(p).filter(function (d) { return d.date === today; });
      totalDoses += ds.length;
      ds.forEach(function (d) {
        if (d.status === 'taken') takenDoses++;
        if (d.status === 'pending') {
          pendingList.push(Object.assign({ patientName: p.nombre, patientId: p.id }, d));
        }
      });
    });

    pendingList.sort(function (a, b) { return a.timestamp - b.timestamp; });
    return {
      totalDoses: totalDoses,
      takenDoses: takenDoses,
      pendingCount: pendingList.length,
      nextDoses: pendingList
    };
  }

  /* =========================================
     SUB-TABS Y RENDER PRINCIPAL
     ========================================= */
  function switchSubtab(name) {
    if (name === 'hoy') name = 'calendario';
    activeSubtab = name;
    document.querySelectorAll('[data-salud-tab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.saludTab === name);
    });
    document.querySelectorAll('.salud-subview').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'salud-sub-' + name);
    });
    render();
  }

  function buildDoseItemHTML(d) {
    var badge = d.status === 'taken'
      ? '<span class="badge badge-taken">✓ Tomada' + (d.actualTime ? ' ' + U.escapeHtml(d.actualTime) : '') + '</span>'
      : d.status === 'skipped'
      ? '<span class="badge badge-skipped">✕ Omitida</span>'
      : '<span class="badge badge-pending">● Pendiente</span>';

    var actions = '';
    if (d.status !== 'taken') {
      actions += '<button type="button" class="btn btn-xs btn-success-soft" data-salud-action="dose-status" data-med="' + U.escapeHtml(d.medId) + '" data-key="' + U.escapeHtml(d.key) + '" data-status="taken">Tomada</button>';
    }
    if (d.status !== 'skipped') {
      actions += '<button type="button" class="btn btn-xs btn-danger-soft" data-salud-action="dose-status" data-med="' + U.escapeHtml(d.medId) + '" data-key="' + U.escapeHtml(d.key) + '" data-status="skipped">Omitir</button>';
    }
    if (d.status !== 'pending') {
      actions += '<button type="button" class="btn btn-xs btn-outline" data-salud-action="dose-status" data-med="' + U.escapeHtml(d.medId) + '" data-key="' + U.escapeHtml(d.key) + '" data-status="pending">Pendiente</button>';
    }

    return (
      '<div class="dose-item status-' + U.escapeHtml(d.status) + '">' +
        '<div class="dose-top">' +
          '<div class="dose-time-box">' +
            '<span class="dose-time">' + U.escapeHtml(d.time) + '</span>' +
            '<span class="dose-sub">hs</span>' +
          '</div>' +
          '<div class="dose-details">' +
            '<div class="dose-med-name">' + U.escapeHtml(d.medName) + ' · ' + U.escapeHtml(d.medDose) + '</div>' +
            '<div class="dose-med-meta">' + badge +
              (d.medRoute ? ' · ' + U.escapeHtml(d.medRoute) : '') +
              (d.medNotes ? '<div>' + U.escapeHtml(d.medNotes) + '</div>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="dose-actions">' + actions + '</div>' +
      '</div>'
    );
  }

  function buildEventualHTML(t) {
    return (
      '<div class="dose-item eventual">' +
        '<div class="dose-top">' +
          '<div class="dose-time-box">' +
            '<span class="dose-time" style="color:var(--purple)">' + U.escapeHtml(t.hora_real || '--:--') + '</span>' +
            '<span class="dose-sub">hs</span>' +
          '</div>' +
          '<div class="dose-details">' +
            '<div class="dose-med-name">' + U.escapeHtml(t.medicamento_nombre) + (t.dosis ? ' · ' + U.escapeHtml(t.dosis) : '') + '</div>' +
            '<div class="dose-med-meta"><span class="badge badge-purple">Eventual</span>' +
              (t.notas ? '<div>' + U.escapeHtml(t.notas) + '</div>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="dose-actions">' +
          '<button type="button" class="btn btn-xs btn-danger-soft" data-salud-action="delete-eventual" data-id="' + U.escapeHtml(t.id) + '">Quitar</button>' +
        '</div>' +
      '</div>'
    );
  }

  function formatPesoAltura(p) {
    var parts = [];
    var peso = p && p.peso !== '' && p.peso !== undefined ? Number(String(p.peso).replace(',', '.')) : NaN;
    var altura = p && p.altura !== '' && p.altura !== undefined ? Number(String(p.altura).replace(',', '.')) : NaN;
    if (!isNaN(peso) && peso > 0) parts.push(peso + ' kg');
    if (!isNaN(altura) && altura > 0) parts.push(altura + ' cm');
    if (!isNaN(peso) && peso > 0 && !isNaN(altura) && altura > 0) {
      var m = altura >= 3 ? altura / 100 : altura;
      if (m > 0) {
        var imc = (peso / (m * m)).toFixed(1);
        parts.push('IMC ' + imc);
      }
    }
    return parts.join(' · ');
  }

  function renderPatientHeader(patient) {
    var sel = U.byId('saludPatientSelect');
    var nameEl = U.byId('saludPersonName');
    var ageEl = U.byId('saludPersonAge');
    var algDot = U.byId('saludPersonAllergyDot');
    var chev = U.byId('saludPersonChevron');
    var details = U.byId('saludPersonDetails');
    var editBtn = U.byId('btnSaludEditCurrentPerfil');
    var perfiles = getSaludData().perfiles;

    if (!patient) {
      if (sel) { sel.innerHTML = '<option value="">Sin personas</option>'; sel.disabled = true; }
      if (nameEl) nameEl.textContent = 'Sin persona seleccionada';
      if (ageEl) ageEl.textContent = '';
      if (algDot) algDot.classList.add('hidden');
      if (editBtn) editBtn.classList.add('hidden');
      if (details) {
        details.classList.add('hidden');
        details.innerHTML = '';
      }
      return;
    }

    if (sel) {
      sel.disabled = false;
      sel.innerHTML = perfiles.map(function (p) {
        return '<option value="' + U.escapeHtml(p.id) + '"' + (p.id === patient.id ? ' selected' : '') + '>' + U.escapeHtml(p.nombre) + '</option>';
      }).join('');
    }
    if (editBtn) editBtn.classList.remove('hidden');

    var ageLbl = U.calculateAgeLabel(patient.fecha_nac);
    var shortAge = ageLbl ? ageLbl.replace(' años', 'a').replace(' año', 'a').replace(' meses', 'm').replace(' mes', 'm') : '';
    if (nameEl) nameEl.textContent = patient.nombre;
    if (ageEl) ageEl.textContent = shortAge ? '· ' + shortAge : '';
    var hasAllergies = Boolean(patient.alergias && String(patient.alergias).trim().toLowerCase() !== 'ninguna');
    if (algDot) algDot.classList.toggle('hidden', !hasAllergies);
    if (chev) chev.textContent = personStripExpanded ? '▾' : '▸';

    if (details) {
      details.classList.toggle('hidden', !personStripExpanded);
      var rows = [];
      if (ageLbl) rows.push('<div><strong>Edad:</strong> ' + U.escapeHtml(ageLbl) + '</div>');
      if (patient.dni) rows.push('<div><strong>DNI:</strong> ' + U.escapeHtml(patient.dni) + '</div>');
      if (patient.grupo_sanguineo) rows.push('<div><strong>Grupo sanguíneo:</strong> ' + U.escapeHtml(patient.grupo_sanguineo) + '</div>');
      var biometry = formatPesoAltura(patient);
      if (biometry) rows.push('<div><strong>Medidas:</strong> ' + U.escapeHtml(biometry) + '</div>');
      if (patient.obra_social) rows.push('<div><strong>Obra social:</strong> ' + U.escapeHtml(patient.obra_social) + '</div>');
      rows.push('<div><span class="allergy-badge">Alergias: ' + U.escapeHtml(patient.alergias || 'Ninguna') + '</span></div>');
      if (patient.notas) rows.push('<div><strong>Notas:</strong> ' + U.escapeHtml(patient.notas) + '</div>');
      details.innerHTML = rows.join('');
    }
  }

  function populateMotivosDatalist(patient) {
    var dl = U.byId('saludMotivosDatalist');
    if (!dl || !patient) return;
    var s = getSaludData();
    var map = {};
    function reg(val) {
      var clean = String(val || '').trim();
      if (!clean) return;
      var low = clean.toLowerCase();
      if (!map[low]) map[low] = clean;
    }
    s.antecedentes.forEach(function (a) { if (a.perfil_id === patient.id) reg(a.motivo); });
    s.medicaciones.forEach(function (m) { if (m.perfil_id === patient.id) reg(m.motivo); });
    s.estudios.forEach(function (e) { if (e.perfil_id === patient.id) reg(e.motivo); });
    dl.innerHTML = Object.keys(map).sort().map(function (k) {
      return '<option value="' + U.escapeHtml(map[k]) + '"></option>';
    }).join('');
  }

  function renderCalendar(patient) {
    var labelEl = U.byId('saludCalRangeLabel');
    var contentEl = U.byId('saludCalendarContent');

    if (!patient) {
      labelEl.textContent = U.formatDateLongEs(calSelectedDate);
      contentEl.innerHTML = '<div class="empty-state">Agrega una persona para ver su calendario.</div>';
      return;
    }

    var doses = getAllActiveDoses(patient);
    var evs = getEventualTomas(patient);
    var byDate = {};
    doses.forEach(function (d) {
      if (!byDate[d.date]) byDate[d.date] = [];
      byDate[d.date].push(d);
    });
    var evByDate = {};
    evs.forEach(function (t) {
      if (!evByDate[t.fecha]) evByDate[t.fecha] = [];
      evByDate[t.fecha].push(t);
    });

    var todayISO = U.getTodayISO();
    var selDate = U.fromISO(calSelectedDate);

    if (calMode === 'day') {
      labelEl.textContent = U.formatDateLongEs(calSelectedDate);
      var dayDoses = byDate[calSelectedDate] || [];
      var dayEvs = evByDate[calSelectedDate] || [];
      var html = '';
      if (dayDoses.length) html += '<div class="dose-list">' + dayDoses.map(buildDoseItemHTML).join('') + '</div>';
      if (dayEvs.length) html += '<div class="dose-list mt-1">' + dayEvs.map(buildEventualHTML).join('') + '</div>';
      contentEl.innerHTML = html || '<div class="empty-state">No hay tomas para el ' + U.formatDateEs(calSelectedDate) + '.</div>';
    } else if (calMode === 'week') {
      var start = U.getStartOfWeek(selDate);
      var end = U.getEndOfWeek(selDate);
      labelEl.textContent = U.formatDateEs(U.toISO(start)) + ' - ' + U.formatDateEs(U.toISO(end));
      var wHtml = '<div class="week-grid">';
      for (var i = 0; i < 7; i++) {
        var cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        var iso = U.toISO(cur);
        var list = byDate[iso] || [];
        var eCount = (evByDate[iso] || []).length;
        var dayName = cur.toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit' });
        var chips = list.map(function (d) {
          return '<span class="time-chip ' + U.escapeHtml(d.status) + '">' + U.escapeHtml(d.time) + '</span>';
        }).join('');
        if (eCount) chips += '<span class="time-chip" style="background:var(--purple-soft);color:var(--purple)">+' + eCount + ' ev.</span>';
        if (!chips) chips = '<span class="text-muted" style="font-size:0.75rem">Sin tomas</span>';
        wHtml +=
          '<div class="week-day-card ' + (iso === todayISO ? 'today' : '') + ' ' + (iso === calSelectedDate ? 'selected' : '') + '" data-salud-action="open-day" data-date="' + iso + '">' +
            '<div class="week-day-head"><span style="text-transform:capitalize">' + U.escapeHtml(dayName) + '</span><span class="text-muted" style="font-size:0.75rem">' + (list.length + eCount) + '</span></div>' +
            '<div class="week-chips">' + chips + '</div>' +
          '</div>';
      }
      wHtml += '</div>';
      contentEl.innerHTML = wHtml;
    } else {
      labelEl.textContent = selDate.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
      var year = selDate.getFullYear();
      var month = selDate.getMonth();
      var firstDay = new Date(year, month, 1);
      var lastDay = new Date(year, month + 1, 0);
      var startOffset = (firstDay.getDay() + 6) % 7;
      var mHtml = '<div class="month-weekdays"><div>Lun</div><div>Mar</div><div>Mié</div><div>Jue</div><div>Vie</div><div>Sáb</div><div>Dom</div></div><div class="month-grid">';
      for (var j = 0; j < startOffset; j++) mHtml += '<div class="month-cell empty"></div>';
      for (var day = 1; day <= lastDay.getDate(); day++) {
        var isoM = U.toISO(new Date(year, month, day));
        var listM = byDate[isoM] || [];
        var dots = listM.slice(0, 5).map(function (d) { return '<span class="dot ' + U.escapeHtml(d.status) + '"></span>'; }).join('');
        if ((evByDate[isoM] || []).length) dots += '<span class="dot eventual"></span>';
        mHtml +=
          '<div class="month-cell ' + (isoM === todayISO ? 'today' : '') + ' ' + (isoM === calSelectedDate ? 'selected' : '') + '" data-salud-action="open-day" data-date="' + isoM + '">' +
            '<span class="month-day-num">' + day + '</span>' +
            '<div class="dot-row">' + dots + '</div>' +
          '</div>';
      }
      mHtml += '</div>';
      contentEl.innerHTML = mHtml;
    }
  }

  function renderMeds(patient) {
    if (!patient) {
      U.byId('saludActiveMedsGrid').innerHTML = '<div class="card empty-state">Primero crea una persona.</div>';
      U.byId('saludArchivedMedsGrid').innerHTML = '<div class="card empty-state">El historial está vacío.</div>';
      return;
    }
    var meds = getSaludData().medicaciones.filter(function (m) { return m.perfil_id === patient.id; });
    var active = meds.filter(function (m) { return !m.archivado; });
    var archived = meds.filter(function (m) { return m.archivado; });

    U.byId('saludActiveMedsGrid').innerHTML = active.length
      ? active.map(function (m) {
          var doses = generateDoses(m);
          var taken = doses.filter(function (d) { return d.status === 'taken'; }).length;
          var durTxt = m.es_cronico ? 'Crónico' : (m.dias + 'd');
          var metaTxt = [m.dosis, 'c/' + m.frecuencia_horas + 'h', U.formatDateEs(m.fecha_inicio) + ' ' + m.hora_inicio, durTxt + ' (' + taken + '/' + doses.length + ')'].filter(Boolean).join(' · ');
          return (
            '<div class="med-card-compact">' +
              '<div class="med-row-top">' +
                '<div class="med-main-info">' +
                  '<div class="med-title-line">' +
                    '<span class="med-name">' + U.escapeHtml(m.nombre) + '</span>' +
                    (m.motivo ? '<span class="badge badge-purple">' + U.escapeHtml(m.motivo) + '</span>' : '') +
                    (m.es_cronico ? '<span class="badge badge-teal">Crónico</span>' : '') +
                  '</div>' +
                  '<div class="med-meta-line">' + U.escapeHtml(metaTxt) + '</div>' +
                  (m.notas ? '<div class="med-notes-line">' + U.escapeHtml(m.notas) + '</div>' : '') +
                '</div>' +
                '<div class="med-actions-inline">' +
                  '<button type="button" class="gasto-icon-btn" data-salud-action="gcal-med" data-id="' + U.escapeHtml(m.id) + '" title="Agregar a Google Calendar">📅</button>' +
                  '<button type="button" class="gasto-icon-btn" data-salud-action="edit-med" data-id="' + U.escapeHtml(m.id) + '" title="Editar">✏️</button>' +
                  '<button type="button" class="gasto-icon-btn success" data-salud-action="archive-med" data-id="' + U.escapeHtml(m.id) + '" data-val="1" title="Finalizar">✓</button>' +
                  '<button type="button" class="gasto-icon-btn danger" data-salud-action="delete-med" data-id="' + U.escapeHtml(m.id) + '" title="Eliminar">×</button>' +
                '</div>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="card empty-state">Sin tratamientos activos.</div>';

    U.byId('saludArchivedMedsGrid').innerHTML = archived.length
      ? archived.map(function (m) {
          var metaTxt = [m.dosis, 'c/' + m.frecuencia_horas + 'h', U.formatDateEs(m.fecha_inicio), m.dias + 'd'].filter(Boolean).join(' · ');
          return (
            '<div class="med-card-compact is-archived">' +
              '<div class="med-row-top">' +
                '<div class="med-main-info">' +
                  '<div class="med-title-line">' +
                    '<span class="med-name">' + U.escapeHtml(m.nombre) + '</span>' +
                    '<span class="badge badge-archived">Finalizado</span>' +
                  '</div>' +
                  '<div class="med-meta-line">' + U.escapeHtml(metaTxt) + '</div>' +
                '</div>' +
                '<div class="med-actions-inline">' +
                  '<button type="button" class="gasto-icon-btn" data-salud-action="archive-med" data-id="' + U.escapeHtml(m.id) + '" data-val="0" title="Reactivar">↺</button>' +
                  '<button type="button" class="gasto-icon-btn danger" data-salud-action="delete-med" data-id="' + U.escapeHtml(m.id) + '" title="Eliminar">×</button>' +
                '</div>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="card empty-state">El historial está vacío.</div>';
  }

  function getInternaciones(patient) {
    if (!patient) return [];
    return getSaludData().antecedentes.filter(function (a) {
      return a.perfil_id === patient.id && a.tipo === 'Internación';
    }).sort(function (a, b) {
      return String(b.fecha || '').localeCompare(String(a.fecha || ''));
    });
  }

  function formatInternacionRange(intObj) {
    var ini = intObj.fecha ? U.formatDateEs(intObj.fecha) : 'Sin fecha';
    if (!intObj.fecha_fin) return ini + ' → En curso';
    var fin = U.formatDateEs(intObj.fecha_fin);
    var days = '';
    if (intObj.fecha) {
      var diff = Math.round((U.fromISO(intObj.fecha_fin).getTime() - U.fromISO(intObj.fecha).getTime()) / (24 * 3600 * 1000));
      if (diff >= 0) days = ' (' + Math.max(1, diff) + 'd)';
    }
    return ini + ' → ' + fin + days;
  }

  function populateInternacionSelect(selectId, wrapId, patient, selectedId) {
    var sel = U.byId(selectId);
    var wrap = U.byId(wrapId);
    if (!sel || !wrap) return;
    var ints = getInternaciones(patient);
    if (!ints.length && !selectedId) {
      wrap.classList.add('hidden');
      sel.innerHTML = '<option value="">Ninguna</option>';
      sel.value = '';
      return;
    }
    wrap.classList.remove('hidden');
    sel.innerHTML = '<option value="">Ninguna (ambulatorio)</option>' + ints.map(function (it) {
      return '<option value="' + U.escapeHtml(it.id) + '">' + U.escapeHtml(it.titulo + ' · ' + formatInternacionRange(it)) + '</option>';
    }).join('');
    sel.value = selectedId || '';
  }

  function findInternacionForItem(item, itemDate, itemMotivo, internaciones) {
    if (!internaciones || !internaciones.length) return null;
    if (item.internacion_id) {
      var explicit = internaciones.find(function (x) { return x.id === item.internacion_id; });
      if (explicit) return explicit;
    }
    if (!itemDate) return null;
    var today = U.getTodayISO();
    var mLow = String(itemMotivo || '').trim().toLowerCase();
    for (var i = 0; i < internaciones.length; i++) {
      var intObj = internaciones[i];
      if (!intObj.fecha) continue;
      var start = String(intObj.fecha).slice(0, 10);
      var end = intObj.fecha_fin ? String(intObj.fecha_fin).slice(0, 10) : today;
      // Si no tiene alta registrada, limitar auto-vínculo a últimos 60 días
      if (!intObj.fecha_fin) {
        var ageDays = Math.round((U.fromISO(today).getTime() - U.fromISO(start).getTime()) / (24 * 3600 * 1000));
        if (ageDays > 60) continue;
      }
      if (itemDate < start || itemDate > end) continue;
      var intMot = String(intObj.motivo || '').trim().toLowerCase();
      if (intMot && mLow && intMot !== mLow) continue;
      return intObj;
    }
    return null;
  }

  function buildHistoriaItemHTML(entry, showMotivoBadge) {
    var motivoTag = showMotivoBadge && entry.motivo
      ? '<span class="badge badge-purple">' + U.escapeHtml(entry.motivo) + '</span>'
      : '';
    var intTag = entry.internacionLabel
      ? '<span class="badge badge-teal">🏥 ' + U.escapeHtml(entry.internacionLabel) + '</span>'
      : '';

    if (entry.kind === 'internacion') {
      var medRows = entry.linkedMeds.length
        ? entry.linkedMeds.map(function (m) {
            return (
              '<div class="int-subrow">' +
                '<div class="int-subrow-main">' +
                  '<strong>' + U.escapeHtml(m.titulo) + '</strong>' +
                  '<div class="text-muted" style="font-size:0.72rem">' + U.formatDateEs(m.fecha) + ' · ' + U.escapeHtml(m.periodo) + ' · <strong>' + m.tomadas + '/' + m.totalIndicadas + '</strong></div>' +
                '</div>' +
                '<div class="historia-actions">' +
                  '<button type="button" class="icon-btn list-row-icon" data-salud-action="edit-med" data-id="' + U.escapeHtml(m.id) + '" title="Editar" aria-label="Editar">✏️</button>' +
                  '<button type="button" class="icon-btn list-row-icon danger" data-salud-action="delete-med" data-id="' + U.escapeHtml(m.id) + '" title="Eliminar" aria-label="Eliminar">&times;</button>' +
                '</div>' +
              '</div>'
            );
          }).join('')
        : '<div class="int-empty">Sin medicación vinculada</div>';

      var estRows = entry.linkedEsts.length
        ? entry.linkedEsts.map(function (es) {
            return (
              '<div class="int-subrow">' +
                '<div class="int-subrow-main">' +
                  '<strong>' + U.escapeHtml(es.titulo) + '</strong>' +
                  '<div class="text-muted" style="font-size:0.72rem">' + (es.fecha ? U.formatDateEs(es.fecha) + ' · ' : '') + U.escapeHtml(EST_TIPO_LABELS[es.subtipo] || es.subtipo) + '</div>' +
                '</div>' +
                '<div class="historia-actions">' +
                  (es.archivo_id ? '<button type="button" class="icon-btn list-row-icon" data-salud-action="view-file" data-file-id="' + U.escapeHtml(es.archivo_id) + '" data-file-name="' + U.escapeHtml(es.archivo_nombre || es.titulo) + '" title="Ver archivo" aria-label="Ver archivo">📎</button>' : '') +
                  '<button type="button" class="icon-btn list-row-icon" data-salud-action="edit-est" data-id="' + U.escapeHtml(es.id) + '" title="Editar" aria-label="Editar">✏️</button>' +
                  '<button type="button" class="icon-btn list-row-icon danger" data-salud-action="delete-est" data-id="' + U.escapeHtml(es.id) + '" title="Eliminar" aria-label="Eliminar">&times;</button>' +
                '</div>' +
              '</div>'
            );
          }).join('')
        : '<div class="int-empty">Sin estudios vinculados</div>';

      return (
        '<div class="historia-item internacion-card">' +
          '<div class="historia-item-row">' +
            '<div class="historia-main">' +
              '<div class="historia-title-line">' +
                '<span class="historia-title">🏥 ' + U.escapeHtml(entry.titulo) + '</span>' +
                '<span class="badge badge-teal">Internación</span>' +
                motivoTag +
              '</div>' +
              '<div class="historia-meta">' + U.escapeHtml(entry.rangoLabel) + (entry.profesional ? ' · ' + U.escapeHtml(entry.profesional) : '') + '</div>' +
              (entry.descripcion ? '<div class="text-muted" style="font-size:0.76rem;margin-top:2px">' + U.escapeHtml(entry.descripcion) + '</div>' : '') +
            '</div>' +
            '<div class="historia-actions">' +
              '<button type="button" class="icon-btn list-row-icon" data-salud-action="edit-ant" data-id="' + U.escapeHtml(entry.id) + '" title="Editar" aria-label="Editar">✏️</button>' +
              '<button type="button" class="icon-btn list-row-icon danger" data-salud-action="delete-ant" data-id="' + U.escapeHtml(entry.id) + '" title="Eliminar" aria-label="Eliminar">&times;</button>' +
            '</div>' +
          '</div>' +
          '<div class="int-subblock">' +
            '<div class="int-subhead"><span>💊 Medicación (' + entry.linkedMeds.length + ')</span><button type="button" class="btn-mini-add" data-salud-action="add-med-internacion" data-id="' + U.escapeHtml(entry.id) + '">+ Med</button></div>' +
            '<div class="int-subtable">' + medRows + '</div>' +
          '</div>' +
          '<div class="int-subblock">' +
            '<div class="int-subhead"><span>🧪 Estudios (' + entry.linkedEsts.length + ')</span><button type="button" class="btn-mini-add" data-salud-action="add-est-internacion" data-id="' + U.escapeHtml(entry.id) + '">+ Estudio</button></div>' +
            '<div class="int-subtable">' + estRows + '</div>' +
          '</div>' +
        '</div>'
      );
    }

    if (entry.kind === 'med') {
      var stBadge = entry.archivado
        ? '<span class="badge badge-archived">Finalizado</span>'
        : '<span class="badge badge-pending">Activo</span>';
      return (
        '<div class="historia-item">' +
          '<div class="historia-item-row">' +
            '<div class="historia-main">' +
              '<div class="historia-title-line">' +
                '<span class="historia-title">💊 ' + U.escapeHtml(entry.titulo) + '</span>' +
                stBadge + motivoTag + intTag +
              '</div>' +
              '<div class="historia-meta">' + U.formatDateEs(entry.fecha) + ' · ' + U.escapeHtml(entry.periodo) + ' · <strong>' + entry.tomadas + '/' + entry.totalIndicadas + '</strong> tomadas</div>' +
              (entry.notas ? '<div class="text-muted" style="font-size:0.75rem;margin-top:2px">' + U.escapeHtml(entry.notas) + '</div>' : '') +
            '</div>' +
            '<div class="historia-actions">' +
              '<button type="button" class="icon-btn list-row-icon" data-salud-action="edit-med" data-id="' + U.escapeHtml(entry.id) + '" title="Editar" aria-label="Editar">✏️</button>' +
              '<button type="button" class="icon-btn list-row-icon danger" data-salud-action="delete-med" data-id="' + U.escapeHtml(entry.id) + '" title="Eliminar" aria-label="Eliminar">&times;</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    if (entry.kind === 'est') {
      var subLbl = EST_TIPO_LABELS[entry.subtipo] || entry.subtipo || 'Estudio';
      return (
        '<div class="historia-item">' +
          '<div class="historia-item-row">' +
            '<div class="historia-main">' +
              '<div class="historia-title-line">' +
                '<span class="historia-title">' + U.escapeHtml(entry.titulo) + '</span>' +
                '<span class="badge badge-teal">' + U.escapeHtml(subLbl) + '</span>' +
                motivoTag + intTag +
              '</div>' +
              '<div class="historia-meta">' + (entry.fecha ? U.formatDateEs(entry.fecha) : 'Sin fecha') + (entry.institucion ? ' · ' + U.escapeHtml(entry.institucion) : '') + '</div>' +
              (entry.resumen ? '<div class="text-muted" style="font-size:0.75rem;margin-top:2px">' + U.escapeHtml(entry.resumen) + '</div>' : '') +
            '</div>' +
            '<div class="historia-actions">' +
              (entry.archivo_id ? '<button type="button" class="icon-btn list-row-icon" data-salud-action="view-file" data-file-id="' + U.escapeHtml(entry.archivo_id) + '" data-file-name="' + U.escapeHtml(entry.archivo_nombre || entry.titulo) + '" title="Ver archivo" aria-label="Ver archivo">📎</button>' : '') +
              '<button type="button" class="icon-btn list-row-icon" data-salud-action="edit-est" data-id="' + U.escapeHtml(entry.id) + '" title="Editar" aria-label="Editar">✏️</button>' +
              '<button type="button" class="icon-btn list-row-icon danger" data-salud-action="delete-est" data-id="' + U.escapeHtml(entry.id) + '" title="Eliminar" aria-label="Eliminar">&times;</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    var isCita = entry.tipo === 'Cita médica';
    var badgeCls = isCita ? 'badge-taken' : 'badge-pending';
    return (
      '<div class="historia-item">' +
        '<div class="historia-item-row">' +
          '<div class="historia-main">' +
            '<div class="historia-title-line">' +
              '<span class="historia-title">' + (isCita ? '🩺 ' : '') + U.escapeHtml(entry.titulo) + '</span>' +
              '<span class="badge ' + badgeCls + '">' + U.escapeHtml(entry.tipo || 'Registro') + '</span>' +
              motivoTag +
            '</div>' +
            '<div class="historia-meta">' + (entry.fecha ? U.formatDateEs(entry.fecha) : 'Sin fecha') + (entry.hora ? ' · ' + U.escapeHtml(entry.hora) + ' hs' : '') + (entry.profesional ? ' · ' + U.escapeHtml(entry.profesional) : '') + '</div>' +
            (entry.descripcion ? '<div class="text-muted" style="font-size:0.75rem;margin-top:2px">' + U.escapeHtml(entry.descripcion) + '</div>' : '') +
          '</div>' +
          '<div class="historia-actions">' +
            '<button type="button" class="icon-btn list-row-icon" data-salud-action="edit-ant" data-id="' + U.escapeHtml(entry.id) + '" title="Editar" aria-label="Editar">✏️</button>' +
            '<button type="button" class="icon-btn list-row-icon danger" data-salud-action="delete-ant" data-id="' + U.escapeHtml(entry.id) + '" title="Eliminar" aria-label="Eliminar">&times;</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function renderAntecedentes(patient) {
    var grid = U.byId('saludAntecedentesGrid');
    if (!patient) {
      grid.innerHTML = '<div class="card empty-state">Primero crea una persona.</div>';
      return;
    }

    var s = getSaludData();
    var internaciones = getInternaciones(patient);
    var intEntriesById = {};
    var entries = [];

    // 1) Antecedentes, Citas e Internaciones
    s.antecedentes.forEach(function (a) {
      if (a.perfil_id !== patient.id) return;
      if (a.tipo === 'Internación') {
        var intEn = {
          kind: 'internacion',
          id: a.id,
          tipo: 'Internación',
          titulo: a.titulo,
          fecha: a.fecha || '',
          fecha_fin: a.fecha_fin || '',
          rangoLabel: formatInternacionRange(a),
          profesional: a.profesional || '',
          descripcion: a.descripcion || '',
          motivo: String(a.motivo || '').trim(),
          linkedMeds: [],
          linkedEsts: []
        };
        intEntriesById[a.id] = intEn;
        entries.push(intEn);
      } else {
        entries.push({
          kind: 'ant',
          id: a.id,
          tipo: a.tipo || 'Condición',
          titulo: a.titulo,
          fecha: a.fecha || '',
          hora: a.hora || '',
          profesional: a.profesional || '',
          descripcion: a.descripcion || '',
          motivo: String(a.motivo || '').trim()
        });
      }
    });

    var nestInInternacion = (antFilterTipo === 'Todos' || antFilterTipo === 'Internación');

    // 2) Medicaciones (vinculadas a internación si corresponde, sin duplicar en vista Todos)
    s.medicaciones.forEach(function (m) {
      if (m.perfil_id !== patient.id) return;
      var doses = generateDoses(m);
      var tomadas = doses.filter(function (d) { return d.status === 'taken'; }).length;
      var matchedInt = findInternacionForItem(m, String(m.fecha_inicio || '').slice(0, 10), m.motivo, internaciones);
      var medEntry = {
        kind: 'med',
        id: m.id,
        tipo: 'Medicación',
        titulo: m.nombre + ' · ' + m.dosis,
        fecha: m.fecha_inicio || '',
        periodo: m.es_cronico ? 'Crónico' : (m.dias + ' día(s)'),
        tomadas: tomadas,
        totalIndicadas: doses.length,
        archivado: Boolean(m.archivado),
        notas: m.notas || '',
        motivo: String(m.motivo || '').trim(),
        internacionLabel: matchedInt ? matchedInt.titulo : ''
      };
      if (matchedInt && intEntriesById[matchedInt.id]) {
        intEntriesById[matchedInt.id].linkedMeds.push(medEntry);
        if (!nestInInternacion) entries.push(medEntry);
      } else {
        entries.push(medEntry);
      }
    });

    // 3) Estudios médicos (vinculados a internación si corresponde, sin duplicar)
    s.estudios.forEach(function (e) {
      if (e.perfil_id !== patient.id) return;
      var tipo = e.tipo || 'Otro';
      var matchedInt = findInternacionForItem(e, String(e.fecha || '').slice(0, 10), e.motivo, internaciones);
      if (!matchedInt && EST_TYPES.indexOf(tipo) === -1 && !String(e.motivo || '').trim()) return;
      var estEntry = {
        kind: 'est',
        id: e.id,
        tipo: 'Estudio',
        subtipo: tipo,
        titulo: e.titulo,
        fecha: e.fecha || '',
        institucion: e.institucion || '',
        resumen: e.resultado_resumen || '',
        archivo_id: e.archivo_id || '',
        archivo_nombre: e.archivo_nombre || '',
        motivo: String(e.motivo || '').trim(),
        internacionLabel: matchedInt ? matchedInt.titulo : ''
      };
      if (matchedInt && intEntriesById[matchedInt.id]) {
        intEntriesById[matchedInt.id].linkedEsts.push(estEntry);
        if (!nestInInternacion) entries.push(estEntry);
      } else {
        entries.push(estEntry);
      }
    });

    var filtered = entries.filter(function (en) {
      return antFilterTipo === 'Todos' || en.tipo === antFilterTipo;
    }).sort(function (a, b) {
      return String(b.fecha || '').localeCompare(String(a.fecha || ''));
    });

    if (!filtered.length) {
      grid.innerHTML = '<div class="card empty-state">Sin registros en la historia clínica para este filtro.</div>';
      return;
    }

    if (historiaMode === 'cronologico') {
      grid.innerHTML = filtered.map(function (en) { return buildHistoriaItemHTML(en, true); }).join('');
      return;
    }

    // Agrupar por Motivo (contraídos por defecto)
    var groups = {};
    filtered.forEach(function (en) {
      var raw = String(en.motivo || '').trim();
      var key = raw ? raw.toLowerCase() : '__general__';
      var label = raw || 'General';
      if (!groups[key]) groups[key] = { key: key, label: label, items: [], latestDate: '' };
      groups[key].items.push(en);
      var refDate = en.fecha_fin || en.fecha || '';
      if (refDate && refDate > groups[key].latestDate) groups[key].latestDate = refDate;
    });

    var ordered = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) {
      if (a.key === '__general__') return 1;
      if (b.key === '__general__') return -1;
      return String(b.latestDate || '').localeCompare(String(a.latestDate || ''));
    });

    grid.innerHTML = ordered.map(function (g) {
      var isOpen = Boolean(expandedMotivos[g.key]);
      var cInt = 0, cMed = 0, cEst = 0, cCita = 0, cOtro = 0;
      g.items.forEach(function (x) {
        if (x.kind === 'internacion') {
          cInt++;
          cMed += x.linkedMeds.length;
          cEst += x.linkedEsts.length;
        } else if (x.kind === 'med') cMed++;
        else if (x.kind === 'est') cEst++;
        else if (x.kind === 'ant' && x.tipo === 'Cita médica') cCita++;
        else cOtro++;
      });
      var parts = [];
      if (cInt) parts.push(cInt + ' int.');
      if (cCita) parts.push(cCita + (cCita === 1 ? ' cita' : ' citas'));
      if (cMed) parts.push(cMed + ' med.');
      if (cEst) parts.push(cEst + (cEst === 1 ? ' estudio' : ' estudios'));
      if (cOtro) parts.push(cOtro + (cOtro === 1 ? ' reg.' : ' reg.'));

      return (
        '<div class="motivo-group' + (g.key === '__general__' ? ' is-general' : '') + '">' +
          '<button type="button" class="motivo-group-head" data-salud-action="toggle-motivo" data-motivo-key="' + U.escapeHtml(g.key) + '" aria-expanded="' + (isOpen ? 'true' : 'false') + '">' +
            '<div style="min-width:0;flex:1">' +
              '<div class="motivo-group-title-wrap">' +
                '<span class="person-strip-chevron">' + (isOpen ? '▾' : '▸') + '</span>' +
                '<span class="motivo-group-title">' + U.escapeHtml(g.label) + '</span>' +
              '</div>' +
              '<div class="motivo-counts">' + U.escapeHtml(parts.join(' · ')) + (g.latestDate ? ' · Últ: ' + U.formatDateEs(g.latestDate) : '') + '</div>' +
            '</div>' +
            '<span class="badge badge-pending">' + g.items.length + '</span>' +
          '</button>' +
          '<div class="motivo-group-body' + (isOpen ? '' : ' hidden') + '">' +
            g.items.map(function (it) { return buildHistoriaItemHTML(it, false); }).join('') +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  var estFilterTipo = 'Todos';
  var EST_TYPES = ['Laboratorio', 'Imagen', 'Cardiología', 'Consulta'];
  var DOC_TYPES = ['Credencial', 'DNI', 'Carnet', 'Certificado', 'Otro'];
  var EST_TIPO_LABELS = {
    Laboratorio: '🧪 Laboratorio',
    Imagen: '🩻 Imagen',
    Cardiología: '❤️ Cardiología',
    Consulta: '📋 Informe / Receta',
    Credencial: '🪪 Credencial',
    DNI: '🪪 DNI / ID',
    Carnet: '💉 Carnet Vacunas',
    Certificado: '📜 Certificado',
    Otro: '📄 Otro'
  };

  function renderEstudios(patient) {
    var grid = U.byId('saludEstudiosGrid');
    if (!patient) {
      grid.innerHTML = '<div class="card empty-state">Primero crea una persona.</div>';
      return;
    }
    var list = getSaludData().estudios.filter(function (e) {
      if (e.perfil_id !== patient.id) return false;
      var tipo = e.tipo || 'Otro';
      if (estFilterTipo === 'Todos') return true;
      if (estFilterTipo === 'grupo_estudios') return EST_TYPES.indexOf(tipo) !== -1;
      if (estFilterTipo === 'grupo_docs') return DOC_TYPES.indexOf(tipo) !== -1;
      return tipo === estFilterTipo;
    }).sort(function (a, b) { return String(b.fecha || '').localeCompare(String(a.fecha || '')); });

    grid.innerHTML = list.length
      ? list.map(function (e) {
          var tipo = e.tipo || 'Otro';
          var isDoc = DOC_TYPES.indexOf(tipo) !== -1;
          var badgeCls = isDoc ? 'badge-purple' : 'badge-teal';
          var badgeLbl = EST_TIPO_LABELS[tipo] || tipo;
          return (
            '<div class="card">' +
              '<div class="card-header" style="margin-bottom:0.35rem">' +
                '<div><div style="font-weight:800">' + U.escapeHtml(e.titulo) + '</div>' +
                '<div class="text-muted">' + U.formatDateEs(e.fecha) + (e.institucion ? ' · ' + U.escapeHtml(e.institucion) : '') + '</div></div>' +
                '<div class="flex-wrap-gap" style="justify-content:flex-end">' +
                  '<span class="badge ' + badgeCls + '">' + U.escapeHtml(badgeLbl) + '</span>' +
                  (e.motivo ? '<span class="badge badge-purple">' + U.escapeHtml(e.motivo) + '</span>' : '') +
                '</div>' +
              '</div>' +
              (e.resultado_resumen ? '<p style="font-size:0.88rem;margin-bottom:0.75rem">' + U.escapeHtml(e.resultado_resumen) + '</p>' : '') +
              '<div class="flex-wrap-gap">' +
                (e.archivo_id ? '<button type="button" class="btn btn-sm btn-primary-soft" data-salud-action="view-file" data-file-id="' + U.escapeHtml(e.archivo_id) + '" data-file-name="' + U.escapeHtml(e.archivo_nombre || e.titulo) + '">📎 Ver archivo</button>' : '') +
                '<button type="button" class="btn btn-sm btn-outline" data-salud-action="edit-est" data-id="' + U.escapeHtml(e.id) + '">Editar</button>' +
                '<button type="button" class="btn btn-sm btn-danger-soft" data-salud-action="delete-est" data-id="' + U.escapeHtml(e.id) + '">Eliminar</button>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="card empty-state">Sin estudios ni documentación en esta vista. Sube fotos o PDFs (credenciales, vacunas, recetas, estudios).</div>';
  }

  function renderPacientes() {
    var grid = U.byId('saludPacientesGrid');
    var perfiles = getSaludData().perfiles;
    if (!perfiles.length) {
      grid.innerHTML = '<div class="card empty-state"><strong>No hay personas registradas.</strong><p class="text-muted mt-1">Pulsa "+ Nueva Persona" para crear el primer perfil.</p></div>';
      return;
    }
    var cur = getActivePatient();
    var allMeds = getSaludData().medicaciones;

    grid.innerHTML = perfiles.map(function (p) {
      var isCurrent = cur && p.id === cur.id;
      var activeCount = allMeds.filter(function (m) { return m.perfil_id === p.id && !m.archivado; }).length;
      var ageLbl = U.calculateAgeLabel(p.fecha_nac);
      var biometry = formatPesoAltura(p);
      return (
        '<div class="card" style="' + (isCurrent ? 'border-color:var(--primary);border-width:2px' : '') + '">' +
          '<div class="card-header" style="margin-bottom:0.4rem">' +
            '<div><div style="font-weight:800;font-size:1.05rem">' + U.escapeHtml(p.nombre) + '</div>' +
            '<div class="text-muted">' + U.escapeHtml(ageLbl || 'Edad N/D') + (p.dni ? ' · DNI ' + U.escapeHtml(p.dni) : '') + (p.grupo_sanguineo ? ' · ' + U.escapeHtml(p.grupo_sanguineo) : '') + '</div></div>' +
            '<div class="flex-wrap-gap">' +
              (p.usuario_email ? '<span class="badge badge-teal">Usuario</span>' : '') +
              (isCurrent ? '<span class="badge badge-pending">Activa</span>' : '') +
            '</div>' +
          '</div>' +
          '<div style="font-size:0.85rem;margin-bottom:0.8rem">' +
            (biometry ? '<div><strong>Medidas:</strong> ' + U.escapeHtml(biometry) + '</div>' : '') +
            '<div><strong>Alergias:</strong> ' + U.escapeHtml(p.alergias || 'Ninguna') + '</div>' +
            (p.obra_social ? '<div><strong>Obra social:</strong> ' + U.escapeHtml(p.obra_social) + '</div>' : '') +
            '<div><strong>Tratamientos activos:</strong> ' + activeCount + '</div>' +
          '</div>' +
          '<div class="flex-wrap-gap">' +
            (!isCurrent ? '<button type="button" class="btn btn-sm btn-primary" data-salud-action="select-perfil" data-id="' + U.escapeHtml(p.id) + '">Usar</button>' : '') +
            '<button type="button" class="btn btn-sm btn-outline" data-salud-action="edit-perfil" data-id="' + U.escapeHtml(p.id) + '">Editar</button>' +
            (!p.usuario_email ? '<button type="button" class="btn btn-sm btn-danger-soft" data-salud-action="delete-perfil" data-id="' + U.escapeHtml(p.id) + '">Eliminar</button>' : '') +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function updatePdfHints() {
    var sel = U.fromISO(calSelectedDate);
    U.byId('saludPdfMonthHint').textContent = sel.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
    U.byId('saludPdfWeekHint').textContent = U.formatDateEs(U.toISO(U.getStartOfWeek(sel))) + ' al ' + U.formatDateEs(U.toISO(U.getEndOfWeek(sel)));
    U.byId('saludPdfDayHint').textContent = U.formatDateEs(calSelectedDate);
  }

  function updateAlarmUI() {
    var btn = U.byId('btnAlarmToggle');
    var setBtn = U.byId('btnToggleAlarmFromSettings');
    if (btn) {
      btn.classList.toggle('alarm-active', alarmsEnabled);
      btn.innerHTML = alarmsEnabled
        ? '<span>🔔 Alarmas activas (tocar para desactivar)</span>'
        : '<span>🔕 Alarmas desactivadas (tocar para activar)</span>';
    }
    if (setBtn) setBtn.textContent = alarmsEnabled ? 'Alertas activadas (desactivar)' : 'Activar alertas en la app';
  }

  function render() {
    var patient = getActivePatient();
    renderPatientHeader(patient);
    populateMotivosDatalist(patient);
    renderCalendar(patient);
    renderMeds(patient);
    renderAntecedentes(patient);
    renderEstudios(patient);
    renderPacientes();
    updatePdfHints();
    renderHistoriaReportFilters(patient);
    updateAlarmUI();
    checkDueAlarms();
  }

  /* =========================================
     MODALES DE SALUD
     ========================================= */
  function syncCustomFreq() {
    var sel = U.byId('medFreq');
    var grp = U.byId('medFreqCustomGroup');
    if (sel && grp) grp.style.display = sel.value === 'custom' ? 'flex' : 'none';
  }

  function openMedModal(medId, prefill) {
    var patient = getActivePatient();
    if (!patient) {
      UI.showToast('Primero crea una persona');
      switchSubtab('pacientes');
      openPerfilModal();
      return;
    }
    var form = U.byId('medForm');
    form.reset();
    var selectedIntId = '';
    if (medId) {
      var m = getSaludData().medicaciones.find(function (x) { return x.id === medId; });
      if (!m) return;
      U.byId('medModalTitle').textContent = 'Editar Medicación';
      U.byId('medId').value = m.id;
      U.byId('medName').value = m.nombre;
      U.byId('medDose').value = m.dosis;
      U.byId('medRoute').value = m.via || '';
      var std = ['4', '6', '8', '12', '24'];
      if (std.indexOf(String(m.frecuencia_horas)) !== -1) {
        U.byId('medFreq').value = String(m.frecuencia_horas);
      } else {
        U.byId('medFreq').value = 'custom';
        U.byId('medFreqCustom').value = String(m.frecuencia_horas);
      }
      U.byId('medDays').value = m.dias;
      U.byId('medStartDate').value = m.fecha_inicio;
      U.byId('medStartTime').value = m.hora_inicio;
      U.byId('medCronico').checked = Boolean(m.es_cronico);
      U.byId('medMotivo').value = m.motivo || '';
      U.byId('medNotes').value = m.notas || '';
      selectedIntId = m.internacion_id || '';
    } else {
      U.byId('medModalTitle').textContent = 'Nueva Medicación';
      U.byId('medId').value = '';
      U.byId('medStartDate').value = (prefill && prefill.fecha) || U.getTodayISO();
      U.byId('medStartTime').value = '08:00';
      U.byId('medFreq').value = '8';
      U.byId('medDays').value = '7';
      U.byId('medCronico').checked = false;
      U.byId('medMotivo').value = (prefill && prefill.motivo) || '';
      selectedIntId = (prefill && prefill.internacion_id) || '';
    }
    populateInternacionSelect('medInternacion', 'medInternacionWrap', patient, selectedIntId);
    syncCustomFreq();
    UI.openModal('medModal');
  }

  function openEventualModal() {
    if (!getActivePatient()) {
      UI.showToast('Primero crea una persona');
      return;
    }
    U.byId('eventualForm').reset();
    U.byId('evFecha').value = U.getTodayISO();
    U.byId('evHora').value = U.getNowHHMM();
    UI.openModal('eventualModal');
  }

  function openPerfilModal(perfilId) {
    U.byId('perfilForm').reset();
    if (perfilId) {
      var p = getSaludData().perfiles.find(function (x) { return x.id === perfilId; });
      if (!p) return;
      U.byId('perfilModalTitle').textContent = 'Editar Persona';
      U.byId('perfilId').value = p.id;
      U.byId('perfilNombre').value = p.nombre;
      U.byId('perfilNac').value = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha_nac || '')) ? p.fecha_nac : '';
      U.byId('perfilPeso').value = p.peso !== undefined && p.peso !== '' ? p.peso : '';
      U.byId('perfilAltura').value = p.altura !== undefined && p.altura !== '' ? p.altura : '';
      U.byId('perfilDni').value = p.dni || '';
      U.byId('perfilGrupo').value = p.grupo_sanguineo || '';
      U.byId('perfilObra').value = p.obra_social || '';
      U.byId('perfilAlergias').value = p.alergias || '';
      U.byId('perfilNotas').value = p.notas || '';
    } else {
      U.byId('perfilModalTitle').textContent = 'Nueva Persona';
      U.byId('perfilId').value = '';
    }
    UI.openModal('perfilModal');
  }

  function syncAntCitaFields() {
    var tipo = U.byId('antTipo').value;
    var isCita = tipo === 'Cita médica';
    var isInt = tipo === 'Internación';
    var isNew = !U.byId('antId').value;
    var horaWrap = U.byId('antHoraWrap');
    var evtWrap = U.byId('antCrearEventoWrap');
    var evtChk = U.byId('antCrearEvento');
    var finWrap = U.byId('antFechaFinWrap');
    var fechaLbl = U.byId('antFechaLabel');
    if (horaWrap) horaWrap.classList.toggle('hidden', !isCita);
    if (evtWrap) evtWrap.classList.toggle('hidden', !(isCita && isNew));
    if (finWrap) finWrap.classList.toggle('hidden', !isInt);
    if (fechaLbl) fechaLbl.textContent = isInt ? 'Fecha de ingreso' : 'Fecha';
    if (isCita && isNew && evtChk) {
      var f = U.byId('antFecha').value || U.getTodayISO();
      evtChk.checked = f >= U.getTodayISO();
    }
  }

  function openAntModal(antId) {
    if (!getActivePatient()) {
      UI.showToast('Primero crea una persona');
      return;
    }
    U.byId('antForm').reset();
    if (antId) {
      var a = getSaludData().antecedentes.find(function (x) { return x.id === antId; });
      if (!a) return;
      U.byId('antModalTitle').textContent = 'Editar Registro';
      U.byId('antId').value = a.id;
      U.byId('antTipo').value = a.tipo || 'Condición';
      U.byId('antTitulo').value = a.titulo;
      U.byId('antFecha').value = a.fecha || '';
      U.byId('antFechaFin').value = a.fecha_fin || '';
      U.byId('antHora').value = a.hora || '';
      U.byId('antMotivo').value = a.motivo || '';
      U.byId('antProf').value = a.profesional || '';
      U.byId('antDesc').value = a.descripcion || '';
    } else {
      U.byId('antModalTitle').textContent = 'Nuevo Registro / Cita';
      U.byId('antId').value = '';
      U.byId('antTipo').value = 'Cita médica';
      U.byId('antFecha').value = U.getTodayISO();
      U.byId('antFechaFin').value = '';
      U.byId('antHora').value = '';
      U.byId('antMotivo').value = '';
    }
    syncAntCitaFields();
    UI.openModal('antModal');
  }

  function openEstModal(estId, prefill) {
    var patient = getActivePatient();
    if (!patient) {
      UI.showToast('Primero crea una persona');
      return;
    }
    pendingEstudioFile = null;
    U.byId('estForm').reset();
    U.byId('estArchivoHint').textContent = 'Puedes sacar una foto con la cámara o elegir un PDF (máx 6 MB).';
    U.byId('estQuitarArchivoWrap').classList.add('hidden');
    U.byId('estQuitarArchivo').checked = false;
    var selectedIntId = '';

    if (estId) {
      var e = getSaludData().estudios.find(function (x) { return x.id === estId; });
      if (!e) return;
      U.byId('estModalTitle').textContent = 'Editar Estudio / Doc';
      U.byId('estId').value = e.id;
      U.byId('estTitulo').value = e.titulo;
      U.byId('estTipo').value = e.tipo || 'Laboratorio';
      U.byId('estFecha').value = e.fecha || U.getTodayISO();
      U.byId('estMotivo').value = e.motivo || '';
      U.byId('estInstitucion').value = e.institucion || '';
      U.byId('estResumen').value = e.resultado_resumen || '';
      U.byId('estExistingArchivoId').value = e.archivo_id || '';
      U.byId('estExistingArchivoNombre').value = e.archivo_nombre || '';
      U.byId('estExistingArchivoMime').value = e.archivo_mime || '';
      selectedIntId = e.internacion_id || '';
      if (e.archivo_id) {
        U.byId('estArchivoHint').textContent = 'Adjunto actual: ' + (e.archivo_nombre || 'archivo');
        U.byId('estQuitarArchivoWrap').classList.remove('hidden');
      }
    } else {
      U.byId('estModalTitle').textContent = 'Nuevo Estudio / Documentación';
      U.byId('estId').value = '';
      U.byId('estFecha').value = (prefill && prefill.fecha) || U.getTodayISO();
      U.byId('estMotivo').value = (prefill && prefill.motivo) || '';
      U.byId('estInstitucion').value = (prefill && prefill.institucion) || '';
      U.byId('estExistingArchivoId').value = '';
      U.byId('estExistingArchivoNombre').value = '';
      U.byId('estExistingArchivoMime').value = '';
      selectedIntId = (prefill && prefill.internacion_id) || '';
    }
    populateInternacionSelect('estInternacion', 'estInternacionWrap', patient, selectedIntId);
    UI.openModal('estModal');
  }

  /* =========================================
     GOOGLE CALENDAR
     ========================================= */
  function getLeadMinutes() {
    var saved = U.safeGet(LEAD_TIME_KEY);
    var el = U.byId('saludLeadTime');
    if (el && el.value !== undefined && el.value !== '') return Number(el.value) || 0;
    return saved !== null && saved !== undefined ? (Number(saved) || 0) : 0;
  }

  function handleSyncMedGCal(medId) {
    var patient = getActivePatient();
    var med = getSaludData().medicaciones.find(function (m) { return m.id === medId; });
    if (!patient || !med) return;
    UI.showToast('Conectando con Google Calendar...');
    CAL.syncMedToGoogleCalendar(med, patient, getLeadMinutes(), getCurrentUserEmail())
      .then(function (res) {
        UI.showToast('¡Listo! Se crearon ' + res.created + ' evento(s) con alarma en tu Google Calendar', 3600);
      })
      .catch(function (err) {
        UI.showToast(err.message || 'No se pudo agregar a Google Calendar', 4200);
      });
  }

  function handleSyncAllPatientGCal() {
    var patient = getActivePatient();
    if (!patient) { UI.showToast('No hay persona activa'); return; }
    var activeMeds = getSaludData().medicaciones.filter(function (m) { return m.perfil_id === patient.id && !m.archivado; });
    if (!activeMeds.length) { UI.showToast('No hay tratamientos activos'); return; }
    UI.showToast('Agregando tratamientos a Google Calendar...');
    CAL.syncMedsListToGoogleCalendar(activeMeds, patient, getLeadMinutes(), getCurrentUserEmail())
      .then(function (res) {
        UI.showToast('¡Listo! Se agregaron ' + res.created + ' alarma(s) a tu Google Calendar', 3600);
      })
      .catch(function (err) {
        UI.showToast(err.message || 'No se pudo agregar a Google Calendar', 4200);
      });
  }

  /* =========================================
     ALARMAS EN VIVO EN LA APP
     ========================================= */
  function setAlarmsEnabled(enabled) {
    alarmsEnabled = Boolean(enabled);
    U.safeSet(ALARM_ENABLED_KEY, alarmsEnabled ? '1' : '0');
    if (alarmsEnabled) {
      if ('Notification' in window && Notification.permission === 'default') {
        try { Notification.requestPermission(); } catch (e) {}
      }
      checkDueAlarms();
    }
    updateAlarmUI();
  }

  function isAlarmsEnabled() {
    return alarmsEnabled;
  }

  function toggleAlarms() {
    setAlarmsEnabled(!alarmsEnabled);
    if (alarmsEnabled) {
      UI.playGentleBeep();
      UI.showToast('Alertas activadas en HOGAR');
    } else {
      UI.showToast('Alertas desactivadas');
    }
  }

  function isPerfilFollowedByUser(perfil) {
    var st = getState ? getState() : null;
    var user = st && st.user;
    if (!user) return true;
    var myEmail = String(user.email || '').toLowerCase();
    if (perfil.usuario_email && String(perfil.usuario_email).toLowerCase() === myEmail) return true;
    var raw = user.alertas_personas !== undefined && user.alertas_personas !== ''
      ? String(user.alertas_personas).trim()
      : 'todas';
    if (raw === 'todas') return true;
    if (raw === 'ninguna') return false;
    return raw.split(',').map(function (x) { return x.trim(); }).indexOf(perfil.id) !== -1;
  }

  function checkDueAlarms() {
    if (!alarmsEnabled) return;
    var s = getSaludData();
    var today = U.getTodayISO();
    var nowMs = Date.now();
    var leadMs = getLeadMinutes() * 60000;
    var maxCatchupMs = 60 * 60000;

    // Podar alertas disparadas de días anteriores
    var pruned = false;
    Object.keys(triggeredAlarms).forEach(function (k) {
      if (k.indexOf(today) === -1) { delete triggeredAlarms[k]; pruned = true; }
    });
    if (pruned) U.safeSet(TRIGGERED_KEY, JSON.stringify(triggeredAlarms));

    for (var i = 0; i < s.perfiles.length; i++) {
      var p = s.perfiles[i];
      if (!isPerfilFollowedByUser(p)) continue;
      var due = getAllActiveDoses(p).find(function (d) {
        if (d.status !== 'pending' || d.date !== today) return false;
        var triggerAt = d.timestamp - leadMs;
        var maxAt = d.timestamp + maxCatchupMs;
        if (nowMs < triggerAt || nowMs > maxAt) return false;
        return !triggeredAlarms[p.id + '_' + d.medId + '_' + d.key];
      });
      if (due) {
        var key = p.id + '_' + due.medId + '_' + due.key;
        triggeredAlarms[key] = true;
        U.safeSet(TRIGGERED_KEY, JSON.stringify(triggeredAlarms));
        currentAlarmDose = Object.assign({ patientId: p.id, patientName: p.nombre }, due);
        var bannerTitle = U.byId('alarmBannerTitle');
        var bannerBody = U.byId('alarmBannerBody');
        var banner = U.byId('alarmBanner');
        if (bannerTitle) bannerTitle.textContent = due.time + ' hs · ' + p.nombre;
        if (bannerBody) bannerBody.innerHTML = '<strong>' + U.escapeHtml(due.medName) + '</strong> (' + U.escapeHtml(due.medDose) + ')' + (due.medNotes ? '<br>' + U.escapeHtml(due.medNotes) : '');
        if (banner) banner.classList.add('open');
        UI.playGentleBeep();
        UI.vibrateDevice();
        UI.showLocalNotification('HOGAR · ' + due.medName, p.nombre + ' · ' + due.medDose + ' (' + due.time + ' hs)', 'salud', 'med-' + key);
        break;
      }
    }
  }

  /* =========================================
     INFORME DE HISTORIA CLÍNICA (PDF / A4)
     ========================================= */
  function collectPatientMotivosInfo(patient) {
    if (!patient) return [];
    var s = getSaludData();
    var map = {};
    var hasGeneral = false;
    function reg(raw) {
      var clean = String(raw || '').trim();
      if (!clean) { hasGeneral = true; return; }
      var key = clean.toLowerCase();
      if (!map[key]) map[key] = { key: key, label: clean };
    }
    s.antecedentes.forEach(function (a) { if (a.perfil_id === patient.id) reg(a.motivo); });
    s.medicaciones.forEach(function (m) { if (m.perfil_id === patient.id) reg(m.motivo); });
    s.estudios.forEach(function (e) {
      if (e.perfil_id !== patient.id) return;
      if (EST_TYPES.indexOf(e.tipo || 'Otro') === -1 && !String(e.motivo || '').trim()) return;
      reg(e.motivo);
    });
    var list = Object.keys(map).sort().map(function (k) { return map[k]; });
    if (hasGeneral) list.push({ key: '__general__', label: 'General (sin motivo)' });
    return list;
  }

  function renderHistoriaReportFilters(patient) {
    var box = U.byId('saludRepMotivosBox');
    if (!box) return;
    if (!patient) {
      box.innerHTML = '<div class="text-muted">Selecciona una persona para elegir motivos.</div>';
      return;
    }
    var list = collectPatientMotivosInfo(patient);
    if (repMotivosPatientId !== patient.id) {
      repMotivosPatientId = patient.id;
      repSelectedMotivos = {};
      list.forEach(function (m) { repSelectedMotivos[m.key] = true; });
    } else {
      list.forEach(function (m) {
        if (!Object.prototype.hasOwnProperty.call(repSelectedMotivos, m.key)) {
          repSelectedMotivos[m.key] = true;
        }
      });
    }
    if (!list.length) {
      box.innerHTML = '<div class="text-muted">Sin registros clínicos todavía.</div>';
      return;
    }
    box.innerHTML = list.map(function (m) {
      var chk = repSelectedMotivos[m.key] !== false ? ' checked' : '';
      return '<label class="check-row"><input type="checkbox" name="saludRepMotivo" value="' + U.escapeHtml(m.key) + '"' + chk + ' /> ' + U.escapeHtml(m.label) + '</label>';
    }).join('');
  }

  function rangeOverlaps(startISO, endISO, fromISO, toISO) {
    if (!fromISO && !toISO) return true;
    var s = startISO ? String(startISO).slice(0, 10) : '';
    var e = endISO ? String(endISO).slice(0, 10) : s;
    if (!s && !e) return true;
    if (fromISO && e && e < fromISO) return false;
    if (toISO && s && s > toISO) return false;
    return true;
  }

  function buildHistoriaReportHTML() {
    var patient = getActivePatient();
    if (!patient) {
      return '<div class="pr-header"><div><div class="pr-brand">HOGAR · Historia Clínica</div><div class="pr-sub">Sin persona activa</div></div></div>';
    }
    var fromISO = (U.byId('saludRepFrom') && U.byId('saludRepFrom').value) || '';
    var toISO = (U.byId('saludRepTo') && U.byId('saludRepTo').value) || '';
    var groupByMotivo = !U.byId('saludRepGroupByMotivo') || U.byId('saludRepGroupByMotivo').checked;
    var selectedKeys = {};
    var checkedBoxes = document.querySelectorAll('input[name="saludRepMotivo"]:checked');
    checkedBoxes.forEach(function (cb) { selectedKeys[cb.value] = true; });
    var hasAnyCheckbox = document.querySelectorAll('input[name="saludRepMotivo"]').length > 0;

    var s = getSaludData();
    var today = U.getTodayISO();
    var internaciones = getInternaciones(patient);
    var intEntriesById = {};
    var entries = [];

    s.antecedentes.forEach(function (a) {
      if (a.perfil_id !== patient.id) return;
      if (a.tipo === 'Internación') {
        var intEnd = a.fecha_fin || today;
        if (!rangeOverlaps(a.fecha, intEnd, fromISO, toISO)) return;
        var intEn = {
          kind: 'internacion',
          id: a.id,
          tipo: 'Internación',
          titulo: a.titulo,
          fecha: a.fecha || '',
          fecha_fin: a.fecha_fin || '',
          rangoLabel: formatInternacionRange(a),
          profesional: a.profesional || '',
          descripcion: a.descripcion || '',
          motivo: String(a.motivo || '').trim(),
          linkedMeds: [],
          linkedEsts: []
        };
        intEntriesById[a.id] = intEn;
        entries.push(intEn);
      } else {
        if (!rangeOverlaps(a.fecha, a.fecha, fromISO, toISO)) return;
        entries.push({
          kind: 'ant',
          id: a.id,
          tipo: a.tipo || 'Registro',
          titulo: a.titulo,
          fecha: a.fecha || '',
          hora: a.hora || '',
          profesional: a.profesional || '',
          descripcion: a.descripcion || '',
          motivo: String(a.motivo || '').trim()
        });
      }
    });

    s.medicaciones.forEach(function (m) {
      if (m.perfil_id !== patient.id) return;
      var doses = generateDoses(m);
      var tomadas = doses.filter(function (d) { return d.status === 'taken'; }).length;
      var medStart = String(m.fecha_inicio || '').slice(0, 10);
      var medEnd = m.es_cronico ? '9999-12-31' : (medStart ? U.toISO(new Date(U.fromISO(medStart).getTime() + (Math.max(1, Number(m.dias) || 1) * 24 * 3600 * 1000))) : '');
      var matchedInt = findInternacionForItem(m, medStart, m.motivo, internaciones);
      var medEn = {
        kind: 'med',
        id: m.id,
        tipo: 'Medicación',
        titulo: m.nombre + ' · ' + m.dosis,
        fecha: medStart,
        periodo: m.es_cronico ? 'Crónico' : (m.dias + ' día(s)'),
        tomadas: tomadas,
        totalIndicadas: doses.length,
        archivado: Boolean(m.archivado),
        notas: m.notas || '',
        motivo: String(m.motivo || '').trim()
      };
      if (matchedInt && intEntriesById[matchedInt.id]) {
        intEntriesById[matchedInt.id].linkedMeds.push(medEn);
      } else if (rangeOverlaps(medStart, medEnd, fromISO, toISO)) {
        entries.push(medEn);
      }
    });

    s.estudios.forEach(function (e) {
      if (e.perfil_id !== patient.id) return;
      var tipo = e.tipo || 'Otro';
      var estDate = String(e.fecha || '').slice(0, 10);
      var matchedInt = findInternacionForItem(e, estDate, e.motivo, internaciones);
      if (!matchedInt && EST_TYPES.indexOf(tipo) === -1 && !String(e.motivo || '').trim()) return;
      var estEn = {
        kind: 'est',
        id: e.id,
        tipo: 'Estudio',
        subtipo: tipo,
        titulo: e.titulo,
        fecha: estDate,
        institucion: e.institucion || '',
        resumen: e.resultado_resumen || '',
        motivo: String(e.motivo || '').trim()
      };
      if (matchedInt && intEntriesById[matchedInt.id]) {
        intEntriesById[matchedInt.id].linkedEsts.push(estEn);
      } else if (rangeOverlaps(estDate, estDate, fromISO, toISO)) {
        entries.push(estEn);
      }
    });

    // Filtrar por motivos seleccionados
    var filtered = entries.filter(function (en) {
      if (!hasAnyCheckbox) return true;
      var mk = String(en.motivo || '').trim() ? String(en.motivo).trim().toLowerCase() : '__general__';
      return Boolean(selectedKeys[mk]);
    }).sort(function (a, b) {
      return String(b.fecha || '').localeCompare(String(a.fecha || ''));
    });

    var rangeTxt = 'Período completo';
    if (fromISO && toISO) rangeTxt = 'Del ' + U.formatDateEs(fromISO) + ' al ' + U.formatDateEs(toISO);
    else if (fromISO) rangeTxt = 'Desde ' + U.formatDateEs(fromISO);
    else if (toISO) rangeTxt = 'Hasta ' + U.formatDateEs(toISO);

    function entryToRow(en, includeMotivoCol) {
      var fechaCol = en.kind === 'internacion'
        ? U.escapeHtml(en.rangoLabel)
        : (en.fecha ? U.formatDateEs(en.fecha) + (en.hora ? ' ' + U.escapeHtml(en.hora) : '') : '-');
      var motCol = includeMotivoCol ? '<td>' + U.escapeHtml(en.motivo || 'General') + '</td>' : '';
      if (en.kind === 'internacion') {
        var extra = [];
        if (en.profesional) extra.push('Institución: ' + en.profesional);
        if (en.descripcion) extra.push(en.descripcion);
        if (en.linkedMeds.length) {
          extra.push('Medicación: ' + en.linkedMeds.map(function (m) {
            return m.titulo + ' (' + m.periodo + ', ' + m.tomadas + '/' + m.totalIndicadas + ' tom.)';
          }).join('; '));
        }
        if (en.linkedEsts.length) {
          extra.push('Estudios: ' + en.linkedEsts.map(function (es) {
            return es.titulo + (es.fecha ? ' (' + U.formatDateEs(es.fecha) + ')' : '');
          }).join('; '));
        }
        return '<tr><td>' + fechaCol + '</td><td>Internación</td>' + motCol + '<td><strong>' + U.escapeHtml(en.titulo) + '</strong></td><td>' + U.escapeHtml(extra.join(' · ') || '-') + '</td></tr>';
      }
      if (en.kind === 'med') {
        var obsM = en.periodo + ' · ' + en.tomadas + '/' + en.totalIndicadas + ' tomadas' + (en.archivado ? ' · Finalizado' : ' · Activo') + (en.notas ? ' · ' + en.notas : '');
        return '<tr><td>' + fechaCol + '</td><td>Medicación</td>' + motCol + '<td><strong>' + U.escapeHtml(en.titulo) + '</strong></td><td>' + U.escapeHtml(obsM) + '</td></tr>';
      }
      if (en.kind === 'est') {
        var obsE = [en.institucion, en.resumen].filter(Boolean).join(' · ') || '-';
        return '<tr><td>' + fechaCol + '</td><td>' + U.escapeHtml(en.subtipo || 'Estudio') + '</td>' + motCol + '<td><strong>' + U.escapeHtml(en.titulo) + '</strong></td><td>' + U.escapeHtml(obsE) + '</td></tr>';
      }
      var obsA = [en.profesional, en.descripcion].filter(Boolean).join(' · ') || '-';
      return '<tr><td>' + fechaCol + '</td><td>' + U.escapeHtml(en.tipo) + '</td>' + motCol + '<td><strong>' + U.escapeHtml(en.titulo) + '</strong></td><td>' + U.escapeHtml(obsA) + '</td></tr>';
    }

    var bodyHtml = '';
    if (!filtered.length) {
      bodyHtml = '<div class="pr-title">Registros Clínicos</div><table class="pr-table"><tbody><tr><td>No hay registros para el período y motivos seleccionados.</td></tr></tbody></table>';
    } else if (groupByMotivo) {
      var groups = {};
      filtered.forEach(function (en) {
        var raw = String(en.motivo || '').trim();
        var key = raw ? raw.toLowerCase() : '__general__';
        if (!groups[key]) groups[key] = { key: key, label: raw || 'General', items: [], latest: '' };
        groups[key].items.push(en);
        var rd = en.fecha_fin || en.fecha || '';
        if (rd && rd > groups[key].latest) groups[key].latest = rd;
      });
      var ordered = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (a, b) {
        if (a.key === '__general__') return 1;
        if (b.key === '__general__') return -1;
        return String(b.latest || '').localeCompare(String(a.latest || ''));
      });
      bodyHtml = ordered.map(function (g) {
        return '<div class="pr-title">Motivo: ' + U.escapeHtml(g.label) + ' (' + g.items.length + ')</div>' +
          '<table class="pr-table"><thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th>Observaciones / Cumplimiento</th></tr></thead><tbody>' +
          g.items.map(function (it) { return entryToRow(it, false); }).join('') +
          '</tbody></table>';
      }).join('');
    } else {
      bodyHtml = '<div class="pr-title">Historia Clínica Cronológica (' + filtered.length + ')</div>' +
        '<table class="pr-table"><thead><tr><th>Fecha</th><th>Tipo</th><th>Motivo</th><th>Detalle</th><th>Observaciones / Cumplimiento</th></tr></thead><tbody>' +
        filtered.map(function (it) { return entryToRow(it, true); }).join('') +
        '</tbody></table>';
    }

    return (
      '<div class="pr-header">' +
        '<div><div class="pr-brand">HOGAR · Informe de Historia Clínica</div><div class="pr-sub">' + U.escapeHtml(rangeTxt) + '</div></div>' +
        '<div style="text-align:right;font-size:11px;color:#475569">Emitido: ' + U.formatDateEs(today) + '</div>' +
      '</div>' +
      '<div class="pr-patient-box">' +
        '<strong>Persona:</strong> ' + U.escapeHtml(patient.nombre) +
        ' &nbsp;|&nbsp; <strong>Edad:</strong> ' + U.escapeHtml(U.calculateAgeLabel(patient.fecha_nac) || 'N/D') +
        (formatPesoAltura(patient) ? ' &nbsp;|&nbsp; <strong>Medidas:</strong> ' + U.escapeHtml(formatPesoAltura(patient)) : '') +
        (patient.dni ? ' &nbsp;|&nbsp; <strong>DNI:</strong> ' + U.escapeHtml(patient.dni) : '') +
        (patient.grupo_sanguineo ? ' &nbsp;|&nbsp; <strong>Grupo:</strong> ' + U.escapeHtml(patient.grupo_sanguineo) : '') +
        (patient.obra_social ? ' &nbsp;|&nbsp; <strong>Obra social:</strong> ' + U.escapeHtml(patient.obra_social) : '') +
        '<br><span class="pr-allergy">Alergias: ' + U.escapeHtml(patient.alergias || 'Ninguna conocida') + '</span>' +
        (patient.notas ? '<br><strong>Notas:</strong> ' + U.escapeHtml(patient.notas) : '') +
      '</div>' +
      bodyHtml +
      '<div class="pr-footer"><span>HOGAR - Informe de Historia Clínica Familiar</span><span>Consulte siempre a su médico o farmacéutico.</span></div>'
    );
  }

  /* =========================================
     PDF / REPORTE IMPRIMIBLE
     ========================================= */
  function buildPrintReportHTML() {
    var patient = getActivePatient();
    if (!patient) {
      return '<div class="pr-header"><div><div class="pr-brand">HOGAR · Salud</div><div class="pr-sub">Sin persona activa</div></div></div>';
    }
    var checked = document.querySelector('input[name="saludPdfRange"]:checked');
    var range = checked ? checked.value : 'all';
    var sel = U.fromISO(calSelectedDate);
    var s = getSaludData();
    var activeMeds = s.medicaciones.filter(function (m) { return m.perfil_id === patient.id && !m.archivado; });
    var antecedents = s.antecedentes.filter(function (a) { return a.perfil_id === patient.id; });
    var doses = getAllActiveDoses(patient);
    var rangeLabel = 'Planificación completa';

    if (range === 'day') {
      doses = doses.filter(function (d) { return d.date === calSelectedDate; });
      rangeLabel = 'Día: ' + U.formatDateEs(calSelectedDate);
    } else if (range === 'week') {
      var ws = U.toISO(U.getStartOfWeek(sel));
      var we = U.toISO(U.getEndOfWeek(sel));
      doses = doses.filter(function (d) { return d.date >= ws && d.date <= we; });
      rangeLabel = 'Semana: ' + U.formatDateEs(ws) + ' al ' + U.formatDateEs(we);
    } else if (range === 'month') {
      var pref = calSelectedDate.slice(0, 7);
      doses = doses.filter(function (d) { return d.date.slice(0, 7) === pref; });
      rangeLabel = 'Mes: ' + sel.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
    }

    var antRows = antecedents.length
      ? antecedents.map(function (a) {
          var fechaTxt = a.tipo === 'Internación' ? formatInternacionRange(a) : (a.fecha ? U.formatDateEs(a.fecha) : '-');
          return '<tr><td>' + U.escapeHtml(a.tipo) + '</td><td><strong>' + U.escapeHtml(a.titulo) + '</strong>' + (a.motivo ? ' [' + U.escapeHtml(a.motivo) + ']' : '') + '</td><td>' + U.escapeHtml(fechaTxt) + '</td><td>' + U.escapeHtml(a.descripcion || a.profesional || '-') + '</td></tr>';
        }).join('')
      : '<tr><td colspan="4">Sin antecedentes registrados.</td></tr>';

    var medsRows = activeMeds.length
      ? activeMeds.map(function (m) {
          var ds = generateDoses(m);
          var tom = ds.filter(function (d) { return d.status === 'taken'; }).length;
          return '<tr><td><strong>' + U.escapeHtml(m.nombre) + '</strong>' + (m.motivo ? ' <span style="color:#64748b">[' + U.escapeHtml(m.motivo) + ']</span>' : '') + '</td><td>' + U.escapeHtml(m.dosis) + '</td><td>' + U.escapeHtml(m.via || '-') + '</td><td>Cada ' + U.escapeHtml(m.frecuencia_horas) + ' hs</td><td>' + U.formatDateEs(m.fecha_inicio) + ' ' + U.escapeHtml(m.hora_inicio) + '</td><td>' + (m.es_cronico ? 'Crónico' : U.escapeHtml(m.dias) + ' día(s)') + ' (' + tom + '/' + ds.length + ')</td></tr>';
        }).join('')
      : '<tr><td colspan="6">Sin tratamientos activos.</td></tr>';

    var doseRows = doses.length
      ? doses.map(function (d) {
          var mark = d.status === 'taken' ? '✓' : d.status === 'skipped' ? '✕' : '';
          var st = d.status === 'taken' ? 'Tomada' + (d.actualTime ? ' (' + U.escapeHtml(d.actualTime) + ')' : '') : d.status === 'skipped' ? 'Omitida' : 'Pendiente';
          return '<tr><td>' + U.formatDateEs(d.date) + '</td><td><strong>' + U.escapeHtml(d.time) + ' hs</strong></td><td>' + U.escapeHtml(d.medName) + ' (' + U.escapeHtml(d.medDose) + ')</td><td>' + U.escapeHtml(d.medNotes || '-') + '</td><td>' + st + '</td><td style="text-align:center"><span class="pr-check">' + mark + '</span></td></tr>';
        }).join('')
      : '<tr><td colspan="6">No hay tomas en el rango seleccionado.</td></tr>';

    return (
      '<div class="pr-header">' +
        '<div><div class="pr-brand">HOGAR · Módulo Salud</div><div class="pr-sub">Resumen Clínico y Planificación · ' + U.escapeHtml(rangeLabel) + '</div></div>' +
        '<div style="text-align:right;font-size:11px;color:#475569">Emitido: ' + U.formatDateEs(U.getTodayISO()) + '</div>' +
      '</div>' +
      '<div class="pr-patient-box">' +
        '<strong>Persona:</strong> ' + U.escapeHtml(patient.nombre) +
        ' &nbsp;|&nbsp; <strong>Edad:</strong> ' + U.escapeHtml(U.calculateAgeLabel(patient.fecha_nac) || 'N/D') +
        (formatPesoAltura(patient) ? ' &nbsp;|&nbsp; <strong>Medidas:</strong> ' + U.escapeHtml(formatPesoAltura(patient)) : '') +
        (patient.dni ? ' &nbsp;|&nbsp; <strong>DNI:</strong> ' + U.escapeHtml(patient.dni) : '') +
        (patient.grupo_sanguineo ? ' &nbsp;|&nbsp; <strong>Grupo:</strong> ' + U.escapeHtml(patient.grupo_sanguineo) : '') +
        (patient.obra_social ? ' &nbsp;|&nbsp; <strong>Obra social:</strong> ' + U.escapeHtml(patient.obra_social) : '') +
        '<br><span class="pr-allergy">Alergias: ' + U.escapeHtml(patient.alergias || 'Ninguna conocida') + '</span>' +
        (patient.notas ? '<br><strong>Notas:</strong> ' + U.escapeHtml(patient.notas) : '') +
      '</div>' +
      '<div class="pr-title">Antecedentes Médicos</div>' +
      '<table class="pr-table"><thead><tr><th>Tipo</th><th>Título</th><th>Fecha</th><th>Detalle / Profesional</th></tr></thead><tbody>' + antRows + '</tbody></table>' +
      '<div class="pr-title">Tratamientos Activos</div>' +
      '<table class="pr-table"><thead><tr><th>Medicamento</th><th>Dosis</th><th>Vía</th><th>Frecuencia</th><th>Inicio</th><th>Duración</th></tr></thead><tbody>' + medsRows + '</tbody></table>' +
      '<div class="pr-title">Cronograma de Tomas y Control</div>' +
      '<table class="pr-table"><thead><tr><th>Fecha</th><th>Hora</th><th>Medicamento y Dosis</th><th>Indicaciones</th><th>Estado</th><th>Control</th></tr></thead><tbody>' + doseRows + '</tbody></table>' +
      '<div class="pr-footer"><span>HOGAR - Documento de apoyo para organización familiar</span><span>Consulte siempre a su médico o farmacéutico.</span></div>'
    );
  }

  /* =========================================
     ACCIONES CONTRA LA API
     ========================================= */
  function setDoseStatus(medId, key, status, overridePatientId) {
    var s = getSaludData();
    var med = s.medicaciones.find(function (m) { return m.id === medId; });
    if (!med) return;
    var pId = overridePatientId || (getActivePatient() && getActivePatient().id) || med.perfil_id;
    var payload = {
      perfil_id: pId,
      medicacion_id: medId,
      clave_dosis: key,
      medicamento_nombre: med.nombre,
      dosis: med.dosis,
      fecha: key.slice(0, 10),
      hora_programada: key.slice(11, 16),
      hora_real: status === 'pending' ? '' : U.getNowHHMM(),
      estado: status,
      es_eventual: false
    };

    SYNC.mutate('salud_setToma', payload);
    UI.showToast(status === 'taken' ? 'Dosis marcada como tomada' : status === 'skipped' ? 'Dosis omitida' : 'Dosis pendiente');
  }

  /* =========================================
     ENLACE DE EVENTOS
     ========================================= */
  function bindEvents() {
    document.querySelectorAll('[data-salud-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchSubtab(btn.dataset.saludTab);
      });
    });

    U.byId('saludPatientSelect').addEventListener('change', function (e) {
      if (!e.target.value) return;
      activePatientId = e.target.value;
      U.safeSet(ACTIVE_PATIENT_KEY, activePatientId);
      render();
    });

    // Botones principales de alta y barra compacta de persona
    U.byId('btnSaludPersonToggle').addEventListener('click', function () {
      personStripExpanded = !personStripExpanded;
      renderPatientHeader(getActivePatient());
    });
    U.byId('btnSaludEditCurrentPerfil').addEventListener('click', function () {
      var p = getActivePatient();
      if (p) openPerfilModal(p.id);
    });
    U.byId('btnSaludAddMedHoy').addEventListener('click', function () { openMedModal(); });
    U.byId('btnSaludAddMedTab').addEventListener('click', function () { openMedModal(); });
    U.byId('btnSaludAddEventual').addEventListener('click', openEventualModal);
    U.byId('btnSaludAddPerfil').addEventListener('click', function () { openPerfilModal(); });
    U.byId('btnSaludQuickAddPerfil').addEventListener('click', function () { openPerfilModal(); });
    U.byId('btnSaludAddAnt').addEventListener('click', function () { openAntModal(); });
    U.byId('btnSaludAddEst').addEventListener('click', function () { openEstModal(); });
    U.byId('btnSaludGCalAll').addEventListener('click', handleSyncAllPatientGCal);
    U.byId('btnSaludGCalBackup').addEventListener('click', handleSyncAllPatientGCal);

    U.byId('btnAlarmToggle').addEventListener('click', toggleAlarms);
    U.byId('btnToggleAlarmFromSettings').addEventListener('click', toggleAlarms);
    var leadEl = U.byId('saludLeadTime');
    if (leadEl) {
      var savedLead = U.safeGet(LEAD_TIME_KEY);
      if (savedLead !== null && savedLead !== undefined) leadEl.value = savedLead;
      leadEl.addEventListener('change', function (e) {
        U.safeSet(LEAD_TIME_KEY, String(e.target.value || '0'));
        UI.showToast('Anticipación de alarma actualizada');
      });
    }
    U.byId('btnSaludTestAlarm').addEventListener('click', function () {
      UI.playGentleBeep();
      UI.vibrateDevice();
      UI.showToast('Prueba de alerta ejecutada');
    });
    var setTestBtn = U.byId('btnSettingsTestAlarm');
    if (setTestBtn) {
      setTestBtn.addEventListener('click', function () {
        UI.playGentleBeep();
        UI.vibrateDevice();
        UI.showToast('Prueba de alerta ejecutada');
      });
    }

    U.byId('alarmActionTaken').addEventListener('click', function () {
      if (currentAlarmDose) setDoseStatus(currentAlarmDose.medId, currentAlarmDose.key, 'taken', currentAlarmDose.patientId);
      U.byId('alarmBanner').classList.remove('open');
      currentAlarmDose = null;
    });
    U.byId('alarmActionSkip').addEventListener('click', function () {
      if (currentAlarmDose) setDoseStatus(currentAlarmDose.medId, currentAlarmDose.key, 'skipped', currentAlarmDose.patientId);
      U.byId('alarmBanner').classList.remove('open');
      currentAlarmDose = null;
    });
    U.byId('alarmActionClose').addEventListener('click', function () {
      U.byId('alarmBanner').classList.remove('open');
      currentAlarmDose = null;
    });

    // Filtro antecedentes/historia, modo y estudios/docs
    U.byId('saludAntFilter').addEventListener('change', function (e) {
      antFilterTipo = e.target.value;
      renderAntecedentes(getActivePatient());
    });
    document.querySelectorAll('[data-historia-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        historiaMode = btn.dataset.historiaMode;
        document.querySelectorAll('[data-historia-mode]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.historiaMode === historiaMode);
        });
        renderAntecedentes(getActivePatient());
      });
    });
    U.byId('antTipo').addEventListener('change', syncAntCitaFields);
    U.byId('antFecha').addEventListener('change', syncAntCitaFields);
    var estFilterEl = U.byId('saludEstFilter');
    if (estFilterEl) {
      estFilterEl.addEventListener('change', function (e) {
        estFilterTipo = e.target.value;
        renderEstudios(getActivePatient());
      });
    }

    // Calendario
    document.querySelectorAll('[data-salud-cal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        calMode = btn.dataset.saludCal;
        document.querySelectorAll('[data-salud-cal]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.saludCal === calMode);
        });
        renderCalendar(getActivePatient());
        updatePdfHints();
      });
    });

    U.byId('saludCalPrev').addEventListener('click', function () {
      var d = U.fromISO(calSelectedDate);
      if (calMode === 'day') d.setDate(d.getDate() - 1);
      else if (calMode === 'week') d.setDate(d.getDate() - 7);
      else d.setMonth(d.getMonth() - 1);
      calSelectedDate = U.toISO(d);
      renderCalendar(getActivePatient());
      updatePdfHints();
    });

    U.byId('saludCalNext').addEventListener('click', function () {
      var d = U.fromISO(calSelectedDate);
      if (calMode === 'day') d.setDate(d.getDate() + 1);
      else if (calMode === 'week') d.setDate(d.getDate() + 7);
      else d.setMonth(d.getMonth() + 1);
      calSelectedDate = U.toISO(d);
      renderCalendar(getActivePatient());
      updatePdfHints();
    });

    U.byId('saludCalTodayBtn').addEventListener('click', function () {
      calSelectedDate = U.getTodayISO();
      renderCalendar(getActivePatient());
      updatePdfHints();
    });

    U.byId('medFreq').addEventListener('change', syncCustomFreq);

    // Submits de formularios
    U.byId('medForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var p = getActivePatient();
      if (!p) return;
      var freq = U.byId('medFreq').value === 'custom'
        ? Math.max(1, Number(U.byId('medFreqCustom').value) || 8)
        : Number(U.byId('medFreq').value);
      var idVal = U.byId('medId').value;
      var isNew = !idVal;
      var payload = {
        id: isNew ? U.uid('med') : idVal,
        _isNew: isNew,
        perfil_id: p.id,
        nombre: U.byId('medName').value.trim(),
        dosis: U.byId('medDose').value.trim(),
        via: U.byId('medRoute').value.trim(),
        frecuencia_horas: freq,
        fecha_inicio: U.byId('medStartDate').value,
        hora_inicio: U.byId('medStartTime').value,
        dias: Math.max(1, Number(U.byId('medDays').value) || 1),
        es_cronico: U.byId('medCronico').checked,
        motivo: U.byId('medMotivo').value.trim(),
        internacion_id: U.byId('medInternacion').value || '',
        notas: U.byId('medNotes').value.trim()
      };
      UI.closeModal('medModal');
      SYNC.mutate('salud_saveMedicacion', payload);
      UI.showToast(isNew ? 'Medicación guardada' : 'Medicación actualizada');
    });

    U.byId('eventualForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var p = getActivePatient();
      if (!p) return;
      var payload = {
        id: U.uid('ev'),
        perfil_id: p.id,
        medicamento_nombre: U.byId('evNombre').value.trim(),
        dosis: U.byId('evDosis').value.trim(),
        fecha: U.byId('evFecha').value || U.getTodayISO(),
        hora_real: U.byId('evHora').value || U.getNowHHMM(),
        notas: U.byId('evNotas').value.trim(),
        es_eventual: true
      };
      UI.closeModal('eventualModal');
      SYNC.mutate('salud_setToma', payload);
      UI.showToast('Toma eventual registrada');
    });

    U.byId('perfilForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('perfilId').value;
      var isNew = !idVal;
      var newId = isNew ? U.uid('perf') : idVal;
      var payload = {
        id: newId,
        _isNew: isNew,
        nombre: U.byId('perfilNombre').value.trim(),
        fecha_nac: U.byId('perfilNac').value.trim(),
        peso: U.byId('perfilPeso').value.trim(),
        altura: U.byId('perfilAltura').value.trim(),
        dni: U.byId('perfilDni').value.trim(),
        grupo_sanguineo: U.byId('perfilGrupo').value.trim(),
        obra_social: U.byId('perfilObra').value.trim(),
        alergias: U.byId('perfilAlergias').value.trim(),
        notas: U.byId('perfilNotas').value.trim()
      };
      if (isNew) {
        payload.usuario_email = '';
        activePatientId = newId;
        U.safeSet(ACTIVE_PATIENT_KEY, activePatientId);
      }
      UI.closeModal('perfilModal');
      SYNC.mutate('salud_savePerfil', payload, { immediate: true }).catch(function (err) {
        UI.showToast(err.message);
      });
      UI.showToast(isNew ? 'Persona agregada' : 'Persona actualizada');
    });

    U.byId('antForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var p = getActivePatient();
      if (!p) return;
      var idVal = U.byId('antId').value;
      var isNew = !idVal;
      var payload = {
        id: isNew ? U.uid('ant') : idVal,
        _isNew: isNew,
        perfil_id: p.id,
        tipo: U.byId('antTipo').value,
        titulo: U.byId('antTitulo').value.trim(),
        fecha: U.byId('antFecha').value,
        fecha_fin: U.byId('antTipo').value === 'Internación' ? U.byId('antFechaFin').value : '',
        hora: U.byId('antHora').value,
        motivo: U.byId('antMotivo').value.trim(),
        profesional: U.byId('antProf').value.trim(),
        descripcion: U.byId('antDesc').value.trim()
      };
      var createEvt = isNew && payload.tipo === 'Cita médica' && U.byId('antCrearEvento').checked;
      UI.closeModal('antModal');
      SYNC.mutate('salud_saveAntecedente', payload);
      if (createEvt) {
        SYNC.mutate('eventos_save', {
          id: U.uid('evt'),
          _isNew: true,
          titulo: '🩺 ' + payload.titulo + ' (' + p.nombre + ')',
          fecha_inicio: payload.fecha || U.getTodayISO(),
          fecha_fin: payload.fecha || U.getTodayISO(),
          hora_inicio: payload.hora || '',
          hora_fin: '',
          lugar: payload.profesional || '',
          participantes: p.nombre,
          notas: [payload.motivo ? 'Motivo: ' + payload.motivo : '', payload.descripcion || ''].filter(Boolean).join('\n')
        });
        UI.showToast('Cita guardada en Historia y agendada en Eventos', 3200);
      } else {
        UI.showToast(isNew ? 'Registro guardado en Historia' : 'Registro actualizado');
      }
    });

    U.byId('estArchivoInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) { pendingEstudioFile = null; return; }
      U.byId('estArchivoHint').textContent = 'Procesando archivo...';
      U.prepareFileForUpload(file, 1600, 0.8).then(function (prepared) {
        pendingEstudioFile = prepared;
        var kb = Math.round(prepared.size / 1024);
        U.byId('estArchivoHint').textContent = 'Listo para subir: ' + prepared.name + ' (' + kb + ' KB)';
      }).catch(function (err) {
        pendingEstudioFile = null;
        e.target.value = '';
        U.byId('estArchivoHint').textContent = err.message;
        UI.showToast(err.message);
      });
    });

    U.byId('estForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var p = getActivePatient();
      if (!p) return;
      var btn = U.byId('btnSaveEstudio');
      btn.disabled = true;
      btn.textContent = pendingEstudioFile ? 'Subiendo...' : 'Guardando...';

      var idVal = U.byId('estId').value;
      var isNew = !idVal;
      var hasFile = Boolean(pendingEstudioFile);
      var payload = {
        id: isNew ? U.uid('est') : idVal,
        _isNew: isNew,
        perfil_id: p.id,
        titulo: U.byId('estTitulo').value.trim(),
        tipo: U.byId('estTipo').value,
        fecha: U.byId('estFecha').value || U.getTodayISO(),
        motivo: U.byId('estMotivo').value.trim(),
        internacion_id: U.byId('estInternacion').value || '',
        institucion: U.byId('estInstitucion').value.trim(),
        resultado_resumen: U.byId('estResumen').value.trim(),
        archivo_id: U.byId('estExistingArchivoId').value || '',
        archivo_nombre: U.byId('estExistingArchivoNombre').value || '',
        archivo_mime: U.byId('estExistingArchivoMime').value || '',
        quitar_archivo: U.byId('estQuitarArchivo').checked,
        archivo: pendingEstudioFile || null
      };

      if (hasFile) {
        SYNC.mutate('salud_saveEstudio', payload, { immediate: true }).then(function () {
          pendingEstudioFile = null;
          UI.closeModal('estModal');
          UI.showToast(isNew ? 'Estudio guardado' : 'Estudio actualizado');
        }).catch(function (err) {
          UI.showToast(err.message || 'Error al guardar el estudio');
        }).finally(function () {
          btn.disabled = false;
          btn.textContent = 'Guardar';
        });
      } else {
        UI.closeModal('estModal');
        btn.disabled = false;
        btn.textContent = 'Guardar';
        SYNC.mutate('salud_saveEstudio', payload);
        UI.showToast(isNew ? 'Estudio guardado' : 'Estudio actualizado');
      }
    });

    // Informes PDF (Historia Clínica y Cronograma de Medicación)
    var openRepBtn = U.byId('btnSaludOpenHistoriaReport');
    if (openRepBtn) {
      openRepBtn.addEventListener('click', function () { switchSubtab('datos'); });
    }
    U.byId('btnRepRangeAll').addEventListener('click', function () {
      U.byId('saludRepFrom').value = '';
      U.byId('saludRepTo').value = '';
    });
    U.byId('btnRepRangeMonth').addEventListener('click', function () {
      var d = new Date();
      U.byId('saludRepTo').value = U.toISO(d);
      d.setDate(d.getDate() - 30);
      U.byId('saludRepFrom').value = U.toISO(d);
    });
    U.byId('btnRepRangeYear').addEventListener('click', function () {
      var d = new Date();
      U.byId('saludRepTo').value = U.toISO(d);
      d.setDate(d.getDate() - 365);
      U.byId('saludRepFrom').value = U.toISO(d);
    });
    U.byId('btnRepMotivosAll').addEventListener('click', function () {
      document.querySelectorAll('input[name="saludRepMotivo"]').forEach(function (cb) {
        cb.checked = true;
        repSelectedMotivos[cb.value] = true;
      });
    });
    U.byId('btnRepMotivosNone').addEventListener('click', function () {
      document.querySelectorAll('input[name="saludRepMotivo"]').forEach(function (cb) {
        cb.checked = false;
        repSelectedMotivos[cb.value] = false;
      });
    });
    U.byId('saludRepMotivosBox').addEventListener('change', function (e) {
      if (e.target && e.target.name === 'saludRepMotivo') {
        repSelectedMotivos[e.target.value] = e.target.checked;
      }
    });
    U.byId('btnSaludPrintHistoria').addEventListener('click', function () {
      U.byId('print-report').innerHTML = buildHistoriaReportHTML();
      setTimeout(function () { window.print(); }, 100);
    });
    U.byId('btnSaludPrintPdf').addEventListener('click', function () {
      U.byId('print-report').innerHTML = buildPrintReportHTML();
      setTimeout(function () { window.print(); }, 100);
    });

    // Delegación de clics dinámicos
    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-salud-action]');
      if (!target) return;
      var act = target.dataset.saludAction;
      var id = target.dataset.id;

      if (act === 'dose-status') {
        setDoseStatus(target.dataset.med, target.dataset.key, target.dataset.status, target.dataset.patient);
      } else if (act === 'delete-eventual') {
        UI.openConfirm('Quitar toma eventual', '<p>¿Deseas eliminar este registro?</p>', 'Eliminar', function () {
          SYNC.mutate('salud_deleteToma', { id: id });
          UI.showToast('Registro eliminado');
        });
      } else if (act === 'open-day') {
        calSelectedDate = target.dataset.date;
        calMode = 'day';
        document.querySelectorAll('[data-salud-cal]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.saludCal === 'day');
        });
        renderCalendar(getActivePatient());
        updatePdfHints();
      } else if (act === 'edit-med') {
        openMedModal(id);
      } else if (act === 'gcal-med') {
        handleSyncMedGCal(id);
      } else if (act === 'archive-med') {
        var val = target.dataset.val === '1';
        SYNC.mutate('salud_archiveMedicacion', { id: id, archivado: val });
        UI.showToast(val ? 'Tratamiento finalizado' : 'Tratamiento reactivado');
      } else if (act === 'delete-med') {
        UI.openConfirm('Eliminar medicación', '<p>¿Deseas eliminar este tratamiento?</p>', 'Eliminar', function () {
          SYNC.mutate('salud_deleteMedicacion', { id: id });
          UI.showToast('Medicación eliminada');
        });
      } else if (act === 'select-perfil') {
        activePatientId = id;
        U.safeSet(ACTIVE_PATIENT_KEY, activePatientId);
        render();
        UI.showToast('Persona activa cambiada');
      } else if (act === 'edit-perfil') {
        openPerfilModal(id);
      } else if (act === 'delete-perfil') {
        var pObj = getSaludData().perfiles.find(function (x) { return x.id === id; });
        UI.openConfirm(
          'Eliminar persona',
          '<p>¿Eliminar a <strong>' + U.escapeHtml(pObj ? pObj.nombre : '') + '</strong>?</p><div class="confirm-warning">Se darán de baja sus tratamientos, antecedentes y estudios.</div>',
          'Sí, eliminar',
          function () {
            if (activePatientId === id) activePatientId = '';
            SYNC.mutate('salud_deletePerfil', { id: id }, { immediate: true }).catch(function (err) {
              UI.showToast(err.message);
            });
            UI.showToast('Persona eliminada');
          }
        );
      } else if (act === 'toggle-motivo') {
        var mk = target.dataset.motivoKey;
        expandedMotivos[mk] = !expandedMotivos[mk];
        renderAntecedentes(getActivePatient());
      } else if (act === 'add-med-internacion') {
        var intM = getSaludData().antecedentes.find(function (x) { return x.id === id; });
        openMedModal(null, {
          internacion_id: id,
          motivo: (intM && intM.motivo) || '',
          fecha: (intM && intM.fecha) || U.getTodayISO()
        });
      } else if (act === 'add-est-internacion') {
        var intE = getSaludData().antecedentes.find(function (x) { return x.id === id; });
        openEstModal(null, {
          internacion_id: id,
          motivo: (intE && intE.motivo) || '',
          fecha: (intE && intE.fecha) || U.getTodayISO(),
          institucion: (intE && intE.profesional) || ''
        });
      } else if (act === 'edit-ant') {
        openAntModal(id);
      } else if (act === 'delete-ant') {
        UI.openConfirm('Eliminar antecedente', '<p>¿Eliminar este antecedente?</p>', 'Eliminar', function () {
          SYNC.mutate('salud_deleteAntecedente', { id: id });
          UI.showToast('Antecedente eliminado');
        });
      } else if (act === 'edit-est') {
        openEstModal(id);
      } else if (act === 'delete-est') {
        UI.openConfirm('Eliminar estudio', '<p>¿Eliminar este estudio médico y su archivo adjunto?</p>', 'Eliminar', function () {
          SYNC.mutate('salud_deleteEstudio', { id: id });
          UI.showToast('Estudio eliminado');
        });
      } else if (act === 'view-file') {
        UI.openFilePreviewModal(target.dataset.fileId, target.dataset.fileName);
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    bindEvents();
    if (alarmTimer) clearInterval(alarmTimer);
    alarmTimer = setInterval(checkDueAlarms, 15000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') checkDueAlarms();
    });
    window.addEventListener('focus', function () { checkDueAlarms(); });
  }

  function getAllPeopleDosesForRange(startISO, endISO) {
    var s = getSaludData();
    var out = [];
    var perfilById = {};
    var perfilObjById = {};
    s.perfiles.forEach(function (p) {
      perfilById[p.id] = p.nombre;
      perfilObjById[p.id] = p;
    });

    s.medicaciones.forEach(function (m) {
      if (m.archivado) return;
      var perfilObj = perfilObjById[m.perfil_id];
      if (perfilObj && !isPerfilFollowedByUser(perfilObj)) return;
      var dParts = String(m.fecha_inicio || '').split('-').map(Number);
      var tParts = String(m.hora_inicio || '08:00').split(':').map(Number);
      if (dParts.length !== 3 || tParts.length < 2) return;
      var start = new Date(dParts[0], dParts[1] - 1, dParts[2], tParts[0], tParts[1], 0, 0);
      var days = Math.max(1, Number(m.dias) || 1);
      var freqHours = Math.max(1, Number(m.frecuencia_horas) || 8);
      var end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
      var freqMs = freqHours * 60 * 60 * 1000;
      var rangeStart = U.fromISO(startISO).getTime();
      var rangeEnd = U.fromISO(endISO).getTime() + 24 * 60 * 60 * 1000 - 1;
      if (end.getTime() < rangeStart || start.getTime() > rangeEnd) return;

      var logs = getTomaMap(m.id);
      var cur = new Date(start.getTime());
      if (cur.getTime() < rangeStart) {
        var steps = Math.floor((rangeStart - cur.getTime()) / freqMs);
        cur = new Date(cur.getTime() + steps * freqMs);
      }
      var safety = 0;
      while (cur < end && cur.getTime() <= rangeEnd && safety < 500) {
        var isoDate = U.toISO(cur);
        if (isoDate >= startISO && isoDate <= endISO) {
          var isoTime = String(cur.getHours()).padStart(2, '0') + ':' + String(cur.getMinutes()).padStart(2, '0');
          var key = isoDate + 'T' + isoTime;
          var log = logs[key] || null;
          out.push({
            date: isoDate,
            time: isoTime,
            medName: m.nombre,
            medDose: m.dosis,
            personName: perfilById[m.perfil_id] || 'Persona',
            status: log ? log.estado : 'pending'
          });
        }
        cur = new Date(cur.getTime() + freqMs);
        safety++;
      }
    });
    return out;
  }

  window.SaludModule = {
    init: init,
    render: render,
    switchSubtab: switchSubtab,
    openMedModal: openMedModal,
    openEventualModal: openEventualModal,
    openEstModal: openEstModal,
    openPerfilModal: openPerfilModal,
    getTodaySummary: getTodaySummary,
    getAllPeopleDosesForRange: getAllPeopleDosesForRange,
    setAlarmsEnabled: setAlarmsEnabled,
    isAlarmsEnabled: isAlarmsEnabled,
    checkDueAlarms: checkDueAlarms
  };
})();
