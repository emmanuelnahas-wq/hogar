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
  var AUTO_REFRESH_MS = 45000;
  var lastSyncAt = 0;

  var IMMEDIATE_ACTIONS = {
    usuarios_save: true,
    usuarios_delete: true,
    salud_savePerfil: true,
    salud_importMediplan: true,
    manto_addActivoFoto: true,
    manto_deleteActivoFoto: true,
    gastos_pagarTarjeta: true
  };

  var getState = null;
  var setState = null;
  var onLocalUpdate = null;
  var onStatusChange = null;
  var onAuthError = null;
  var onUndoChange = null;

  var queue = loadQueue();
  var undoStack = [];
  var MAX_UNDO = 20;
  var debounceTimer = null;
  var refreshTimer = null;
  var isFlushing = false;
  var lastSyncedLabel = '';

  function notifyUndoChange() {
    if (onUndoChange) {
      onUndoChange(undoStack.length > 0, undoStack.length ? undoStack[undoStack.length - 1].label : '');
    }
  }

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
    if (!st.listas) st.listas = { listas: [], items: [], catalogo: [] };
    if (!st.listas.catalogo) st.listas.catalogo = [];
    if (!st.comidas) st.comidas = { menus: [], plan: [] };
    if (!st.mantenimiento) st.mantenimiento = { activos: [], mantenimientos: [] };
    if (!st.gastos) st.gastos = { gastos: [], cuentas: [], categorias: [], terceros: [] };
    if (!Array.isArray(st.gastos.gastos)) st.gastos.gastos = [];
    if (!Array.isArray(st.gastos.cuentas)) st.gastos.cuentas = [];
    if (!Array.isArray(st.gastos.categorias)) st.gastos.categorias = [];
    if (!Array.isArray(st.gastos.terceros)) st.gastos.terceros = [];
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

  function upsertLocalCatalogo(st, texto, categoria) {
    var clean = String(texto || '').trim();
    if (!clean) return;
    if (!st.listas.catalogo) st.listas.catalogo = [];
    var key = clean.toLowerCase();
    var cat = String(categoria || '').trim();
    var idx = st.listas.catalogo.findIndex(function (c) {
      return String(c.texto || '').trim().toLowerCase() === key;
    });
    if (idx !== -1) {
      st.listas.catalogo[idx] = Object.assign({}, st.listas.catalogo[idx], {
        texto: clean,
        categoria: cat || String(st.listas.catalogo[idx].categoria || '').trim(),
        usos: (Number(st.listas.catalogo[idx].usos) || 1) + 1,
        actualizado_en: new Date().toISOString(),
        activo: true
      });
    } else {
      st.listas.catalogo.push({
        id: U.uid('cat'),
        texto: clean,
        categoria: cat,
        usos: 1,
        actualizado_en: new Date().toISOString(),
        activo: true
      });
    }
  }

  function buildUndoEntry(st, action, p) {
    if (!st) return null;
    if (p && ((p.archivo && p.archivo.base64) || (p.foto_perfil && p.foto_perfil.base64))) return null;
    ensureBuckets(st);
    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    switch (action) {
      case 'salud_setToma': {
        if (p.es_eventual) {
          return { label: 'toma eventual', inverseOps: [{ action: 'salud_deleteToma', payload: { id: p.id } }] };
        }
        var prevToma = st.salud.tomas.find(function (t) {
          return !t.es_eventual && t.medicacion_id === p.medicacion_id && t.clave_dosis === p.clave_dosis;
        });
        return {
          label: 'toma de medicación',
          inverseOps: [{
            action: 'salud_setToma',
            payload: prevToma
              ? Object.assign(clone(prevToma), { es_eventual: false })
              : {
                  perfil_id: p.perfil_id,
                  medicacion_id: p.medicacion_id,
                  clave_dosis: p.clave_dosis,
                  medicamento_nombre: p.medicamento_nombre,
                  dosis: p.dosis,
                  fecha: p.fecha,
                  hora_programada: p.hora_programada,
                  hora_real: '',
                  estado: 'pending',
                  es_eventual: false
                }
          }]
        };
      }
      case 'salud_deleteToma': {
        var delToma = st.salud.tomas.find(function (t) { return t.id === p.id; });
        if (!delToma || !delToma.es_eventual) return null;
        return { label: 'quitar toma eventual', inverseOps: [{ action: 'salud_setToma', payload: Object.assign(clone(delToma), { es_eventual: true }) }] };
      }
      case 'salud_saveMedicacion': {
        var prevMed = !p._isNew ? st.salud.medicaciones.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevMed) {
          return { label: 'agregar medicación', inverseOps: [{ action: 'salud_deleteMedicacion', payload: { id: p.id } }] };
        }
        return { label: 'editar medicación', inverseOps: [{ action: 'salud_saveMedicacion', payload: Object.assign(clone(prevMed), { _isNew: false }) }] };
      }
      case 'salud_archiveMedicacion': {
        var archMed = st.salud.medicaciones.find(function (x) { return x.id === p.id; });
        if (!archMed) return null;
        return { label: archMed.archivado ? 'reactivar medicación' : 'finalizar medicación', inverseOps: [{ action: 'salud_archiveMedicacion', payload: { id: p.id, archivado: Boolean(archMed.archivado) } }] };
      }
      case 'salud_deleteMedicacion': {
        var dMed = st.salud.medicaciones.find(function (x) { return x.id === p.id; });
        if (!dMed) return null;
        return { label: 'eliminar medicación', inverseOps: [{ action: 'salud_saveMedicacion', payload: Object.assign(clone(dMed), { _isNew: false }) }] };
      }
      case 'salud_saveAntecedente': {
        var prevAnt = !p._isNew ? st.salud.antecedentes.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevAnt) {
          return { label: 'agregar antecedente', inverseOps: [{ action: 'salud_deleteAntecedente', payload: { id: p.id } }] };
        }
        return { label: 'editar antecedente', inverseOps: [{ action: 'salud_saveAntecedente', payload: Object.assign(clone(prevAnt), { _isNew: false }) }] };
      }
      case 'salud_deleteAntecedente': {
        var dAnt = st.salud.antecedentes.find(function (x) { return x.id === p.id; });
        if (!dAnt) return null;
        return { label: 'eliminar antecedente', inverseOps: [{ action: 'salud_saveAntecedente', payload: Object.assign(clone(dAnt), { _isNew: false }) }] };
      }
      case 'salud_saveEstudio': {
        var prevEst = !p._isNew ? st.salud.estudios.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevEst) {
          return { label: 'agregar estudio/doc', inverseOps: [{ action: 'salud_deleteEstudio', payload: { id: p.id } }] };
        }
        return { label: 'editar estudio/doc', inverseOps: [{ action: 'salud_saveEstudio', payload: Object.assign(clone(prevEst), { _isNew: false }) }] };
      }
      case 'salud_deleteEstudio': {
        var dEst = st.salud.estudios.find(function (x) { return x.id === p.id; });
        if (!dEst || dEst.archivo_id) return null;
        return { label: 'eliminar estudio/doc', inverseOps: [{ action: 'salud_saveEstudio', payload: Object.assign(clone(dEst), { _isNew: false }) }] };
      }
      case 'tareas_save': {
        var prevTar = !p._isNew ? st.agenda.tareas.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevTar) {
          return { label: 'nueva tarea', inverseOps: [{ action: 'tareas_delete', payload: { id: p.id } }] };
        }
        return { label: 'editar tarea', inverseOps: [{ action: 'tareas_save', payload: Object.assign(clone(prevTar), { _isNew: false }) }] };
      }
      case 'tareas_setEstado': {
        var stTar = st.agenda.tareas.find(function (x) { return x.id === p.id; });
        if (!stTar) return null;
        return { label: 'estado de tarea', inverseOps: [{ action: 'tareas_setEstado', payload: { id: p.id, estado: stTar.estado } }] };
      }
      case 'tareas_delete': {
        var dTar = st.agenda.tareas.find(function (x) { return x.id === p.id; });
        if (!dTar) return null;
        return { label: 'eliminar tarea', inverseOps: [{ action: 'tareas_save', payload: Object.assign(clone(dTar), { _isNew: false }) }] };
      }
      case 'eventos_save': {
        var prevEv = !p._isNew ? st.agenda.eventos.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevEv) {
          return { label: 'nuevo evento', inverseOps: [{ action: 'eventos_delete', payload: { id: p.id } }] };
        }
        return { label: 'editar evento', inverseOps: [{ action: 'eventos_save', payload: Object.assign(clone(prevEv), { _isNew: false }) }] };
      }
      case 'eventos_delete': {
        var dEv = st.agenda.eventos.find(function (x) { return x.id === p.id; });
        if (!dEv) return null;
        return { label: 'eliminar evento', inverseOps: [{ action: 'eventos_save', payload: Object.assign(clone(dEv), { _isNew: false }) }] };
      }
      case 'listas_saveItem': {
        var prevLi = !p._isNew ? st.listas.items.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevLi) {
          return { label: 'agregar "' + p.texto + '"', inverseOps: [{ action: 'listas_deleteItem', payload: { id: p.id } }] };
        }
        return { label: 'editar "' + prevLi.texto + '"', inverseOps: [{ action: 'listas_saveItem', payload: Object.assign(clone(prevLi), { _isNew: false }) }] };
      }
      case 'listas_toggleItem': {
        var tLi = st.listas.items.find(function (x) { return x.id === p.id; });
        if (!tLi) return null;
        return { label: 'marcar "' + tLi.texto + '"', inverseOps: [{ action: 'listas_toggleItem', payload: { id: p.id, completado: Boolean(tLi.completado) } }] };
      }
      case 'listas_toggleFrecuente': {
        var fLi = st.listas.items.find(function (x) { return x.id === p.id; });
        if (!fLi) return null;
        return { label: 'frecuente "' + fLi.texto + '"', inverseOps: [{ action: 'listas_toggleFrecuente', payload: { id: p.id, frecuente: Boolean(fLi.frecuente) } }] };
      }
      case 'listas_deleteItem': {
        var dLi = st.listas.items.find(function (x) { return x.id === p.id; });
        if (!dLi) return null;
        return { label: 'eliminar "' + dLi.texto + '"', inverseOps: [{ action: 'listas_saveItem', payload: Object.assign(clone(dLi), { _isNew: false }) }] };
      }
      case 'listas_clearCompleted': {
        var cleared = st.listas.items.filter(function (x) { return x.lista_id === p.lista_id && x.completado; });
        if (!cleared.length) return null;
        return {
          label: 'limpiar tachados',
          inverseOps: cleared.map(function (it) {
            return { action: 'listas_saveItem', payload: Object.assign(clone(it), { _isNew: false, completado: true }) };
          })
        };
      }
      case 'listas_saveTipo': {
        var tiposArr = Array.isArray(st.listas.tipos) ? st.listas.tipos : [];
        var prevT = !p._isNew ? tiposArr.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevT) {
          return { label: 'nuevo tipo de lista', inverseOps: [{ action: 'listas_deleteTipo', payload: { id: p.id } }] };
        }
        return { label: 'editar tipo de lista', inverseOps: [{ action: 'listas_saveTipo', payload: Object.assign(clone(prevT), { _isNew: false }) }] };
      }
      case 'listas_deleteTipo': {
        var tiposList = Array.isArray(st.listas.tipos) ? st.listas.tipos : [];
        var dT = tiposList.find(function (x) { return x.id === p.id; });
        if (!dT) return null;
        var tLists = st.listas.listas.filter(function (x) { return x.tipo_id === p.id; });
        var tListIds = {};
        tLists.forEach(function (l) { tListIds[l.id] = true; });
        var tItems = st.listas.items.filter(function (x) { return tListIds[x.lista_id]; });
        var tOps = [{ action: 'listas_saveTipo', payload: Object.assign(clone(dT), { _isNew: false }) }];
        tLists.forEach(function (l) { tOps.push({ action: 'listas_save', payload: Object.assign(clone(l), { _isNew: false }) }); });
        tItems.forEach(function (it) { tOps.push({ action: 'listas_saveItem', payload: Object.assign(clone(it), { _isNew: false }) }); });
        return { label: 'eliminar tipo "' + dT.nombre + '"', inverseOps: tOps };
      }
      case 'listas_toggleArchive': {
        var archL = st.listas.listas.find(function (x) { return x.id === p.id; });
        if (!archL) return null;
        return {
          label: p.archivada ? 'archivar "' + archL.nombre + '"' : 'restaurar "' + archL.nombre + '"',
          inverseOps: [{ action: 'listas_toggleArchive', payload: { id: p.id, archivada: Boolean(archL.archivada) } }]
        };
      }
      case 'listas_save': {
        var prevL = !p._isNew ? st.listas.listas.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevL) {
          return { label: 'nueva lista', inverseOps: [{ action: 'listas_delete', payload: { id: p.id } }] };
        }
        return { label: 'editar lista', inverseOps: [{ action: 'listas_save', payload: Object.assign(clone(prevL), { _isNew: false }) }] };
      }
      case 'listas_delete': {
        var dL = st.listas.listas.find(function (x) { return x.id === p.id; });
        if (!dL) return null;
        var lItems = st.listas.items.filter(function (x) { return x.lista_id === p.id; });
        var ops = [{ action: 'listas_save', payload: Object.assign(clone(dL), { _isNew: false }) }];
        lItems.forEach(function (it) {
          ops.push({ action: 'listas_saveItem', payload: Object.assign(clone(it), { _isNew: false }) });
        });
        return { label: 'eliminar lista "' + dL.nombre + '"', inverseOps: ops };
      }
      case 'comidas_saveMenu': {
        var prevMn = !p._isNew ? st.comidas.menus.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevMn) {
          return { label: 'nuevo menú', inverseOps: [{ action: 'comidas_deleteMenu', payload: { id: p.id } }] };
        }
        return { label: 'editar menú', inverseOps: [{ action: 'comidas_saveMenu', payload: Object.assign(clone(prevMn), { _isNew: false }) }] };
      }
      case 'comidas_deleteMenu': {
        var dMn = st.comidas.menus.find(function (x) { return x.id === p.id; });
        if (!dMn) return null;
        return { label: 'eliminar menú', inverseOps: [{ action: 'comidas_saveMenu', payload: Object.assign(clone(dMn), { _isNew: false }) }] };
      }
      case 'comidas_setPlanSlot': {
        var sid = 'cp_' + p.semana_inicio + '_d' + p.dia_semana + '_' + String(p.momento || '').toLowerCase().replace(/[^a-z]/g, '');
        var prevSlot = st.comidas.plan.find(function (x) { return x.id === sid; });
        return {
          label: 'plan de comidas',
          inverseOps: [{
            action: 'comidas_setPlanSlot',
            payload: prevSlot
              ? clone(prevSlot)
              : { semana_inicio: p.semana_inicio, dia_semana: p.dia_semana, momento: p.momento, menu_id: '', menu_nombre: '', modalidad: 'casa', notas: '' }
          }]
        };
      }
      case 'comidas_savePlanBatch': {
        var batchInv = (p.slots || []).map(function (s) {
          var bSid = 'cp_' + s.semana_inicio + '_d' + s.dia_semana + '_' + String(s.momento || '').toLowerCase().replace(/[^a-z]/g, '');
          var prevB = st.comidas.plan.find(function (x) { return x.id === bSid; });
          return prevB
            ? clone(prevB)
            : { semana_inicio: s.semana_inicio, dia_semana: s.dia_semana, momento: s.momento, menu_id: '', menu_nombre: '', modalidad: 'casa', notas: '' };
        });
        if (!batchInv.length) return null;
        return { label: 'completar semana de comidas', inverseOps: [{ action: 'comidas_savePlanBatch', payload: { slots: batchInv } }] };
      }
      case 'manto_saveActivo': {
        var prevAct = !p._isNew ? st.mantenimiento.activos.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevAct) {
          return { label: 'nuevo vehículo/equipo', inverseOps: [{ action: 'manto_deleteActivo', payload: { id: p.id } }] };
        }
        return { label: 'editar vehículo/equipo', inverseOps: [{ action: 'manto_saveActivo', payload: Object.assign(clone(prevAct), { _isNew: false }) }] };
      }
      case 'manto_deleteActivo': {
        var dAct = st.mantenimiento.activos.find(function (x) { return x.id === p.id; });
        if (!dAct) return null;
        return { label: 'eliminar vehículo/equipo', inverseOps: [{ action: 'manto_saveActivo', payload: Object.assign(clone(dAct), { _isNew: false }) }] };
      }
      case 'manto_saveMantenimiento': {
        var prevMnt = !p._isNew ? st.mantenimiento.mantenimientos.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevMnt) {
          return { label: 'nuevo mantenimiento', inverseOps: [{ action: 'manto_deleteMantenimiento', payload: { id: p.id } }] };
        }
        return { label: 'editar mantenimiento', inverseOps: [{ action: 'manto_saveMantenimiento', payload: Object.assign(clone(prevMnt), { _isNew: false }) }] };
      }
      case 'manto_deleteMantenimiento': {
        var dMnt = st.mantenimiento.mantenimientos.find(function (x) { return x.id === p.id; });
        if (!dMnt) return null;
        return { label: 'eliminar mantenimiento', inverseOps: [{ action: 'manto_saveMantenimiento', payload: Object.assign(clone(dMnt), { _isNew: false }) }] };
      }
      case 'gastos_save': {
        if (Array.isArray(p.cuotas_items) && p.cuotas_items.length > 0) {
          return {
            label: 'compra en ' + p.cuotas_items.length + ' cuotas',
            inverseOps: p.cuotas_items.map(function (it) {
              return { action: 'gastos_delete', payload: { id: it.id } };
            })
          };
        }
        var prevG = !p._isNew ? st.gastos.gastos.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevG) {
          return { label: 'nuevo movimiento', inverseOps: [{ action: 'gastos_delete', payload: { id: p.id } }] };
        }
        return { label: 'editar movimiento', inverseOps: [{ action: 'gastos_save', payload: Object.assign(clone(prevG), { _isNew: false }) }] };
      }
      case 'gastos_toggleEstado': {
        var tgG = st.gastos.gastos.find(function (x) { return x.id === p.id; });
        if (!tgG) return null;
        return { label: 'estado de movimiento', inverseOps: [{ action: 'gastos_toggleEstado', payload: { id: p.id, estado: tgG.estado, pagado_por: tgG.pagado_por } }] };
      }
      case 'gastos_delete': {
        var dG = st.gastos.gastos.find(function (x) { return x.id === p.id; });
        if (!dG || dG.tipo === 'PagoTarjeta') return null;
        return { label: 'eliminar movimiento', inverseOps: [{ action: 'gastos_save', payload: Object.assign(clone(dG), { _isNew: false }) }] };
      }
      case 'gastos_saveCuenta': {
        var prevCta = !p._isNew ? st.gastos.cuentas.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevCta) {
          return { label: 'nueva cuenta', inverseOps: [{ action: 'gastos_deleteCuenta', payload: { id: p.id } }] };
        }
        return { label: 'editar cuenta', inverseOps: [{ action: 'gastos_saveCuenta', payload: Object.assign(clone(prevCta), { _isNew: false }) }] };
      }
      case 'gastos_deleteCuenta': {
        var dCta = st.gastos.cuentas.find(function (x) { return x.id === p.id; });
        if (!dCta) return null;
        return { label: 'eliminar cuenta', inverseOps: [{ action: 'gastos_saveCuenta', payload: Object.assign(clone(dCta), { _isNew: false }) }] };
      }
      case 'gastos_saveCategoria': {
        var prevCat = st.gastos.categorias.find(function (x) {
          return x.id === p.id || String(x.nombre || '').toLowerCase() === String(p.nombre || '').toLowerCase();
        });
        if (!prevCat) {
          return { label: 'nueva categoría', inverseOps: [{ action: 'gastos_deleteCategoria', payload: { id: p.id } }] };
        }
        return null;
      }
      case 'gastos_deleteCategoria': {
        var dCat = st.gastos.categorias.find(function (x) { return x.id === p.id; });
        if (!dCat) return null;
        return { label: 'quitar categoría', inverseOps: [{ action: 'gastos_saveCategoria', payload: clone(dCat) }] };
      }
      case 'gastos_pagarTarjeta': {
        return { label: 'pago de tarjeta', inverseOps: [{ action: 'gastos_delete', payload: { id: p.id } }] };
      }
      case 'gastos_saveTercero': {
        var prevTer = !p._isNew ? st.gastos.terceros.find(function (x) { return x.id === p.id; }) : null;
        if (p._isNew || !prevTer) {
          var invT = [{ action: 'gastos_deleteTercero', payload: { id: p.id } }];
          if (p.desembolso_id) invT.push({ action: 'gastos_delete', payload: { id: p.desembolso_id } });
          return { label: 'nuevo crédito/tercero', inverseOps: invT };
        }
        return { label: 'editar crédito/tercero', inverseOps: [{ action: 'gastos_saveTercero', payload: Object.assign(clone(prevTer), { _isNew: false }) }] };
      }
      case 'gastos_deleteTercero': {
        var dTer = st.gastos.terceros.find(function (x) { return x.id === p.id; });
        if (!dTer) return null;
        return { label: 'eliminar crédito/tercero', inverseOps: [{ action: 'gastos_saveTercero', payload: Object.assign(clone(dTer), { _isNew: false }) }] };
      }
      case 'gastos_saveTerceroMov': {
        var invTm = [];
        if (p.id && Number(p.monto) > 0) invTm.push({ action: 'gastos_delete', payload: { id: p.id } });
        if (p.intereses_id && Number(p.intereses) > 0) invTm.push({ action: 'gastos_delete', payload: { id: p.intereses_id } });
        return invTm.length ? { label: 'movimiento de préstamo', inverseOps: invTm } : null;
      }
    }
    return null;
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
        if (tar) {
          tar.estado = p.estado;
          tar.actualizado_en = nowIso;
        }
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
      case 'listas_saveTipo':
        if (!Array.isArray(st.listas.tipos)) st.listas.tipos = [];
        upsertInArray(st.listas.tipos, 'id', Object.assign({
          icono: '📁', color: '#0284c7', orden: 10, creado_por: me, actualizado_en: nowIso, activo: true
        }, p));
        break;
      case 'listas_deleteTipo': {
        if (!Array.isArray(st.listas.tipos)) st.listas.tipos = [];
        st.listas.tipos = st.listas.tipos.filter(function (x) { return x.id !== p.id; });
        var removedIds = {};
        st.listas.listas = st.listas.listas.filter(function (x) {
          if (x.tipo_id === p.id) { removedIds[x.id] = true; return false; }
          return true;
        });
        st.listas.items = st.listas.items.filter(function (x) { return !removedIds[x.lista_id]; });
        break;
      }
      case 'listas_toggleArchive': {
        var al = st.listas.listas.find(function (x) { return x.id === p.id; });
        if (al) {
          al.archivada = Boolean(p.archivada);
          al.actualizado_en = nowIso;
        }
        break;
      }
      case 'listas_save':
        if (!Array.isArray(st.listas.tipos)) st.listas.tipos = [];
        upsertInArray(st.listas.listas, 'id', Object.assign({
          tipo_id: (st.listas.tipos[0] && st.listas.tipos[0].id) || 'tipo_super',
          icono: '📝', color: '#0284c7', orden: 10, propietario: me,
          compartida_con: 'todos', fecha_limite: '', archivada: false,
          creado_por: me, actualizado_en: nowIso, activo: true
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
        if (p._isNew || p._updateCatalog) {
          upsertLocalCatalogo(st, p.texto, p.categoria);
        }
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
        var catByText = {};
        (st.listas.catalogo || []).forEach(function (c) {
          if (c.texto) catByText[String(c.texto).trim().toLowerCase()] = String(c.categoria || '').trim();
        });
        st.listas.items.forEach(function (x) {
          if (x.lista_id === p.lista_id && !x.completado) seen[String(x.texto || '').toLowerCase()] = true;
        });
        var rawItems = Array.isArray(p.items)
          ? p.items
          : (p.textos || []).map(function (t) { return { texto: t, cantidad: '', categoria: '' }; });
        rawItems.forEach(function (entry) {
          var clean = String((entry && entry.texto) || '').trim();
          var low = clean.toLowerCase();
          if (!clean || seen[low]) return;
          seen[low] = true;
          var cat = String((entry && entry.categoria) || '').trim() || catByText[low] || 'Comidas';
          var qty = String((entry && entry.cantidad) || '').trim();
          st.listas.items.push({
            id: (entry && entry.id) || U.uid('item'), lista_id: p.lista_id, texto: clean, cantidad: qty,
            categoria: cat, completado: false, frecuente: false,
            creado_por: me, actualizado_en: nowIso, activo: true
          });
          if (!Object.prototype.hasOwnProperty.call(catByText, low)) {
            upsertLocalCatalogo(st, clean, cat);
            catByText[low] = cat;
          }
        });
        break;
      }

      // --- Comidas ---
      case 'comidas_saveMenu':
        upsertInArray(st.comidas.menus, 'id', Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true
        }, p, {
          porciones_base: Math.max(1, Number(p.porciones_base) || 4)
        }));
        break;
      case 'comidas_deleteMenu':
        st.comidas.menus = st.comidas.menus.filter(function (x) { return x.id !== p.id; });
        break;
      case 'comidas_setPlanSlot': {
        var sid = 'cp_' + p.semana_inicio + '_d' + p.dia_semana + '_' + String(p.momento || '').toLowerCase().replace(/[^a-z]/g, '');
        st.comidas.plan = st.comidas.plan.filter(function (x) { return x.id !== sid; });
        var sMod = String(p.modalidad || '').toLowerCase();
        if (sMod !== 'delivery' && sMod !== 'afuera') sMod = 'casa';
        if (p.menu_nombre || p.menu_id || sMod !== 'casa') {
          st.comidas.plan.push({
            id: sid, semana_inicio: p.semana_inicio, dia_semana: Number(p.dia_semana) || 0,
            momento: p.momento, menu_id: p.menu_id || '', menu_nombre: p.menu_nombre || '',
            platos: Math.max(1, Number(p.platos) || 4),
            modalidad: sMod,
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

      // --- Gastos 2.0 ---
      case 'gastos_save': {
        if (Array.isArray(p.cuotas_items) && p.cuotas_items.length > 0) {
          p.cuotas_items.forEach(function (it) {
            upsertInArray(st.gastos.gastos, 'id', Object.assign({
              pagado_por: p.pagado_por || me,
              creado_por: me,
              actualizado_en: nowIso,
              activo: true,
              recurrente: false,
              cuenta_destino_id: '',
              monto_destino: 0,
              tipo_cambio: 0,
              tarjeta_pago_id: ''
            }, it, {
              monto: Number(it.monto) || 0,
              cuota_actual: Number(it.cuota_actual) || 1,
              cuotas_total: Number(it.cuotas_total) || p.cuotas_items.length
            }));
          });
          break;
        }
        var gCopy = Object.assign({
          pagado_por: me,
          creado_por: me,
          actualizado_en: nowIso,
          activo: true,
          cuenta_id: '',
          cuenta_destino_id: '',
          monto_destino: 0,
          tipo_cambio: 0,
          tarjeta_pago_id: '',
          cuota_actual: 0,
          cuotas_total: 0,
          grupo_cuotas_id: ''
        }, p);
        delete gCopy.archivo;
        gCopy.monto = Number(p.monto) || 0;
        gCopy.monto_destino = Number(p.monto_destino) || 0;
        gCopy.tipo_cambio = Number(p.tipo_cambio) || 0;
        gCopy.cuota_actual = Number(p.cuota_actual) || 0;
        gCopy.cuotas_total = Number(p.cuotas_total) || 0;
        gCopy.recurrente = Boolean(p.recurrente);
        if (gCopy.tipo === 'Transferencia') gCopy.estado = 'pagado';
        upsertInArray(st.gastos.gastos, 'id', gCopy);
        break;
      }
      case 'gastos_toggleEstado': {
        var gg = st.gastos.gastos.find(function (x) { return x.id === p.id; });
        if (gg) {
          gg.estado = p.estado;
          gg.fecha_pago = p.estado === 'pagado' ? (p.fecha_pago || U.getTodayISO()) : '';
          if (p.estado === 'pagado') gg.pagado_por = p.pagado_por || me;
          else gg.tarjeta_pago_id = '';
          gg.actualizado_en = nowIso;
        }
        break;
      }
      case 'gastos_delete': {
        var targetG = st.gastos.gastos.find(function (x) { return x.id === p.id; });
        if (targetG && targetG.tipo === 'PagoTarjeta') {
          st.gastos.gastos = st.gastos.gastos.filter(function (row) {
            if (row.id === p.id) return false;
            if (row.tarjeta_pago_id === p.id) {
              if (String(row.notas || '').indexOf('[cargo-resumen]') !== -1) return false;
              row.estado = 'pendiente';
              row.fecha_pago = '';
              row.tarjeta_pago_id = '';
              row.actualizado_en = nowIso;
            }
            return true;
          });
        } else {
          st.gastos.gastos = st.gastos.gastos.filter(function (x) {
            if (x.id === p.id) return false;
            if (p.delete_group && targetG && targetG.grupo_cuotas_id && x.grupo_cuotas_id === targetG.grupo_cuotas_id && x.estado !== 'pagado') {
              return false;
            }
            return true;
          });
        }
        break;
      }
      case 'gastos_saveCuenta': {
        var ctaCopy = Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true,
          saldo_inicial: 0, dia_cierre: 0, dia_vencimiento: 0, color: '#0284c7', notas: ''
        }, p);
        ctaCopy.saldo_inicial = Number(ctaCopy.saldo_inicial) || 0;
        ctaCopy.dia_cierre = Number(ctaCopy.dia_cierre) || 0;
        ctaCopy.dia_vencimiento = Number(ctaCopy.dia_vencimiento) || 0;
        upsertInArray(st.gastos.cuentas, 'id', ctaCopy);
        break;
      }
      case 'gastos_deleteCuenta':
        st.gastos.cuentas = st.gastos.cuentas.filter(function (x) { return x.id !== p.id; });
        break;
      case 'gastos_saveCategoria': {
        var catLow = String(p.nombre || '').trim().toLowerCase();
        var padreLow = String(p.categoria_padre || '').trim().toLowerCase();
        var tipoLow = String(p.tipo || 'egreso').trim().toLowerCase();
        var catIdx = st.gastos.categorias.findIndex(function (c) {
          return c.id === p.id || (
            String(c.nombre || '').trim().toLowerCase() === catLow &&
            String(c.categoria_padre || '').trim().toLowerCase() === padreLow &&
            String(c.tipo || 'egreso').trim().toLowerCase() === tipoLow
          );
        });
        var catObj = Object.assign({
          icono: padreLow ? '' : '🏷️', orden: 20, tipo: 'egreso', categoria_padre: '', actualizado_en: nowIso, activo: true
        }, p);
        if (catIdx !== -1) {
          st.gastos.categorias[catIdx] = Object.assign({}, st.gastos.categorias[catIdx], catObj, { id: st.gastos.categorias[catIdx].id });
        } else {
          st.gastos.categorias.push(catObj);
        }
        break;
      }
      case 'gastos_deleteCategoria':
        st.gastos.categorias = st.gastos.categorias.filter(function (x) { return x.id !== p.id; });
        break;
      case 'gastos_pagarTarjeta': {
        var cardObj = st.gastos.cuentas.find(function (c) { return c.id === p.tarjeta_id; });
        var cardName = cardObj ? cardObj.nombre : 'Tarjeta';
        var pagoDate = p.fecha_pago || U.getTodayISO();
        var pagoBy = p.pagado_por || me;
        var pagoCur = String(p.moneda || 'ARS').toUpperCase();
        st.gastos.gastos.push({
          id: p.id,
          tipo: 'PagoTarjeta',
          concepto: 'Pago ' + cardName,
          categoria: 'Tarjeta',
          monto: Number(p.monto_total) || 0,
          moneda: pagoCur,
          fecha_vencimiento: pagoDate,
          fecha_pago: pagoDate,
          pagado_por: pagoBy,
          estado: 'pagado',
          recurrente: false,
          archivo_id: '',
          archivo_nombre: '',
          notas: p.notas || '',
          creado_por: me,
          actualizado_en: nowIso,
          activo: true,
          cuenta_id: p.cuenta_pago_id,
          cuenta_destino_id: p.tarjeta_id,
          monto_destino: 0,
          tipo_cambio: Number(p.tipo_cambio) || 0,
          tarjeta_pago_id: '',
          cuota_actual: 0,
          cuotas_total: 0,
          grupo_cuotas_id: ''
        });
        var idsSet = {};
        (p.item_ids || []).forEach(function (iid) { idsSet[iid] = true; });
        st.gastos.gastos.forEach(function (row) {
          if (idsSet[row.id]) {
            row.estado = 'pagado';
            row.fecha_pago = pagoDate;
            row.pagado_por = pagoBy;
            row.tarjeta_pago_id = p.id;
            row.actualizado_en = nowIso;
          }
        });
        if (Number(p.impuestos) > 0) {
          st.gastos.gastos.push({
            id: p.impuestos_id || U.uid('gas'),
            tipo: 'Gasto',
            concepto: 'Impuestos tarjeta',
            categoria: 'Otros',
            monto: Number(p.impuestos),
            moneda: pagoCur,
            fecha_vencimiento: pagoDate,
            fecha_pago: pagoDate,
            pagado_por: pagoBy,
            estado: 'pagado',
            recurrente: false,
            archivo_id: '',
            archivo_nombre: '',
            notas: '[cargo-resumen] ' + cardName + (p.notas ? ' · ' + p.notas : ''),
            creado_por: me,
            actualizado_en: nowIso,
            activo: true,
            cuenta_id: p.tarjeta_id,
            cuenta_destino_id: '',
            monto_destino: 0,
            tipo_cambio: 0,
            tarjeta_pago_id: p.id,
            cuota_actual: 0,
            cuotas_total: 0,
            grupo_cuotas_id: ''
          });
        }
        if (Number(p.intereses) > 0) {
          st.gastos.gastos.push({
            id: p.intereses_id || U.uid('gas'),
            tipo: 'Gasto',
            concepto: 'Intereses tarjeta',
            categoria: 'Otros',
            monto: Number(p.intereses),
            moneda: pagoCur,
            fecha_vencimiento: pagoDate,
            fecha_pago: pagoDate,
            pagado_por: pagoBy,
            estado: 'pagado',
            recurrente: false,
            archivo_id: '',
            archivo_nombre: '',
            notas: '[cargo-resumen] ' + cardName + (p.notas ? ' · ' + p.notas : ''),
            creado_por: me,
            actualizado_en: nowIso,
            activo: true,
            cuenta_id: p.tarjeta_id,
            cuenta_destino_id: '',
            monto_destino: 0,
            tipo_cambio: 0,
            tarjeta_pago_id: p.id,
            cuota_actual: 0,
            cuotas_total: 0,
            grupo_cuotas_id: ''
          });
        }
        break;
      }
      case 'gastos_saveTercero': {
        var tCopy = Object.assign({
          creado_por: me, actualizado_en: nowIso, activo: true,
          monto_inicial: 0, cuotas_total: 0, cuotas_pagadas_inicial: 0,
          monto_cuota: 0, dia_vencimiento: 0, tasa_anual: 0, valor_uva_ref: 0,
          color: '#d97706', notas: ''
        }, p);
        delete tCopy.acreditar_cuenta_id;
        delete tCopy.desembolso_id;
        delete tCopy.desembolso_monto_caja;
        delete tCopy.desembolso_moneda_caja;
        delete tCopy.fecha_desembolso;
        tCopy.monto_inicial = tCopy.direccion === 'corriente' ? 0 : (Number(tCopy.monto_inicial) || 0);
        tCopy.cuotas_total = Number(tCopy.cuotas_total) || 0;
        tCopy.cuotas_pagadas_inicial = Number(tCopy.cuotas_pagadas_inicial) || 0;
        tCopy.monto_cuota = Number(tCopy.monto_cuota) || 0;
        tCopy.dia_vencimiento = Number(tCopy.dia_vencimiento) || 0;
        tCopy.tasa_anual = Number(tCopy.tasa_anual) || 0;
        tCopy.valor_uva_ref = tCopy.moneda === 'UVA' ? (Number(tCopy.valor_uva_ref) || 0) : 0;
        upsertInArray(st.gastos.terceros, 'id', tCopy);
        if (p._isNew && p.acreditar_cuenta_id && tCopy.monto_inicial > 0 && tCopy.direccion !== 'corriente') {
          var fDes = p.fecha_desembolso || U.getTodayISO();
          var hasDesConv = Number(p.desembolso_monto_caja) > 0 && p.desembolso_moneda_caja;
          st.gastos.gastos.push({
            id: p.desembolso_id || U.uid('gas'),
            tipo: 'PrestamoMov',
            concepto: (tCopy.direccion === 'debemos' ? 'Desembolso recibido · ' : 'Préstamo otorgado · ') + tCopy.nombre,
            categoria: 'Préstamo',
            monto: hasDesConv ? Number(p.desembolso_monto_caja) : tCopy.monto_inicial,
            moneda: hasDesConv ? String(p.desembolso_moneda_caja).toUpperCase() : (tCopy.moneda || 'ARS'),
            fecha_vencimiento: fDes,
            fecha_pago: fDes,
            pagado_por: me,
            estado: 'pagado',
            recurrente: false,
            archivo_id: '',
            archivo_nombre: '',
            notas: tCopy.notas || '',
            creado_por: me,
            actualizado_en: nowIso,
            activo: true,
            cuenta_id: p.acreditar_cuenta_id,
            cuenta_destino_id: '',
            monto_destino: hasDesConv ? tCopy.monto_inicial : 0,
            tipo_cambio: hasDesConv ? tCopy.valor_uva_ref : 0,
            tarjeta_pago_id: '',
            cuota_actual: 0,
            cuotas_total: 0,
            grupo_cuotas_id: '',
            tercero_id: tCopy.id,
            tercero_sentido: tCopy.direccion === 'debemos' ? 'desembolso_entrada' : 'desembolso_salida'
          });
        }
        break;
      }
      case 'gastos_deleteTercero':
        st.gastos.terceros = st.gastos.terceros.filter(function (x) { return x.id !== p.id; });
        break;
      case 'gastos_saveTerceroMov': {
        var terRef = st.gastos.terceros.find(function (t) { return t.id === p.tercero_id; });
        var terNom = terRef ? terRef.nombre : 'Externo';
        var ctaRef = p.cuenta_id ? st.gastos.cuentas.find(function (c) { return c.id === p.cuenta_id; }) : null;
        var isCardTm = Boolean(ctaRef && String(ctaRef.tipo || '').toLowerCase() === 'tarjeta');
        var senTm = p.sentido === 'entrada' ? 'entrada' : 'salida';
        var estTm = (isCardTm && senTm === 'salida') ? 'pendiente' : 'pagado';
        var fTm = p.fecha || U.getTodayISO();
        var curCajaTm = String(p.moneda_caja || p.moneda || (terRef && terRef.moneda) || 'ARS').toUpperCase();
        var montoCajaTm = Number(p.monto_caja) > 0 ? Number(p.monto_caja) : (Number(p.monto) || 0);
        var montoDestTm = Number(p.monto_destino) || 0;
        var tcTm = Number(p.tipo_cambio) || 0;
        var intCajaTm = Number(p.intereses_caja) > 0 ? Number(p.intereses_caja) : (Number(p.intereses) || 0);
        var intDestTm = Number(p.intereses_destino) || 0;
        var byTm = p.pagado_por || me;
        var concTm = String(p.concepto || (senTm === 'salida' ? ('Pago / préstamo · ' + terNom) : ('Cobro / reintegro · ' + terNom))).trim();

        if (Number(p.monto) > 0) {
          st.gastos.gastos.push({
            id: p.id || U.uid('gas'),
            tipo: p.contar_gasto ? 'Gasto' : 'PrestamoMov',
            concepto: concTm,
            categoria: p.contar_gasto ? (p.categoria || 'Otros') : 'Préstamo',
            monto: montoCajaTm,
            moneda: curCajaTm,
            fecha_vencimiento: fTm,
            fecha_pago: estTm === 'pagado' ? fTm : '',
            pagado_por: byTm,
            estado: estTm,
            recurrente: false,
            archivo_id: '',
            archivo_nombre: '',
            notas: p.notas || '',
            creado_por: me,
            actualizado_en: nowIso,
            activo: true,
            cuenta_id: p.cuenta_id || '',
            cuenta_destino_id: '',
            monto_destino: montoDestTm,
            tipo_cambio: tcTm,
            tarjeta_pago_id: '',
            cuota_actual: Number(p.cuota_actual) || 0,
            cuotas_total: Number(p.cuotas_total) || (terRef ? (Number(terRef.cuotas_total) || 0) : 0),
            grupo_cuotas_id: '',
            tercero_id: p.tercero_id,
            tercero_sentido: senTm
          });
        }
        if (Number(p.intereses) > 0) {
          st.gastos.gastos.push({
            id: p.intereses_id || U.uid('gas'),
            tipo: 'Gasto',
            concepto: 'Intereses · ' + terNom,
            categoria: 'Otros',
            monto: intCajaTm,
            moneda: curCajaTm,
            fecha_vencimiento: fTm,
            fecha_pago: estTm === 'pagado' ? fTm : '',
            pagado_por: byTm,
            estado: estTm,
            recurrente: false,
            archivo_id: '',
            archivo_nombre: '',
            notas: '[interes-prestamo]' + (p.notas ? ' ' + p.notas : ''),
            creado_por: me,
            actualizado_en: nowIso,
            activo: true,
            cuenta_id: p.cuenta_id || '',
            cuenta_destino_id: '',
            monto_destino: intDestTm,
            tipo_cambio: tcTm,
            tarjeta_pago_id: '',
            cuota_actual: 0,
            cuotas_total: 0,
            grupo_cuotas_id: '',
            tercero_id: p.tercero_id,
            tercero_sentido: 'interes'
          });
        }
        if (terRef && String(terRef.moneda || '').toUpperCase() === 'UVA' && tcTm > 0) {
          terRef.valor_uva_ref = tcTm;
          terRef.actualizado_en = nowIso;
        }
        break;
      }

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

    // 1. Registrar operación inversa para Deshacer + aplicar optimista en memoria + caché local (0 ms)
    var st = getState ? getState() : null;
    if (st && !opts.skipLocal) {
      if (!opts.skipUndo) {
        var undoEntry = buildUndoEntry(st, action, cleanPayload);
        if (undoEntry && undoEntry.inverseOps && undoEntry.inverseOps.length) {
          undoStack.push(undoEntry);
          if (undoStack.length > MAX_UNDO) undoStack.shift();
          notifyUndoChange();
        }
      }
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
      lastSyncAt = Date.now();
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

  function canUndo() {
    return undoStack.length > 0;
  }

  function getUndoLabel() {
    return undoStack.length ? undoStack[undoStack.length - 1].label : '';
  }

  function clearUndo() {
    undoStack = [];
    notifyUndoChange();
  }

  function undo() {
    if (!undoStack.length) return { ok: false, label: '' };
    var entry = undoStack.pop();
    entry.inverseOps.forEach(function (op) {
      mutate(op.action, op.payload, { skipUndo: true });
    });
    notifyUndoChange();
    return { ok: true, label: entry.label };
  }

  function init(opts) {
    getState = opts.getState;
    setState = opts.setState;
    onLocalUpdate = opts.onLocalUpdate;
    onStatusChange = opts.onStatusChange;
    onAuthError = opts.onAuthError;
    onUndoChange = opts.onUndoChange || null;
    notifyUndoChange();

    window.addEventListener('online', function () {
      flushNow(true);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && queue.length > 0) {
        flushNow(false);
      } else if (document.visibilityState === 'visible') {
        if (queue.length > 0 || Date.now() - lastSyncAt > 20000) {
          flushNow(true);
        }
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
    applyLocalMutation: applyLocalMutation,
    canUndo: canUndo,
    getUndoLabel: getUndoLabel,
    clearUndo: clearUndo,
    undo: undo
  };
})();
