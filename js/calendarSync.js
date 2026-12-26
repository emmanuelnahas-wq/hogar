/**
 * HOGAR — Sincronización con Google Calendar (OAuth2) (js/calendarSync.js v2.1)
 * Formato RFC3339 con offset local explícito y garantía estricta end > start
 * para evitar el error 400 timeRangeEmpty.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
  var TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
  var tokenCache = {};

  function getLocalTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Argentina/Buenos_Aires';
    } catch (e) {
      return 'America/Argentina/Buenos_Aires';
    }
  }

  function parseDateISO(val) {
    var m = String(val || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    return U.getTodayISO();
  }

  function parseTimeHHMM(val, fallback) {
    var m = String(val || '').match(/(\d{1,2}):(\d{2})/);
    if (m) {
      var hh = Math.min(23, Math.max(0, Number(m[1])));
      var mm = Math.min(59, Math.max(0, Number(m[2])));
      return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    }
    return fallback || '08:00';
  }

  function buildLocalDate(dateIso, hhmm) {
    var dIso = parseDateISO(dateIso);
    var tStr = parseTimeHHMM(hhmm, '08:00');
    var dp = dIso.split('-').map(Number);
    var tp = tStr.split(':').map(Number);
    return new Date(dp[0], dp[1] - 1, dp[2], tp[0], tp[1], 0, 0);
  }

  /**
   * Formatea una fecha local como RFC3339 con offset explícito (ej: 2026-12-25T08:00:00-03:00).
   */
  function formatRfc3339Local(dateObj) {
    var y = dateObj.getFullYear();
    var mo = String(dateObj.getMonth() + 1).padStart(2, '0');
    var d = String(dateObj.getDate()).padStart(2, '0');
    var h = String(dateObj.getHours()).padStart(2, '0');
    var mi = String(dateObj.getMinutes()).padStart(2, '0');
    var offsetMin = -dateObj.getTimezoneOffset();
    var sign = offsetMin >= 0 ? '+' : '-';
    var absOff = Math.abs(offsetMin);
    var oh = String(Math.floor(absOff / 60)).padStart(2, '0');
    var om = String(absOff % 60).padStart(2, '0');
    return y + '-' + mo + '-' + d + 'T' + h + ':' + mi + ':00' + sign + oh + ':' + om;
  }

  function requestAccessToken(scope, userEmail) {
    var cached = tokenCache[scope];
    if (cached && cached.token && cached.exp > Date.now() + 30000) {
      return Promise.resolve(cached.token);
    }

    var cfg = U.getRuntimeConfig();
    if (!cfg.GOOGLE_CLIENT_ID) return Promise.reject(new Error('Falta GOOGLE_CLIENT_ID.'));
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      return Promise.reject(new Error('Servicio de Google no disponible todavía. Intenta nuevamente.'));
    }

    return new Promise(function (resolve, reject) {
      var tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cfg.GOOGLE_CLIENT_ID,
        scope: scope,
        hint: userEmail || undefined,
        callback: function (resp) {
          if (resp && resp.access_token) {
            tokenCache[scope] = {
              token: resp.access_token,
              exp: Date.now() + ((Number(resp.expires_in) || 3500) * 1000)
            };
            resolve(resp.access_token);
          } else {
            reject(new Error((resp && resp.error) || 'Permiso de Google denegado.'));
          }
        },
        error_callback: function (err) {
          reject(new Error((err && err.message) || 'No se pudo autorizar el servicio de Google.'));
        }
      });
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

  function requestCalendarAccessToken(userEmail) {
    return requestAccessToken(CAL_SCOPE, userEmail);
  }

  function createGoogleCalendarEvent(accessToken, eventBody) {
    return fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(eventBody)
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var detail = t.slice(0, 180);
          try {
            var parsed = JSON.parse(t);
            if (parsed && parsed.error && parsed.error.message) detail = parsed.error.message;
          } catch (e) {}
          throw new Error('Error de Google Calendar (' + res.status + '): ' + detail);
        });
      }
      return res.json();
    });
  }

  function buildCalendarEventBodies(med, personName, leadMinutes) {
    var tz = getLocalTimeZone();
    var freq = Math.max(1, Number(med.frecuencia_horas) || 8);
    var days = Math.max(1, Number(med.dias) || 1);
    var startDt = buildLocalDate(med.fecha_inicio, med.hora_inicio || '08:00');
    var lead = Math.max(0, Number(leadMinutes) || 0);
    var summary = '💊 ' + med.nombre + ' (' + med.dosis + ') - ' + personName;
    var description = 'Persona: ' + personName +
      '\nMedicamento: ' + med.nombre +
      '\nDosis: ' + med.dosis +
      (med.via ? '\nVía: ' + med.via : '') +
      '\nFrecuencia: cada ' + freq + ' hs' +
      (med.notas ? '\nIndicaciones: ' + med.notas : '') +
      '\n\nCreado desde HOGAR';

    var bodies = [];

    if (24 % freq === 0 && freq <= 24) {
      var perDay = Math.floor(24 / freq);
      for (var i = 0; i < perDay; i++) {
        var slotStart = new Date(startDt.getTime() + i * freq * 3600000);
        var slotEnd = new Date(slotStart.getTime() + 15 * 60000);
        var ev = {
          summary: summary,
          description: description,
          start: { dateTime: formatRfc3339Local(slotStart), timeZone: tz },
          end: { dateTime: formatRfc3339Local(slotEnd), timeZone: tz },
          reminders: {
            useDefault: false,
            overrides: [{ method: 'popup', minutes: lead }]
          }
        };
        if (med.es_cronico) {
          ev.recurrence = ['RRULE:FREQ=DAILY'];
        } else if (days > 1) {
          ev.recurrence = ['RRULE:FREQ=DAILY;COUNT=' + days];
        }
        bodies.push(ev);
      }
      return bodies;
    }

    // Frecuencia irregular: eventos individuales (tope seguro de 60)
    var endLimit = new Date(startDt.getTime() + days * 24 * 3600000);
    var cur = new Date(startDt.getTime());
    var count = 0;
    while (cur < endLimit && count < 60) {
      var curEnd = new Date(cur.getTime() + 15 * 60000);
      bodies.push({
        summary: summary,
        description: description,
        start: { dateTime: formatRfc3339Local(cur), timeZone: tz },
        end: { dateTime: formatRfc3339Local(curEnd), timeZone: tz },
        reminders: {
          useDefault: false,
          overrides: [{ method: 'popup', minutes: lead }]
        }
      });
      cur = new Date(cur.getTime() + freq * 3600000);
      count++;
    }
    return bodies;
  }

  function syncMedToGoogleCalendar(med, person, leadMinutes, userEmail) {
    var personName = (person && person.nombre) || 'Persona';
    var bodies = buildCalendarEventBodies(med, personName, leadMinutes);
    if (!bodies.length) return Promise.reject(new Error('No hay eventos para programar.'));

    return requestCalendarAccessToken(userEmail).then(function (accessToken) {
      var created = 0;
      var chain = Promise.resolve();
      bodies.forEach(function (evBody) {
        chain = chain.then(function () {
          return createGoogleCalendarEvent(accessToken, evBody).then(function () {
            created++;
          });
        });
      });
      return chain.then(function () { return { created: created }; });
    });
  }

  function syncMedsListToGoogleCalendar(medsList, person, leadMinutes, userEmail) {
    if (!medsList || !medsList.length) return Promise.reject(new Error('No hay tratamientos activos.'));
    return requestCalendarAccessToken(userEmail).then(function (accessToken) {
      var totalCreated = 0;
      var chain = Promise.resolve();
      medsList.forEach(function (med) {
        var bodies = buildCalendarEventBodies(med, (person && person.nombre) || 'Persona', leadMinutes);
        bodies.forEach(function (evBody) {
          chain = chain.then(function () {
            return createGoogleCalendarEvent(accessToken, evBody).then(function () {
              totalCreated++;
            });
          });
        });
      });
      return chain.then(function () { return { created: totalCreated }; });
    });
  }

  function buildSingleEventBody(evento) {
    var tz = getLocalTimeZone();
    var startDate = parseDateISO(evento.fecha_inicio);
    var endDate = parseDateISO(evento.fecha_fin || startDate);
    var hasTime = Boolean(String(evento.hora_inicio || '').match(/\d{1,2}:\d{2}/));
    var body = {
      summary: evento.titulo || 'Evento HOGAR',
      description: [
        evento.participantes ? 'Participantes: ' + evento.participantes : '',
        evento.notas || '',
        'Creado desde HOGAR'
      ].filter(Boolean).join('\n'),
      location: evento.lugar || ''
    };
    if (hasTime) {
      var startDt = buildLocalDate(startDate, evento.hora_inicio);
      var endDt = evento.hora_fin
        ? buildLocalDate(endDate, evento.hora_fin)
        : new Date(startDt.getTime() + 60 * 60000);
      if (endDt.getTime() <= startDt.getTime()) {
        endDt = new Date(startDt.getTime() + 60 * 60000);
      }
      body.start = { dateTime: formatRfc3339Local(startDt), timeZone: tz };
      body.end = { dateTime: formatRfc3339Local(endDt), timeZone: tz };
      body.reminders = { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] };
    } else {
      var eDate = U.fromISO(endDate);
      eDate.setDate(eDate.getDate() + 1);
      body.start = { date: startDate };
      body.end = { date: U.toISO(eDate) };
    }
    return body;
  }

  function syncEventToGoogleCalendar(evento, userEmail) {
    var body = buildSingleEventBody(evento);
    return requestCalendarAccessToken(userEmail).then(function (accessToken) {
      return createGoogleCalendarEvent(accessToken, body);
    });
  }

  function syncTaskToGoogleTasks(tarea, userEmail) {
    var notesParts = [];
    if (tarea.prioridad) notesParts.push('Prioridad: ' + tarea.prioridad);
    if (tarea.descripcion) notesParts.push(tarea.descripcion);
    notesParts.push('Creado desde HOGAR');
    var taskBody = {
      title: tarea.titulo || 'Tarea HOGAR',
      notes: notesParts.join('\n'),
      status: tarea.estado === 'hecha' ? 'completed' : 'needsAction'
    };
    if (tarea.fecha_limite) {
      taskBody.due = parseDateISO(tarea.fecha_limite) + 'T00:00:00.000Z';
    }

    return requestAccessToken(TASKS_SCOPE, userEmail).then(function (accessToken) {
      return fetch('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + accessToken,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(taskBody)
      }).then(function (res) {
        if (!res.ok) {
          return res.text().then(function (t) {
            var detail = t.slice(0, 180);
            try {
              var parsed = JSON.parse(t);
              if (parsed && parsed.error && parsed.error.message) detail = parsed.error.message;
            } catch (e) {}
            var err = new Error('Error de Google Tasks (' + res.status + '): ' + detail);
            if (res.status === 403 || /not been used|disabled|insufficient|scope/i.test(detail)) {
              err.code = 'TASKS_API_DISABLED';
            }
            throw err;
          });
        }
        return res.json();
      });
    });
  }

  function syncTaskAsCalendarEvent(tarea, userEmail) {
    var notesParts = [];
    if (tarea.prioridad) notesParts.push('Prioridad: ' + tarea.prioridad);
    if (tarea.descripcion) notesParts.push(tarea.descripcion);
    return syncEventToGoogleCalendar({
      titulo: '✅ ' + (tarea.titulo || 'Tarea HOGAR'),
      fecha_inicio: parseDateISO(tarea.fecha_limite),
      fecha_fin: parseDateISO(tarea.fecha_limite),
      notas: notesParts.join('\n')
    }, userEmail);
  }

  window.HogarCalendar = {
    syncMedToGoogleCalendar: syncMedToGoogleCalendar,
    syncMedsListToGoogleCalendar: syncMedsListToGoogleCalendar,
    syncEventToGoogleCalendar: syncEventToGoogleCalendar,
    syncTaskToGoogleTasks: syncTaskToGoogleTasks,
    syncTaskAsCalendarEvent: syncTaskAsCalendarEvent
  };
})();
