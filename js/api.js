/**
 * HOGAR — Cliente API, Sesión Google y Modo Demo local (js/api.js)
 * Usa Content-Type: text/plain;charset=utf-8 para evitar preflight CORS con Apps Script.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var ALL_MODULES = ['salud', 'agenda', 'listas', 'mantenimiento', 'gastos'];
  var fileCache = {};

  function getSession() {
    try {
      var raw = U.safeGet(U.SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveSession(sessionObj) {
    U.safeSet(U.SESSION_KEY, JSON.stringify(sessionObj));
  }

  function clearSession() {
    U.safeRemove(U.SESSION_KEY);
  }

  function isDemoMode() {
    var s = getSession();
    return Boolean(s && s.mode === 'demo');
  }

  function parseJwtExp(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length !== 3) return 0;
      var payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload && payload.exp ? Number(payload.exp) * 1000 : 0;
    } catch (e) {
      return 0;
    }
  }

  function isConfigured() {
    var cfg = U.getRuntimeConfig();
    return Boolean(cfg.APPS_SCRIPT_URL && cfg.GOOGLE_CLIENT_ID);
  }

  /* =========================================
     BASE DE DATOS DEMO LOCAL (SIN SERVIDOR)
     ========================================= */
  function createDefaultDemoDB() {
    var today = U.getTodayISO();
    var pId = U.uid('perf');
    var nowIso = new Date().toISOString();
    return {
      usuarios: [
        {
          email: 'demo@hogar.local',
          nombre: 'Usuario Demo',
          apodo: 'Demo',
          rol: 'admin',
          modulos: 'todos',
          color: '#0284c7',
          activo: true,
          notif_email: true,
          notif_push: true
        },
        {
          email: 'familia@hogar.local',
          nombre: 'Familiar Ejemplo',
          apodo: 'Fam',
          rol: 'miembro',
          modulos: 'salud,agenda,listas',
          color: '#0d9488',
          activo: true,
          notif_email: true,
          notif_push: true
        }
      ],
      salud: {
        perfiles: [
          {
            id: pId,
            nombre: 'María González (Demo)',
            fecha_nac: '42 años',
            dni: '30.123.456',
            grupo_sanguineo: 'O+',
            obra_social: 'OSDE 210',
            alergias: 'Penicilina',
            notas: 'Perfil de demostración local. Puedes editarlo o importar tu backup de MediPlan.',
            creado_por: 'demo@hogar.local',
            actualizado_en: nowIso,
            activo: true
          }
        ],
        antecedentes: [
          {
            id: U.uid('ant'),
            perfil_id: pId,
            tipo: 'Condición',
            titulo: 'Hipertensión leve',
            fecha: '2022-05-10',
            profesional: 'Dra. Laura Pérez',
            descripcion: 'Control clínico cada 6 meses y dieta baja en sodio.',
            creado_por: 'demo@hogar.local',
            actualizado_en: nowIso,
            activo: true
          },
          {
            id: U.uid('ant'),
            perfil_id: pId,
            tipo: 'Vacuna',
            titulo: 'Antigripal anual',
            fecha: today,
            profesional: 'Vacunatorio Central',
            descripcion: 'Aplicada sin reacciones adversas.',
            creado_por: 'demo@hogar.local',
            actualizado_en: nowIso,
            activo: true
          }
        ],
        estudios: [
          {
            id: U.uid('est'),
            perfil_id: pId,
            fecha: today,
            tipo: 'Laboratorio',
            titulo: 'Análisis de sangre de rutina',
            institucion: 'Lab. Central',
            resultado_resumen: 'Valores dentro del rango normal. Colesterol total 182 mg/dL.',
            archivo_id: '',
            archivo_nombre: '',
            archivo_mime: '',
            creado_por: 'demo@hogar.local',
            actualizado_en: nowIso,
            activo: true
          }
        ],
        medicaciones: [
          {
            id: U.uid('med'),
            perfil_id: pId,
            nombre: 'Ibuprofeno',
            dosis: '400 mg',
            via: 'Oral - comprimido',
            frecuencia_horas: 8,
            fecha_inicio: today,
            hora_inicio: '08:00',
            dias: 5,
            es_cronico: false,
            notas: 'Tomar después de las comidas',
            archivado: false,
            creado_por: 'demo@hogar.local',
            actualizado_en: nowIso,
            activo: true
          },
          {
            id: U.uid('med'),
            perfil_id: pId,
            nombre: 'Omeprazol',
            dosis: '20 mg',
            via: 'Oral - cápsula',
            frecuencia_horas: 24,
            fecha_inicio: today,
            hora_inicio: '07:30',
            dias: 30,
            es_cronico: true,
            notas: 'En ayunas',
            archivado: false,
            creado_por: 'demo@hogar.local',
            actualizado_en: nowIso,
            activo: true
          }
        ],
        tomas: []
      },
      notificaciones: [
        {
          id: U.uid('notif'),
          fecha: nowIso,
          modulo: 'salud',
          titulo: 'Bienvenido a HOGAR (Modo Demo)',
          cuerpo: 'Los cambios se guardan solo en este dispositivo hasta conectar tu Google Sheet.',
          creado_por: 'sistema',
          leida: false
        }
      ],
      files: {}
    };
  }

  function loadDemoDB() {
    try {
      var raw = U.safeGet(U.DEMO_DB_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.salud && Array.isArray(parsed.usuarios)) return parsed;
      }
    } catch (e) {}
    var def = createDefaultDemoDB();
    U.safeSet(U.DEMO_DB_KEY, JSON.stringify(def));
    return def;
  }

  function saveDemoDB(d) {
    try {
      U.safeSet(U.DEMO_DB_KEY, JSON.stringify(d));
    } catch (e) {
      // Si el almacenamiento local se llena por una foto grande, ignorar el archivo en demo
    }
  }

  function addDemoNotif(d, modulo, titulo, cuerpo) {
    d.notificaciones.unshift({
      id: U.uid('notif'),
      fecha: new Date().toISOString(),
      modulo: modulo,
      titulo: titulo,
      cuerpo: cuerpo,
      creado_por: 'demo@hogar.local',
      leida: false
    });
    d.notificaciones = d.notificaciones.slice(0, 40);
  }

  function runDemoAction(action, payload) {
    payload = payload || {};
    var d = loadDemoDB();
    var nowIso = new Date().toISOString();
    var me = d.usuarios[0] || {
      email: 'demo@hogar.local', nombre: 'Usuario Demo', apodo: 'Demo',
      rol: 'admin', modulos: 'todos', color: '#0284c7', notif_email: true, notif_push: true
    };
    me = Object.assign({}, me, { modulos: ALL_MODULES.slice() });

    switch (action) {
      case 'ping':
        return Promise.resolve({ ok: true, app: 'HOGAR', version: '1.0.0', status: 'demo' });

      case 'bootstrap':
        return Promise.resolve({
          app: 'HOGAR',
          version: '1.0.0',
          user: me,
          usuarios: d.usuarios,
          salud: d.salud,
          notificaciones: d.notificaciones,
          serverTime: nowIso,
          features: { fcmPush: false, allModules: ALL_MODULES }
        });

      case 'salud_savePerfil': {
        var isNewP = !payload.id;
        var perf = {
          id: isNewP ? U.uid('perf') : payload.id,
          nombre: String(payload.nombre || '').trim(),
          fecha_nac: String(payload.fecha_nac || '').trim(),
          dni: String(payload.dni || '').trim(),
          grupo_sanguineo: String(payload.grupo_sanguineo || '').trim(),
          obra_social: String(payload.obra_social || '').trim(),
          alergias: String(payload.alergias || '').trim(),
          notas: String(payload.notas || '').trim(),
          creado_por: me.email,
          actualizado_en: nowIso,
          activo: true
        };
        var pIdx = d.salud.perfiles.findIndex(function (x) { return x.id === perf.id; });
        if (pIdx !== -1) d.salud.perfiles[pIdx] = perf;
        else d.salud.perfiles.push(perf);
        if (isNewP) addDemoNotif(d, 'salud', 'Nuevo perfil en Salud', 'Se agregó a ' + perf.nombre);
        saveDemoDB(d);
        return Promise.resolve(perf);
      }

      case 'salud_deletePerfil': {
        d.salud.perfiles = d.salud.perfiles.filter(function (x) { return x.id !== payload.id; });
        d.salud.antecedentes = d.salud.antecedentes.filter(function (x) { return x.perfil_id !== payload.id; });
        d.salud.estudios = d.salud.estudios.filter(function (x) { return x.perfil_id !== payload.id; });
        d.salud.medicaciones = d.salud.medicaciones.filter(function (x) { return x.perfil_id !== payload.id; });
        d.salud.tomas = d.salud.tomas.filter(function (x) { return x.perfil_id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true, id: payload.id });
      }

      case 'salud_saveMedicacion': {
        var isNewM = !payload.id;
        var med = {
          id: isNewM ? U.uid('med') : payload.id,
          perfil_id: payload.perfil_id,
          nombre: String(payload.nombre || '').trim(),
          dosis: String(payload.dosis || '').trim(),
          via: String(payload.via || '').trim(),
          frecuencia_horas: Math.max(1, Number(payload.frecuencia_horas) || 8),
          fecha_inicio: payload.fecha_inicio || U.getTodayISO(),
          hora_inicio: payload.hora_inicio || '08:00',
          dias: Math.max(1, Number(payload.dias) || 7),
          es_cronico: Boolean(payload.es_cronico),
          notas: String(payload.notas || '').trim(),
          archivado: isNewM ? false : Boolean(payload.archivado),
          creado_por: me.email,
          actualizado_en: nowIso,
          activo: true
        };
        var mIdx = d.salud.medicaciones.findIndex(function (x) { return x.id === med.id; });
        if (mIdx !== -1) d.salud.medicaciones[mIdx] = med;
        else d.salud.medicaciones.push(med);
        if (isNewM) addDemoNotif(d, 'salud', 'Nueva medicación', med.nombre + ' (' + med.dosis + ')');
        saveDemoDB(d);
        return Promise.resolve(med);
      }

      case 'salud_archiveMedicacion': {
        var targetM = d.salud.medicaciones.find(function (x) { return x.id === payload.id; });
        if (targetM) {
          targetM.archivado = Boolean(payload.archivado);
          targetM.actualizado_en = nowIso;
        }
        saveDemoDB(d);
        return Promise.resolve(targetM || { id: payload.id });
      }

      case 'salud_deleteMedicacion': {
        d.salud.medicaciones = d.salud.medicaciones.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true, id: payload.id });
      }

      case 'salud_setToma': {
        if (!payload.es_eventual) {
          var existingIdx = d.salud.tomas.findIndex(function (t) {
            return !t.es_eventual && t.medicacion_id === payload.medicacion_id && t.clave_dosis === payload.clave_dosis;
          });
          if (payload.estado === 'pending') {
            if (existingIdx !== -1) d.salud.tomas.splice(existingIdx, 1);
            saveDemoDB(d);
            return Promise.resolve({ removed: true, medicacion_id: payload.medicacion_id, clave_dosis: payload.clave_dosis, estado: 'pending' });
          }
          var toma = {
            id: existingIdx !== -1 ? d.salud.tomas[existingIdx].id : U.uid('toma'),
            perfil_id: payload.perfil_id,
            medicacion_id: payload.medicacion_id,
            clave_dosis: payload.clave_dosis,
            medicamento_nombre: payload.medicamento_nombre || '',
            dosis: payload.dosis || '',
            fecha: payload.fecha || String(payload.clave_dosis).slice(0, 10),
            hora_programada: payload.hora_programada || String(payload.clave_dosis).slice(11, 16),
            hora_real: payload.hora_real || U.getNowHHMM(),
            estado: payload.estado,
            es_eventual: false,
            notas: payload.notas || '',
            registrado_por: me.email,
            actualizado_en: nowIso
          };
          if (existingIdx !== -1) d.salud.tomas[existingIdx] = toma;
          else d.salud.tomas.push(toma);
          saveDemoDB(d);
          return Promise.resolve(toma);
        } else {
          var ev = {
            id: payload.id || U.uid('ev'),
            perfil_id: payload.perfil_id,
            medicacion_id: '',
            clave_dosis: (payload.fecha || U.getTodayISO()) + 'T' + (payload.hora_real || U.getNowHHMM()),
            medicamento_nombre: String(payload.medicamento_nombre || '').trim(),
            dosis: String(payload.dosis || '').trim(),
            fecha: payload.fecha || U.getTodayISO(),
            hora_programada: payload.hora_real || U.getNowHHMM(),
            hora_real: payload.hora_real || U.getNowHHMM(),
            estado: 'taken',
            es_eventual: true,
            notas: String(payload.notas || '').trim(),
            registrado_por: me.email,
            actualizado_en: nowIso
          };
          d.salud.tomas.push(ev);
          addDemoNotif(d, 'salud', 'Toma eventual', ev.medicamento_nombre + (ev.dosis ? ' (' + ev.dosis + ')' : ''));
          saveDemoDB(d);
          return Promise.resolve(ev);
        }
      }

      case 'salud_deleteToma': {
        d.salud.tomas = d.salud.tomas.filter(function (t) { return t.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true, id: payload.id });
      }

      case 'salud_saveAntecedente': {
        var ant = {
          id: payload.id || U.uid('ant'),
          perfil_id: payload.perfil_id,
          tipo: payload.tipo || 'Condición',
          titulo: String(payload.titulo || '').trim(),
          fecha: payload.fecha || '',
          profesional: String(payload.profesional || '').trim(),
          descripcion: String(payload.descripcion || '').trim(),
          creado_por: me.email,
          actualizado_en: nowIso,
          activo: true
        };
        var aIdx = d.salud.antecedentes.findIndex(function (x) { return x.id === ant.id; });
        if (aIdx !== -1) d.salud.antecedentes[aIdx] = ant;
        else d.salud.antecedentes.push(ant);
        saveDemoDB(d);
        return Promise.resolve(ant);
      }

      case 'salud_deleteAntecedente': {
        d.salud.antecedentes = d.salud.antecedentes.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true, id: payload.id });
      }

      case 'salud_saveEstudio': {
        var archivoId = payload.archivo_id || '';
        var archivoNombre = payload.archivo_nombre || '';
        var archivoMime = payload.archivo_mime || '';
        if (payload.archivo && payload.archivo.base64) {
          archivoId = U.uid('file');
          archivoNombre = payload.archivo.name || 'archivo.jpg';
          archivoMime = payload.archivo.mimeType || 'image/jpeg';
          d.files = d.files || {};
          d.files[archivoId] = {
            fileId: archivoId,
            fileName: archivoNombre,
            mimeType: archivoMime,
            base64: payload.archivo.base64
          };
          fileCache[archivoId] = d.files[archivoId];
        } else if (payload.quitar_archivo && archivoId) {
          if (d.files) delete d.files[archivoId];
          archivoId = ''; archivoNombre = ''; archivoMime = '';
        }
        var est = {
          id: payload.id || U.uid('est'),
          perfil_id: payload.perfil_id,
          fecha: payload.fecha || U.getTodayISO(),
          tipo: payload.tipo || 'Laboratorio',
          titulo: String(payload.titulo || '').trim(),
          institucion: String(payload.institucion || '').trim(),
          resultado_resumen: String(payload.resultado_resumen || '').trim(),
          archivo_id: archivoId,
          archivo_nombre: archivoNombre,
          archivo_mime: archivoMime,
          creado_por: me.email,
          actualizado_en: nowIso,
          activo: true
        };
        var eIdx = d.salud.estudios.findIndex(function (x) { return x.id === est.id; });
        if (eIdx !== -1) d.salud.estudios[eIdx] = est;
        else {
          d.salud.estudios.push(est);
          addDemoNotif(d, 'salud', 'Nuevo estudio', est.titulo);
        }
        saveDemoDB(d);
        return Promise.resolve(est);
      }

      case 'salud_deleteEstudio': {
        d.salud.estudios = d.salud.estudios.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true, id: payload.id });
      }

      case 'salud_importMediplan': {
        var pats = Array.isArray(payload.patients) ? payload.patients : [];
        var cP = 0, cM = 0, cT = 0;
        pats.forEach(function (mp) {
          var pid = U.uid('perf');
          d.salud.perfiles.push({
            id: pid,
            nombre: String(mp.name || 'Paciente importado'),
            fecha_nac: String(mp.dob || ''),
            dni: String(mp.dni || ''),
            grupo_sanguineo: '',
            obra_social: '',
            alergias: String(mp.allergies || ''),
            notas: String(mp.notes || ''),
            creado_por: me.email,
            actualizado_en: nowIso,
            activo: true
          });
          cP++;
          (mp.medications || []).forEach(function (mm) {
            var mid = U.uid('med');
            d.salud.medicaciones.push({
              id: mid,
              perfil_id: pid,
              nombre: String(mm.name || 'Medicamento'),
              dosis: String(mm.dose || ''),
              via: String(mm.route || ''),
              frecuencia_horas: Math.max(1, Number(mm.freqHours) || 8),
              fecha_inicio: mm.startDate || U.getTodayISO(),
              hora_inicio: mm.startTime || '08:00',
              dias: Math.max(1, Number(mm.days) || 1),
              es_cronico: false,
              notas: String(mm.notes || ''),
              archivado: Boolean(mm.archived),
              creado_por: me.email,
              actualizado_en: nowIso,
              activo: true
            });
            cM++;
            var logs = mm.logs && typeof mm.logs === 'object' ? mm.logs : {};
            Object.keys(logs).forEach(function (k) {
              if (!logs[k] || !logs[k].status || logs[k].status === 'pending') return;
              d.salud.tomas.push({
                id: U.uid('toma'),
                perfil_id: pid,
                medicacion_id: mid,
                clave_dosis: k,
                medicamento_nombre: mm.name || '',
                dosis: mm.dose || '',
                fecha: k.slice(0, 10),
                hora_programada: k.slice(11, 16),
                hora_real: logs[k].actualTime || '',
                estado: logs[k].status,
                es_eventual: false,
                notas: 'Importado de MediPlan',
                registrado_por: me.email,
                actualizado_en: nowIso
              });
              cT++;
            });
          });
        });
        saveDemoDB(d);
        return Promise.resolve({ perfilesCreados: cP, medsCreadas: cM, tomasCreadas: cT });
      }

      case 'file_get': {
        var f = (d.files && d.files[payload.fileId]) || fileCache[payload.fileId];
        if (!f) return Promise.reject(new Error('Archivo no encontrado en demo local.'));
        return Promise.resolve(f);
      }

      case 'usuarios_save': {
        var em = String(payload.email || '').trim().toLowerCase();
        var u = {
          email: em,
          nombre: String(payload.nombre || em.split('@')[0]).trim(),
          apodo: String(payload.apodo || '').trim(),
          rol: payload.rol === 'admin' ? 'admin' : 'miembro',
          modulos: payload.rol === 'admin' ? 'todos' : String(payload.modulos || 'salud,agenda,listas'),
          color: payload.color || '#0284c7',
          activo: payload.activo === undefined ? true : Boolean(payload.activo),
          notif_email: payload.notif_email === undefined ? true : Boolean(payload.notif_email),
          notif_push: payload.notif_push === undefined ? true : Boolean(payload.notif_push)
        };
        var uIdx = d.usuarios.findIndex(function (x) { return x.email.toLowerCase() === em; });
        if (uIdx !== -1) d.usuarios[uIdx] = u;
        else d.usuarios.push(u);
        saveDemoDB(d);
        return Promise.resolve(u);
      }

      case 'usuarios_delete': {
        var delEm = String(payload.email || '').toLowerCase();
        var uDel = d.usuarios.find(function (x) { return x.email.toLowerCase() === delEm; });
        if (uDel) uDel.activo = false;
        saveDemoDB(d);
        return Promise.resolve({ ok: true, email: delEm });
      }

      case 'notificaciones_list':
        return Promise.resolve(d.notificaciones);

      case 'notificaciones_markRead': {
        var ids = payload.ids;
        var markAll = !Array.isArray(ids) || ids.length === 0;
        d.notificaciones.forEach(function (n) {
          if (markAll || ids.indexOf(n.id) !== -1) n.leida = true;
        });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      }

      case 'push_register':
        return Promise.resolve({ ok: true, demo: true });

      case 'config_updatePrefs': {
        if (d.usuarios[0]) {
          if (payload.apodo !== undefined) d.usuarios[0].apodo = payload.apodo;
          if (payload.color !== undefined) d.usuarios[0].color = payload.color;
          if (payload.notif_email !== undefined) d.usuarios[0].notif_email = Boolean(payload.notif_email);
          if (payload.notif_push !== undefined) d.usuarios[0].notif_push = Boolean(payload.notif_push);
        }
        saveDemoDB(d);
        return Promise.resolve(d.usuarios[0]);
      }

      default:
        return Promise.reject(new Error('Acción no implementada en demo: ' + action));
    }
  }

  /* =========================================
     PETICIÓN REAL A GOOGLE APPS SCRIPT
     ========================================= */
  function apiCall(action, payload) {
    if (isDemoMode()) {
      return runDemoAction(action, payload);
    }

    var cfg = U.getRuntimeConfig();
    if (!cfg.APPS_SCRIPT_URL) {
      return Promise.reject(new Error('Falta configurar la URL de Apps Script.'));
    }

    var session = getSession();
    var token = session && session.idToken ? session.idToken : '';

    if (action !== 'ping') {
      if (!token) {
        var noTok = new Error('Debe iniciar sesión con Google.');
        noTok.code = 'TOKEN_MISSING';
        return Promise.reject(noTok);
      }
      var exp = parseJwtExp(token);
      if (exp && exp < Date.now() + 5000) {
        var expErr = new Error('Tu sesión de Google expiró. Vuelve a iniciar sesión.');
        expErr.code = 'TOKEN_EXPIRED';
        return Promise.reject(expErr);
      }
    }

    return fetch(cfg.APPS_SCRIPT_URL, {
      method: 'POST',
      // text/plain evita CORS preflight OPTIONS en Google Apps Script
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: action,
        token: token,
        payload: payload || {}
      })
    }).then(function (res) {
      return res.text();
    }).then(function (text) {
      var json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new Error('Respuesta inesperada del servidor. Verifica que el Web App esté publicado correctamente.');
      }
      if (!json.ok) {
        var err = new Error(json.error || 'Error en el servidor.');
        err.code = json.code || 'SERVER_ERROR';
        throw err;
      }
      return json.data;
    });
  }

  function getFileCached(fileId) {
    if (!fileId) return Promise.reject(new Error('ID de archivo vacío.'));
    if (fileCache[fileId]) return Promise.resolve(fileCache[fileId]);
    return apiCall('file_get', { fileId: fileId }).then(function (data) {
      fileCache[fileId] = data;
      return data;
    });
  }

  window.HogarAPI = {
    ALL_MODULES: ALL_MODULES,
    getSession: getSession,
    saveSession: saveSession,
    clearSession: clearSession,
    isDemoMode: isDemoMode,
    isConfigured: isConfigured,
    parseJwtExp: parseJwtExp,
    apiCall: apiCall,
    getFileCached: getFileCached
  };
})();
