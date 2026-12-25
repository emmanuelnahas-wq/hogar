/**
 * HOGAR — Motor Local-First y cola de sincronización (js/sync.js)
 * Todas las modificaciones se aplican al instante en memoria + localStorage (0 ms)
 * y se envían por lotes (`sync_batch`) tras 4s de inactividad, o de inmediato
 * cuando hay archivos adjuntos o cambios críticos (usuarios, perfiles, importación).
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;

  var QUEUE_KEY = 'hogar_sync_queue_v1';
  var DEBOUNCE_MS = 4000;
  var AUTO_REFRESH_MS = 60000;

  var IMMEDIATE_ACTIONS = {
    usuarios_save: true,
    usuarios_delete: true,
    salud_savePerfil: true,
    salud_importMediplan: true,
    manto_addActivoFoto: true,
    manto_deleteActivoFoto: true
  };

  var getState = null;
  var setState = null;
  var onLocalUpdate = null;
  var onStatusChange = null;
  var onAuthError = null;

  var queue = loadQueue();
  var debounceTimer = null;
  var refreshTimer = null;
  var isFlushing = false;
  var lastSyncedLabel = '';

  function loadQueue() {
    try {
      var raw = U.safeGet(QUEUE_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function saveQueue() {
    try {
      U.safeSet(QUEUE_KEY, JSON.stringify(queue));
    } catch (e) {
      // Si el almacenamiento local está lleno por una foto grande, mantener en memoria
    }
  }

  function getPendingCount() {
    return queue.length;
  }

  function notifyStatus(mode, text) {
    if (onStatusChange) onStatusChange(mode, text, queue.length);
  }

  function needsImmediateSync(action, payload, opts) {
    if (opts && typeof opts.immediate === 'boolean') return opts.immediate;
    if (IMMEDIATE_ACTIONS[action]) return true;
    if (payload && ((payload.archivo && payload.archivo.base64) || (payload.foto_perfil && payload.foto_perfil.base64))) {
      return true;
    }
    return false;
  }

  function ensureBuckets(st) {
    if (!st.salud) st.salud = { perfiles: [], antecedentes: [], estudios: [], medicaciones: [], tomas: [] };
    if (!st.agenda) st.agenda = { tareas: [], eventos: [] };
    if (!st.listas) st.listas = { listas: [], items: [] };
    if (!st.comidas) st.comidas = { menus: [], plan: [] };
    if (!st.mantenimiento) st.mantenimiento = { activos: [], mantenimientos: [] };
    if (!st.gastos) st.gastos = { gastos: [] };
    if (!st.notificaciones) st.notificaciones = [];
    if (!st.usuarios) st.usuarios = [];
  }

  function upsertInArray(arr, key, obj) {
    var val = String(obj[key] || '').toLowerCase();
    var idx = arr.findIndex(function (x) { return String(x[key] || '').toLowerCase() === val; });
    if (idx !== -1) {
      arr[idx] = Object.assign({}, arr[idx], obj);
    } else {
      arr.push(obj);
    }
  }

  /**
   * Aplica la mutación en memoria de forma optimista (0 ms de respuesta en pantalla).
   */
  function applyLocalMutation(st, action, p) {
    if (!st) return;
    ensureBuckets(st);
    var me = (st.user && st.user.email) ? String(st.user.email).toLowerCase() : '';
    var nowIso = new Date().toISOString();

    switch (action) {
      // --- Salud ---
      case 'salud_savePerfil':
        upsertInArray(st.salud.perfiles, 'id', Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true, usuario_email: '', peso: '', altura: ''
        }, p));
        break;
      case 'salud_deletePerfil':
        st.salud.perfiles = st.salud.perfiles.filter(function (x) { return x.id !== p.id; });
        st.salud.antecedentes = st.salud.antecedentes.filter(function (x) { return x.perfil_id !== p.id; });
        st.salud.estudios = st.salud.estudios.filter(function (x) { return x.perfil_id !== p.id; });
        st.salud.medicaciones = st.salud.medicaciones.filter(function (x) { return x.perfil_id !== p.id; });
        st.salud.tomas = st.salud.tomas.filter(function (x) { return x.perfil_id !== p.id; });
        break;
      case 'salud_saveMedicacion':
        upsertInArray(st.salud.medicaciones, 'id', Object.assign({
          archivado: false, creado_por: me, actualizado_en: nowIso, activo: true
        }, p, {
          frecuencia_horas: Math.max(1, Number(p.frecuencia_horas) || 8),
          dias: Math.max(1, Number(p.dias) || 1),
          es_cronico: Boolean(p.es_cronico)
        }));
        break;
      case 'salud_archiveMedicacion': {
        var am = st.salud.medicaciones.find(function (x) { return x.id === p.id; });
        if (am) am.archivado = Boolean(p.archivado);
        break;
      }
      case 'salud_deleteMedicacion':
        st.salud.medicaciones = st.salud.medicaciones.filter(function (x) { return x.id !== p.id; });
        break;
      case 'salud_setToma':
        if (!p.es_eventual) {
          var tIdx = st.salud.tomas.findIndex(function (t) {
            return !t.es_eventual && t.medicacion_id === p.medicacion_id && t.clave_dosis === p.clave_dosis;
          });
          if (p.estado === 'pending') {
            if (tIdx !== -1) st.salud.tomas.splice(tIdx, 1);
          } else {
            var tomaObj = Object.assign({
              id: tIdx !== -1 ? st.salud.tomas[tIdx].id : U.uid('toma'),
              es_eventual: false, registrado_por: me, actualizado_en: nowIso
            }, p);
            if (tIdx !== -1) st.salud.tomas[tIdx] = tomaObj;
            else st.salud.tomas.push(tomaObj);
          }
        } else {
          st.salud.tomas.push(Object.assign({
            id: p.id || U.uid('ev'),
            medicacion_id: '',
            clave_dosis: (p.fecha || U.getTodayISO()) + 'T' + (p.hora_real || U.getNowHHMM()),
            hora_programada: p.hora_real || U.getNowHHMM(),
            estado: 'taken',
            es_eventual: true,
            registrado_por: me,
            actualizado_en: nowIso
          }, p));
        }
        break;
      case 'salud_deleteToma':
        st.salud.tomas = st.salud.tomas.filter(function (t) { return t.id !== p.id; });
        break;
      case 'salud_saveAntecedente':
        upsertInArray(st.salud.antecedentes, 'id', Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'salud_deleteAntecedente':
        st.salud.antecedentes = st.salud.antecedentes.filter(function (x) { return x.id !== p.id; });
        break;
      case 'salud_saveEstudio': {
        var estCopy = Object.assign({ creado_por: me, actualizado_en: nowIso, activo: true }, p);
        delete estCopy.archivo;
        if (p.quitar_archivo) {
          estCopy.archivo_id = ''; estCopy.archivo_nombre = ''; estCopy.archivo_mime = '';
        }
        upsertInArray(st.salud.estudios, 'id', estCopy);
        break;
      }
      case 'salud_deleteEstudio':
        st.salud.estudios = st.salud.estudios.filter(function (x) { return x.id !== p.id; });
        break;

      // --- Agenda ---
      case 'tareas_save':
        upsertInArray(st.agenda.tareas, 'id', Object.assign({
          estado: 'pendiente', prioridad: 'media', creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'tareas_setEstado': {
        var tar = st.agenda.tareas.find(function (x) { return x.id === p.id; });
        if (tar) tar.estado = p.estado;
        break;
      }
      case 'tareas_delete':
        st.agenda.tareas = st.agenda.tareas.filter(function (x) { return x.id !== p.id; });
        break;
      case 'eventos_save':
        upsertInArray(st.agenda.eventos, 'id', Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'eventos_delete':
        st.agenda.eventos = st.agenda.eventos.filter(function (x) { return x.id !== p.id; });
        break;

      // --- Listas ---
      case 'listas_save':
        upsertInArray(st.listas.listas, 'id', Object.assign({
          icono: '📝', color: '#0284c7', orden: 10, propietario: me,
          compartida_con: 'todos', creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'listas_delete':
        st.listas.listas = st.listas.listas.filter(function (x) { return x.id !== p.id; });
        st.listas.items = st.listas.items.filter(function (x) { return x.lista_id !== p.id; });
        break;
      case 'listas_saveItem':
        upsertInArray(st.listas.items, 'id', Object.assign({
          cantidad: '', categoria: '', completado: false, frecuente: false,
          creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'listas_toggleItem': {
        var li = st.listas.items.find(function (x) { return x.id === p.id; });
        if (li) li.completado = Boolean(p.completado);
        break;
      }
      case 'listas_toggleFrecuente': {
        var lf = st.listas.items.find(function (x) { return x.id === p.id; });
        if (lf) lf.frecuente = Boolean(p.frecuente);
        break;
      }
      case 'listas_deleteItem':
        st.listas.items = st.listas.items.filter(function (x) { return x.id !== p.id; });
        break;
      case 'listas_clearCompleted':
        st.listas.items = st.listas.items.filter(function (x) {
          return !(x.lista_id === p.lista_id && x.completado);
        });
        break;
      case 'listas_addBatchItems': {
        var seen = {};
        st.listas.items.forEach(function (x) {
          if (x.lista_id === p.lista_id && !x.completado) seen[String(x.texto || '').toLowerCase()] = true;
        });
        (p.textos || []).forEach(function (raw) {
          var clean = String(raw || '').trim();
          if (!clean || seen[clean.toLowerCase()]) return;
          seen[clean.toLowerCase()] = true;
          st.listas.items.push({
            id: U.uid('item'), lista_id: p.lista_id, texto: clean, cantidad: '',
            categoria: 'Comidas', completado: false, frecuente: false,
            creado_por: me, actualizado_en: nowIso, activo: true
          });
        });
        break;
      }

      // --- Comidas ---
      case 'comidas_saveMenu':
        upsertInArray(st.comidas.menus, 'id', Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'comidas_deleteMenu':
        st.comidas.menus = st.comidas.menus.filter(function (x) { return x.id !== p.id; });
        break;
      case 'comidas_setPlanSlot': {
        var sid = 'cp_' + p.semana_inicio + '_d' + p.dia_semana + '_' + String(p.momento || '').toLowerCase().replace(/[^a-z]/g, '');
        st.comidas.plan = st.comidas.plan.filter(function (x) { return x.id !== sid; });
        if (p.menu_nombre || p.menu_id) {
          st.comidas.plan.push({
            id: sid, semana_inicio: p.semana_inicio, dia_semana: Number(p.dia_semana) || 0,
            momento: p.momento, menu_id: p.menu_id || '', menu_nombre: p.menu_nombre || '',
            notas: p.notas || '', actualizado_por: me, actualizado_en: nowIso
          });
        }
        break;
      }
      case 'comidas_savePlanBatch':
        (p.slots || []).forEach(function (s) {
          applyLocalMutation(st, 'comidas_setPlanSlot', s);
        });
        break;

      // --- Mantenimiento ---
      case 'manto_saveActivo': {
        var actCopy = Object.assign({ creado_por: me, actualizado_en: nowIso, activo: true }, p);
        delete actCopy.foto_perfil;
        upsertInArray(st.mantenimiento.activos, 'id', actCopy);
        break;
      }
      case 'manto_setActivoFotoPerfil': {
        var pa = st.mantenimiento.activos.find(function (x) { return x.id === p.activo_id; });
        if (pa) pa.foto_perfil_id = p.file_id;
        break;
      }
      case 'manto_deleteActivo':
        st.mantenimiento.activos = st.mantenimiento.activos.filter(function (x) { return x.id !== p.id; });
        st.mantenimiento.mantenimientos = st.mantenimiento.mantenimientos.filter(function (x) { return x.activo_id !== p.id; });
        break;
      case 'manto_saveMantenimiento': {
        var mCopy = Object.assign({ creado_por: me, actualizado_en: nowIso, activo: true }, p);
        delete mCopy.archivo;
        upsertInArray(st.mantenimiento.mantenimientos, 'id', mCopy);
        if (p.km_realizado !== '' && p.km_realizado !== undefined) {
          var oa = st.mantenimiento.activos.find(function (x) { return x.id === p.activo_id; });
          if (oa && (oa.km_actual === '' || Number(p.km_realizado) > Number(oa.km_actual))) {
            oa.km_actual = Number(p.km_realizado);
          }
        }
        break;
      }
      case 'manto_deleteMantenimiento':
        st.mantenimiento.mantenimientos = st.mantenimiento.mantenimientos.filter(function (x) { return x.id !== p.id; });
        break;

      // --- Gastos ---
      case 'gastos_save': {
        var gCopy = Object.assign({ pagado_por: me, creado_por: me, actualizado_en: nowIso, activo: true }, p);
        delete gCopy.archivo;
        gCopy.monto = Number(p.monto) || 0;
        gCopy.recurrente = Boolean(p.recurrente);
        upsertInArray(st.gastos.gastos, 'id', gCopy);
        break;
      }
      case 'gastos_toggleEstado': {
        var gg = st.gastos.gastos.find(function (x) { return x.id === p.id; });
        if (gg) {
          gg.estado = p.estado;
          gg.fecha_pago = p.estado === 'pagado' ? U.getTodayISO() : '';
          if (p.estado === 'pagado') gg.pagado_por = me;
        }
        break;
      }
      case 'gastos_delete':
        st.gastos.gastos = st.gastos.gastos.filter(function (x) { return x.id !== p.id; });
        break;

      // --- Notificaciones / Usuarios / Preferencias ---
      case 'notificaciones_markRead':
        st.notificaciones.forEach(function (n) { n.leida = true; });
        break;
      case 'config_updatePrefs':
        if (st.user) {
          if (p.notif_email !== undefined) st.user.notif_email = Boolean(p.notif_email);
          if (p.notif_push !== undefined) st.user.notif_push = Boolean(p.notif_push);
          if (p.alertas_personas !== undefined) st.user.alertas_personas = String(p.alertas_personas);
          if (p.notif_eventos_otros !== undefined) st.user.notif_eventos_otros = Boolean(p.notif_eventos_otros);
        }
        break;
      case 'usuarios_save':
        upsertInArray(st.usuarios, 'email', Object.assign({
          activo: true, notif_email: true, notif_push: true
        }, p));
        break;
      case 'usuarios_delete': {
        var du = st.usuarios.find(function (x) { return String(x.email || '').toLowerCase() === String(p.email || '').toLowerCase(); });
        if (du) du.activo = false;
        break;
      }
    }
  }

  function scheduleFlush(delayMs) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      flushNow(false);
    }, delayMs || DEBOUNCE_MS);
  }

  /**
   * Punto de entrada principal para todas las modificaciones de la app.
   * Actualiza la UI en 0 ms y encola la sincronización con Google Sheets.
   */
  function mutate(action, payload, opts) {
    opts = opts || {};
    var cleanPayload = Object.assign({}, payload || {});
    var isImmediate = needsImmediateSync(action, cleanPayload, opts);

    // 1. Aplicar optimista en memoria + caché local (0 ms)
    var st = getState ? getState() : null;
    if (st && !opts.skipLocal) {
      applyLocalMutation(st, action, cleanPayload);
      try { U.safeSet(U.CACHE_KEY, JSON.stringify(st)); } catch (e) {}
      if (onLocalUpdate) onLocalUpdate();
    }

    // 2. Si es acción inmediata (archivos / usuarios / import), ejecutar directo
    if (isImmediate) {
      notifyStatus('syncing', '● Guardando...');
      return API.apiCall(action, cleanPayload).then(function (res) {
        if (opts.refreshAfter !== false && queue.length === 0) {
          return flushNow(true).then(function () { return res; });
        }
        lastSyncedLabel = '● Sincronizado ' + U.getNowHHMM();
        notifyStatus(queue.length ? 'pending' : 'ok', queue.length ? '● ' + queue.length + ' pend.' : lastSyncedLabel);
        return res;
      }).catch(function (err) {
        if (err && (err.code === 'TOKEN_EXPIRED' || err.code === 'UNAUTHORIZED')) {
          if (onAuthError) onAuthError(err.message);
        } else {
          notifyStatus('offline', '● Error al guardar');
        }
        throw err;
      });
    }

    // 3. Encolar para sincronización por lotes (debounce 4s)
    queue.push({
      qid: U.uid('q'),
      action: action,
      payload: cleanPayload,
      createdAt: Date.now()
    });
    saveQueue();
    notifyStatus('pending', '● ' + queue.length + (queue.length === 1 ? ' cambio pend.' : ' cambios pend.'));
    scheduleFlush(DEBOUNCE_MS);
    return Promise.resolve({ queued: true });
  }

  /**
   * Envía toda la cola pendiente al servidor en 1 sola llamada `sync_batch`.
   * Si includeBootstrap es true (o cola vacía), también trae datos frescos.
   */
  function flushNow(includeBootstrap) {
    if (isFlushing) return Promise.resolve();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      notifyStatus('offline', queue.length ? '● Offline (' + queue.length + ' pend.)' : '● Sin conexión');
      return Promise.resolve();
    }

    isFlushing = true;
    var batch = queue.slice();
    var sentIds = {};
    batch.forEach(function (item) { sentIds[item.qid] = true; });

    notifyStatus('syncing', batch.length ? '● Sincronizando (' + batch.length + ')...' : '● Actualizando...');

    var reqPromise = batch.length > 0
      ? API.apiCall('sync_batch', {
          ops: batch.map(function (b) { return { qid: b.qid, action: b.action, payload: b.payload }; }),
          returnBootstrap: Boolean(includeBootstrap)
        })
      : API.apiCall('bootstrap', {}).then(function (boot) {
          return { ok: true, results: [], errors: [], bootstrap: boot };
        });

    return reqPromise.then(function (res) {
      if (batch.length > 0) {
        queue = queue.filter(function (item) { return !sentIds[item.qid]; });
        saveQueue();
      }
      if (res && res.bootstrap && queue.length === 0) {
        if (setState) setState(res.bootstrap);
        try { U.safeSet(U.CACHE_KEY, JSON.stringify(res.bootstrap)); } catch (e) {}
        if (onLocalUpdate) onLocalUpdate();
      }
      lastSyncedLabel = '● Sincronizado ' + U.getNowHHMM();
      if (queue.length > 0) {
        notifyStatus('pending', '● ' + queue.length + ' pend.');
        scheduleFlush(1500);
      } else {
        notifyStatus('ok', lastSyncedLabel);
      }
    }).catch(function (err) {
      if (err && (err.code === 'TOKEN_EXPIRED' || err.code === 'TOKEN_MISSING' || err.code === 'UNAUTHORIZED')) {
        if (onAuthError) onAuthError(err.message);
        return;
      }
      notifyStatus('offline', queue.length ? '● Offline (' + queue.length + ' pend.)' : '● Sin conexión');
    }).finally(function () {
      isFlushing = false;
    });
  }

  function startAutoSync() {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      if (queue.length > 0) {
        flushNow(false);
      } else {
        flushNow(true);
      }
    }, AUTO_REFRESH_MS);
  }

  function init(opts) {
    getState = opts.getState;
    setState = opts.setState;
    onLocalUpdate = opts.onLocalUpdate;
    onStatusChange = opts.onStatusChange;
    onAuthError = opts.onAuthError;

    window.addEventListener('online', function () {
      flushNow(true);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && queue.length > 0) {
        flushNow(false);
      }
    });
    window.addEventListener('pagehide', function () {
      if (queue.length > 0) flushNow(false);
    });

    startAutoSync();
    if (queue.length > 0) {
      scheduleFlush(1500);
    }
  }

  window.HogarSync = {
    init: init,
    mutate: mutate,
    flushNow: flushNow,
    getPendingCount: getPendingCount,
    applyLocalMutation: applyLocalMutation
  };
})();
