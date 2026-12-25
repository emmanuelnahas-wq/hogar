/**
 * HOGAR — Sincronización con Google Calendar (OAuth2) y Exportador .ICS (js/calendarSync.js)
 * Permite agregar alarmas de medicación directo al Google Calendar del usuario logueado.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
  var cachedAccessToken = '';
  var cachedTokenExp = 0;

  function getLocalTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Argentina/Buenos_Aires';
    } catch (e) {
      return 'America/Argentina/Buenos_Aires';
    }
  }

  function requestCalendarAccessToken(userEmail) {
    if (cachedAccessToken && cachedTokenExp > Date.now() + 30000) {
      return Promise.resolve(cachedAccessToken);
    }

    var cfg = U.getRuntimeConfig();
    if (!cfg.GOOGLE_CLIENT_ID) {
      return Promise.reject(new Error('NO_CLIENT_ID'));
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      return Promise.reject(new Error('GIS_UNAVAILABLE'));
    }

    return new Promise(function (resolve, reject) {
      var tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cfg.GOOGLE_CLIENT_ID,
        scope: CAL_SCOPE,
        hint: userEmail || undefined,
        callback: function (resp) {
          if (resp && resp.access_token) {
            cachedAccessToken = resp.access_token;
            cachedTokenExp = Date.now() + ((Number(resp.expires_in) || 3500) * 1000);
            resolve(cachedAccessToken);
          } else {
            reject(new Error((resp && resp.error) || 'Permiso de Calendar denegado'));
          }
        },
        error_callback: function (err) {
          reject(new Error((err && err.message) || 'No se pudo autorizar Google Calendar'));
        }
      });
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }

  function addMinutesToHHMM(dateIso, hhmm, addMins) {
    var dParts = String(dateIso).split('-').map(Number);
    var tParts = String(hhmm).split(':').map(Number);
    var dt = new Date(dParts[0], dParts[1] - 1, dParts[2], tParts[0], tParts[1], 0);
    var end = new Date(dt.getTime() + addMins * 60000);
    return {
      date: U.toISO(end),
      time: String(end.getHours()).padStart(2, '0') + ':' + String(end.getMinutes()).padStart(2, '0')
    };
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
          throw new Error('Error Calendar (' + res.status + '): ' + t.slice(0, 140));
        });
      }
      return res.json();
    });
  }

  /**
   * Construye eventos para Google Calendar a partir de un tratamiento.
   * Si 24 % freq === 0 (ej: cada 4, 6, 8, 12 o 24 hs), agrupa en eventos diarios recurrentes (RRULE)
   * mucho más limpios y fáciles de gestionar en el calendario del celular.
   */
  function buildCalendarEventBodies(med, patientName, leadMinutes) {
    var tz = getLocalTimeZone();
    var freq = Math.max(1, Number(med.frecuencia_horas) || 8);
    var days = Math.max(1, Number(med.dias) || 1);
    var startDate = med.fecha_inicio || U.getTodayISO();
    var startTime = med.hora_inicio || '08:00';
    var lead = Math.max(0, Number(leadMinutes) || 0);
    var summary = '💊 ' + med.nombre + ' (' + med.dosis + ') - ' + patientName;
    var description = 'Paciente: ' + patientName +
      '\nMedicamento: ' + med.nombre +
      '\nDosis: ' + med.dosis +
      (med.via ? '\nVía: ' + med.via : '') +
      '\nFrecuencia: cada ' + freq + ' hs' +
      (med.notas ? '\nIndicaciones: ' + med.notas : '') +
      '\n\nCreado desde HOGAR';

    var bodies = [];

    if (24 % freq === 0 && freq <= 24) {
      var perDay = Math.floor(24 / freq);
      var baseDateParts = startDate.split('-').map(Number);
      var baseTimeParts = startTime.split(':').map(Number);
      var firstDt = new Date(baseDateParts[0], baseDateParts[1] - 1, baseDateParts[2], baseTimeParts[0], baseTimeParts[1], 0);

      for (var i = 0; i < perDay; i++) {
        var slot = new Date(firstDt.getTime() + i * freq * 3600000);
        var slotDate = U.toISO(slot);
        var slotTime = String(slot.getHours()).padStart(2, '0') + ':' + String(slot.getMinutes()).padStart(2, '0');
        var endSlot = addMinutesToHHMM(slotDate, slotTime, 15);
        var ev = {
          summary: summary,
          description: description,
          start: { dateTime: slotDate + 'T' + slotTime + ':00', timeZone: tz },
          end: { dateTime: endSlot.date + 'T' + endSlot.time + ':00', timeZone: tz },
          reminders: {
            useDefault: false,
            overrides: [{ method: 'popup', minutes: lead }]
          }
        };
        if (days > 1 || med.es_cronico) {
          if (!med.es_cronico) {
            ev.recurrence = ['RRULE:FREQ=DAILY;COUNT=' + days];
          } else {
            ev.recurrence = ['RRULE:FREQ=DAILY'];
          }
        }
        bodies.push(ev);
      }
      return bodies;
    }

    // Frecuencia irregular: eventos individuales (tope seguro de 60)
    var dParts = startDate.split('-').map(Number);
    var tParts = startTime.split(':').map(Number);
    var start = new Date(dParts[0], dParts[1] - 1, dParts[2], tParts[0], tParts[1], 0);
    var endLimit = new Date(start.getTime() + days * 24 * 3600000);
    var cur = new Date(start.getTime());
    var count = 0;

    while (cur < endLimit && count < 60) {
      var isoD = U.toISO(cur);
      var hhmm = String(cur.getHours()).padStart(2, '0') + ':' + String(cur.getMinutes()).padStart(2, '0');
      var eInfo = addMinutesToHHMM(isoD, hhmm, 15);
      bodies.push({
        summary: summary,
        description: description,
        start: { dateTime: isoD + 'T' + hhmm + ':00', timeZone: tz },
        end: { dateTime: eInfo.date + 'T' + eInfo.time + ':00', timeZone: tz },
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

  function syncMedToGoogleCalendar(med, patient, leadMinutes, userEmail) {
    var patientName = (patient && patient.nombre) || 'Paciente';
    var bodies = buildCalendarEventBodies(med, patientName, leadMinutes);

    if (!bodies.length) {
      return Promise.reject(new Error('No hay eventos para programar.'));
    }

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
      return chain.then(function () {
        return { created: created };
      });
    });
  }

  function syncMedsListToGoogleCalendar(medsList, patient, leadMinutes, userEmail) {
    if (!medsList || !medsList.length) {
      return Promise.reject(new Error('No hay tratamientos activos.'));
    }
    return requestCalendarAccessToken(userEmail).then(function (accessToken) {
      var totalCreated = 0;
      var chain = Promise.resolve();
      medsList.forEach(function (med) {
        var bodies = buildCalendarEventBodies(med, patient.nombre, leadMinutes);
        bodies.forEach(function (evBody) {
          chain = chain.then(function () {
            return createGoogleCalendarEvent(accessToken, evBody).then(function () {
              totalCreated++;
            });
          });
        });
      });
      return chain.then(function () {
        return { created: totalCreated };
      });
    });
  }

  /* ---------- Exportador .ICS (RFC 5545) de respaldo ---------- */
  function icsEscape(str) {
    return String(str || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  }

  function toIcsLocal(isoDate, hhmm) {
    return isoDate.replace(/-/g, '') + 'T' + hhmm.replace(':', '') + '00';
  }

  function buildICS(doses, patientName, leadMinutes) {
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//HOGAR App//ES',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH'
    ];
    var stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    doses.forEach(function (d) {
      var end = addMinutesToHHMM(d.date, d.time, 15);
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + d.medId + '-' + d.key + '@hogar.app');
      lines.push('DTSTAMP:' + stamp);
      lines.push('DTSTART:' + toIcsLocal(d.date, d.time));
      lines.push('DTEND:' + toIcsLocal(end.date, end.time));
      lines.push('SUMMARY:' + icsEscape(d.medName + ' (' + d.medDose + ') - ' + patientName));
      lines.push('DESCRIPTION:' + icsEscape('Paciente: ' + patientName + '\nMedicamento: ' + d.medName + '\nDosis: ' + d.medDose + (d.medNotes ? '\nIndicaciones: ' + d.medNotes : '')));
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push('DESCRIPTION:' + icsEscape('Tomar ' + d.medName + ' (' + d.medDose + ')'));
      lines.push('TRIGGER:-PT' + (Number(leadMinutes) || 0) + 'M');
      lines.push('END:VALARM');
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  function downloadICS(filename, doses, patientName, leadMinutes) {
    var content = buildICS(doses, patientName, leadMinutes);
    U.triggerDownload(filename, content, 'text/calendar;charset=utf-8');
  }

  function buildSingleEventBody(evento) {
    var tz = getLocalTimeZone();
    var startDate = evento.fecha_inicio || U.getTodayISO();
    var endDate = evento.fecha_fin || startDate;
    var hasTime = Boolean(evento.hora_inicio);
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
      var endTimeObj = evento.hora_fin
        ? { date: endDate, time: evento.hora_fin }
        : addMinutesToHHMM(startDate, evento.hora_inicio, 60);
      body.start = { dateTime: startDate + 'T' + evento.hora_inicio + ':00', timeZone: tz };
      body.end = { dateTime: endTimeObj.date + 'T' + endTimeObj.time + ':00', timeZone: tz };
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

  function downloadEventICS(evento) {
    var startDate = evento.fecha_inicio || U.getTodayISO();
    var startTime = evento.hora_inicio || '09:00';
    var endInfo = evento.hora_fin
      ? { date: evento.fecha_fin || startDate, time: evento.hora_fin }
      : addMinutesToHHMM(startDate, startTime, 60);
    var stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//HOGAR App//ES',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:' + (evento.id || U.uid('evt')) + '@hogar.app',
      'DTSTAMP:' + stamp,
      'DTSTART:' + toIcsLocal(startDate, startTime),
      'DTEND:' + toIcsLocal(endInfo.date, endInfo.time),
      'SUMMARY:' + icsEscape(evento.titulo || 'Evento HOGAR'),
      evento.lugar ? 'LOCATION:' + icsEscape(evento.lugar) : '',
      'DESCRIPTION:' + icsEscape((evento.participantes ? 'Participantes: ' + evento.participantes + '\n' : '') + (evento.notas || '')),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:' + icsEscape(evento.titulo || 'Evento HOGAR'),
      'TRIGGER:-PT30M',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR'
    ].filter(Boolean);
    var safe = String(evento.titulo || 'evento').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
    U.triggerDownload('HOGAR_' + safe + '.ics', lines.join('\r\n'), 'text/calendar;charset=utf-8');
  }

  window.HogarCalendar = {
    syncMedToGoogleCalendar: syncMedToGoogleCalendar,
    syncMedsListToGoogleCalendar: syncMedsListToGoogleCalendar,
    syncEventToGoogleCalendar: syncEventToGoogleCalendar,
    downloadEventICS: downloadEventICS,
    buildICS: buildICS,
    downloadICS: downloadICS
  };
})();
